import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { prepare } from '../src/media.js';

export async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'video-publisher-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const video = join(dir, '海边的一段时光.mp4');
  const cover = join(dir, '海边的一段时光.png');
  const metadata = join(dir, '海边的一段时光.json');
  // Minimal box structure for file selection tests. No codec or site needed.
  const boxes = ['ftyp', 'mdat', 'moov'].map(type => {
    const box = Buffer.alloc(16);
    box.writeUInt32BE(16);
    box.write(type, 4);
    return box;
  });
  await writeFile(video, Buffer.concat(boxes));
  await writeFile(cover, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvQ5AAAAABJRU5ErkJggg==', 'base64'));
  const job = await prepare({ video, cover, description: '海风和日落' });
  return { dir, video, cover, metadata, job };
}
