import { chromium } from 'playwright';
import { join } from 'node:path';
import { fieldsFor, platforms } from './platforms.js';
import { assertUnchanged } from './media.js';
import { setCover } from './covers.js';
import { attachFile, busy, checkErrors, click, enabled, label, trusted, visible, waitFor } from './ui.js';

const VIDEO = 'input[type=file]:is([accept*="video" i], [accept*="mp4" i], [accept*="mov" i])';
const ENTRY = /^(发表视频|发表动态)$/;
const RESTORE = /^(继续编辑|恢复草稿|继续上次编辑)$/;
const SUCCESS = /^(?:已保存(?:至|到)?草稿箱?|已存入草稿箱|草稿已保存|(?:视频)?草稿保存成功|保存草稿成功|暂存成功|已暂存至草稿箱|已保存|保存成功)[！!。]?$/;

function draftButton(frame, platform) {
  return visible(frame, 'button, [role=button], a, .submit-draft, [class*="draft" i], .form-btns > div')
    .filter({ hasNot: frame.locator('button, [role=button], a, .submit-draft') })
    .filter({ hasText: platform.draft });
}

async function uploadTarget(frame, platform) {
  const specific = frame.locator(platform.video);
  if (await specific.count() === 1) return { input: specific };
  const video = frame.locator(VIDEO);
  if (await video.count() === 1) return { input: video };
  const plain = frame.locator('input[type=file]:not([accept]), input[type=file][accept=""]');
  if (await plain.count() === 1 && await label(frame, /上传视频|拖拽视频|点击上传/).isVisible()) {
    return { input: plain };
  }
  const area = visible(frame, '.upload-area').first();
  if (await area.isVisible()) return { area };
}

async function openUploader(page, key, login) {
  const platform = platforms[key];
  await page.goto(platform.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  let entered = false;
  return waitFor(async () => {
    if (page.isClosed()) throw new Error('浏览器已关闭');
    const location = new URL(page.url());
    if (!login && (location.hostname === 'passport.bilibili.com' || location.pathname.startsWith('/login'))) {
      throw new Error('登录已失效，请运行 login 重新扫码');
    }
    const frames = page.frames().filter(f => trusted(f, platform));
    for (const frame of frames) {
      if (await label(frame, RESTORE).isVisible()) {
        if (login) return { frame };
        throw new Error('存在未完成的草稿，请先在创作者后台处理，避免覆盖');
      }
      if (await label(frame, /^(扫码登录|请先登录|手机号登录|微信扫码登录 视频号助手)$/).isVisible()) {
        if (!login) throw new Error('请先运行 login 扫码登录');
        return false;
      }
      const target = await uploadTarget(frame, platform);
      if (target) return { frame, ...target };
    }

    if (!entered && frames.length) {
      const path = location.pathname;
      // Only navigate from the Channels dashboard, never from an editor.
      if (key === 'channels' && /^\/platform(?:\/home)?\/?$/.test(path)) {
        const entry = visible(page, 'button.weui-desktop-btn').filter({ hasText: ENTRY }).first();
        if (await entry.isVisible() && !await visible(page, platform.description).count() &&
            !await draftButton(page, platform).count()) {
          entered = true;
          await entry.click();
        }
      } else if (path === '/creator-micro/home' || path === '/platform/home') {
        entered = true;
        await page.goto(platform.url, { waitUntil: 'domcontentloaded' });
      }
    }
    return false;
  }, '未找到视频上传入口，请检查登录、账号权限或页面版本', login ? 300000 : 30000);
}

async function uploaded(page, key, timeout) {
  const platform = platforms[key];
  return waitFor(async () => {
    for (const frame of page.frames().filter(f => trusted(f, platform))) {
      await checkErrors(frame);
      if (await busy(frame)) continue;
      const field = visible(frame, key === 'channels' ? platform.description : platform.title).first();
      if (!await field.isVisible()) continue;
      if (await label(frame, platform.ready).isVisible()) return frame;
      if (key === 'channels' && await enabled(draftButton(frame, platform).first()) &&
          await visible(frame, 'video').first().isVisible() &&
          await visible(frame, platform.covers).first().isVisible()) return frame;
    }
  }, '未检测到视频上传完成，已停止', timeout);
}

async function fillFields(frame, platform, fields) {
  const filled = [];
  for (const [name, value] of Object.entries(fields)) {
    if (!value) continue;
    const field = visible(frame, platform[name]).first();
    if (platform === platforms.channels && name === 'title' && !await field.isVisible()) continue;
    await field.fill(value);
    await field.blur();
    filled.push({ field, value });
  }
  return async () => {
    for (const { field, value } of filled) {
      const actual = await field.evaluate(el => el.value ?? el.innerText);
      if (actual.trim().replace(/\r\n/g, '\n') !== value) throw new Error('标题或简介回读不一致，已停止存草稿');
    }
  };
}

async function confirmation(frame) {
  const hits = frame.getByText(SUCCESS).filter({ visible: true });
  return hits.evaluateAll(nodes => nodes.find(el =>
    !el.closest('button, a, [role=button], textarea, [contenteditable], .cover-preview-wrap')
  )?.innerText.trim());
}

export async function saveDraft(frame, platform, beforeSave, timeout = 20000) {
  const page = frame.page();
  const button = draftButton(frame, platform);
  await waitFor(async () => {
    await checkErrors(frame);
    if (await button.count() > 1) throw new Error('存在多个草稿按钮，无法确定保存位置');
    return await enabled(button) && !await busy(frame);
  }, '未找到可用的存草稿按钮，已停止', timeout);

  const activeFrames = () => page.frames().filter(f => trusted(f, platform));
  for (const item of activeFrames()) {
    if (await confirmation(item) || await label(item, RESTORE).isVisible()) {
      throw new Error('已有保存或恢复提示，无法核实本次结果');
    }
  }
  if (!trusted(frame, platform)) throw new Error('创作者页面已跳转');
  const from = page.url();
  await beforeSave();
  await click(button, platform.draft);

  return waitFor(async () => {
    for (const item of activeFrames()) {
      await checkErrors(item);
      const result = await confirmation(item);
      if (result) return result;
      const url = new URL(page.url());
      if (platform === platforms.douyin && from !== page.url() &&
          url.pathname === '/creator-micro/content/upload' && await label(item, RESTORE).isVisible()) {
        return '已返回上传页并出现继续编辑提示';
      }
      if (platform === platforms.bilibili && from !== page.url() &&
          url.pathname.startsWith('/platform/upload-manager/') && url.searchParams.get('group') === 'draft') {
        return '已进入草稿管理页';
      }
    }
  }, '未看到草稿保存回执，请到创作者后台核实', timeout);
}

export async function stageInPage(page, key, job, onSaving, { timeout, report }) {
  const platform = platforms[key];
  const fields = job && fieldsFor(key, job);
  const target = await openUploader(page, key, !job);
  if (!job) return;
  await assertUnchanged(job);
  if (!trusted(target.frame, platform)) throw new Error('创作者页面已跳转');
  report('上传视频');
  await attachFile(target.frame, platform, target.input ?? target.area, job.video,
    target.area && /上传视频|点击上传|拖拽视频/);
  const frame = await uploaded(page, key, timeout);
  report('设置封面');
  await assertUnchanged(job);
  const verifyCover = await setCover(frame, platform, job.cover);
  if (!trusted(frame, platform)) throw new Error('创作者页面已跳转');
  report('填写并核对文案');
  const verify = await fillFields(frame, platform, fields);
  return saveDraft(frame, platform, async () => {
    await verify();
    await verifyCover();
    await assertUnchanged(job);
    report('保存草稿');
    onSaving();
  });
}

export async function runBrowser(key, options, job, onSaving) {
  const context = await chromium.launchPersistentContext(join(options.home, 'browsers', key), {
    channel: options.browser, headless: false, locale: 'zh-CN',
    viewport: { width: 1440, height: 920 },
  });
  try {
    const page = context.pages()[0] ?? await context.newPage();
    page.setDefaultTimeout(10000);
    return await stageInPage(page, key, job, onSaving, options);
  } finally {
    await context.close();
  }
}
