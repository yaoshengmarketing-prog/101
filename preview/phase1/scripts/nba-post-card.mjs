import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { crc32 } from 'node:zlib';
import { footballSeason } from './football-pregame.mjs';
import { day, shift } from './sports.mjs';
import { buildCard, checkScoreboards, reconcileGames, targetGames } from './nba-post-card-data.mjs';
import { cardHtml, height, renderPng, width } from './nba-post-card-html.mjs';

const dataDir = fileURLToPath(new URL('../data/', import.meta.url));
const cardDir = fileURLToPath(new URL('../card/', import.meta.url));
const metaFile = 'nba-post-latest.json';
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const imagePattern = /^nba-post-(latest|\d{4}-\d{2}-\d{2})(?:-\d+)?\.png$/;
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const digestKey = 'nba-post-content\0';

async function optional(read) {
  try { return await read(); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}
const json = async file => JSON.parse(await readFile(file, 'utf8'));

export function verifyPng(png, name) {
  if (png.length < 45 || !png.subarray(0, 8).equals(signature) || png.readUInt32BE(8) !== 13 ||
      png.toString('ascii', 12, 16) !== 'IHDR' || png.readUInt32BE(16) !== width ||
      png.readUInt32BE(20) !== height || png.subarray(-8, -4).toString('ascii') !== 'IEND') {
    throw new Error(`${name} 必須是完整的 ${width}×${height} PNG。`);
  }
}

function stampPng(png, digest) {
  // Store the content key in both copies so a historical rerun can skip rendering.
  const data = Buffer.from(digestKey + digest);
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length);
  chunk.write('tEXt', 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

async function matches(file, digests) {
  const png = await optional(() => readFile(file));
  if (!png) return false;
  try { verifyPng(png, file); }
  catch { return false; }
  return png.toString('ascii', 37, 41) === 'tEXt' &&
    digests.some(digest => png.toString('ascii', 41, 41 + digestKey.length + digest.length) === digestKey + digest);
}

const filenames = (date, count) => Array.from({ length: count }, (_, index) =>
  `nba-post-${date}${index ? '-' + (index + 1) : ''}.png`);

export async function saveCard(card, out, { now = new Date(), render = renderPng } = {}) {
  const prior = await optional(() => json(join(out, metaFile)));
  const cutoff = shift(day(now), -29);
  const makeLatest = !prior || prior.date <= card.date;
  const latest = makeLatest ? filenames('latest', card.pages.length) : [];
  const dated = card.date >= cutoff ? filenames(card.date, card.pages.length) : [];
  const files = [...latest, ...dated];
  if (!files.length) return false;
  // A newer latest batch can leave a complete card only in the dated archive.
  if (card.fallback && (prior?.date === card.date ||
      (dated.length && await optional(() => stat(join(out, dated[0])))))) return false;

  const digestOf = (value, version = '') => createHash('sha256').update(version).update(JSON.stringify(value)).digest('hex');
  const digest = digestOf(card, 'card-context-v2\0');
  // Preserve images stamped by the old renderer when only the new context differs.
  // New stamps are versioned, so a later flag or score correction still renders.
  const legacyPages = card.pages.map(page => page.map(({ labels, neutral, ...row }) => row));
  const compatibleDigests = [digest, digestOf({ ...card, pages: legacyPages })];
  if ((!makeLatest || prior?.date === card.date) &&
      (await Promise.all(files.map(file => matches(join(out, file), compatibleDigests)))).every(Boolean)) return false;

  await mkdir(out, { recursive: true });
  const work = await mkdtemp(join(out, '.nba-post-'));
  try {
    for (const [index] of card.pages.entries()) {
      const png = await render(cardHtml(card, index), work, index);
      verifyPng(png, (latest.length ? latest : dated)[index]);
      const image = stampPng(png, digest);
      for (const name of [latest[index], dated[index]].filter(Boolean)) {
        await writeFile(join(work, name), image);
      }
    }
    if (makeLatest) {
      const meta = { date: card.date, games: card.games, generatedAt: now.toISOString(), fallback: card.fallback, files };
      await writeFile(join(work, metaFile), JSON.stringify(meta) + '\n');
      files.push(metaFile);
    }
    // All pages passed verification before any published file is replaced.
    for (const name of files) await rename(join(work, name), join(out, name));
    const retired = (await readdir(out)).filter(name => {
      const batch = imagePattern.exec(name)?.[1];
      return batch && !files.includes(name) && (batch === card.date ||
        (batch === 'latest' ? makeLatest : batch < cutoff));
    });
    await Promise.all(retired.map(name => rm(join(out, name))));
    return true;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

export async function generateCard({
  date, data = dataDir, out = cardDir, now, fallback = false, fetcher = fetch, warn = console.warn, render,
} = {}) {
  date ??= day(now ?? new Date());
  if (!datePattern.test(date) || !Number.isFinite(Date.parse(date)) || shift(date, 0) !== date) {
    throw new Error('日期必須為有效的 YYYY-MM-DD。');
  }
  const today = await json(join(data, 'today.json'));
  const archived = today.date > date ? await optional(() => json(join(data, 'daily', date + '.json'))) : null;
  const games = targetGames(today, date, archived);
  if (!games.length) return '當日沒有本地 NBA 賽事，保留前一張圖卡。';

  const boards = await checkScoreboards(date, fetcher, warn);
  let checked;
  try { checked = reconcileGames(games, boards, date); }
  catch (error) { warn(error.message); return '保留前一張圖卡。'; }
  const history = await optional(() => json(join(data, 'odds-history', `nba-${footballSeason(date + 'T00:00:00+08:00')}.json`)));
  const card = buildCard(checked, history?.games ?? [], date, { fallback });
  if (!card) return '當日賽事全數延賽／取消或仍有場次尚未完賽，保留前一張圖卡。';
  return await saveCard(card, out, { now, render }) ? `已產出 ${date} 的 NBA 圖卡（${card.games} 場）。` :
    '現有圖卡無需更新。';
}

async function main() {
  const { values } = parseArgs({ options: {
    date: { type: 'string' }, out: { type: 'string', default: cardDir },
    fallback: { type: 'boolean' }, verify: { type: 'boolean' },
  } });
  const out = resolve(values.out);
  if (values.verify) {
    const images = (await readdir(out)).filter(name => imagePattern.test(name));
    for (const file of images) verifyPng(await readFile(join(out, file)), file);
    console.log(`已驗證 ${images.length} 張 ${width}×${height} PNG。`);
    return;
  }
  console.log(await generateCard({ ...values, out }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
