import { attachFile, busy, checkErrors, click, enabled, label, visible, waitFor } from './ui.js';

const EDIT = /^(编辑封面|设置封面|选择封面|添加封面|修改封面|更换封面|上传封面)$/;
const UPLOAD = /^(上传封面|上传图片|本地上传|从本地上传|点击上传|上传本地封面)$/;
const DONE = /^(确定|确认|完成|完成编辑|确定封面|确认封面|保存封面|应用)$/;
const IMAGE = 'input[type=file]:is([accept*="image" i], [accept*="png" i], [accept*="jpg" i], [accept*="jpeg" i])';

async function previews(roots) {
  return roots.evaluateAll(elements => {
    const urls = new Set();
    for (const root of elements) {
      for (const node of [root, ...root.querySelectorAll('img, [style*="background"]')]) {
        if (!node.getClientRects().length || node.closest('[role=dialog], .bcc-dialog, .weui-desktop-dialog, .semi-modal-content')) continue;
        if (node.tagName === 'IMG' && node.complete && node.naturalWidth) urls.add(node.currentSrc);
        const bg = getComputedStyle(node).backgroundImage;
        if (bg.includes('url(')) urls.add(bg);
      }
    }
    return [...urls].filter(Boolean);
  });
}

async function openEditor(frame, platform, slot) {
  const preview = slot ?? visible(frame, platform.covers).first();
  if (await preview.isVisible()) await preview.hover({ timeout: 2500 }).catch(() => {});
  const trigger = label(frame, EDIT);
  if (slot) {
    await click(slot, /^(?:$|[\s\S]*(?:4:3|3:4|封面|个人主页卡片|视频号动态)[\s\S]*)$/);
  } else if (await trigger.isVisible()) {
    await click(trigger, EDIT);
  } else {
    const tile = visible(frame, '.cover-preview-wrap, .horizontal-cover-wrap, .vertical-cover-wrap, .cover-img').first();
    await click(tile, /^(?:$|[\s\S]*(?:封面|个人主页卡片)[\s\S]*)$/);
  }
  const editor = visible(frame, platform.dialog)
    .filter({ hasText: /封面|编辑个人主页卡片/ }).last();
  await editor.waitFor({ state: 'visible', timeout: 8000 });
  return editor;
}

async function supplyImage(frame, platform, editor, cover) {
  // Douyin also has an AI reference input. Only use the actual frame uploader.
  const primary = editor.locator([
    '.semi-upload:has(.semi-upload-drag-area-main-text) input[type=file]:not([class*="replace"])',
    '.single-cover-uploader-wrap input[type=file]',
  ].join(', '));
  const images = editor.locator(IMAGE);
  const upload = label(editor, UPLOAD);
  await waitFor(async () => await primary.count() || await images.count() || await upload.isVisible(),
    '封面编辑器缺少本地上传入口');
  if (await primary.count() === 1) {
    await attachFile(frame, platform, primary, cover);
  } else if (await upload.isVisible()) {
    await attachFile(frame, platform, upload, cover, UPLOAD);
  } else if (await images.count() === 1 && !await editor.getByText(/参考图/).count()) {
    await attachFile(frame, platform, images, cover);
  } else {
    throw new Error('无法区分封面与其他图片上传框');
  }
}

async function finish(frame, editor) {
  // Nested crop dialogs must close before the outer cover confirmation.
  const crop = visible(frame, '.weui-desktop-dialog, [role=dialog]').filter({ hasText: /裁剪封面图/ }).last();
  const done = label(editor, DONE);
  let cropped = false;
  let readySince;
  // The crop UI can mount after an initially enabled confirmation button.
  await waitFor(async () => {
    await checkErrors(frame);
    if (await busy(frame)) {
      readySince = undefined;
      return false;
    }
    if (!cropped && await crop.isVisible()) {
      const confirm = label(crop, /^(确定|完成裁剪)$/);
      if (!await enabled(confirm)) return false;
      await click(confirm, /^(确定|完成裁剪)$/);
      cropped = true;
      readySince = undefined;
      await crop.waitFor({ state: 'hidden', timeout: 8000 });
      return false;
    }
    if (!await enabled(done)) {
      readySince = undefined;
      return false;
    }
    readySince ??= Date.now();
    return Date.now() - readySince >= 750;
  }, '等待封面处理超时', 60000);
  await click(done, DONE);

  const sync = visible(frame, '.videoup-confirm-modal, .semi-modal-content, [role=dialog]')
    .filter({ hasText: /个人空间封面.*未修改|横封面.*确定完成|是否确认应用此封面/ }).last();
  const accept = /^(确认同步|确定完成|确认应用|确定|确认)$/;
  let synced = false;
  await waitFor(async () => {
    await checkErrors(frame);
    if (!synced && await sync.isVisible() && await enabled(label(sync, accept))) {
      await click(label(sync, accept), accept);
      synced = true;
      return false;
    }
    return !await editor.isVisible() && !await sync.isVisible();
  }, '封面编辑器未关闭，请检查裁剪或同步提示');
}

export async function setCover(frame, platform, cover) {
  // Channels may expose separate feed and profile crops. Apply the same
  // source to each available slot and verify each preview independently.
  const slots = await visible(frame, '.horizontal-cover-wrap, .vertical-cover-wrap').all();
  if (!slots.length) slots.push(null);
  const checks = [];
  for (const slot of slots) {
    const roots = slot ?? visible(frame, platform.covers);
    const old = new Set(await previews(roots));
    const changed = async () => (await previews(roots)).some(src => !old.has(src));
    const editor = await openEditor(frame, platform, slot);
    await supplyImage(frame, platform, editor, cover);
    await finish(frame, editor);
    await waitFor(async () => {
      await checkErrors(frame);
      return !await busy(frame) && await changed();
    }, '未检测到新封面预览，已停止存草稿', 30000);
    checks.push(changed);
  }
  return async () => {
    for (const check of checks) {
      if (!await check()) throw new Error('新封面预览已消失，已停止存草稿');
    }
  };
}
