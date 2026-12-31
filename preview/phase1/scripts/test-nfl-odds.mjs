import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectNflOdds as collectOdds, importNflRawOdds, verifyNflHistory } from './nfl-odds.mjs';

import dayList from './fixtures/nfl-daylist-20261207.json' with { type: 'json' };
import event806 from './fixtures/nfl-event-3511787-806.json' with { type: 'json' };
import event810 from './fixtures/nfl-event-3511831-810.json' with { type: 'json' };
import raw806 from './fixtures/nfl-lottery-raw-806.sample.json' with { type: 'json' };

const collectNflOdds = options => collectOdds({ now:() => new Date('2026-12-05T02:05:00Z'), ...options });
const origin = 'https://www-talo-ssb-pr.sportslottery.com.tw';
const historyName = 'nfl-2026.json';
const readHistory = out => readFile(join(out, 'odds-history', historyName), 'utf8');
const readStatus = async out => JSON.parse(await readFile(join(out, 'nfl-odds-status.json'), 'utf8'));
const noWait = async () => {};
const httpReply = (body, status = 200, headers = '', prefix = '') => ({
  stdout: prefix + `HTTP/2 ${status}\r\n${headers}\r\n${body}\n${status}`,
});
const reply = (response, status = 200) => httpReply(JSON.stringify(response), status);
const notFound = (status = 404) => reply({ errorType: 'CONTENT_NOT_FOUND' }, status);
const byCode = (history, code) => history.games.find(game => game.taiwan.code === code);
const moneyline = event => event.markets.find(row => row.externalreference === '219');

test.beforeEach(t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-04T12:00:00Z') });
});

async function dataDirectory(t) {
  const out = await mkdtemp(join(tmpdir(), 'nfl-odds-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  return out;
}

function curlStub(respond) {
  return async (command, args, options) => {
    assert.equal(command, 'curl');
    assert.equal(args[args.indexOf('--request') + 1], 'POST');
    assert.equal(args[args.indexOf('--max-time') + 1], '15');
    assert.ok(args.includes('--include'));
    assert.equal(options.timeout, 16_000);
    assert.ok(args.includes('Content-Type: application/json'));
    assert.ok(args.includes('Accept: application/json, text/plain, */*'));
    assert.ok(args.includes('User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36'));
    assert.ok(args.includes(`Origin: ${origin}`));
    assert.ok(args.includes(`Referer: ${origin}/daily-coupons`));
    const ua = args.findIndex(arg => arg.startsWith('User-Agent: '));
    assert.ok(ua > 0 && args[ua - 1] === '--header' && ua < args.indexOf('Accept: application/json, text/plain, */*'),
      'User-Agent 要排在 Accept 之前，否則 Cloudflare 會擋');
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
  }), wait: async ms => { waits.push(ms); }, now: () => new Date('2026-12-04T08:05:30Z') };
  const result = await collectNflOdds(options);
  assert.equal(result.status, '已取得');
  assert.equal(result.games, 12);
  assert.equal(result.retries, 0);
  assert.equal(result.checkedAt, '2026-12-04T16:05:30+08:00');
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
  assert.deepEqual(result.observations, []);

  await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
  const restored810 = byCode(JSON.parse(await readHistory(out)), '810');
  assert.equal(restored810.taiwan.close.moneyline, null);
  assert.deepEqual(restored810.taiwan.open, byCode(before, '810').taiwan.open);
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
  assert.equal(result.checkedAt, '2026-12-05T10:05:00+08:00');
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

for (const [name, httpStatus, response] of [
  ['403', 403, httpReply('Forbidden', 403)],
  ['cf-mitigated challenge', 503, httpReply('Unavailable', 503, 'Cf-Mitigated: CHALLENGE\r\n',
    'HTTP/1.1 200 Connection established\r\n\r\nHTTP/1.1 100 Continue\r\n\r\n')],
  ['HTTP 200 驗證頁', 200, httpReply('<!doctype html><html><title>Just a moment...</title></html>', 200,
    'Content-Type: text/html\r\n')],
]) {
  test(`${name} 立即中止整輪並寫入失敗時間，保留既有盤口`, async t => {
    const out = await dataDirectory(t);
    const options = { out, date: '2026-12-07', wait: noWait };
    await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
    const before = await readHistory(out);
    const calls = [];
    const checkedAt = '2026-12-05T16:05:00+08:00';
    const result = await collectNflOdds({
      ...options, now: () => new Date(checkedAt), wait: () => assert.fail('拒絕後不得等待重試'),
      runCurl: curlStub(query => { calls.push(query); return response; }),
    });
    assert.deepEqual(calls.map(query => query.id), ['UFB/20261207/0/500/D']);
    assert.equal(result.status, '來源拒絕存取');
    assert.equal(result.checkedAt, checkedAt);
    assert.equal(result.games, null);
    assert.equal(result.retries, 0);
    assert.equal(result.requests[0].attempts[0].httpStatus, httpStatus);
    assert.equal(result.days[0].status, result.status);
    assert.deepEqual(result.changed, [join(out, 'nfl-odds-status.json')]);
    assert.deepEqual(await readStatus(out), {
      status: result.status, games: null, checkedAt, observations: [],
      issues: [`${checkedAt} eventListBySportTypeDay UFB/20261207/0/500/D：來源拒絕存取（HTTP ${httpStatus}）`],
    });
    assert.equal(await readHistory(out), before);
  });
}

test('後續日期或單場明細遭拒，停止發送且不保存本輪已取得的盤口', async t => {
  const out = await dataDirectory(t);
  const options = { out, date: '2026-12-07', wait: noWait };
  const list = [event806.data, event810.data];
  const source = fixtureSource({ list });
  await collectNflOdds({ ...options, runCurl: curlStub(source) });
  const before = await readHistory(out);
  const firstDay = 'UFB/20261207/0/500/D';
  const laterDay = 'UFB/20261208/0/500/D';
  const detailIds = list.map(row => row.idfoevent);
  for (const expected of [[firstDay, ...detailIds, laterDay], [firstDay, ...detailIds]]) {
    const deniedId = expected.at(-1);
    const calls = [];
    const result = await collectNflOdds({
      ...options, now: () => new Date('2026-12-05T08:05:00Z'),
      runCurl: curlStub(query => {
        calls.push(query.id);
        if (query.id === deniedId) {
          throw Object.assign(new Error('curl timed out after headers'), {
            cmd: 'curl', code: 28, stdout: 'HTTP/2 403\r\nContent-Type: text/html\r\n\r\n',
          });
        }
        return source(query);
      }),
    });
    assert.deepEqual(calls, expected);
    assert.equal(result.status, '來源拒絕存取');
    assert.equal(result.retries, 0);
    assert.ok(result.issues.some(issue => issue.includes(deniedId) && issue.includes('HTTP 403')));
    assert.equal(await readHistory(out), before);
  }
});

test('暫時錯誤與無效回應逐步重試，單場失敗只更新每日清單提供的主盤', async t => {
  const out = await dataDirectory(t);
  const options = { out, date: '2026-12-07', wait: noWait };
  await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
  const before = JSON.parse(await readHistory(out));
  const list = structuredClone(dayList.data);
  const daily806 = list.find(row => row.listcode === '806');
  daily806.markets = daily806.markets.filter(row => row.externalreference.startsWith('225/'));
  daily806.markets[0].selections.find(row => row.name.startsWith('大 ')).currentpriceup = '80';
  const source = fixtureSource({ list });
  const waits = [];
  let attempts = 0;
  const result = await collectNflOdds({ ...options, wait: async ms => { waits.push(ms); }, runCurl: curlStub(query => {
    if (query.id === event806.data.idfoevent) return httpReply('<html>Service unavailable</html>', 503);
    if (query.id === event810.data.idfoevent && ++attempts === 1) return httpReply('invalid');
    return source(query);
  }) });
  const failure = result.requests.find(row => row.id === event806.data.idfoevent);
  assert.equal(result.status, '未完整');
  assert.equal(result.retries, 5);
  assert.equal(failure.status, '本次未取得');
  assert.equal(failure.attempts.length, 5);
  assert.ok(failure.attempts.every(row => row.httpStatus === 503 && row.error === 'HTTP 503' && row.elapsedMs >= 0));
  const backoffs = waits.filter(ms => ms !== 1500);
  const bases = [2000, 4000, 6000, 8000, 2000];
  assert.equal(backoffs.length, bases.length);
  assert.ok(backoffs.every((ms, i) => ms >= bases[i] && ms <= bases[i] + 500));
  assert.ok(waits.every(ms => ms >= 1000));
  const saved = byCode(before, '806').taiwan;
  const updated = byCode(JSON.parse(await readHistory(out)), '806').taiwan;
  assert.deepEqual(updated, {
    ...saved, close: { ...saved.close, totalPrice: { ...saved.close.totalPrice, over: 1.8 } },
  });
});

test('最慢重試可完成，超過整批預算會保存已取得的資料', async t => {
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  t.mock.method(Math, 'random', () => 0.9999);
  const out = await dataDirectory(t);
  const collect = list => {
    elapsed = 0;
    const counts = new Map();
    const source = fixtureSource({ list });
    return collectNflOdds({ out, date: '2026-12-04', wait: async ms => { elapsed += ms; }, runCurl: curlStub(query => {
      elapsed += 16_000;
      const attempt = (counts.get(query.id) ?? 0) + 1;
      counts.set(query.id, attempt);
      return attempt < 5 ? httpReply('Unavailable', 503) : source(query);
    }) });
  };
  const full = await collect(dayList.data);
  assert.equal(full.status, '已取得');
  assert.equal(full.requests.length, dayList.data.length + 5);
  assert.equal(full.retries, full.requests.length * 4);
  assert.equal(full.elapsedMs, 29 * 60_000 + 18_000);

  const extraGames = ['814', '815'].map(listcode => ({ ...event806.data, listcode, idfoevent: `${listcode}.1` }));
  const partial = await collect([...dayList.data, ...extraGames]);
  assert.equal(partial.status, '未完整');
  assert.ok(partial.elapsedMs <= 30 * 60_000);
  assert.ok(partial.issues.includes('已達本次抓取時間上限'));
  assert.equal(partial.requests.at(-1).attempts.length, 0);
  assert.equal(partial.retries, 69);
  const history = JSON.parse(await readHistory(out));
  assert.equal(history.games.length, dayList.data.length + extraGames.length);
  assert.equal(byCode(history, '814').taiwan.markets.length, 9);
});

test('部分清單更新後，保留已開賽及已從清單移除的場次', async t => {
  const out = await dataDirectory(t);
  t.mock.timers.setTime(Date.parse('2026-12-06T17:00:00Z'));
  const options = { out, wait: noWait, now:() => new Date() };
  await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource()) });
  const before = JSON.parse(await readHistory(out));
  t.mock.timers.setTime(Date.parse('2026-12-06T20:00:00Z'));
  const started = { ...event806.data, markets: [] };
  const remaining = structuredClone(dayList.data.find(row => row.listcode === '813'));
  moneyline(remaining).selections[0].currentpriceup = '0';
  const result = await collectNflOdds({ ...options, runCurl: curlStub(fixtureSource({
    list: [started, remaining], details: [started],
  })) });
  assert.equal(result.games, 2);
  const history = JSON.parse(await readHistory(out));
  assert.notDeepEqual(byCode(history, '813').taiwan.close, byCode(before, '813').taiwan.close);
  assert.deepEqual(history.games.filter(game => game.taiwan.code !== '813'),
    before.games.filter(game => game.taiwan.code !== '813'));
});

test('12 月 7 日的觀察不會出現在其他日期的抓取結果', async t => {
  const out = await dataDirectory(t);
  const options = { out, wait: noWait };
  const original = await collectNflOdds({ ...options, date: '2026-12-07', runCurl: curlStub(fixtureSource()) });
  assert.equal(original.observations.length, 1);

  const moveToNextDay = row => ({ ...row, tsstart: row.tsstart.replace('12-07', '12-08') });
  const list = dayList.data.map(moveToNextDay);
  const result = await collectNflOdds({ ...options, date: '2026-12-08', runCurl: curlStub(fixtureSource({
    list, details: [event806.data, event810.data].map(moveToNextDay),
    otherDay: id => id === 'UFB/20261208/0/500/D' ? reply({ data: list }) : notFound(),
  })) });
  assert.equal(result.games, 12);
  assert.deepEqual(result.observations, []);
  assert.deepEqual((await readStatus(out)).observations, []);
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
  assert.equal(failure.checkedAt, '2026-12-05T10:05:00+08:00');
  assert.equal(await readHistory(out), before);
  assert.deepEqual((await collectNflOdds({ ...options, runCurl })).changed, []);

  const noListings = await collectNflOdds({ ...options, runCurl: curlStub(() => notFound()) });
  assert.equal(noListings.status, '未掛牌');
  assert.equal(noListings.games, 0);
  assert.equal(noListings.retries, 0);
  assert.equal(await readHistory(out), before);
});

test('相同報價重抓也更新觀測時間，開賽後的盤口不補寫', async t => {
  const out = await dataDirectory(t);
  const options = { out, date:'2026-12-07', wait:noWait, runCurl:curlStub(fixtureSource()) };
  const first = await collectNflOdds(options);
  const before = byCode(JSON.parse(await readHistory(out)), '806');
  const second = await collectNflOdds({ ...options, now:() => new Date('2026-12-05T08:05:00Z') });
  assert.equal(first.checkedAt,'2026-12-05T10:05:00+08:00');
  assert.equal(second.checkedAt,'2026-12-05T16:05:00+08:00');
  assert.deepEqual(second.changed,[join(out,'odds-history',historyName),join(out,'nfl-odds-status.json')]);
  assert.deepEqual(byCode(JSON.parse(await readHistory(out)), '806'), { ...before, capturedAt:'2026-12-05T08:05:00.000Z' });

  const late = await dataDirectory(t);
  await collectNflOdds({ ...options, out:late, now:() => new Date('2026-12-07T18:00:00Z') });
  await assert.rejects(readHistory(late),{code:'ENOENT'});
});

test('離線 raw 較新才更新 NFL 終盤，保留開盤與優惠券未提供的玩法', async t => {
  const out = await dataDirectory(t);
  const file = join(out, 'raw.json');
  await writeFile(file, JSON.stringify(raw806));
  await collectNflOdds({ out, date:'2026-12-07', wait:noWait, runCurl:curlStub(fixtureSource()) });
  const before = byCode(JSON.parse(await readHistory(out)), '806');
  const historyFile = join(out, 'odds-history', historyName);
  assert.deepEqual(await importNflRawOdds(out, [file]), [historyFile]);
  const saved = byCode(JSON.parse(await readHistory(out)), '806');
  assert.deepEqual(saved, { ...before, capturedAt:raw806.games[0].lastObservedAt, taiwan:{
    ...before.taiwan,
    close:{
      spread:-5.5, total:41.5, moneyline:{ home:1.23, away:2.8 },
      spreadPrice:{ home:1.7, away:1.73 }, totalPrice:{ over:1.72, under:1.72 }
    }
  } });
  assert.deepEqual(await importNflRawOdds(out, [file]), []);
});

test('離線 raw 保留較新、同時刻或無法確定時間的既有歷史及戰情室', async t => {
  const out = await dataDirectory(t);
  const historyFile = join(out, 'odds-history', historyName), file = join(out, 'raw.json');
  await collectNflOdds({ out, date:'2026-12-07', wait:noWait, runCurl:curlStub(fixtureSource()) });
  const history = JSON.parse(await readHistory(out));
  const game = byCode(history, '806');
  game.source = 'scoreboard';
  const [row] = raw806.games;
  const saveRaw = lastObservedAt => writeFile(file, JSON.stringify({ ...raw806, games:[{ ...row, lastObservedAt }] }));
  for (const [prior, latest] of [
    ['2026-12-06T23:00:00+08:00', row.lastObservedAt],
    ['2026-12-06T22:38:54.427+08:00', row.lastObservedAt],
    ['2026-12-06T22:00:00+08:00', undefined],
    [undefined, row.lastObservedAt]
  ]) {
    game.capturedAt = prior;
    const before = JSON.stringify(history);
    await writeFile(historyFile, before);
    await saveRaw(latest);
    assert.deepEqual(await importNflRawOdds(out, [file]), []);
    assert.equal(await readHistory(out), before);
  }
});

test('離線 raw 跳過其他球種、非 NFL、缺觀測時間及開賽後資料', async t => {
  const out = await dataDirectory(t);
  const [row] = raw806.games;
  const file = join(out, 'raw.json');
  await writeFile(file, JSON.stringify({ ...raw806, games:[
    { ...row, idfosporttype:'HKY' },
    { ...row, tournamentname:'美國大學聯賽' },
    { ...row, lastObservedAt:undefined },
    { ...row, lastObservedAt:row.tsstart }
  ] }));
  assert.deepEqual(await importNflRawOdds(out, [file]), []);
  await assert.rejects(readHistory(out), { code:'ENOENT' });
});
