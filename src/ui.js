import { setTimeout as sleep } from 'node:timers/promises';

export async function waitFor(check, reason, timeout = 15000) {
  const until = Date.now() + timeout;
  do {
    const value = await check();
    if (value) return value;
    await sleep(250);
  } while (Date.now() < until);
  throw new Error(reason);
}

export function visible(scope, selector) {
  return scope.locator(selector).filter({ visible: true });
}

export function label(scope, pattern) {
  return scope.getByText(pattern).filter({ visible: true }).first();
}

export function trusted(frame, platform) {
  const origin = new URL(platform.url).origin;
  const page = frame.page();
  // During iframe attachment Playwright can briefly return an empty URL.
  if (frame.isDetached() || !URL.canParse(page.url()) || new URL(page.url()).origin !== origin) return false;
  if (['about:blank', 'about:srcdoc'].includes(frame.url())) {
    return !!frame.parentFrame() && trusted(frame.parentFrame(), platform);
  }
  return URL.canParse(frame.url()) && new URL(frame.url()).origin === origin;
}

export async function enabled(target) {
  return await target.isVisible() && await target.isEnabled() &&
    !/disabled/i.test(await target.getAttribute('class') ?? '');
}

// UI labels are allow-listed at the call site. Check the containing button too:
// a child span reading "保存草稿" inside a publish/submit control isn't safe.
export async function click(target, allowed) {
  const element = await target.elementHandle({ timeout: 5000 });
  const info = await element.evaluate(node => {
    const dialog = node.closest('[role=dialog], .weui-desktop-dialog, .semi-modal-content, .bcc-dialog');
    const button = node.closest('button, a, [role=button], .submit-add, .submit-draft') ?? node;
    return {
      label: node.innerText.trim(),
      control: button.innerText.trim(),
      aria: button.getAttribute('aria-label') || '',
      publishing: /(?:确认|确定|是否|立即|继续|直接|定时)(?:要)?(?:发布|发表|投稿)/.test(dialog?.innerText ?? ''),
      dangerous: !!node.closest('.submit-add, [aria-disabled=true], [disabled], [class*="disabled" i]'),
    };
  });
  if (!allowed.test(info.label) || info.dangerous || info.publishing ||
      /发布|发表|投稿|提交|放弃|删除/.test(info.control + info.aria)) {
    throw new Error('控件不符合预期，已停止操作');
  }
  await element.click({ timeout: 5000 });
}

// Bind the actual input before checking its owner, so a navigation cannot
// retarget a waiting locator to an input on another site.
export async function attachFile(frame, platform, target, file, pickerLabel) {
  let input;
  if (pickerLabel) {
    const [chooser] = await Promise.all([
      frame.page().waitForEvent('filechooser', { timeout: 5000 }),
      click(target, pickerLabel),
    ]);
    input = chooser.element();
  } else {
    input = await target.elementHandle({ timeout: 5000 });
  }
  if (await input.ownerFrame() !== frame || !trusted(frame, platform)) {
    throw new Error('文件选择框不在目标创作者页面');
  }
  await input.setInputFiles(file);
}

export async function checkErrors(frame) {
  const error = label(frame, /^(?:视频|封面|图片|草稿)?(?:上传失败|解析失败|上传出错|上传异常|转码失败|保存失败|保存草稿失败|暂存失败|格式不支持|文件过大|草稿箱已满|登录已过期|请先登录|请完成安全验证)[！!，,。:：\s]?.{0,60}$/);
  if (await error.isVisible()) throw new Error((await error.innerText()).slice(0, 80));
}

export function busy(frame) {
  return label(frame, /^(?:(?:视频|图片|封面)?(?:正在上传|上传中|处理中|转码中|检测中|加载中|裁剪中)|正在处理)(?:[.。…\s\d%]*)$/).isVisible();
}
