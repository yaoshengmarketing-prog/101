import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import catalog from '../data/team-names.json' with { type: 'json' };
import fixture from './fixtures/nba-post-card.json' with { type: 'json' };
import { buildCard, checkScoreboards, reconcileGames, targetGames } from './nba-post-card-data.mjs';
import { browserAvailable, cardHtml, renderPng } from './nba-post-card-html.mjs';
import { generateCard, saveCard, verifyPng } from './nba-post-card.mjs';

const { date, game, history, scoreboard } = fixture;
const now = new Date('2026-12-03T07:45:00Z');
const result = (spread, total) => buildCard([{
  ...game, odds: { ...game.odds, international: { source: 'pinnacle', spread, total } },
}], [], date).pages[0][0];
const many = count => Array.from({ length: count }, (_, index) => ({ ...game, id: String(index) }));
const snapshot = games => ({ leagues: [{ id: 'nba', games }] });
const response = json => Response.json(json);
const boardFetch = url => response(url.endsWith('20261202') ? scoreboard : { events: [] });
const unavailable = new Map([['2026-12-02', null], [date, null]]);

async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), 'nba-post-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function pngFixture(width = 1080, height = 1350) {
  const chunk = (type, data = Buffer.alloc(0)) => {
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    const payload = Buffer.concat([Buffer.from(type), data]);
    length.writeUInt32BE(data.length);
    checksum.writeUInt32BE(crc32(payload));
    return Buffer.concat([length, payload, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.alloc((width + 1) * height))), chunk('IEND')]);
}

test('selects and orders NBA games by Taipei start date, including archived days', () => {
  const yesterday = { ...game, id: '99', start: '2026-12-02T15:59:00Z' };
  const midnight = { ...game, id: '101', start: '2026-12-02T16:00:00Z' };
  const late = { ...game, id: '102', start: '2026-12-03T15:59:00Z' };
  const tomorrow = { ...game, id: '103', start: '2026-12-03T16:00:00Z' };
  const oldGame = { ...game, status: 'live' };
  assert.deepEqual(targetGames(snapshot([late, tomorrow, game]), date, snapshot([yesterday, midnight, oldGame])),
    [midnight, game, late]);
  assert.deepEqual(targetGames({ leagues: [{ id: 'eng.1', games: [game] }] }, date), []);
});

test('grades signed home spreads, integer pushes, half-points and half wins/losses', () => {
  assert.equal(result(-3.5, 221).cover, '灰狼過盤');
  assert.equal(result(4, 221).cover, '快艇過盤');
  assert.equal(result(2, 221).cover, '走盤');
  assert.equal(result(2.5, 221).cover, '快艇過盤');
  assert.equal(result(1.5, 221).cover, '灰狼過盤');
  assert.equal(result(2.25, 221).cover, '快艇過盤');
  assert.equal(result(1.75, 221).cover, '灰狼過盤');
  assert.equal(result(0, 221).cover, '灰狼過盤');
});

test('grades over, under and push with independent missing markets', () => {
  assert.equal(result(4, 245.5).size, '開大');
  assert.equal(result(4, 246.5).size, '開小');
  assert.equal(result(4, 246).size, '走盤');
  assert.equal(result(4, undefined).size, '無盤');
  assert.equal(result(4, undefined).cover, '快艇過盤');
  assert.equal(result(null, 221).cover, '無盤');
  assert.equal(result(null, 221).size, '開大');
  assert.equal(result(null, null).size, '無盤');
});

test('uses a tagged Pinnacle close ahead of current/open and uses Taiwanese catalog names', () => {
  const [row] = buildCard([game], history, date).pages[0];
  assert.deepEqual(row, {
    id: game.id, time: '11:30', away: catalog.nba.MIN.taiwan, home: catalog.nba.LAC.taiwan,
    score: [124, 122], spread: 4, total: 221, cover: '快艇過盤', coveredBy: catalog.nba.LAC.taiwan, size: '開大',
  });
  const missingArchivedTotal = [{ id: game.id, international: { source: 'pinnacle', close: { spread: 4 } } }];
  assert.equal(buildCard([game], missingArchivedTotal, date).pages[0][0].size, '無盤');
});

test('accepts an untagged archive close even when current odds are tagged as ESPN DraftKings', () => {
  const backup = { ...game, odds: { ...game.odds, international: { ...game.odds.international, source: 'espn-draftkings' } } };
  const untagged = [{ id: game.id, international: { close: { spread: 4, total: 221 } } }];
  const row = buildCard([backup], untagged, date).pages[0][0];
  assert.deepEqual([row.cover, row.size], ['快艇過盤', '開大']);
});

test('rejects an archive close tagged as ESPN DraftKings even with current Pinnacle odds', () => {
  const backup = [{ id: game.id, international: { ...history[0].international, source: 'espn-draftkings' } }];
  const row = buildCard([game], backup, date).pages[0][0];
  assert.deepEqual([row.cover, row.size], ['無盤', '無盤']);
});

test('uses current international odds with the same source rule when the archive has no close', () => {
  const openOnly = [{ id: game.id, international: { open: history[0].international.open } }];
  const { spread, total } = game.odds.international;
  for (const [international, expected] of [
    [{ spread, total }, ['灰狼過盤', '走盤']],
    [game.odds.international, ['灰狼過盤', '走盤']],
    [{ spread, total, source: 'espn-draftkings' }, ['無盤', '無盤']],
  ]) {
    const local = { ...game, odds: { ...game.odds, international } };
    const row = buildCard([local], openOnly, date).pages[0][0];
    assert.deepEqual([row.cover, row.size], expected, String(international.source));
  }
  const taiwanOnly = { ...game, odds: { taiwan: game.odds.taiwan } };
  const row = buildCard([taiwanOnly], [], date).pages[0][0];
  assert.deepEqual([row.cover, row.size], ['無盤', '無盤']);
});

test('postponed and cancelled rows have no score or markets and do not block finality', () => {
  const postponed = { ...game, id: '101', status: 'postponed' };
  const cancelled = { ...game, id: '102', status: 'cancelled' };
  assert.equal(buildCard([postponed, cancelled], history, date, { fallback: true }), null);
  const card = buildCard([game, postponed, cancelled], history, date);
  assert.equal(card.finals, 1);
  assert.equal(card.games, 3);
  for (const [index, notice] of [[1, '延賽'], [2, '取消']]) {
    const row = card.pages[0][index];
    assert.equal(row.notice, notice);
    assert.equal(row.score, undefined);
    assert.equal(row.cover, undefined);
  }
});

test('no games produce no card, and unfinished games are only visible as a cutoff notice', () => {
  assert.equal(buildCard([], history, date, { fallback: true }), null);
  const live = { ...game, id: '101', status: 'live' };
  assert.equal(buildCard([game, live], history, date), null);
  const fallback = buildCard([game, live], history, date, { fallback: true });
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.pages[0][1].notice, '尚未完賽');
  assert.equal(fallback.pages[0][1].score, undefined);
  assert.match(cardHtml(fallback, 0, now), /1 場完賽、1 場尚未完賽/);
});

test('checks the two US Eastern scoreboards and promotes a stale live status only for matching final scores', async () => {
  const queries = [];
  const boards = await checkScoreboards(date, url => {
    queries.push(new URL(url).searchParams.get('dates'));
    return boardFetch(url);
  });
  assert.deepEqual(queries.sort(), ['20261202', '20261203']);
  const live = { ...game, status: 'live' };
  assert.equal(reconcileGames([live], boards, date)[0].status, 'final');
  assert.throws(() => reconcileGames([{ ...live, score: null }], boards, date), /缺少完賽比分/);
  assert.throws(() => reconcileGames([{ ...game, score: [124, 120] }], boards, date), /ESPN 比分不一致.*100.*124–120.*124–122/);
  assert.throws(() => reconcileGames([{ ...game, id: '101' }], boards, date), /尚未出現在本地賽程/);
  const notFinal = new Map([['2026-12-02', [{ ...game, status: 'live' }]]]);
  assert.equal(buildCard(reconcileGames([game], notFinal, date), history, date), null);
});

test('a verified score conflict or empty day leaves yesterday’s image in place', async t => {
  const out = await temp(t);
  const data = await temp(t);
  const file = join(out, 'nba-post-latest.png');
  const prior = Buffer.from('yesterday');
  await writeFile(file, prior);
  const warnings = [];
  const options = { date, data, out, now, fallback: true, fetcher: boardFetch, render: assert.fail,
    warn: message => warnings.push(message) };
  await writeFile(join(data, 'today.json'), JSON.stringify(snapshot([{ ...game, score: [124, 120] }])));
  await generateCard(options);
  assert.match(warnings[0], /比分不一致/);
  await writeFile(join(data, 'today.json'), JSON.stringify(snapshot([])));
  await generateCard(options);
  assert.deepEqual(await readFile(file), prior);
  assert.deepEqual(await readdir(out), ['nba-post-latest.png']);
});

test('a date-only run waits for finals and can replace a fallback card after games finish', async t => {
  const out = await temp(t);
  const data = await temp(t);
  const today = join(data, 'today.json');
  const fetcher = async () => new Response(null, { status: 503 });
  const png = pngFixture();
  const options = { date, data, out, now, fetcher, warn: () => {}, render: async () => png };

  await writeFile(today, JSON.stringify(snapshot([{ ...game, status: 'live' }])));
  assert.match(await generateCard({ ...options, render: assert.fail }), /尚未完賽/);
  assert.deepEqual(await readdir(out), []);
  assert.match(await generateCard({ ...options, fallback: true }), /已產出/);
  const metaFile = join(out, 'nba-post-latest.json');
  assert.equal(JSON.parse(await readFile(metaFile, 'utf8')).fallback, true);

  await writeFile(today, JSON.stringify(snapshot([game])));
  assert.match(await generateCard(options), /已產出/);
  const meta = JSON.parse(await readFile(metaFile, 'utf8'));
  assert.equal(meta.fallback, false);
  const published = await Promise.all(meta.files.map(file => readFile(join(out, file))));
  const rerun = { ...options, now: new Date(now.getTime() + 60000), render: assert.fail };
  assert.equal(await generateCard(rerun), '現有圖卡無需更新。');

  await writeFile(today, JSON.stringify(snapshot([{ ...game, status: 'live' }])));
  assert.match(await generateCard(rerun), /尚未完賽/);
  assert.equal(await generateCard({ ...rerun, fallback: true }), '現有圖卡無需更新。');
  assert.deepEqual(JSON.parse(await readFile(metaFile, 'utf8')), meta);
  assert.deepEqual(await Promise.all(meta.files.map(file => readFile(join(out, file)))), published);
});

test('ESPN outage logs a warning and retains local statuses for affected dates', async () => {
  const warnings = [];
  const boards = await checkScoreboards(date, () => new Response('', { status: 503 }), message => warnings.push(message));
  assert.equal(warnings.length, 2);
  assert.match(warnings[0], /ESPN 2026-12-02.*HTTP 503/);
  assert.deepEqual(boards, unavailable);
  assert.deepEqual(reconcileGames([game], boards, date), [game]);
  assert.equal(reconcileGames([{ ...game, status: 'live' }], boards, date)[0].status, 'live');
});

test('HTML has the design text, no red or provider labels, and scales or splits rows', () => {
  const html = cardHtml(buildCard([game], history, date), 0, now);
  assert.match(html, /12\/03 15:45 更新/);
  assert.match(html, /12\/03 星期四 · 1 場全部完賽 · 國際盤/);
  assert.match(html, /<footer>運彩 101 免費整理公開的賽事數據<\/footer>/);
  assert.match(html, /#176649/);
  assert.doesNotMatch(html, /\bred\b|#(?:f00|ff0000)\b|ESPN|Pinnacle|DraftKings|預覽版|運彩盤|QR/i);
  const dense = buildCard(many(16), [], date);
  assert.equal(dense.pages.length, 1);
  assert.match(cardHtml(dense, 0, now), /--row-height: 52px;\s*--scale: 0\.8/);
  const split = buildCard(many(17), [], date);
  assert.deepEqual(split.pages.map(page => page.length), [9, 8]);
  assert.match(cardHtml(split, 0, now), /NBA 今晨結果（1\/2）/);
  assert.match(cardHtml(split, 1, now), /NBA 今晨結果（2\/2）/);
});

test('persists verified pages, skips unchanged reruns, and prunes or replaces old files', async t => {
  const out = await temp(t);
  const stale = 'nba-post-2026-11-03.png', retained = 'nba-post-2026-11-04.png';
  const png = pngFixture();
  for (const name of [stale, retained, 'daily-card.html']) await writeFile(join(out, name), png);
  const options = { now, render: async () => png };
  const card = buildCard(many(17), [], date);
  assert.equal(await saveCard(card, out, options), true);
  const files = ['nba-post-latest.png', 'nba-post-latest-2.png', 'nba-post-2026-12-03.png', 'nba-post-2026-12-03-2.png'];
  const metadata = await readFile(join(out, 'nba-post-latest.json'), 'utf8');
  assert.deepEqual(JSON.parse(metadata), { date, games: 17, generatedAt: now.toISOString(), fallback: false, files });
  assert.deepEqual((await readdir(out)).sort(), [...files, 'nba-post-latest.json', 'daily-card.html', retained].sort());
  assert.equal(await saveCard(card, out, { now: new Date(now.getTime() + 60000), render: assert.fail }), false);

  const smaller = buildCard([game], history, date);
  assert.equal(await saveCard(smaller, out, options), true);
  assert.ok(!(await readdir(out)).includes('nba-post-latest-2.png'));
  assert.ok(!(await readdir(out)).includes('nba-post-2026-12-03-2.png'));
  const changedLine = buildCard([game], [{ id: game.id, international: { ...history[0].international,
    close: { ...history[0].international.close, total: 220.5 } } }], date);
  assert.equal(changedLine.pages[0][0].size, smaller.pages[0][0].size);
  assert.equal(await saveCard(changedLine, out, options), true);

  const backfill = buildCard([game], history, '2026-12-01');
  const latest = await readFile(join(out, 'nba-post-latest.png'));
  assert.equal(await saveCard(backfill, out, options), true);
  assert.deepEqual(await readFile(join(out, 'nba-post-latest.png')), latest);
  assert.equal(await saveCard(backfill, out, { now, render: assert.fail }), false);

  const archived = join(out, 'nba-post-2026-12-01.png');
  const archivedPng = await readFile(archived);
  const backfillFallback = buildCard([{ ...game, status: 'live' }], history, backfill.date, { fallback: true });
  assert.equal(await saveCard(backfillFallback, out, { now, render: assert.fail }), false);
  assert.deepEqual(await readFile(archived), archivedPng);
});

test('a cutoff card is frozen until complete, and a malformed second PNG leaves all existing files alone', async t => {
  const out = await temp(t);
  const png = pngFixture();
  const options = { now, render: async () => png };
  const live = { ...game, status: 'live' };
  const fallback = buildCard([live], history, date, { fallback: true });
  assert.equal(await saveCard(fallback, out, options), true);
  assert.equal(await saveCard(buildCard([live, game], history, date, { fallback: true }), out, { now, render: assert.fail }), false);
  const meta = await readFile(join(out, 'nba-post-latest.json'), 'utf8');
  const latest = await readFile(join(out, 'nba-post-latest.png'));
  await assert.rejects(saveCard(buildCard(many(17), [], date), out, {
    now, render: async (_html, _work, page) => page ? pngFixture(1079) : png,
  }), /1080×1350 PNG/);
  assert.equal(await readFile(join(out, 'nba-post-latest.json'), 'utf8'), meta);
  assert.deepEqual(await readFile(join(out, 'nba-post-latest.png')), latest);
  assert.equal(await saveCard(buildCard([game], history, date), out, options), true);
  assert.equal(JSON.parse(await readFile(join(out, 'nba-post-latest.json'), 'utf8')).fallback, false);
});

test('Chrome fits 16 rows and three-digit scores above the footer', { skip: !browserAvailable() }, async t => {
  const work = await temp(t);
  const rows = many(16).map(row => ({ ...row, home: { key: 'BOS' }, away: { key: 'POR' } }));
  const png = await renderPng(cardHtml(buildCard(rows, [], date), 0, now), work);
  verifyPng(png, '16 場圖卡');
});
