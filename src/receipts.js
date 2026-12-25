import { mkdir, readFile, readdir, rename, writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { assertUnchanged } from './media.js';

async function readResult(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
}

export async function history(directory) {
  const files = await readdir(directory).catch(err => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const records = await Promise.all(files.filter(f => f.endsWith('.json')).map(f => readResult(join(directory, f))));
  return records.sort((a, b) => b.time.localeCompare(a.time));
}

async function saveResult(path, result) {
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(result) + '\n', { mode: 0o600 });
  await rename(temporary, path);
}

// Keep the initial "unconfirmed" receipt if interrupted at any point. Only a
// deliberate retry after manual review can start the same upload again.
export async function stage(job, platform, { directory, retry, dryRun }, upload) {
  const path = join(directory, `${job.id}-${platform}.json`);
  const record = { platform, title: job.title, id: job.id, time: new Date().toISOString() };
  if (dryRun) return { ...record, status: 'preview' };

  await mkdir(directory, { recursive: true, mode: 0o700 });
  const lock = path + '.lock';
  try {
    await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 });
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
    throw new Error(`已有任务锁，确认进程结束后可移走该锁：${lock}`);
  }

  try {
    const old = await readResult(path);
    if (old && (old.status === 'saved' || !retry)) return { ...old, skipped: true };
    await assertUnchanged(job);
    record.status = 'unconfirmed';
    record.detail = '任务中断，保存结果未知';
    await saveResult(path, record);

    let saving = false;
    try {
      const evidence = await upload(() => { saving = true; });
      if (!saving || !evidence) throw new Error('缺少草稿保存凭据');
      record.status = 'saved';
      record.detail = evidence;
    } catch (err) {
      record.status = saving ? 'unconfirmed' : 'failed';
      record.detail = err.message.split('\n')[0].replace(/https?:\/\/\S+/g, '[URL]').slice(0, 240);
    }
    record.time = new Date().toISOString();
    await saveResult(path, record);
    return record;
  } finally {
    await unlink(lock);
  }
}
