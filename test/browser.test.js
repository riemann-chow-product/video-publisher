import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { basename } from 'node:path';
import { chromium } from 'playwright';
import { fixture } from './fixtures.js';
import { platforms } from '../src/platforms.js';
import { saveDraft, stageInPage } from '../src/editor.js';

let browser;
before(async () => { browser = await chromium.launch(); });
after(async () => { await browser?.close(); });

async function offlinePage(t, respond) {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  page.setDefaultTimeout(3500);
  await page.route('**/*', route => route.fulfill({
    contentType: 'text/html; charset=utf-8', body: respond(new URL(route.request().url())),
  }));
  return page;
}

// Exercise real file inputs, Shadow DOM, editable text, a nested crop dialog,
// a decoy AI input, and a Bilibili file picker created only on click.
function editor(key, { slots = false, revert = false } = {}) {
  const channels = key === 'channels';
  const douyin = key === 'douyin';
  const bili = key === 'bilibili';
  const dialog = channels ? 'weui-desktop-dialog' : douyin ? 'dy-creator-content-modal' : 'bcc-dialog';
  const save = channels ? '保存草稿' : douyin ? '暂存离开' : '存草稿';
  const html = `
    <input id="video" type="file" accept="video/mp4" hidden>
    <section hidden>
      <div id="progress">上传中</div>
      <input id="title" placeholder="${channels ? '填写短标题' : douyin ? '填写作品标题' : '请输入稿件标题'}">
      <div id="caption" class="${channels ? 'input-editor' : douyin ? 'zone-container' : 'ql-editor'}" contenteditable="true"></div>
      <div class="cover-img" style="width:80px;height:80px;background-image:url('default.png')"></div>
      ${slots ? '<div class="horizontal-cover-wrap">4:3 视频号动态</div><div class="vertical-cover-wrap">3:4 个人主页卡片</div>' : ''}
      <button id="edit">${bili ? '添加封面' : '编辑封面'}</button>
      <div class="${dialog}" id="editor" hidden>
        <h3>编辑封面</h3>
        ${douyin ? '<div class="semi-upload">AI参考图<input type="file" id="wrong" accept="image/*"></div>' : ''}
        ${bili ? '<span id="choose">上传封面</span>' :
          '<div class="single-cover-uploader-wrap semi-upload"><span class="semi-upload-drag-area-main-text">点击上传</span><input id="image" type="file" accept="image/*"></div>'}
        <button id="finish" disabled>${channels ? '确认' : '完成'}</button>
      </div>
      <div class="weui-desktop-dialog" id="crop" hidden>裁剪封面图<button id="apply">确定</button></div>
      <button id="publish" class="submit-add">立即投稿</button>
      <button>发布</button><button>发表</button>
      ${bili ? '<div class="submit-draft" id="draft">存草稿</div>' : '<div class="draft-wrap"><button id="draft"> ' + save + ' </button></div>'}
      <div role="status" id="message"></div>
    </section>`;
  return `<main></main><script>
    const root = document.querySelector('main').attachShadow({mode:'open'});
    root.innerHTML = ${JSON.stringify(html)};
    const q = id => root.querySelector('#'+id);
    window.actions = [];
    root.addEventListener('click', evt => {
      if (evt.target.matches('button, .submit-draft')) actions.push(evt.target.innerText);
    });
    q('video').onchange = () => {
      root.querySelector('section').hidden = false;
      setTimeout(() => q('progress').textContent = '${douyin ? '重新上传' : '上传完成'}', 200);
    };
    let slot = root.querySelector('.cover-img');
    if (${revert}) q('title').oninput = () => slot.style.backgroundImage = 'none';
    for (const tile of root.querySelectorAll('[class$="cover-wrap"]')) {
      tile.onclick = () => { slot = tile; q('edit').click(); };
    }
    q('edit').onclick = () => q('editor').hidden = false;
    const image = q('image') || document.createElement('input');
    image.type = 'file';
    image.accept = 'image/png';
    if (q('choose')) q('choose').onclick = () => image.click();
    image.onchange = () => {
      window.selected = image.files[0].name;
      if (${channels}) q('crop').hidden = false;
      else q('finish').disabled = false;
    };
    q('apply').onclick = () => { q('crop').hidden = true; q('finish').disabled = false; };
    q('finish').onclick = () => {
      q('editor').hidden = true;
      slot.style.backgroundImage = 'url(' + URL.createObjectURL(image.files[0]) + ')';
      if (${bili}) {
        const sync = document.createElement('div');
        sync.className = 'videoup-confirm-modal';
        sync.innerHTML = '个人空间封面未修改<button>确认同步</button>';
        sync.querySelector('button').onclick = () => sync.remove();
        root.append(sync);
      }
    };
    q('draft').onclick = () => {
      window.result = { video:q('video').files[0].name, cover:selected, title:q('title').value, caption:q('caption').innerText };
      if (${douyin}) {
        history.pushState({}, '', '/creator-micro/content/upload');
        q('message').textContent = '继续编辑';
      } else q('message').textContent = '${channels ? '已保存' : '草稿保存成功'}';
    };
    if (${douyin}) q('video').addEventListener('change', () => history.pushState({}, '', '/creator-micro/content/post/video'));
  </script>`;
}

for (const key of Object.keys(platforms)) {
  test(key + ' uploads both requested files and saves only a draft', { timeout: 25000 }, async t => {
    const { job } = await fixture(t);
    const page = await offlinePage(t, url => {
      if (key === 'bilibili' && url.pathname !== '/form') return '<iframe src="/form"></iframe>';
      return editor(key);
    });
    let attempts = 0;
    const evidence = await stageInPage(page, key, job, () => attempts++, { timeout: 4000, report() {} });
    assert.ok(evidence);
    assert.equal(attempts, 1);
    const frame = page.frames().at(-1);
    const { result, actions } = await frame.evaluate(() => ({ result, actions }));
    assert.deepEqual(result, {
      video: basename(job.video), cover: basename(job.cover), title: job.title,
      caption: key === 'channels' ? job.title + '\n' + job.description : job.description,
    });
    assert.ok(platforms[key].draft.test(actions.at(-1)));
    assert.ok(!actions.some(action => /发布|发表|投稿/.test(action)));
  });
}

test('rejects stale confirmations, ambiguous controls, disabled buttons and publish lookalikes', async t => {
  const page = await offlinePage(t, () => '<main></main>');
  const platform = platforms.channels;
  await page.goto(platform.url);
  const save = () => saveDraft(page.mainFrame(), platform, () => {}, 100);
  for (const html of [
    '<button>发布并保存草稿</button>',
    '<div role="dialog">是否发布作品？<button>保存草稿</button></div>',
    '<button disabled>保存草稿</button>',
    '<button aria-label="发表">保存草稿</button>',
    '<button>保存草稿</button><button>存草稿</button>',
    '<button>保存草稿</button><div>已保存</div>',
    '<button>保存草稿</button><div>上传失败</div>',
  ]) {
    await page.setContent(html);
    await page.evaluate(() => { window.clicked = false; document.onclick = () => window.clicked = true; });
    await assert.rejects(save);
    assert.equal(await page.evaluate(() => window.clicked), false);
  }
});

test('a click, generic navigation, and draft text in the caption do not count as success', async t => {
  const page = await offlinePage(t, () => `<button onclick="history.pushState({}, '', '/platform/post/list')">保存草稿</button>
    <div contenteditable="true">草稿保存成功</div>`);
  await page.goto(platforms.channels.url);
  let attempts = 0;
  await assert.rejects(saveDraft(page.mainFrame(), platforms.channels, () => attempts++, 300), /未看到/);
  assert.equal(attempts, 1);
});

test('an existing draft blocks upload before selecting any files', async t => {
  const page = await offlinePage(t, () => '<input type=file accept="video/*"><button>继续编辑</button>');
  const { job } = await fixture(t);
  await assert.rejects(stageInPage(page, 'douyin', job, assert.fail, {}), /避免覆盖/);
  assert.equal(await page.locator('input').evaluate(el => el.files.length), 0);
});

test('a non-creator origin cannot receive draft clicks', async t => {
  const page = await offlinePage(t, () => '<button onclick="window.clicked=true">存草稿</button>');
  await page.goto('https://member.bilibili.com.example.org/platform/upload/video/frame');
  await assert.rejects(saveDraft(page.mainFrame(), platforms.bilibili, assert.fail, 300), /页面已跳转/);
  assert.equal(await page.evaluate(() => window.clicked), undefined);
});

test('Channels login follows the dashboard entry without touching editor actions', async t => {
  const page = await offlinePage(t, () => `
    <button class="weui-desktop-btn" onclick="go()">发表视频</button>
    <script>
      history.pushState({}, '', '/platform');
      function go() {
        history.pushState({}, '', '/platform/post/create');
        document.body.innerHTML = '<input type=file accept="video/*"><button onclick="window.saved=true">保存草稿</button>';
      }
    </script>`);
  await stageInPage(page, 'channels', null, assert.fail, {});
  assert.equal(page.url(), platforms.channels.url);
  assert.equal(await page.evaluate(() => window.saved), undefined);
});

test('Channels applies one cover to both feed and profile slots', async t => {
  const { job } = await fixture(t);
  const page = await offlinePage(t, () => editor('channels', { slots: true }));
  const evidence = await stageInPage(page, 'channels', job, () => {}, { timeout: 4000, report() {} });
  assert.equal(evidence, '已保存');
  const actions = await page.evaluate(() => window.actions);
  assert.equal(actions.filter(a => a === '确认').length, 2);
});

test('a cover reverting during metadata editing stops the draft', async t => {
  const { job } = await fixture(t);
  const page = await offlinePage(t, () => editor('douyin', { revert: true }));
  await assert.rejects(stageInPage(page, 'douyin', job, assert.fail, { timeout: 4000, report() {} }), /预览已消失/);
  assert.equal(await page.evaluate(() => window.result), undefined);
});
