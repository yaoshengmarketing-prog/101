import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const snippet = await readFile(new URL('./lottery-capture-snippet.js', import.meta.url), 'utf8');
const endpoint = 'https://www-talo-ssb-pr.sportslottery.com.tw/services/content/get';
const today = '2026-12-07';
const empty = () => Response.json({ errorType: 'CONTENT_NOT_FOUND', data: 'n/a' });
const reply = (...data) => Response.json({ data }, { headers: { 'Set-Cookie': 'example=private' } });
const event = (idfoevent, idfosporttype, markets = [{ ismainline: true }]) => ({ idfoevent, idfosporttype, markets });

async function run(fetch, code = snippet) {
  const calls = [], logs = [], clicks = [], revoked = [];
  let now = Date.parse('2026-12-06T16:30:00Z');
  let blob;
  const context = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
    },
    Intl, Blob, AbortSignal,
    URL: {
      createObjectURL(value) { blob = value; return 'blob:mock'; },
      revokeObjectURL(value) { revoked.push(value); }
    },
    fetch(url, options) {
      assert.equal(options.method, 'POST');
      assert.deepEqual(Object.keys(options.headers), ['Content-Type']);
      const { contentId, clientContext } = JSON.parse(options.body);
      assert.deepEqual(clientContext, { language: 'ZH', ipAddress: '0.0.0.0' });
      const request = { ...contentId, url, credentials: options.credentials, time: now };
      calls.push(request);
      return fetch(request, calls.length);
    },
    setTimeout(callback, ms) { now += ms; queueMicrotask(callback); },
    console: { log: message => logs.push(message) },
    document: {
      createElement(tag) {
        assert.equal(tag, 'a');
        return { click() { clicks.push([this.download, this.href]); } };
      },
      get cookie() { assert.fail('不應讀取 cookie'); }
    },
    get localStorage() { assert.fail('不應讀取 localStorage'); }
  };
  await runInNewContext(code, context);
  assert.deepEqual(clicks, [['capture.json', 'blob:mock']]);
  assert.deepEqual(revoked, ['blob:mock']);
  assert.equal(blob.type, 'application/json');
  const body = await blob.text();
  assert.doesNotMatch(body, /cookie|localStorage|example=private|headers/i);
  for (let i = 1; i < calls.length; i++) assert.ok(calls[i].time - calls[i - 1].time >= 1500);
  return { capture: JSON.parse(body), calls, logs };
}

test('以台北日期擷取五天，保留本文，並依指定順序嘗試連線', async () => {
  const game = event('1.1', 'HKY');
  const { capture, calls, logs } = await run((request, i) => {
    if (i === 1) throw new TypeError('CORS');
    if (i === 2) return Response.json({}, { status: 404 });
    return i === 3 ? reply(game) : empty();
  });
  assert.equal(capture.taipeiToday, today);
  assert.equal(capture.capturedAt, '2026-12-06T16:30:00.000Z');
  assert.equal(capture.via, 'relative');
  assert.equal(capture.stopped, null);
  assert.deepEqual(capture.days[0].payload.data, [game]);
  assert.deepEqual(capture.days.map(day => day.date), ['07','08','09','10','11'].map(d => '2026-12-' + d));
  assert.deepEqual(calls.slice(0, 3).map(({url, credentials, id}) => [url, credentials, id]), [
    [endpoint,'include','ALL/20261207/0/500/D'],
    [endpoint,'omit','ALL/20261207/0/500/D'],
    ['/services/content/get','same-origin','ALL/20261207/0/500/D']
  ]);
  assert.equal(calls.length, 7);
  assert.match(logs[0], /已下載：5 天、1 場、詳情 0 筆/);
});

for (const [reason, blocked] of [
  ['403', () => new Response(null, { status: 403 })],
  ['429', () => new Response(null, { status: 429 })],
  ['HTML', () => new Response('<html>Just a moment</html>', { headers: { 'Content-Type': 'text/plain' } })]
]) {
  test('遇到 ' + reason + ' 即停止並下載已取得的部分', async () => {
    const { capture, calls, logs } = await run((request, i) => i === 1 ? reply(event('1.1', 'HKY')) : blocked());
    assert.equal(calls.length, 2);
    assert.equal(capture.via, 'absolute-include');
    assert.equal(capture.days[1].payload, null);
    assert.equal(capture.days[1].status, 'blocked');
    assert.match(capture.stopped, new RegExp(reason));
    assert.match(logs[0], /1 天、1 場.*不完整/);
  });
}

test('_TOKEN_ 回退查已知與本輪新出現的球種，僅補抓缺主盤的單場', async () => {
  const noMain = event('1.1', 'HKY', [{ ismainline: false }]);
  const noMarkets = event('2.1', 'XYZ', []);
  const hasMain = event('3.1', 'UFB');
  const detail = event('1.1', 'HKY');
  const { capture, calls, logs } = await run(({ type, id }) => {
    if (type === 'event') return id === detail.idfoevent ? Response.json({ data: detail }) : empty();
    if (id.startsWith('ALL/20261207')) return reply(noMain, hasMain, { idfoevent: '_TOKEN_' });
    if (id.startsWith('ALL/20261208')) return reply(noMarkets);
    if (id.startsWith('HKY/')) return reply(noMain);
    return empty();
  });
  assert.deepEqual(capture.days.slice(5).map(day => day.sport),
    ['FBL','BKB','UFB','HKY','TNS','HBL','RBU','VBL','BAD','GLF','XYZ']);
  assert.deepEqual(calls.filter(row => row.type === 'event').map(row => row.id), ['1.1','2.1']);
  assert.deepEqual(capture.details, { '1.1': { data: detail } });
  assert.match(capture.stopped, /2\.1 詳情未掛牌/);
  assert.match(logs[0], /5 天、3 場、詳情 1 筆/);
});

test('最多查 30 筆詳情、整輪跨連線方式最多送 60 筆', async () => {
  const games = Array.from({ length: 31 }, (_, i) => event(i + '.1', 'HKY', []));
  const detailLimit = await run(({ type, id }) => {
    if (type === 'event') return Response.json({ data: event(id, 'HKY') });
    return id.startsWith('ALL/20261207') ? reply(...games) : empty();
  });
  assert.equal(Object.keys(detailLimit.capture.details).length, 30);
  assert.match(detailLimit.capture.stopped, /30 筆上限/);
  const requestLimit = await run(({ id }, i) => {
    if (i <= 2) throw new TypeError('CORS');
    if (id.startsWith('ALL/')) return reply(...['AA','AB','AC'].map((code, n) => event(n + '.1', code)),
      { idfoevent: '_TOKEN_' });
    return empty();
  });
  assert.equal(requestLimit.calls.length, 60);
  assert.equal(requestLimit.capture.via, 'relative');
  assert.match(requestLimit.capture.stopped, /60 筆請求上限/);
});
