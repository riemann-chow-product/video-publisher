# video-publisher

[English](./README.md) · **简体中文**

把同名的视频和封面放进一个目录，自动上传到视频号、抖音和 B 站的网页创作者后台，填好文案并保存草稿。也可以从视频生成脚本直接调用。**没有发布、投稿或定时发布命令。**

第一版使用 Playwright 操作创作者网页。已用离线模拟页面测试过三个流程，尚未用真实账号完成端到端保存。平台改版、账号权限、验证码和已有草稿都可能让流程停下。请在同一浏览器配置下的网页后台核对草稿，手机端不一定同步。

## 快速开始

需要 Node.js 22+ 和桌面版 Google Chrome。首次使用请在有图形界面的电脑上运行。

```bash
git clone https://github.com/riemann-chow-product/video-publisher.git
cd video-publisher
npm ci
node bin/cli.js login
mkdir -p inbox
node bin/cli.js watch ./inbox
```

1. 执行 `login` 后依次在三个窗口中扫码，确认登录的是要运营的账号。程序看到上传入口后自动关闭窗口并进入下一站。每站最多等待 5 分钟。首次扫码和后续安全验证需要本人完成。
2. 保持 `watch` 运行。把 `海边日落.mp4` 和 `海边日落.jpg` 放入 `inbox/`。程序每 2 秒扫描一次，文件配齐且连续 10 秒无变化后开始处理。按 Ctrl+C 退出。监听也会处理启动时目录中已有的文件，请使用专用目录。
3. 另开终端运行 `node bin/cli.js status` 查看记录。建议首次先用一个平台、一条素材核对封面和文案。

只用部分平台时，登录和监听都加上相同的 `--platform`，例如 `--platform channels,bilibili`。没有 Chrome 时可以运行 `npx playwright install chromium`，给登录和上传命令加 `--browser chromium`。不同浏览器对视频编码的支持有差异。

## 接入生成流程

已有脚本时，等视频和封面都写完，直接调用一次。两个文件可以使用不同的名字。

```bash
node bin/cli.js draft ./out/final.mp4 --cover ./out/cover.png \
  --title "海边的一段时光" --description "傍晚六点，等到了这片晚霞。" \
  --platform channels,douyin,bilibili
```

没有脚本时使用目录监听。只扫描指定目录的第一层，忽略隐藏文件、符号链接和子目录。支持 MP4、MOV 视频和 JPG、JPEG、PNG 封面。同一文件名下出现多个视频或多张封面时跳过并提示。请为每条视频用一个新名字，避免新视频配上上一条的封面。

默认标题取视频文件名（不含扩展名），简介留空。监听模式下可先写同名的 `海边日落.json`，然后再放入视频和封面。单次导入时可用 `--metadata ./海边日落.json` 代替文案参数。

```json
{
  "title": "海边的一段时光",
  "description": "傍晚六点，等到了这片晚霞。"
}
```

长时间渲染或网络拷贝时，建议先生成 `.part` 文件，关闭文件后再改为最终名称。可用 `watch ./inbox --stable 30` 延长稳定期。程序检查容器结构和图片首尾标识，不做转码或完整解码。视频上传等待时间默认每站 900 秒，可用 `--timeout 1800` 调整。

### 先做本地检查

```bash
node bin/cli.js draft ./out/final.mp4 --cover ./out/cover.png --dry-run
node bin/cli.js watch ./inbox --dry-run
```

`--dry-run` 只校验文件、配对和文案，不打开浏览器、不上传、不写保存记录。去掉此选项后才会真正上传。一次性命令有任一平台失败或待核实就返回非零退出码，其余平台仍然独立执行。

## 三个平台的处理方式

| 平台 | 标识 | 文案和封面 | 保存和确认 |
| --- | --- | --- | --- |
| [视频号助手](https://channels.weixin.qq.com/platform/post/create) | `channels` | 标题和简介分行写入描述。遇到适合短标题的 6 至 16 字标题也填短标题。分开的动态封面、主页卡片使用同一张原图。 | 点“保存草稿”，等待“已保存”等新提示。 |
| [抖音创作者中心](https://creator.douyin.com/creator-micro/content/upload) | `douyin` | 标题最多 30 字。选择封面上传区，避开 AI 参考图。 | 点“暂存离开”等草稿按钮，检查保存提示或返回上传页后新出现的“继续编辑”。 |
| [B 站创作中心](https://member.bilibili.com/platform/upload/video/frame) | `bilibili` | 标题最多 80 字。使用封面编辑器的默认裁剪，出现个人空间封面同步提示时使用同一张图。 | 点“存草稿”，检查保存提示或草稿管理页。 |

工具检查表单是否出现新的封面预览，并在保存前回读文案。保存记录反映网页给出的结果，不能证明平台永久保留草稿。平台可能裁剪封面，建议把关键信息放在图片中心。分区、标签、原创声明、AI 标注等请在最终发布前人工复核。

## 记录和重试

登录状态及记录保存在本机 `~/.video-publisher/<profile>/`。浏览器配置包含登录信息，请勿上传、共享或提交。每个平台使用独立的浏览器目录。换账号时使用新的 `--profile`（如 `--profile studio2`），在 login、watch、draft、status 中保持一致。默认使用 `default`。

同一配置下按视频内容、封面内容、标题、简介和平台去重。更换内容或文案会创建新任务，不会修改已存草稿。相同任务即使重启也会跳过已处理的平台。

| 记录 | 处理建议 |
| --- | --- |
| 已存草稿 | 去相应创作者后台查看。同一任务即使加 `--retry` 也会跳过成功的平台。 |
| 失败 | 检查文件、登录状态及页面提示。需要重新扫码时先执行 `login --platform 平台标识`。 |
| 待核实 | 程序中断或点击后没有可靠回执。先查看实际草稿箱，确认没有保存再重试。 |

```bash
node bin/cli.js status
# 仅重试抖音。若初次使用了文案 JSON 或参数，重试时也要提供同样的文案。
node bin/cli.js draft ./inbox/海边日落.mp4 --cover ./inbox/海边日落.jpg \
  --metadata ./inbox/海边日落.json --platform douyin --retry
```

- 监听模式不会自动重试失败或待核实的任务。已有“继续编辑”提示时请先在后台处理旧草稿，程序不会放弃或覆盖它。
- 不要并发使用同一账号配置。异常退出留下任务锁时，先确认锁中记录的进程已结束，再移走提示路径中的 `.lock` 文件，保留对应 JSON 记录。
- 只有本地文件检查通过才会开始上传。即使保存失败，平台也可能保留上传的素材或自动暂存，请在后台确认。

## 开发与测试

```bash
npm ci
npx playwright install chromium
npm test
```

浏览器测试在本地模拟三个创作者页面，拦截网页请求，不需要账号。覆盖文件选择、内嵌页面、Shadow DOM、封面裁剪、草稿回执，以及误触发布、文案或封面丢失、重复执行等保护逻辑。平台入口和控件配置在 `src/platforms.js`，保存流程在 `src/editor.js`，封面逻辑在 `src/covers.js`。

[MIT License](./LICENSE)
