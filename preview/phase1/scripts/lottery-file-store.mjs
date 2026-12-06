import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

async function readText(file) {
  try { return await readFile(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function writeText(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = file + '.' + process.pid + '.tmp';
  await writeFile(temporary, text);
  await rename(temporary, file);
}

const readJson = async (file, read = readText) => JSON.parse(await read(file) ?? 'null');
export const diskFiles = { readText, readJson, writeText };

// 下游的 NFL 與 NHL 讀取本輪預計寫出的 raw，與正式匯入使用相同內容。
export function planLotteryFiles(dryRun) {
  const pending = new Map();
  const read = async file => pending.get(file) ?? await readText(file);
  return {
    readText: read,
    readJson: file => readJson(file, read),
    async writeText(file, text) { pending.set(file, text); },
    async flush() {
      if (!dryRun) for (const [file, text] of pending) await writeText(file, text);
      return [...pending.keys()];
    }
  };
}

export function freshness(incoming, previous) {
  if (previous === undefined) return 'new';
  const before = Date.parse(previous), after = Date.parse(incoming);
  if (!Number.isFinite(before) || !Number.isFinite(after)) return 'unknown';
  if (after > before) return 'newer';
  return after === before ? 'same' : 'older';
}
