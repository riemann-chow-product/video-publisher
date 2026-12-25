import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFile, readFile, symlink, truncate, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fixture } from './fixtures.js';
import { prepare, scan } from '../src/media.js';
import { history, stage } from '../src/receipts.js';
import { fieldsFor } from '../src/platforms.js';

test('CLI local preview validates the pair without starting a browser or writing receipts', async t => {
  const { dir, video, cover } = await fixture(t);
  const run = (...args) => promisify(execFile)(process.execPath, ['bin/cli.js', ...args], {
    env: { ...process.env, HOME: dir },
  });
  const { stdout } = await run('draft', video, '--cover', cover, '--dry-run');
  assert.equal(stdout.match(/本地校验通过/g).length, 3);
  assert.match((await run('status')).stdout, /暂无记录/);
  await assert.rejects(run('draft', video, '--cover', cover, '--publish'), /Unknown option/);
  await assert.rejects(run('watch', dir, '--platform', 'unknown'), /平台可选/);
  await assert.rejects(run('login', '--profile', '..'), /profile/);
});

test('rejects partial media, symlinks, unsafe metadata and invalid titles', async t => {
  const { dir, video, cover, metadata, job } = await fixture(t);
  const alias = join(dir, 'link.mp4');
  await symlink(video, alias);
  await assert.rejects(prepare({ video: alias, cover }), /符号链接/);
  await writeFile(metadata, '{"cover":"/elsewhere"}');
  await assert.rejects(prepare({ video, cover, metadata }), /JSON/);
  await assert.rejects(prepare({ video, cover, title: '  ' }), /标题/);
  assert.throws(() => fieldsFor('douyin', { ...job, title: '字'.repeat(31) }), /30/);
  assert.equal(fieldsFor('channels', { ...job, title: '晚霞' }).description, '晚霞\n海风和日落');
  await truncate(cover, 20);
  await assert.rejects(prepare({ video, cover }), /未写完/);
  await truncate(video, 40);
  await assert.rejects(prepare({ video, cover }), /未写完.*mp4/);
});

test('scan waits for stable files, rechecks metadata changes, and skips ambiguity', async t => {
  const { dir, cover, metadata, video } = await fixture(t);
  const seen = new Map();
  const warnings = [];
  const poll = now => scan(dir, seen, now, 10, msg => warnings.push(msg));
  assert.deepEqual(await poll(0), []);
  assert.deepEqual(await poll(9), []);
  await writeFile(metadata, JSON.stringify({ title: '新标题' }));
  assert.deepEqual(await poll(10), []);
  const [pair] = await poll(20);
  assert.equal((await prepare(pair)).title, '新标题');
  assert.deepEqual(await poll(30), []);
  await writeFile(metadata, '{}');
  await assert.rejects(prepare(pair), /素材已变化/);
  await copyFile(cover, cover.replace('.png', '.jpg'));
  await copyFile(video, join(dir, 'other.mp4'));
  assert.deepEqual(await poll(40), []);
  assert.deepEqual(await poll(60), []);
  assert.equal(warnings.length, 1);
});

test('per-platform receipts survive restarts, skip successes and require deliberate retries', async t => {
  const { dir, job, video, cover } = await fixture(t);
  const directory = join(dir, 'records');
  const upload = async saving => { saving(); return '已保存'; };
  const run = (platform, fn, retry = false) => stage(job, platform, { directory, retry }, fn);
  assert.equal((await run('channels', upload)).status, 'saved');
  const fail = () => { throw new Error('网络异常'); };
  assert.equal((await run('douyin', fail)).status, 'failed');
  assert.equal((await run('bilibili', saving => { saving(); fail(); })).status, 'unconfirmed');
  for (const key of ['channels', 'douyin', 'bilibili']) {
    assert.equal((await run(key, fail)).skipped, true);
  }
  assert.equal((await run('channels', fail, true)).skipped, true);
  assert.equal((await run('bilibili', upload, true)).status, 'saved');
  assert.equal((await history(directory)).length, 3);
  assert.equal(job.id, (await prepare({ video, cover, description: job.description })).id);
  await writeFile(video, await readFile(video));
  await assert.rejects(run('douyin', upload, true), /素材已变化/);
});

test('simultaneous runs cannot upload the same pair twice', async t => {
  const { dir, job } = await fixture(t);
  const options = { directory: join(dir, 'records') };
  const result = await stage(job, 'channels', options, async saving => {
    await assert.rejects(stage(job, 'channels', options, assert.fail), /任务锁/);
    saving();
    return '已保存';
  });
  assert.equal(result.status, 'saved');
});
