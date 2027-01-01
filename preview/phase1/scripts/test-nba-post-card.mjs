import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { crc32, deflateSync } from 'node:zlib';
import catalog from '../data/team-names.json' with { type: 'json' };
import fixture from './fixtures/nba-post-card.json' with { type: 'json' };
import nbaCup from './fixtures/espn-scoreboard-nba-20261208.json' with { type: 'json' };
import { buildCard, checkScoreboards, reconcileGames, targetGames } from './nba-post-card-data.mjs';
import { browserAvailable, cardHtml, renderPng } from './nba-post-card-html.mjs';
import { generateCard, saveCard, verifyPng } from './nba-post-card.mjs';
import { espnGames } from './sports.mjs';

const { date, game, history, scoreboard } = fixture;
const now = new Date('2026-12-03T07:45:00Z');
const result = (spread, total) => buildCard([{
  ...game, odds: { ...game.odds, international: { source: 'pinnacle', spread, total } },
}], [], date).pages[0][0].markets[1];
const outcome = market => [market?.spread?.team, market?.spread?.result, market?.total?.result];
const many = count => Array.from({ length: count }, (_, index) => ({ ...game, id: String(index) }));
const snapshot = games => ({ leagues: [{ id: 'nba', games }] });
const response = json => Response.json(json);
const boardFetch = url => response(url.endsWith('20261202') ? scoreboard : { events: [] });
const unavailable = new Map([['2026-12-02', null], [date, null]]);

function appendLegacyContentKey(png, card) {
  const digest = createHash('sha256').update(JSON.stringify(card)).digest('hex');
  const data = Buffer.from('nba-post-content\0' + digest);
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  chunk.write('tEXt', 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}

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

test('NBA 盃待定場次可產生備用圖卡，隊伍與時間顯示待定', () => {
  const games = espnGames(nbaCup,{sport:'nba'});
  const card = buildCard(games,[],'2026-12-08',{fallback:true});
  assert.equal(card.unfinished,2);
  assert.deepEqual(card.pages[0].map(({time,away,home,markets}) => [time,away,home,markets]),
    Array.from({length:2},() => ['待定','待定','待定',[null,null]]));
  const html = cardHtml(card,0,new Date('2026-12-08T00:00Z'));
  assert.match(html,/待定/);
  assert.doesNotMatch(html,/13:00|TBD|TBA|ESPN|Pinnacle/);
});

test('grades signed home spreads, integer pushes, half-points and half wins/losses', () => {
  for (const [line, team, display, status] of [
    [-3.5, '快艇', '-3.5', '（灰狼過盤）'], [4, '灰狼', '-4', '（快艇過盤）'], [2, '灰狼', '-2', '（走盤）'],
    [2.5, '灰狼', '-2.5', '（快艇過盤）'], [1.5, '灰狼', '-1.5', '（灰狼過盤）'], [2.25, '灰狼', '-2.25', '（快艇過盤）'],
    [1.75, '灰狼', '-1.75', '（灰狼過盤）'], [0, '', '平手', '（灰狼過盤）'],
  ]) {
    const spread = result(line, 221).spread;
    assert.deepEqual([spread.team, spread.line, spread.result], [team, display, status]);
  }
});

test('grades over, under and push with independent missing markets', () => {
  assert.equal(result(4, 245.5).total.result, '開大');
  assert.equal(result(4, 246.5).total.result, '開小');
  assert.equal(result(4, 246).total.result, '走');
  assert.equal(result(4, undefined).total, null);
  assert.equal(result(4, undefined).spread.team, '灰狼');
  assert.equal(result(null, 221).spread, null);
  assert.equal(result(null, 221).total.result, '開大');
  assert.equal(result(null, null), null);
});

test('labels NBA Cup and neutral venue independently without reordering teams or scores', () => {
  for (const [flags, labels, neutral] of [
    [{}, [], false],
    [{ neutralSite: true }, ['中立場地'], true],
    [{ cupFinal: true }, ['NBA 盃冠軍戰'], false],
    [{ cupFinal: true, neutralSite: true }, ['NBA 盃冠軍戰', '中立場地'], true],
  ]) {
    const card = buildCard([{ ...game, ...flags }], history, date);
    const [row] = card.pages[0];
    assert.deepEqual(row.labels ?? [], labels);
    assert.deepEqual([row.away, row.home, row.score], [catalog.nba.MIN.taiwan, catalog.nba.LAC.taiwan, game.score]);
    const html = cardHtml(card, 0);
    for (const label of ['NBA 盃冠軍戰', '中立場地']) {
      assert.equal(html.includes(`class="game-label">${label}</span>`), labels.includes(label));
    }
    assert.equal(html.includes('<span>左側球隊</span>'), neutral);
    assert.equal(html.includes('<span>客隊</span>'), !neutral);
  }
});

test('uses a tagged Pinnacle close ahead of current/open and uses Taiwanese catalog names', () => {
  const [row] = buildCard([game], history, date).pages[0];
  const { markets, ...match } = row;
  assert.deepEqual(match, {
    id: game.id, time: '11:30', away: catalog.nba.MIN.taiwan, home: catalog.nba.LAC.taiwan,
    score: [124, 122],
  });
  assert.deepEqual(markets.map(({ spread, total }) => [spread.line, total.line]), [['-6.5', '216.5'], ['-4', '221']]);
  const missingArchivedTotal = [{ id: game.id, international: { source: 'pinnacle', close: { spread: 4 } } }];
  assert.equal(buildCard([game], missingArchivedTotal, date).pages[0][0].markets[1].total, null);
});

test('accepts an untagged archive close even when current odds are tagged as ESPN DraftKings', () => {
  const backup = { ...game, odds: { ...game.odds, international: { ...game.odds.international, source: 'espn-draftkings' } } };
  const untagged = [{ id: game.id, international: { close: { spread: 4, total: 221 } } }];
  const row = buildCard([backup], untagged, date).pages[0][0];
  assert.deepEqual(outcome(row.markets[1]), ['灰狼', '（快艇過盤）', '開大']);
});

test('rejects an archive close tagged as ESPN DraftKings even with current Pinnacle odds', () => {
  const backup = [{ id: game.id, international: { ...history[0].international, source: 'espn-draftkings' } }];
  const row = buildCard([game], backup, date).pages[0][0];
  assert.equal(row.markets[1], null);
});

test('uses current international odds with the same source rule when the archive has no close', () => {
  const openOnly = [{ id: game.id, international: { open: history[0].international.open } }];
  const { spread, total } = game.odds.international;
  for (const [international, expected] of [
    [{ spread, total }, ['灰狼', '（灰狼過盤）', '走']],
    [game.odds.international, ['灰狼', '（灰狼過盤）', '走']],
    [{ spread, total, source: 'espn-draftkings' }, [undefined, undefined, undefined]],
  ]) {
    const local = { ...game, odds: { ...game.odds, international } };
    const row = buildCard([local], openOnly, date).pages[0][0];
    assert.deepEqual(outcome(row.markets[1]), expected, String(international.source));
  }
  const taiwanOnly = { ...game, odds: { taiwan: game.odds.taiwan } };
  const row = buildCard([taiwanOnly], [], date).pages[0][0];
  assert.equal(row.markets[1], null);
});

test('postponed and cancelled rows have no score or markets and do not block finality', () => {
  const postponed = { ...game, id: '101', status: 'postponed' };
  const cancelled = { ...game, id: '102', status: 'cancelled' };
  assert.equal(buildCard([postponed, cancelled], history, date, { fallback: true }), null);
  const card = buildCard([game, postponed, cancelled], history, date);
  assert.equal(card.finals, 1);
  assert.equal(card.games, 3);
  assert.equal(card.fallback, false);
  assert.match(cardHtml(card, 0, now), /<h1>賽況快照<\/h1>[\s\S]*1 場完賽、2 場延賽／取消/);
  for (const [index, notice] of [[1, '延賽'], [2, '取消']]) {
    const row = card.pages[0][index];
    assert.equal(row.notice, notice);
    assert.equal(row.score, undefined);
    assert.equal(row.markets, undefined);
  }
});

test('a snapshot gives unfinished games a notice outside the score and shows available lines', () => {
  assert.equal(buildCard([], history, date, { fallback: true }), null);
  const live = { ...game, id: '101', status: 'live' };
  assert.equal(buildCard([game, live], history, date), null);
  const fallback = buildCard([game, live], history, date, { fallback: true });
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.pages[0][1].notice, '尚未完賽');
  assert.equal(fallback.pages[0][1].score, undefined);
  const html = cardHtml(fallback, 0, now);
  assert.match(html, /<h1>賽況快照<\/h1>/);
  assert.match(html, /NBA · 12\/03 星期四 · 1 場完賽、1 場尚未完賽/);
  assert.doesNotMatch(html, /NBA 今晨結果/);
  const unfinished = html.split('<article class="row">').at(-1);
  assert.match(unfinished, /class="score">–<\/div>/);
  assert.match(unfinished, /class="kick">[\s\S]*class="notice">尚未完賽/);
  assert.match(unfinished, /class="markets">[\s\S]*<b>216\.5<\/b>/);
  assert.doesNotMatch(unfinished, /class="score">[\s\S]*尚未完賽/);
  assert.doesNotMatch(unfinished, /class="result"/);
  assert.match(cardHtml(buildCard([live], history, date, { fallback: true }), 0, now), /<h1>賽況快照<\/h1>/);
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

test('HTML shows international results and Taiwan closing lines for reference', () => {
  const close = [{ ...history[0], taiwan: { close: { spread: -4 } } }];
  const html = cardHtml(buildCard([game], close, date), 0, now);
  assert.doesNotMatch(html, /12\/03 15:45 更新/);
  assert.match(html, /<p class="sub">12\/03 星期四 · 1 場全部完賽<\/p>/);
  assert.match(html, /<footer>運彩 101 免費整理公開的賽事數據<\/footer>/);
  assert.doesNotMatch(html, /\bred\b|#(?:f00|ff0000)\b|ESPN|Pinnacle|DraftKings|預覽版|QR/i);
  assert.doesNotMatch(html, /<h2>運彩盤<\/h2>/);
  assert.match(html, /<h2>國際盤<\/h2>\s*<p>客隊過盤 0 · 主隊過盤 1 · 開大 1 · 開小 0/);
  assert.match(html, /開賽.*客隊.*比分.*主隊/);
  assert.match(html, /讓分結果（含盤口）.*大小結果（含盤口）/);
  const [taiwan, international] = html.split('<article class="row">')[1].split('<div class="market-row">').slice(1);
  assert.match(taiwan, /運彩[\s\S]*快艇 <b>-4<\/b>[\s\S]*無盤/);
  assert.doesNotMatch(taiwan, /過盤|開大|開小/);
  assert.match(international, /國際[\s\S]*灰狼 <b>-4<\/b> <span class="result">（快艇過盤）[\s\S]*<b>221<\/b> <span class="result">開大/);
  assert.match(html, /<div class="score"><span class="winner">124<\/span><span>–<\/span><span>122<\/span>/);
});

test('HTML expands up to five games, compacts six or more, and paginates beyond sixteen', () => {
  assert.match(cardHtml(buildCard(many(5), [], date), 0, now), /<main class="card spacious">/);
  assert.match(cardHtml(buildCard(many(6), [], date), 0, now), /<main class="card compact">/);
  const dense = buildCard(many(16), [], date);
  assert.equal(dense.pages.length, 1);
  assert.equal(dense.pages[0].length, 16);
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
  assert.equal(changedLine.pages[0][0].markets[1].total.result, smaller.pages[0][0].markets[1].total.result);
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

test('does not replace an existing PNG solely because context labels were added', async t => {
  const out = await temp(t);
  const png = pngFixture();
  const dated = join(out, `nba-post-${date}.png`);
  const originalCard = buildCard([game], history, date);
  assert.equal(await saveCard(originalCard, out, { now, render: async () => png }), true);
  const prior = appendLegacyContentKey(png, originalCard);
  await Promise.all([dated, join(out, 'nba-post-latest.png')].map(file => writeFile(file, prior)));
  const flagged = { ...game, neutralSite: true, cupFinal: true };
  assert.equal(await saveCard(buildCard([flagged], history, date), out, { now, render: assert.fail }), false);
  assert.deepEqual(await readFile(dated), prior);
  const corrected = { ...flagged, score: [game.score[0] + 1, game.score[1]] };
  assert.equal(await saveCard(buildCard([corrected], history, date), out, {
    now, render: async html => {
      assert.match(html, /NBA 盃冠軍戰/);
      assert.match(html, /中立場地/);
      return png;
    },
  }), true);
  const correctedFile = await readFile(dated);
  assert.notDeepEqual(correctedFile, prior);
  assert.equal(await saveCard(buildCard([{ ...corrected, neutralSite: false }], history, date), out, {
    now, render: async html => {
      assert.match(html, /NBA 盃冠軍戰/);
      assert.doesNotMatch(html, /中立場地/);
      return png;
    },
  }), true);
  assert.notDeepEqual(await readFile(dated), correctedFile);
});

test('Chrome fits expanded and compact rows with long team names and three-digit scores', { skip: !browserAvailable() }, async t => {
  const work = await temp(t);
  for (const count of [3, 6, 16]) {
    const rows = many(count).map(row => ({ ...row, home: { key: 'BOS' }, away: { key: 'POR' },
      odds: { taiwan: { spread: 12.5, total: 222.5 }, international: { spread: 12.25, total: 226.5 } } }));
    rows[0].status = 'live';
    rows[1] = { ...rows[1], cupFinal: true, neutralSite: true };
    const png = await renderPng(cardHtml(buildCard(rows, [], date, { fallback: true }), 0, now), work);
    verifyPng(png, `${count} 場圖卡`);
  }
});
