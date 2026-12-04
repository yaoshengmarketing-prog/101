import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectNflOdds, verifyNflHistory } from './nfl-odds.mjs';
import dayList from './fixtures/nfl-daylist-20261207.json' with { type: 'json' };
import event806 from './fixtures/nfl-event-3511787-806.json' with { type: 'json' };
import event810 from './fixtures/nfl-event-3511831-810.json' with { type: 'json' };

const origin = 'https://www-talo-ssb-pr.sportslottery.com.tw';
const historyName = 'nfl-2026.json';
const readHistory = out => readFile(join(out, 'odds-history', historyName), 'utf8');
const readStatus = async out => JSON.parse(await readFile(join(out, 'nfl-odds-status.json'), 'utf8'));
const noWait = async () => {};
const reply = (response, status = 200) => ({ stdout: JSON.stringify(response) + '\n' + status });
const notFound = (status = 404) => reply({ errorType: 'CONTENT_NOT_FOUND' }, status);
const byCode = (history, code) => history.games.find(game => game.taiwan.code === code);
const moneyline = event => event.markets.find(row => row.externalreference === '219');

async function dataDirectory(t) {
  const out = await mkdtemp(join(tmpdir(), 'nfl-odds-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  return out;
}

function curlStub(respond) {
  return async (command, args) => {
    assert.equal(command, 'curl');
    assert.equal(args[args.indexOf('--request') + 1], 'POST');
    assert.ok(args.includes('Content-Type: application/json'));
    assert.ok(args.includes(`Origin: ${origin}`));
    assert.ok(args.includes(`Referer: ${origin}/daily-coupons`));
    assert.equal(args.at(-1), origin + '/services/content/get');
    const body = JSON.parse(args[args.indexOf('--data-binary') + 1]);
    assert.deepEqual(body.clientContext, { language: 'ZH', ipAddress: '0.0.0.0' });
    return respond(body.contentId);
  };
}

function fixtureSource({ list = dayList.data, details = [event806.data, event810.data], otherDay = () => notFound() } = {}) {
  return ({ type, id }) => {
    if (type === 'eventListBySportTypeDay') return id === 'UFB/20261207/0/500/D' ? reply({ data: list }) : otherDay(id);
    assert.equal(type, 'event');
    const data = details.find(row => row.idfoevent === id) ?? list.find(row => row.idfoevent === id);
    assert.ok(data, id);
    return reply({ data });
  };
}

test('真實樣本的 12 場全部入庫，810 全場不讓分保持 null', async t => {
  const out = await dataDirectory(t);
  const calls = [], waits = [];
  const options = { out, date: '2026-12-04', runCurl: curlStub(query => {
    calls.push(query);
    return fixtureSource({ otherDay: () => notFound(200) })(query);
  }), wait: async ms => { waits.push(ms); } };
  const result = await collectNflOdds(options);
  assert.equal(result.status, '已取得');
  assert.equal(result.games, 12);
  assert.equal(result.retries, 0);
  assert.equal(result.changed.length, 2);
  assert.deepEqual(result.issues, []);
  assert.deepEqual(calls, [
    ...['04', '05', '06', '07'].map(date => ({ type: 'eventListBySportTypeDay', id: `UFB/202612${date}/0/500/D` })),
    ...dayList.data.map(row => ({ type: 'event', id: row.idfoevent })),
    { type: 'eventListBySportTypeDay', id: 'UFB/20261208/0/500/D' },
  ]);
  assert.deepEqual(waits, Array(16).fill(1500));
  assert.deepEqual(result.days.map(row => row.status), ['未掛牌', '未掛牌', '未掛牌', '已取得', '未掛牌']);
  assert.match((await readStatus(out)).observations[0], /資料介面 12 場；頁面標題 11 場，810 無全場不讓分/);

  const history = JSON.parse(await readHistory(out));
  verifyNflHistory(historyName, history);
  assert.deepEqual(history.games.map(row => Number(row.taiwan.code)).sort(), Array.from({ length: 12 }, (_, i) => 802 + i));
  for (const [code, away, home] of [['802', 1.23, 2.80], ['805', 2.07, 1.45], ['806', 2.70, 1.25], ['808', 1.18, 3.10]]) {
    assert.deepEqual(byCode(history, code).taiwan.open.moneyline, { away, home });
  }
  const game806 = byCode(history, '806');
  assert.equal(game806.id, '3511787.1');
  assert.equal(game806.start, '2026-12-06T18:00:00.000Z');
  assert.equal(game806.away, '洛杉磯電光');
  assert.equal(game806.home, '坦帕灣海盜');
  assert.deepEqual(game806.taiwan.open, game806.taiwan.close);
  assert.deepEqual(game806.taiwan.close, {
    spread: -6.5, total: 41.5, moneyline: { home: 1.25, away: 2.7 },
    spreadPrice: { home: 1.76, away: 1.66 }, totalPrice: { over: 1.73, under: 1.7 },
  });
  const { markets } = game806.taiwan;
  assert.equal(markets.length, 9);
  assert.deepEqual(markets.find(market => market.code === '66').options.map(option => option.handicap), [-3.5, 3.5]);
  assert.deepEqual(markets.find(market => market.code === '235').options.at(-1), { side: 'draw', name: '和局', price: 3.3 });
  assert.deepEqual(markets.find(market => market.code === '229').options, [
    { side: 'odd', name: '單', price: 1.58 }, { side: 'even', name: '雙', price: 1.86 },
  ]);
  assert.equal(markets.find(market => market.code === '228').name, '洛杉磯電光 大小 16.5');
  const game810 = byCode(history, '810');
  assert.equal(game810.taiwan.open.moneyline, null);
  assert.equal(game810.taiwan.close.moneyline, null);
  assert.equal(game810.taiwan.close.spread, -16.5);
  assert.equal(game810.taiwan.close.total, 35.5);
  assert.equal(game810.taiwan.markets.length, 8);

  assert.deepEqual((await collectNflOdds(options)).changed, []);
});

test('開盤固定，終盤更新，同一運彩編號跨台北日期各自保存', async t => {
  const out = await dataDirectory(t);
  const options = { out, date: '2026-12-07', wait: noWait };
  await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
  const before = JSON.parse(await readHistory(out));
  const changed806 = structuredClone(event806.data);
  moneyline(changed806).selections[0].currentpriceup = '18';
  const sameCode = { ...changed806, idfoevent: '3512000.1', tsstart: '2026-12-08T00:30:00+08:00' };
  const changed810 = structuredClone(event810.data);
  const newMoneyline = structuredClone(moneyline(changed806));
  newMoneyline.selections[0].name = changed810.participantname_away;
  newMoneyline.selections[1].name = changed810.participantname_home;
  changed810.markets.push(newMoneyline);
  const result = await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource({
    details: [changed806, sameCode, changed810],
    otherDay: id => id === 'UFB/20261208/0/500/D' ? reply({ data: [sameCode] }) : notFound(),
  })) });
  assert.equal(result.games, 13);
  const history = JSON.parse(await readHistory(out));
  verifyNflHistory(historyName, history);
  const games806 = history.games.filter(game => game.taiwan.code === '806');
  assert.equal(games806.length, 2);
  assert.deepEqual(games806[0].taiwan.open, byCode(before, '806').taiwan.open);
  assert.equal(games806[0].taiwan.close.moneyline.away, 2.8);
  assert.equal(games806[1].id, '3512000.1');
  assert.equal(games806[1].taiwan.open.moneyline.away, 2.8);
  assert.equal(byCode(history, '810').taiwan.open.moneyline, null);
  assert.equal(byCode(history, '810').taiwan.close.moneyline.away, 2.8);
});

test('排除其他賽事與冠軍盤，回應截斷及玩法不符均記原因', async t => {
  const out = await dataDirectory(t);
  const game = structuredClone(event806.data);
  game.markets.find(row => row.externalreference === '219').name = '[上半場]不讓分';
  game.markets.find(row => row.externalreference.startsWith('223/')).selections[0].name = '洛杉磯電光 -6.5';
  game.markets.find(row => row.externalreference.startsWith('227/')).name = '洛杉磯電光 大小 23.5';
  const exclusions = ['美國國家橄欖球聯盟季前賽', '美國大學聯賽', 'NFL Draft', 'UFL']
    .map((tournamentname, i) => ({ ...game, idfoevent: `1${i}.1`, tournamentname }));
  const result = await collectNflOdds({ out, date: '2026-12-07', wait: noWait, runCurl: curlStub(fixtureSource({
    list: [game, ...exclusions, { ...game, idfoevent: '99.1', idfoeventtype: 'OUTRIGHT' }, { idfoevent: '_TOKEN_' }],
    details: [game],
  })) });
  assert.equal(result.status, '未完整');
  assert.equal(result.games, 1);
  assert.deepEqual(result.requests.filter(request => request.type === 'event').map(({ id }) => id), [game.idfoevent]);
  assert.match(result.issues.join('\n'), /_TOKEN_，未完整/);
  assert.match(result.issues.join('\n'), /219 .*玩法代碼與名稱不一致/);
  assert.match(result.issues.join('\n'), /223\/hcp=-6.5 .*選項線位與玩法線位不一致/);
  assert.match(result.issues.join('\n'), /227\/total=23.5 .*玩法代碼與名稱不一致/);
  const { taiwan } = byCode(JSON.parse(await readHistory(out)), '806');
  assert.equal(taiwan.close.moneyline, null);
  assert.equal(taiwan.close.spread, null);
  assert.equal(taiwan.close.total, 41.5);
  assert.ok(!taiwan.markets.some(market => market.code === '227'));
});

test('HTTP 403 與無效回應逐步重試，單場未取得沿用已存額外玩法', async t => {
  const out = await dataDirectory(t);
  const options = { out, date: '2026-12-07', wait: noWait };
  await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
  const before = JSON.parse(await readHistory(out));
  const waits = [];
  let attempts = 0;
  const result = await collectNflOdds({ ...options, wait: async ms => { waits.push(ms); }, runCurl: curlStub(query => {
    if (query.id === event806.data.idfoevent) return { stdout: '<html>Just a moment</html>\n403' };
    if (query.id === event810.data.idfoevent && ++attempts === 1) return { stdout: 'invalid\n200' };
    return fixtureSource()(query);
  }) });
  const failure = result.requests.find(row => row.id === event806.data.idfoevent);
  assert.equal(result.status, '未完整');
  assert.equal(result.retries, 5);
  assert.equal(failure.status, '本次未取得');
  assert.equal(failure.attempts.length, 5);
  assert.ok(failure.attempts.every(row => row.httpStatus === 403 && row.error === 'HTTP 403' && row.elapsedMs >= 0));
  assert.deepEqual(waits.filter(ms => ms !== 1500), [2000, 4000, 6000, 8000, 2000]);
  assert.deepEqual(byCode(JSON.parse(await readHistory(out)), '806'), byCode(before, '806'));
});

test('全部失敗保留歷史原始位元組，未掛牌也保留已存資料', async t => {
  const out = await dataDirectory(t);
  const options = { out, date: '2026-12-07', wait: noWait };
  const runCurl = curlStub(() => { throw Object.assign(new Error('timed out'), { code: 28, cmd: 'curl' }); });
  const freshFailure = await collectNflOdds({ ...options, runCurl });
  assert.equal(freshFailure.status, '本次未取得');
  assert.equal(freshFailure.games, null);
  assert.equal(freshFailure.retries, 20);
  assert.equal(freshFailure.requests.length, 5);
  assert.ok(freshFailure.days.every(row => row.games === null));
  await assert.rejects(readHistory(out), { code: 'ENOENT' });

  await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
  const before = await readHistory(out);
  const failure = await collectNflOdds({ ...options, runCurl });
  assert.equal(failure.changed.length, 1);
  assert.equal((await readStatus(out)).status, '本次未取得');
  assert.equal(await readHistory(out), before);
  assert.deepEqual((await collectNflOdds({ ...options, runCurl })).changed, []);

  const noListings = await collectNflOdds({ ...options, runCurl: curlStub(() => notFound()) });
  assert.equal(noListings.status, '未掛牌');
  assert.equal(noListings.games, 0);
  assert.equal(noListings.retries, 0);
  assert.equal(await readHistory(out), before);
});
