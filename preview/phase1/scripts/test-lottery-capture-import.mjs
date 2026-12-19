import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, open, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { captureLotteryLines } from './fetch-lottery-lines.mjs';
import { teamKey } from './hockey.mjs';
import { hockeyLotteryMarket, loadHockeyLottery } from './hockey-lottery.mjs';
import { readBrowserCapture } from './lottery-capture-import.mjs';
import { nflTaiwanOdds } from './odds.mjs';
import nhlDetail from './fixtures/hockey-lottery-detail-v3.sample.json' with { type: 'json' };

const sample = JSON.parse(await readFile(new URL('./fixtures/capture.sample.json', import.meta.url), 'utf8'));
const v4Wire = JSON.parse(await readFile(new URL('./fixtures/capture.v4-wire.sample.json', import.meta.url), 'utf8'));
const coupon = JSON.parse(await readFile(new URL('./fixtures/capture.v4-coupon.sample.json', import.meta.url), 'utf8'));
const browserReal = JSON.parse(await readFile(new URL('./fixtures/capture.real-20261206.json', import.meta.url), 'utf8'));
const detail = JSON.parse(await readFile(new URL('./fixtures/nfl-event-3511787-806.json', import.meta.url), 'utf8'));
const capturedAt = new Date(sample.capturedAt).toISOString();
const sampleNow = Date.parse(capturedAt) + 5 * 60_000;
const start = id => new Date(sample.days.flatMap(entry => entry.payload.errorType ? [] : entry.payload.data)
  .find(row => row.idfoevent === id).tsstart).toISOString();
const fixture = (espnId, start, away, home) => ({ espnId, start, away, home, status: 'scheduled' });
const schedule = {
  date: '2026-12-07',
  leagues: [
    { id:'nba', games:[fixture('100', start('3512613.1'), {key:'PHX'}, {key:'HOU'})] },
    { id:'eng.1', games:[fixture('200', start('3511739.1'), {id:'359'}, {id:'367'})] }
  ]
};
const parse = async path => JSON.parse(await readFile(path, 'utf8'));
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore','pipe','pipe'] }).trim();

async function setup(t, gitRepo = false) {
  const root = await mkdtemp(join(tmpdir(), 'lottery-browser-import-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = gitRepo ? join(root, 'repo') : root;
  const dataDir = join(cwd, 'preview/phase1/data');
  const oddsFile = join(cwd, 'football/official-odds-snapshots.json');
  await mkdir(dataDir, { recursive: true });
  await mkdir(dirname(oddsFile), { recursive: true });
  await writeFile(join(dataDir, 'today.json'), JSON.stringify(schedule));
  await writeFile(oddsFile, '{}\n');
  return { root, cwd, dataDir, oddsFile, lock: join(root, 'capture.lock') };
}

// 每次測試都用原始樣本時間，連續匯入時以新鎖路徑模擬另一輪。
function importer(t, options, now = sampleNow) {
  t.mock.method(Date, 'now', () => now);
  let run = 0;
  return (input, overrides) => captureLotteryLines({
    ...options, ...overrides, input, lock: options.lock + run++,
    fetcher: () => assert.fail('匯入時應為離線')
  });
}

test('真實官網樣本依球種匯入 NBA、足球及原始快照，配對失敗可追查', async t => {
  const options = await setup(t);
  const result = await importer(t, options)(sample);
  assert.equal(result.incomplete, null);
  assert.deepEqual(Object.fromEntries(Object.entries(result.sports).map(([sport, report]) => [sport, report.captured])),
    { BKB:3, FBL:4, VBL:1, BAD:2, HKY:2, TNS:2, GLF:1, HBL:2, UFB:2, RBU:1 });
  assert.equal(result.sports.BKB.unmatchedCount, 1);
  assert.match(result.sports.BKB.unmatched[0].reason, /多筆|ESPN/);
  assert.equal(result.sports.FBL.unmatchedCount, 3);
  assert.equal(result.sports.UFB.unmatchedCount, 0);
  assert.equal(result.sports.UFB.writtenTo[join(options.dataDir, 'lottery-raw/2026-12-07.json')], 1);
  const archive = await parse(join(options.dataDir,'nba-line-snapshots/2026.json'));
  const nba = archive.games['100/' + start('3512613.1')];
  assert.ok(nba.markets['taiwan/taiwan-official/total']);
  const football = await parse(options.oddsFile);
  assert.equal(football['200'].lotteryEventId, '1015');
  assert.equal(football['200'].matchedHomeId, '367');
  assert.equal(football['200'].matchedAwayId, '359');
  const raw = await parse(join(options.dataDir, 'lottery-raw/2026-12-07.json'));
  const hockey = raw.games.find(row => row.idfosporttype === 'HKY');
  assert.equal(hockey.participantname_home, '匹茲堡企鵝');
  assert.equal(hockey.firstObservedAt, capturedAt);
  assert.equal(hockey.lastObservedAt, capturedAt);
  assert.equal(hockey.markets.find(row => row.name === '不讓分').selections[0].price, 2.5);
  assert.ok(hockey.markets.some(row => row.line !== null));
  assert.ok(raw.games.some(row => row.idfosporttype === 'UFB'));
  const nflFile = join(options.dataDir,'odds-history/nfl-2026.json');
  assert.ok(result.files.includes(nflFile));
  const nfl = (await parse(nflFile)).games.find(game => game.id === detail.data.idfoevent);
  assert.equal(nfl.capturedAt, capturedAt);
  const odds = nflTaiwanOdds([nfl], { start:nfl.start, away:{name:nfl.away}, home:{name:nfl.home} });
  assert.equal(odds.code, '806');
  assert.equal(odds.capturedAt, capturedAt);
  assert.ok(odds.moneyline.home > 1);
});

test('v3 只有 4414 詳情時，按台北開賽日寫 raw 並配對 NHL 主客與主盤', async t => {
  const date = '2026-12-07', id = '3512611.1';
  const observedAt = nhlDetail.details[id].observedAt;
  const now = Date.parse(observedAt) + 5 * 60_000;
  const { dataDir, ...options } = await setup(t);
  const run = importer(t, { dataDir, ...options }, now);
  const file = join(dataDir,'lottery-raw',date + '.json');
  const input = structuredClone(nhlDetail);
  const source = input.details[id].payload.data;
  const game = { start:'2026-12-06T20:00:00.000Z', teams:['SJS','PIT'], status:'scheduled' };
  assert.match(source.participantname_away, /\r$/);
  assert.match(source.participantname_home, /\r$/);
  for (const [index, suffix] of ['\r', ''].entries()) {
    const lastObservedAt = new Date(Date.parse(observedAt) + index * 1000).toISOString();
    input.details[id].observedAt = lastObservedAt;
    source.participantname_away = '聖荷西鯊魚' + suffix;
    source.participantname_home = '匹茲堡企鵝' + suffix;
    assert.deepEqual((await run(input)).files, [file]);
    const { schema, date:rawDate, games:[row] } = await parse(file);
    assert.equal(schema, 1);
    assert.equal(rawDate, date);
    assert.equal(row.firstObservedAt, observedAt);
    assert.equal(row.lastObservedAt, lastObservedAt);
    assert.equal(row.istradable, true);
    const lottery = await loadHockeyLottery(dataDir, [date], now);
    const { league, away, home, start } = lottery.get(date + '/4414').get(id);
    assert.deepEqual({ league, away, home, start }, {
      league:'nhl', away:'聖荷西鯊魚', home:'匹茲堡企鵝', start:Date.parse(game.start)
    });
    assert.deepEqual(hockeyLotteryMarket(lottery, game, 'nhl', teamKey), {
      code:'4414', availability:'open', updatedAt:lastObservedAt, markets:{
        moneyline:{ line:null, prices:{ away:2.45, draw:3.6, home:1.95 } },
        spread:{ line:-2, prices:{ away:1.4, draw:6.5, home:3.15 } },
        total:{ line:6.5, prices:{ over:1.78, under:1.72 } }
      }
    });
  }
});

test('截斷保留已讀賽事，補抓去重，未知球種與單場玩法同樣保存', async t => {
  const options = await setup(t);
  const input = structuredClone(sample);
  const all = input.days[1];
  const nfl = all.payload.data.find(row => row.idfoevent === detail.data.idfoevent);
  const unknown = {
    ...all.payload.data.find(row => row.idfosporttype === 'RBU'), idfosporttype:'ZZZ', idfoevent:'test-unknown'
  };
  all.payload.data.push({idfoevent:'_TOKEN_'}, unknown);
  input.days.push({
    date:all.date, sport:'UFB', status:'ok', http:200, payload:{data:[{...nfl, markets:[]}]}
  });
  input.details[nfl.idfoevent] = detail;
  input.stopped = '驗證或限流，HTTP 403';
  const result = await importer(t, options)(input);
  assert.match(result.incomplete, /HTTP 403/);
  assert.match(result.incomplete, /_TOKEN_/);
  assert.equal(result.sports.ZZZ.captured, 1);
  assert.equal(result.sports.UFB.captured, 2);
  const {games} = await parse(join(options.dataDir,'lottery-raw/2026-12-07.json'));
  assert.equal(games.filter(row => row.idfoevent === nfl.idfoevent).length, 1);
  assert.equal(games.find(row => row.idfoevent === nfl.idfoevent).markets.length, detail.data.markets.length);
  assert.ok(games.find(row => row.idfoevent === unknown.idfoevent));
  assert.ok(!games.some(row => row.idfoevent === '_TOKEN_'));
});

test('_TOKEN_ 各球種回退齊全時可完整匯入', async t => {
  const input = structuredClone(sample);
  const all = input.days[0];
  all.payload.data.push({idfoevent:'_TOKEN_'});
  for (const sport of ['FBL','BKB','UFB','HKY','TNS','HBL','RBU','VBL','BAD','GLF']) {
    input.days.push({...all,sport,payload:{data:all.payload.data.filter(row => row.idfosporttype === sport)}});
  }
  const result = await importer(t,await setup(t))(input);
  assert.equal(result.incomplete,null);
  assert.equal(result.sports.VBL.captured,1);

  // 同一頁 ALL 清單拆出的列仍屬於同一份未收齊的回應。
  const split = input.days.slice(-10).map(entry => ({ ...entry, listIncomplete: true }));
  const v4 = { ...input, schema: 3, days: [
    { ...all, payload: { data: [{ idfoevent: '_TOKEN_' }] } }, ...split
  ], calls: [], unclassified: [] };
  assert.match(readBrowserCapture(v4, 30, sampleNow).incomplete, /ALL 清單含 _TOKEN_/);
});

test('預設拒絕超過 30 分鐘的擷取，允許調整上限，重複與亂序匯入保持觀測時間', async t => {
  const options = await setup(t);
  const run = importer(t, options);
  const older = structuredClone(sample);
  older.capturedAt = new Date(sampleNow - 31 * 60_000).toISOString();
  const changed = older.days[0].payload.data.find(row => row.idfosporttype === 'VBL');
  changed.markets[0].selections[0].currentpriceup = '1';
  const rawFile = join(options.dataDir,'lottery-raw/2026-12-06.json');
  await assert.rejects(run(older), /超過 30 分鐘/);
  await assert.rejects(readFile(rawFile), { code: 'ENOENT' });

  const initial = await run(sample);
  const before = await Promise.all(initial.files.map(file => readFile(file, 'utf8')));
  assert.deepEqual((await run(sample)).files, initial.files.filter(file => !file.endsWith('/odds-history/nfl-2026.json')));
  assert.deepEqual(await Promise.all(initial.files.map(file => readFile(file, 'utf8'))), before);

  await run(older, { maxAgeMinutes: 60 });
  const old = (await parse(rawFile)).games.find(row => row.idfoevent === changed.idfoevent);
  const original = JSON.parse(before[initial.files.indexOf(rawFile)]).games.find(row => row.idfoevent === changed.idfoevent);
  assert.deepEqual(old, {...original,firstObservedAt:older.capturedAt});

  const newer = structuredClone(older);
  newer.capturedAt = new Date(Date.parse(capturedAt) + 60_000).toISOString();
  await run(newer);
  const latest = (await parse(rawFile)).games.find(row => row.idfoevent === changed.idfoevent);
  assert.equal(latest.firstObservedAt, older.capturedAt);
  assert.equal(latest.lastObservedAt, newer.capturedAt);
  assert.notDeepEqual(latest.markets, original.markets);
});

test('站主首份瀏覽器實錄離線匯入 72 場，六場足球配對且保留第二天被擋的資訊', async t => {
  const options = await setup(t);
  await mkdir(join(options.dataDir, 'daily'));
  await copyFile(new URL('./fixtures/capture.schedule-20261206.json', import.meta.url),
    join(options.dataDir, 'daily/2026-12-06.json'));
  const result = await importer(t, options, Date.parse(browserReal.capturedAt) + 60_000)(browserReal);
  assert.equal(result.via, 'relative');
  assert.match(result.incomplete, /收到 HTML 驗證頁，HTTP 403/);
  assert.match(result.incomplete, /2026-12-07 ALL 清單未取得/);
  assert.deepEqual(Object.fromEntries(Object.entries(result.sports).map(([sport, report]) =>
    [sport, [report.captured, report.matchedCount, report.unmatchedCount, report.rawOnlyCount]])),
  { FBL:[34,6,0,28], HKY:[21,0,0,21], BKB:[8,0,0,8], TNS:[1,0,0,1], VBL:[6,0,0,6], GLF:[1,0,0,1], HBL:[1,0,0,1] });
  assert.deepEqual(result.sports.FBL.matched.map(row => row.espnId).sort(),
    ['401875029','401876377','401878748','401879212','401882785','401884711']);
  const rawFile = join(options.dataDir, 'lottery-raw/2026-12-06.json');
  assert.deepEqual(result.files, [options.oddsFile, rawFile]);
  const { games } = await parse(rawFile);
  assert.equal(games.length, 66);
  const soccer = games.find(row => row.listcode === '1369');
  assert.deepEqual(soccer.markets.find(row => row.name === '不讓分').selections.map(row => row.price), [2.35, 2.8, 2.25]);
  const golf = games.find(row => row.idfosporttype === 'GLF');
  assert.equal(golf.idfoeventtype, 'OUTRIGHT');
  assert.equal(golf.markets[0].ismainline, false);
  assert.equal(golf.markets[0].selections.length, 19);
  const basketball = games.find(row => row.idfosporttype === 'BKB' && row.listcode === '367');
  assert.equal(basketball.markets.find(row => row.name === '不讓分').istradable, false);
});

test('新版匯入訂閱與推送清單，診斷和未分類資料保留在原檔', async t => {
  const options = await setup(t);
  const observedAt = new Date(Date.parse(capturedAt) + 1_000).toISOString();
  const entry = { ...v4Wire, date: '2026-12-07', sport: 'HKY', http: 200, status: 'ok', observedAt };
  const [game] = v4Wire.payload.data;
  const nextGame = { ...game, idfoevent: '12345.2' };
  const input = {
    schema: 3, capturedAt, taipeiToday: sample.taipeiToday, via: 'hook', stopped: null, details: {},
    days: [
      { ...entry, http: 201, source: 'subscribe', callId: 1 },
      { ...entry, source: 'websocket', pushId: 1, payload: { data: [nextGame] } }
    ],
    calls: [{ id: 1, method: 'POST', status: 201, body: JSON.stringify(v4Wire.payload) }],
    pushes: [{ id: 1, transport: 'websocket' }],
    unclassified: [{ reason: '日期不明', payload: { data: [{ ...game, idfoevent: '12345.3' }] } }],
    limits: { omitted: 1 }
  };
  const run = importer(t, options);
  const result = await run(input);
  assert.match(result.incomplete, /1 筆未分類清單.*日期不明.*容量上限/);
  assert.equal(result.sports.HKY.rawOnlyCount, 2);
  const { games } = await parse(join(options.dataDir, 'lottery-raw/2026-12-07.json'));
  assert.deepEqual(games.map(row => [row.idfoevent, row.lastObservedAt]), [
    [game.idfoevent, observedAt], [nextGame.idfoevent, observedAt]
  ]);
  assert.equal(games[0].markets[0].selections[0].price, 2.5);
  const diagnostics = await run({ ...input, days: [] });
  assert.deepEqual(diagnostics.files, []);
  assert.match(diagnostics.incomplete, /1 筆未分類清單/);
});

test('舊 v4 優惠券可從攤平、原始本文或巢狀清單補分類，按台北日期匯入', async t => {
  const options = await setup(t);
  const observedAt = new Date(Date.parse(capturedAt) + 5_000).toISOString();
  const call = { id: 2, kind: 'get', method: 'POST', status: 200, respondedAt: observedAt,
    body: JSON.stringify(coupon) };
  const blocked = [
    { ...call, id: 3, status: 403, responseType: 'text/html', body: '<html><title>Just a moment...</title></html>' },
    { ...call, id: 4, status: 403 },
    { ...call, id: 5, body: '<html>驗證頁</html>' }
  ];
  const flat = { callId: 2, reason: '缺少可確認的日期或球種', http: 200, source: 'get', observedAt,
    payload: { data: coupon.data.events, version: coupon.version } };
  const capture = {
    schema: 3, capturedAt, taipeiToday: sample.taipeiToday, via: 'hook', stopped: null, details: {},
    days: [], unclassified: [flat], calls: [call, ...blocked]
  };
  const run = importer(t, options);
  for (const input of [capture, { ...capture, unclassified: [] }, { ...capture, calls: blocked },
    { ...capture, calls: blocked, unclassified: [{ ...flat, payload: coupon }] },
    { ...capture, calls: blocked, unclassified: [], days: [{ ...flat, date: '2026-12-07', sport: 'HKY', payload: coupon }] }]) {
    const result = await run(input);
    assert.equal(result.incomplete, null);
    assert.equal(result.sports.HKY.byDate['2026-12-06'].captured,1);
    assert.equal(result.sports.HKY.byDate['2026-12-07'].captured,1);
    assert.equal(result.sports.FBL.byDate['2026-12-07'].captured,1);
  }
  const normalized = readBrowserCapture(capture, 30, sampleNow);
  assert.deepEqual(normalized.games.map(({ idfoevent, date, source, callId, marketGroup }) =>
    [idfoevent, date, source, callId, marketGroup.name]), [
    ['701.1', '2026-12-06', 'get', 2, 'Main - Mixed'],
    ['701.2', '2026-12-07', 'get', 2, 'Main - Mixed'],
    ['701.3', '2026-12-07', 'get', 2, 'Main - Mixed']
  ]);
  const htmlCapture = { ...capture, calls: blocked, unclassified: [{ ...flat, callId: 3 }] };
  const result = await run(htmlCapture);
  assert.deepEqual(result.files, []);
  assert.match(result.incomplete, /1 筆未分類清單/);
});

test('重複賽事以觀測時間去重，同時優先已分類清單，匯入不重播推送增量', async t => {
  const options = await setup(t);
  const event = coupon.data.events[2];
  const observedAt = new Date(Date.parse(capturedAt) + 3_000).toISOString();
  const newer = new Date(Date.parse(observedAt) + 1_000).toISOString();
  const pushEvent = { ...event, markets: [{ idfomarket: '999.1', name: '大小' }] };
  const contentId = { type: 'eventListBySportTypeDay', id: 'FBL/20261207/0/20/D' };
  const flat = { reason: '缺少可確認的日期或球種', http: 200, source: 'get', callId: 1, observedAt,
    payload: { data: [event] } };
  const capture = {
    schema: 3, capturedAt, taipeiToday: sample.taipeiToday, via: 'hook', stopped: null,
    calls: [], details: {}, unclassified: [flat],
    days: [{ date: '2026-12-07', sport: 'FBL', http: 200, source: 'websocket', pushId: 1, observedAt,
      contentId, payload: { data: [pushEvent] } }],
    pushes: [{ id: 2, observedAt: newer, transport: 'websocket', body: JSON.stringify({
      notificationType: 'CONTENT_CHANGES',
      data: [{ contentId, changeType: 'added', change: { ...event, idfoevent: '701.4' } }]
    }) }]
  };
  const read = input => readBrowserCapture(input, 30, sampleNow).games.map(({ idfoevent, source, pushId, markets }) =>
    [idfoevent, source, pushId, markets.map(market => market.idfomarket)]);
  assert.deepEqual(read(capture), [['701.3', 'websocket', 1, ['999.1']]]);
  assert.deepEqual(read({ ...capture, unclassified: [{ ...flat, observedAt: newer }] }),
    [['701.3', 'get', undefined, ['800.3']]]);
  assert.equal((await importer(t, options)(capture)).sports.FBL.byDate['2026-12-07'].captured,1);
});

test('旁聽的單場可以獨立匯入，較舊詳情與開賽後報價不會覆寫賽前配對', async t => {
  const input = structuredClone(sample);
  const all = input.days[1];
  const event = all.payload.data.find(row => row.idfoevent === '3512613.1');
  const observedAt = new Date(Date.parse(capturedAt) + 60_000).toISOString();
  const older = { ...event, markets: [] };
  const later = { ...event, markets: [] };
  const nfl = detail.data;
  input.via = 'hook';
  input.days = [{ ...all, observedAt, payload: { data: [event] } }];
  input.details = {
    [event.idfoevent]: { contentId: { type: 'event', id: event.idfoevent }, observedAt: capturedAt, payload: { data: older } },
    [nfl.idfoevent]: { contentId: { type: 'event', id: nfl.idfoevent }, observedAt, payload: detail }
  };
  const normalized = readBrowserCapture(input, 30, sampleNow);
  assert.deepEqual(normalized.games.map(row => [row.idfoevent, row.observedAt, row.markets.length]), [
    [event.idfoevent, observedAt, event.markets.length], [nfl.idfoevent, observedAt, nfl.markets.length]
  ]);
  const options = await setup(t);
  const run = importer(t, options);
  const result = await run(input);
  assert.equal(result.sports.BKB.matchedCount, 1);
  assert.equal(result.sports.UFB.rawOnlyCount, 1);
  const stamp = new Date(Date.parse(event.tsstart) + 60_000).toISOString();
  t.mock.method(Date, 'now', () => Date.parse(stamp));
  input.details[event.idfoevent] = { ...input.details[event.idfoevent], observedAt: stamp, payload: { data: later } };
  const late = await captureLotteryLines({
    ...options, input, lock: options.lock + '-late', maxAgeMinutes: 7 * 1440,
    fetcher: () => assert.fail('匯入時應為離線')
  });
  assert.equal(late.sports.BKB.matchedCount, 0);
  assert.match(late.sports.BKB.unmatched[0].reason, /已開賽/);
});

test('--commit 使用本機遠端，只提交盤口資料，成功保留被封鎖前的部分', async t => {
  const { root, cwd, dataDir, oddsFile } = await setup(t, true);
  const remote = join(root, 'remote.git');
  git(root, 'init', '--bare', '--initial-branch=main', remote);
  git(cwd, 'init', '--initial-branch=main');
  git(cwd, 'config', 'user.email', 'test@example.invalid');
  git(cwd, 'config', 'user.name', 'Test');
  const script = 'preview/phase1/scripts/fetch-lottery-lines.mjs';
  await mkdir(dirname(join(cwd,script)), { recursive:true });
  await mkdir(join(cwd,'football/scripts'), { recursive:true });
  await copyFile(new URL('./fetch-lottery-lines.mjs',import.meta.url),join(cwd,script));
  for (const leaf of ['football-pregame','nba-line-snapshots','lottery-capture-import','nfl-odds','odds','snapshot-nba-taiwan','sports','lottery-file-store','hockey-lottery','hockey','lottery-leagues']) {
    await symlink(fileURLToPath(new URL('./' + leaf + '.mjs',import.meta.url)),join(cwd,dirname(script),leaf + '.mjs'));
  }
  await symlink(fileURLToPath(new URL('../../../football/scripts/official-odds.mjs',import.meta.url)),
    join(cwd,'football/scripts/official-odds.mjs'));
  await writeFile(join(dataDir,'unrelated.json'),'{}\n');
  git(cwd,'add','.');
  git(cwd,'commit','-m','initial');
  git(cwd,'remote','add','origin',remote);
  git(cwd,'push','-u','origin','main');
  await writeFile(join(dataDir,'untracked.json'),'{}\n');
  const capture = join(root, 'capture.json');
  await writeFile(capture,JSON.stringify({
    ...sample,schema:3,calls:[],unclassified:[],stopped:'HTTP 403',days:sample.days.slice(0,2)
  }));
  const clock = join(root,'clock.mjs');
  await writeFile(clock,'Date.now = () => ' + sampleNow);
  const run = async () => {
    // The CLI passes stderr through to git, so capture it in a file both processes can write to.
    const path = join(root,'import.stderr');
    const log = await open(path,'w');
    let result;
    try {
      result = spawnSync(process.execPath,['--import',clock,script,'--input',capture,'--commit'],
        {cwd,stdio:['ignore','ignore',log.fd]});
    } finally {
      await log.close();
    }
    assert.ifError(result.error);
    const stderr = await readFile(path,'utf8');
    assert.equal(result.status,0,stderr);
    return stderr;
  };
  assert.match(await run(),/不完整.*403/);
  assert.equal((await parse(oddsFile))['200'].lotteryEventId,'1015');
  const committed = git(cwd,'diff-tree','--no-commit-id','--name-only','-r','HEAD').split('\n');
  assert.deepEqual(committed,[
    'football/official-odds-snapshots.json',
    'preview/phase1/data/lottery-raw/2026-12-06.json',
    'preview/phase1/data/lottery-raw/2026-12-07.json',
    'preview/phase1/data/nba-line-snapshots/2026-totals.json',
    'preview/phase1/data/nba-line-snapshots/2026.json',
    'preview/phase1/data/odds-history/nfl-2026.json'
  ]);
  const head = git(cwd,'rev-parse','HEAD');
  assert.equal(git(remote,'rev-parse','main'),head);
  assert.equal(git(cwd,'status','--porcelain'),'?? preview/phase1/data/untracked.json');
  await run();
  assert.equal(git(remote,'rev-parse','main'),head);
});

test('足球完整重送可從推送本文或成功的訂閱回應補回，略過導航及差量', async t => {
  const {refresh,navigation} = await parse(new URL('./fixtures/capture.football-refresh.sample.json',import.meta.url));
  const observedAt = new Date(Date.parse(capturedAt) + 1_000).toISOString();
  const input = {schema:3,capturedAt,taipeiToday:sample.taipeiToday,via:'hook',stopped:null,days:[],details:{},
    unclassified:[],calls:[{id:1,kind:'get',status:200,body:JSON.stringify(navigation)}],
    pushes:[{id:1,observedAt,transport:'websocket',body:JSON.stringify(refresh)}]};
  const options = await setup(t);
  const run = importer(t,options);
  for (const capture of [input,{...input,pushes:[],calls:[...input.calls,
    {id:2,kind:'subscribe',status:200,respondedAt:observedAt,body:JSON.stringify(refresh.data[0])}]}]) {
    const result = await run(capture,{dryRun:true});
    assert.equal(result.byDate['2026-12-07'].FBL.captured,1);
    assert.equal(result.byDate['2026-12-07'].FBL.rawStored,1);
    assert.equal(result.sports.FBL.raw[0].idfoevent,'91001.1');
    assert.match(result.incomplete,/_TOKEN_/);
  }
  const invalid = {...input,pushes:[],calls:[...input.calls,
    {id:2,kind:'subscribe',status:403,respondedAt:observedAt,body:JSON.stringify(refresh.data[0]),
      request:{contentIds:[{type:'eventListBySportTypeDay',id:'FBL/20261209/0/20/D'}]}},
    {id:3,kind:'get',status:200,body:JSON.stringify({errorType:'CONTENT_NOT_FOUND',
      data:['sportTypeByDate','202612100000/202612102359','ContentServiceImpl.get()']})}]};
  const missing = await run(invalid,{dryRun:true});
  assert.equal(missing.byDate['2026-12-09'].FBL.captured,0);
  assert.equal(missing.diagnostics.blockedCalls[0].callId,2);
  assert.deepEqual(missing.diagnostics.missingContent[0].contentIds,
    [{type:'sportTypeByDate',id:'202612100000/202612102359'}]);
});

async function dataHash(root) {
  const hash = createHash('sha256');
  const files = (await readdir(root,{recursive:true,withFileTypes:true}))
    .filter(item => item.isFile()).map(item => join(item.parentPath,item.name)).sort();
  for (const file of files) hash.update(file.slice(root.length)).update(await readFile(file));
  return hash.digest('hex');
}

test('試跑走完整寫入規劃，磁碟與鎖未變，可分辨足球保留、NHL 配對及 NFL 更新', async t => {
  const options = await setup(t);
  const nfl = detail.data;
  const start = new Date(nfl.tsstart).toISOString();
  const id = '3512611.1';
  const hky = nhlDetail.details[id].payload.data;
  const date = '2026-12-07';
  const seeded = structuredClone(schedule);
  seeded.leagues.push({id:'nfl',games:[fixture('300', start,
    {name:nfl.participantname_away.trim()}, {name:nfl.participantname_home.trim()})]});
  await writeFile(join(options.dataDir,'today.json'),JSON.stringify(seeded));
  await writeFile(join(options.dataDir,'hockey.json'),JSON.stringify({games:[
    {id:'nhl-test',start:hky.tsstart,status:'scheduled',away:{key:'SJS'},home:{key:'PIT'}}
  ]}));
  const realRun = importer(t,options);
  const input = structuredClone(sample);
  input.details[id] = nhlDetail.details[id].payload;
  await realRun(input);

  const stamp = new Date(Date.parse(capturedAt) + 60_000).toISOString();
  input.capturedAt = stamp;
  const football = await parse(options.oddsFile);
  const source = 'https://www.esportslottery.com.tw';
  football['200'] = {...football['200'],capturedAt:new Date(Date.parse(stamp) + 1_000).toISOString(),source,
    sourcePage:source + '/events/football/2026-12-07/test-1015'};
  await writeFile(options.oddsFile,JSON.stringify(football));
  const beforeData = await dataHash(options.root);
  const plan = await realRun(input,{dryRun:true});
  assert.equal(await dataHash(options.root),beforeData);
  assert.equal(plan.byDate[date].HKY.matched,1);
  assert.equal(plan.sports.HKY.matched[0].pageMarket.markets.total.line,6.5);
  assert.equal(plan.byDate[date].UFB.matched,1);
  assert.equal(plan.nfl[date].updated,1);
  assert.equal(plan.nflUpdates.find(row => row.listcode === '806').freshness,'newer');
  assert.equal(plan.byDate[date].FBL.preserved,1);
  assert.equal(plan.byDate[date].FBL.scoreboardPreserved,1);
  assert.equal(plan.byDate[date].BKB.matched,1);
  assert.ok(plan.changedFiles.some(file => file.endsWith('/odds-history/nfl-2026.json')));
  assert.ok(plan.changedFiles.some(file => file.endsWith('/nba-line-snapshots/2026.json')));
  await assert.rejects(realRun(input,{dryRun:true,commit:true}),/互斥/);
  await assert.rejects(realRun(undefined,{dryRun:true}),/需要 --input/);
  assert.equal(await dataHash(options.root),beforeData);
  const saved = await realRun(input);
  assert.deepEqual(saved.changedFiles,plan.changedFiles);
  assert.deepEqual(saved.byDate,plan.byDate);
});
