#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { homedir } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { prepare, scan } from '../src/media.js';
import { fieldsFor, platforms } from '../src/platforms.js';
import { history, stage } from '../src/receipts.js';
import { runBrowser } from '../src/editor.js';

const help = `video-publisher — 将视频和封面保存到创作者后台草稿箱

  video-publisher login [--platform channels,douyin,bilibili]
  video-publisher draft <视频> --cover <图片> [--title <标题>] [--description <简介>]
  video-publisher watch <目录> [--stable 10]
  video-publisher status

  --platform <列表>      逗号分隔，默认三个平台
  --profile <名称>       隔离账号和记录，默认 default
  --browser chrome|chromium  默认使用已安装的 Google Chrome
  --timeout <秒>         视频上传超时，默认 900
  --dry-run             draft / watch 只校验本地文件，不启动浏览器
  --metadata <文件>      draft 读取含 title 和 description 的 JSON
  --retry               draft 重试失败或待核实的平台，请先检查实际草稿箱

watch 会处理目录内已有和新增的同名视频与封面，可选同名 JSON。
首次使用请先 login，扫码后等程序自动关闭登录窗口。`;

const allowed = {
  login: ['platform', 'browser'],
  draft: ['platform', 'browser', 'timeout', 'dry-run', 'cover', 'title', 'description', 'metadata', 'retry'],
  watch: ['platform', 'browser', 'timeout', 'dry-run', 'stable'],
  status: [],
};

function seconds(value, fallback) {
  const number = Number(value ?? fallback);
  if (!Number.isSafeInteger(number) || number < 1 || number > 86400) throw new Error('时间需为 1 至 86400 的整数秒');
  return number * 1000;
}

function show(record) {
  const status = { preview: '本地校验通过', saved: '已存草稿', failed: '失败', unconfirmed: '待核实' };
  console.log(`${record.time} [${platforms[record.platform].name}] ${record.title} · ${status[record.status]}${record.skipped ? '（已跳过）' : ''} ${record.detail ?? ''}`);
}

async function main() {
  const { values, positionals: [command, ...args] } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' }, retry: { type: 'boolean' }, 'dry-run': { type: 'boolean' },
      ...Object.fromEntries(['platform', 'browser', 'timeout', 'stable', 'profile', 'cover', 'title', 'description', 'metadata']
        .map(name => [name, { type: 'string' }])),
    },
  });
  if (!command || values.help) return console.log(help);
  if (!Object.hasOwn(allowed, command) || args.length !== Number(['draft', 'watch'].includes(command))) {
    throw new Error('命令或参数错误，请使用 --help 查看用法');
  }
  for (const key of Object.keys(values)) {
    if (key !== 'profile' && !allowed[command].includes(key)) throw new Error(`${command} 不支持 --${key}`);
  }
  const profile = values.profile ?? 'default';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(profile)) throw new Error('profile 只能含英文、数字、下划线和短横线');
  const keys = [...new Set(values.platform?.split(',').map(s => s.trim()) ?? Object.keys(platforms))];
  if (keys.some(key => !Object.hasOwn(platforms, key))) throw new Error('平台可选 channels、douyin、bilibili');
  const home = join(homedir(), '.video-publisher', profile);
  const options = {
    home, directory: join(home, 'records'), browser: values.browser ?? 'chrome',
    retry: values.retry, dryRun: values['dry-run'], timeout: seconds(values.timeout, 900),
  };
  if (!['chrome', 'chromium'].includes(options.browser)) throw new Error('浏览器可选 chrome、chromium');

  if (command === 'status') {
    const records = await history(options.directory);
    if (!records.length) console.log('暂无记录');
    for (const record of records) show(record);
    return;
  }
  if (!options.dryRun) await mkdir(home, { recursive: true, mode: 0o700 });

  async function run(job) {
    for (const key of keys) {
      const report = msg => console.log(`[${platforms[key].name}] ${msg}`);
      try {
        if (!job) {
          report('请在浏览器中登录并确认账号');
          await runBrowser(key, options);
          report('已进入创作者后台');
          continue;
        }
        fieldsFor(key, job);
        const result = await stage(job, key, options, onSaving =>
          runBrowser(key, { ...options, report }, job, onSaving));
        show(result);
        if (['failed', 'unconfirmed'].includes(result.status)) process.exitCode = 1;
      } catch (err) {
        report(err.message.split('\n')[0]);
        process.exitCode = 1;
      }
    }
  }

  if (command === 'login') return run();
  if (command === 'draft') {
    if (!values.cover) throw new Error('请用 --cover 指定封面');
    if (values.metadata && (values.title !== undefined || values.description !== undefined)) {
      throw new Error('--metadata 不能与 --title 或 --description 混用');
    }
    return run(await prepare({ ...values, video: args[0] }));
  }

  const stable = seconds(values.stable, 10);
  const directory = resolve(args[0]);
  const seen = new Map();
  console.log(`${options.dryRun ? '本地校验' : '监听'} ${directory} → ${keys.join(', ')}，Ctrl+C 退出`);
  while (true) {
    const ready = await scan(directory, seen, Date.now(), stable, console.warn);
    for (const pair of ready) {
      try {
        await run(await prepare(pair));
      } catch (err) {
        console.error(`${pair.video} · ${err.message}`);
      }
    }
    await sleep(2000);
  }
}

main().catch(err => {
  console.error(err.message);
  process.exitCode = 1;
});
