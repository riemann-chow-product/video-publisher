export const platforms = {
  channels: {
    name: '视频号',
    url: 'https://channels.weixin.qq.com/platform/post/create',
    video: '.media-upload input[type=file], .upload-wrap input[type=file]',
    ready: /^(上传成功|上传完成|重新上传|更换视频)$/,
    title: 'input[placeholder*="短标题"]',
    description: '.input-editor[contenteditable], [contenteditable][data-placeholder*="描述"], textarea[placeholder*="描述"]',
    covers: '.cover-preview-wrap, .vertical-cover-wrap, .horizontal-cover-wrap, .cover-img, img[alt*="封面"]',
    dialog: '.weui-desktop-dialog, [role=dialog]',
    draft: /^\s*(保存草稿|存草稿)\s*$/,
  },
  douyin: {
    name: '抖音',
    url: 'https://creator.douyin.com/creator-micro/content/upload',
    video: 'input[type=file][class*="upload-btn-input"], input[type=file].upload-input',
    ready: /^(重新上传|更换视频|上传成功|上传完成|视频上传完成)$/,
    title: 'input[placeholder*="作品标题"], input[placeholder*="填写标题"]',
    description: '.zone-container[contenteditable], [contenteditable][data-placeholder*="简介"], textarea[placeholder*="描述"]',
    covers: '[class*="cover-" i], [class*="coverImg" i], img[alt*="封面"]',
    dialog: '.dy-creator-content-modal, .dy-creator-content-portal, .semi-modal-content, [role=dialog], [class*="coverModal" i]',
    draft: /^\s*(暂存离开|保存草稿|存草稿|保存到草稿箱)\s*$/,
  },
  bilibili: {
    name: 'B站',
    url: 'https://member.bilibili.com/platform/upload/video/frame',
    video: '.upload-area input[type=file], input[type=file][name="file"]',
    ready: /^(上传完成|上传成功|更换视频|视频上传完成)$/,
    title: 'input[placeholder*="稿件标题"], input[placeholder*="输入标题"]',
    description: '.ql-editor[contenteditable], .ProseMirror[contenteditable], textarea[placeholder*="简介"], [contenteditable][data-placeholder*="简介"]',
    covers: '.cover-img, .cover-preview, img[alt*="封面"]',
    dialog: '.bcc-dialog, [role=dialog]',
    draft: /^\s*(存草稿|保存草稿|存为草稿)\s*$/,
  },
};

export function fieldsFor(key, job) {
  const { title, description } = job;
  if (key === 'channels') {
    // The main editor is a caption. The separate short title is optional.
    return {
      title: /^[\p{L}\p{N} ]{6,16}$/u.test(title) ? title : '',
      description: [title, description].filter(Boolean).join('\n'),
    };
  }
  const limit = key === 'douyin' ? 30 : 80;
  if ([...title].length > limit) throw new Error(`${platforms[key].name}标题超过 ${limit} 字，请缩短标题`);
  return { title, description };
}
