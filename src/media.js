import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, readFile, readdir } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';

const VIDEO = /\.(mp4|mov)$/i;
const IMAGE = /\.(png|jpe?g)$/i;

async function signature(files) {
  const stats = await Promise.all(files.map(async file => {
    const info = await lstat(file);
    if (!info.isFile()) throw new Error(`需要普通文件，不能使用目录或符号链接：${file}`);
    return [file, info.ino, info.size, info.mtimeMs, info.ctimeMs];
  }));
  return JSON.stringify(stats);
}

export async function assertUnchanged(job) {
  if (await signature(job.files) !== job.signature) throw new Error('处理期间素材已变化，请等待写入完成');
}

async function checkHeader(file, video) {
  const handle = await open(file);
  try {
    const { size } = await handle.stat();
    const head = Buffer.alloc(16);
    await handle.read(head, 0, 16, 0);
    if (video) {
      // Skip media payloads. A copy in progress can already have a valid ftyp.
      let offset = 0, movie = false, media = false;
      while (offset + 8 <= size) {
        await handle.read(head, 0, 16, offset);
        const type = head.toString('ascii', 4, 8);
        let length = head.readUInt32BE();
        if (length === 1) length = Number(head.readBigUInt64BE(8));
        if (length === 0) length = size - offset;
        if (length < 8 || length > size - offset) break;
        if (type === 'moov' && length > 8) movie = true;
        if (type === 'mdat' && length > 8) media = true;
        offset += length;
      }
      if (movie && media && offset === size) return;
    } else {
      const png = /\.png$/i.test(file);
      const tail = Buffer.alloc(png ? 8 : 2);
      if (size >= 24) {
        await handle.read(tail, 0, tail.length, size - tail.length);
        if (png && head.toString('hex', 0, 8) === '89504e470d0a1a0a' &&
            tail.toString('ascii', 0, 4) === 'IEND') return;
        if (!png && head.readUInt16BE() === 0xffd8 && tail.readUInt16BE() === 0xffd9) return;
      }
    }
    throw new Error(`文件格式不匹配或尚未写完：${file}`);
  } finally {
    await handle.close();
  }
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

export async function prepare({ video, cover, title, description, metadata, expected }) {
  video = resolve(video);
  cover = resolve(cover);
  if (!VIDEO.test(video) || !IMAGE.test(cover)) throw new Error('需要 MP4/MOV 视频和 PNG/JPG 封面');
  const files = metadata ? [video, cover, metadata] : [video, cover];
  const before = await signature(files);
  if (expected && expected !== before) throw new Error('素材已变化，请等待下一轮扫描');
  if (metadata) {
    if ((await lstat(metadata)).size > 65536) throw new Error('文案 JSON 文件过大');
    const data = JSON.parse(await readFile(metadata, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data) ||
        Object.keys(data).some(key => !['title', 'description'].includes(key))) {
      throw new Error('文案 JSON 只接受 title 和 description');
    }
    ({ title, description } = data);
  }
  title ??= basename(video, extname(video));
  description ??= '';
  if (typeof title !== 'string' || !title.trim() || /[\r\n\0]/.test(title) ||
      typeof description !== 'string' || description.includes('\0')) {
    throw new Error('需要非空单行标题和文本简介');
  }
  title = title.trim();
  description = description.replace(/\r\n?/g, '\n').trim();
  await checkHeader(video, true);
  await checkHeader(cover, false);
  const content = [await digest(video), await digest(cover), title, description];
  const id = createHash('sha256').update(JSON.stringify(content)).digest('hex');
  const job = { id, video, cover, title, description, files, signature: before };
  await assertUnchanged(job);
  return job;
}

// Only accept unambiguous same-stem files in this directory, never paths from JSON.
export async function scan(directory, seen, now, stableMs, warn) {
  const pairs = new Map();
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const name = entry.name;
    if (name.startsWith('.') || !entry.isFile()) continue;
    const kind = VIDEO.test(name) ? 'video' : IMAGE.test(name) ? 'cover' : /\.json$/i.test(name) ? 'metadata' : null;
    if (!kind) continue;
    const key = basename(name, extname(name));
    const pair = pairs.get(key) ?? {};
    if (pair[kind]) pair.ambiguous = true;
    pair[kind] = join(directory, name);
    pairs.set(key, pair);
  }

  const ready = [];
  for (const key of seen.keys()) if (!pairs.has(key)) seen.delete(key);
  for (const [key, pair] of pairs) {
    const previous = seen.get(key);
    if (pair.ambiguous) {
      if (!previous?.ambiguous) warn(`${key} 有多份同名素材，已跳过`);
      seen.set(key, pair);
      continue;
    }
    if (!pair.video || !pair.cover) {
      seen.delete(key);
      continue;
    }
    let expected;
    try {
      expected = await signature([pair.video, pair.cover, pair.metadata].filter(Boolean));
    } catch (err) {
      if (err.code !== 'ENOENT') warn(err.message);
      seen.delete(key);
      continue;
    }
    if (previous?.expected !== expected) {
      seen.set(key, { expected, since: now });
    } else if (!previous.handled && now - previous.since >= stableMs) {
      previous.handled = true;
      ready.push({ ...pair, expected });
    }
  }
  return ready;
}
