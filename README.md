# video-publisher

**English** · [简体中文](./README.zh-CN.md)

Save a video and its cover as drafts on **WeChat Channels, Douyin, and Bilibili**. Drop matching files into a watched folder or call the CLI from your video generation script. The tool uploads the files, fills in the title and description, and saves a draft on each selected platform. **It never publishes or schedules a post.**

This first release uses Playwright to operate each platform’s web editor. All three workflows have been tested with simulated pages. End-to-end saves with real accounts are still unverified. Site changes, account permissions, verification prompts, or existing drafts can interrupt a run. Check drafts in the web editor using the same browser profile. They may not sync to the mobile app.

## Quick start

Use Node.js 22 or later and Google Chrome on a computer with a graphical desktop.

```bash
git clone https://github.com/riemann-chow-product/video-publisher.git
cd video-publisher
npm ci
node bin/cli.js login
mkdir -p inbox
node bin/cli.js watch ./inbox
```

1. Scan the QR code in each browser window and check that you have selected the right account. The CLI waits up to five minutes per platform and closes each window when the upload page is ready. Complete any additional verification yourself.
2. Leave `watch` running and drop `sunset.mp4` and `sunset.jpg` into `inbox/`. The watcher scans every two seconds and starts processing once both files have been stable for ten seconds. **It also processes pairs already in the folder at startup**, so use a dedicated folder. Press Ctrl+C to stop.
3. In a second terminal, run `node bin/cli.js status` to check the results. For your first run, try one video on one platform and check the cover and text in the editor.

To select a subset of platforms, pass the same `--platform` value to both `login` and `watch`, for example `--platform channels,bilibili`. To use Chromium, run `npx playwright install chromium` and add `--browser chromium` to the login and upload commands. Video codec support varies by browser.

## Connect your video workflow

### Run once from a script

Call `draft` after your generator finishes writing both files. The filenames can differ.

```bash
node bin/cli.js draft ./out/final.mp4 --cover ./out/cover.png \
  --title "An evening by the sea" --description "The sky turned pink just after six." \
  --platform channels,douyin,bilibili
```

### Watch a folder

The watcher pairs MP4 or MOV videos with JPG, JPEG, or PNG covers by filename stem. It scans only the top level of the folder and ignores hidden files, symlinks, and subdirectories. If a stem has multiple videos or covers, the watcher warns you and skips the pair. Use a new stem for each video to avoid pairing it with an older cover.

By default, the title is the video filename without the extension and the description is empty. To supply your own text, write a matching `sunset.json` before adding the video and cover. For a one-time upload, use `--metadata ./sunset.json` in place of the title and description flags.

```json
{
  "title": "An evening by the sea",
  "description": "The sky turned pink just after six."
}
```

For slow renders or network copies, write to temporary files ending in `.part`, then rename them after closing them. Use `watch ./inbox --stable 30` to increase the stability window to 30 seconds. The CLI checks the video container structure and image signatures without decoding or transcoding the files. The default video upload timeout is 900 seconds per platform. Set `--timeout 1800` to allow 30 minutes.

### Check files locally

```bash
node bin/cli.js draft ./out/final.mp4 --cover ./out/cover.png --dry-run
node bin/cli.js watch ./inbox --dry-run
```

With `--dry-run`, the CLI checks files, pairing, and metadata locally. It leaves the browser closed, uploads nothing, and writes no draft records. Remove the flag to upload. A one-time run returns a nonzero exit code if any platform fails or has an unconfirmed result. Other platforms still run independently.

## Platform behavior

| Platform | CLI name | Text and cover | Save confirmation |
| --- | --- | --- | --- |
| [WeChat Channels](https://channels.weixin.qq.com/platform/post/create) | `channels` | Writes the title and description on separate lines. Also fills the optional short title for eligible titles of 6–16 characters. Uses the same image for separate feed and profile covers. | Clicks “保存草稿” and waits for a new message such as “已保存”. |
| [Douyin](https://creator.douyin.com/creator-micro/content/upload) | `douyin` | Accepts titles up to 30 characters. Uses the cover uploader and avoids the AI reference image field. | Clicks a draft control such as “暂存离开” and checks for a save message or a new “继续编辑” prompt after returning to the upload page. |
| [Bilibili](https://member.bilibili.com/platform/upload/video/frame) | `bilibili` | Accepts titles up to 80 characters. Uses the default crop and syncs the image to the profile cover if prompted. | Clicks “存草稿” and checks for a save message or a redirect to draft management. |

Before saving, the CLI checks for a new cover preview and reads back the text. A local record reflects the site’s response at that moment. It cannot guarantee how long the platform will retain a draft. Keep important details near the center of your cover to allow for cropping. Before publishing manually, review categories, tags, originality declarations, and AI disclosures.

## Records and retries

The CLI keeps browser profiles and records under `~/.video-publisher/<profile>/`, with a separate browser directory per platform. Browser profiles contain login data. Keep them private and out of version control. To switch accounts, choose a new name with `--profile` (for example, `--profile studio2`) and use it consistently with `login`, `watch`, `draft`, and `status`. The default profile is `default`.

Within a profile, the CLI identifies each task by the video and cover contents, title, description, and platform. Changing the files or text creates a new task and leaves the existing draft untouched. The CLI remembers previous attempts across restarts.

| CLI status | What to do |
| --- | --- |
| 已存草稿 (saved) | Check the platform’s web editor. Even with `--retry`, the CLI skips a successful task. |
| 失败 (failed) | Check the files, login state, and any prompts. Run `login --platform <name>` if you need to sign in again. |
| 待核实 (unconfirmed) | The run was interrupted or the site did not confirm the save. Check the draft list and retry only if the draft is missing. |

```bash
node bin/cli.js status
# Retry Douyin only. Provide the same metadata or text flags as in the original run.
node bin/cli.js draft ./inbox/sunset.mp4 --cover ./inbox/sunset.jpg \
  --metadata ./inbox/sunset.json --platform douyin --retry
```

- Watch mode never retries failed or unconfirmed tasks automatically. If you see “继续编辑” (continue editing), handle the previous draft in the web editor first. The CLI will neither discard nor overwrite it.
- Avoid concurrent runs with the same account profile. If a crash leaves a lock file, verify that the process ID recorded inside it is no longer running before moving the reported `.lock` file aside. Keep the corresponding JSON record.
- Uploads start only after local file checks pass. A platform may retain uploaded files or autosave a draft even when the run fails. Check the web editor before retrying.

## Development and testing

```bash
npm ci
npx playwright install chromium
npm test
```

Browser tests intercept web requests and simulate all three editors locally. No accounts are required. Tests cover file selection, embedded frames, Shadow DOM, cover cropping, and draft confirmations. They also check that the tool avoids publishing, stops if text or a cover disappears, and prevents duplicate uploads.

Platform URLs and controls live in `src/platforms.js`. See `src/editor.js` for the draft workflow and `src/covers.js` for cover handling.

[MIT License](./LICENSE)
