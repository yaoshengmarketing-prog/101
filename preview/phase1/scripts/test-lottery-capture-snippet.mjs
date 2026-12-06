import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const script = name => readFile(new URL('./lottery-capture-' + name + '.js', import.meta.url), 'utf8');
const snippet = await script('snippet');
const backup = await script('single');
const explore = await script('explore');
const origin = 'https://www.sportslottery.com.tw';
const path = '/services/content/get';
const list = { type: 'eventListBySportTypeDay', id: 'ALL/20261207/0/500/D' };
const sample = JSON.parse(await readFile(new URL('./fixtures/capture.v4-wire.sample.json', import.meta.url), 'utf8'));
const coupon = JSON.parse(await readFile(new URL('./fixtures/capture.v4-coupon.sample.json', import.meta.url), 'utf8'));
const [game] = sample.payload.data;
const iframe = 'https://www-talo-ssb-pr.sportslottery.com.tw';
const notificationUrl = 'wss://velnt-talo-ssb-pr.sportslottery.com.tw/notification/listen/123/session/websocket';
const notice = (...updates) => ({ notificationType: 'CONTENT_CHANGES', data: updates });
const snapshot = (contentId, change = sample.payload.data) =>
  ({ contentId, changeType: 'refreshed', version: sample.payload.version, change });
const wire = contentId => JSON.stringify({ contentId: { ...contentId, ignored: 'private' }, clientContext: { ignored: 'private' } });
const reply = payload => Response.json(payload, { headers: { 'Set-Cookie': 'private' } });
const tick = () => new Promise(resolve => setImmediate(resolve));

function mockPage(respond, host = origin) {
  const calls = [], downloads = [], revoked = [], logs = [];
  const events = new EventTarget();
  const created = new Map();
  let blob;
  class Element extends EventTarget {
    style = {};
    children = [];
    append(...children) { this.children.push(...children); }
    setAttribute() {}
    click() {
      if (this.download) downloads.push([this.download, this.href]);
      this.dispatchEvent(new Event('click'));
    }
  }
  class FakeXHR extends EventTarget {
    open(method, url) {
      this.method = method;
      this.url = url;
      this.readyState = 1;
      this.status = 0;
      this.responseText = '';
      this.mime = null;
      this.dispatchEvent(new Event('readystatechange'));
      return '原始開啟結果';
    }
    send(body) {
      calls.push({ url: this.url, method: this.method, body, receiver: this, args: [...arguments] });
      return '原始送出結果';
    }
    feed(text, { status = 200, type = 'application/x-ndjson' } = {}) {
      this.readyState = 3;
      this.status = status;
      this.mime = type;
      this.responseText = (this.responseText ?? '') + text;
      this.dispatchEvent(new Event('progress'));
    }
    getResponseHeader() { return this.mime; }
    finish({ status = 200, body, type = '' }) {
      this.readyState = 4;
      this.status = status;
      this.responseURL = new URL(this.url, origin).href;
      this.responseType = type;
      if (['json', 'blob', 'arraybuffer'].includes(type)) this.response = body;
      else this.responseText = body;
      this.dispatchEvent(new Event('readystatechange'));
      this.dispatchEvent(new Event('load'));
      this.dispatchEvent(new Event('loadend'));
    }
  }
  const messageTransport = () => class extends EventTarget {
    readyState = 1;
    constructor(url) { super(); this.url = url; }
    get onmessage() { return this.handler ?? null; }
    set onmessage(handler) {
      if (this.handler) this.removeEventListener('message', this.handler);
      this.handler = handler;
      if (handler) super.addEventListener('message', handler);
    }
    emit(data) { this.dispatchEvent(new MessageEvent('message', { data })); }
  };
  const context = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : ['2026-12-06T16:30:00Z'])); }
    },
    Intl, Blob, AbortSignal, TextEncoder, TextDecoder, Headers, FormData, URLSearchParams, Response, ArrayBuffer,
    URL: class extends URL {
      static createObjectURL(value) { blob = value; return 'blob:mock'; }
      static revokeObjectURL(value) { revoked.push(value); }
    },
    location: new URL(host === iframe ? '/daily-coupons' : '/sportsbook/daily-coupons', host),
    XMLHttpRequest: FakeXHR,
    WebSocket: messageTransport(),
    EventSource: messageTransport(),
    fetch(...args) {
      calls.push(args);
      return Reflect.apply(respond, this, args);
    },
    addEventListener: events.addEventListener.bind(events),
    setTimeout: queueMicrotask,
    console: {
      log: (...values) => logs.push(values),
      info: message => logs.push(message),
      warn: message => logs.push(message)
    },
    document: {
      body: { append(element) { created.set(element.id, element); } },
      getElementById: id => created.get(id),
      createElement: () => new Element(),
      get cookie() { assert.fail('不應讀取 cookie'); }
    },
    get localStorage() { assert.fail('旁聽不應讀取 localStorage'); }
  };
  context.window = context;
  const read = async () => JSON.parse(await blob.text());
  return { calls, downloads, revoked, logs, context, events, created, read, panel: () => created.get('lottery-capture-v4'),
    async capture() {
      created.get('lottery-capture-v4').children[2].children.at(-1).click();
      return read();
    } };
}

test('貼上和下載完全離線，保留 fetch 的 this、參數、原 Promise 和原回應', async () => {
  const payload = { ...sample.payload, data: [game, { idfoevent: '_TOKEN_' }] };
  const response = reply(payload);
  const pending = Promise.resolve(response);
  const seen = [];
  const page = mockPage(function (...args) {
    seen.push([this, args]);
    return args[0] === path ? pending : Promise.resolve(reply({ data: null }));
  }, iframe);
  const { context, calls, downloads, revoked, logs } = page;
  runInNewContext(snippet, context);
  assert.equal(calls.length, 0);
  assert.equal(logs.length, 1);
  assert.match(logs[0], /左上角.*貼上後才開始記錄/);
  assert.deepEqual(Object.fromEntries(['position', 'top', 'left', 'zIndex', 'width']
    .map(key => [key, page.panel().style[key]])), {
    position: 'fixed', top: '8px', left: '8px', zIndex: '2147483647', width: 'min(360px, 90vw)'
  });
  const [, toggle, controls] = page.panel().children;
  assert.equal(toggle.textContent, '收合');
  toggle.click();
  assert.equal(controls.hidden, true);
  toggle.click();
  assert.equal(controls.hidden, false);

  const headers = new Headers({ 'Content-Type': 'application/json', Authorization: 'private-header' });
  const options = { method: 'POST', body: wire(sample.contentId), headers };
  const receiver = {};
  const tail = Symbol('額外原始參數');
  assert.equal(context.fetch.call(receiver, path, options, tail), pending);
  assert.equal(seen[0][0], receiver);
  assert.deepEqual(seen[0][1], [path, options, tail]);
  assert.equal(seen[0][1][1], options);
  assert.equal(await pending, response);
  assert.deepEqual(await response.json(), payload);
  await context.fetch('https://example.invalid' + path);
  await context.fetch('/services/irrelevant');
  await tick();

  const capture = await page.capture();
  assert.equal(calls.length, 3);
  assert.equal(capture.schema, 3);
  assert.equal(capture.days.length, 1);
  assert.deepEqual(capture.days[0].payload, payload);
  assert.equal(capture.days[0].source, 'get');
  assert.deepEqual(capture.calls.map(call => [call.method, call.url, call.request.keys, call.status, JSON.parse(call.body)]),
    [['POST', iframe + path, ['contentId', 'clientContext'], 200, payload]]);
  assert.match(controls.children[1].textContent, /讀取 1／1/);
  assert.match(controls.children[2].textContent, /已分類清單 1　未分類 0/);
  assert.doesNotMatch(JSON.stringify(capture), /private|Set-Cookie/);
  assert.deepEqual(downloads, [['capture.json', 'blob:mock']]);
  assert.deepEqual(revoked, ['blob:mock']);
  const installed = context.fetch;
  runInNewContext(snippet, context);
  assert.equal(installed, context.fetch);
});

test('記錄所有內容路徑及狀態，支援批次、巢狀代號、網址查詢與未分類', async () => {
  const another = { type: 'eventListByDay', id: '20261208/0/500/D' };
  const onDay = date => ({ ...game, tsstart: date + 'T08:00:00+08:00' });
  const responses = [
    [sample, { contentId: another, data: { eventList: [onDay('2026-12-08')] } }],
    { data: { eventList: [onDay('2026-12-10')] } },
    { data: { date: '20261209', sport: 'HKY', eventList: [onDay('2026-12-09')] } },
    { data: [{ idfoevent: game.idfoevent }] },
    { message: '已取消' },
    { errorType: 'CONTENT_NOT_FOUND' },
    '<html>暫時無法讀取</html>'
  ];
  const page = mockPage(() => {
    const payload = responses.shift();
    return Promise.resolve(typeof payload === 'string' ? new Response(payload, { status: 403 }) : reply(payload));
  });
  runInNewContext(snippet, page.context);
  const fetch = page.context.fetch;
  const id = { ...sample.contentId, id: 'HKY/20261210/0/500/D/MEDIA[LIVESTR]' };
  await fetch('/SeRvIcEs/Content/GET/?t=1', {
    method: 'POST', body: JSON.stringify([{ requests: [sample.contentId] }, { contentId: another }])
  });
  await fetch('/services/content/subscribe?list=recent', {
    method: 'POST', body: JSON.stringify({ subscriptions: [{ contentId: id }] })
  });
  await fetch('/services/content/Auxiliary', { method: 'GET' });
  await fetch(path, { method: 'PUT', body: '無法解成 JSON' });
  await fetch('/services/content/unsubscribe', { method: 'DELETE' });
  await fetch(path + '?contentId=' + encodeURIComponent('eventListByDay#20261211/0/500/D'));
  await fetch(path, { method: 'POST', body: wire({ ...list, id: 'ALL/20261212/0/500/D' }) });
  await tick();
  const capture = await page.capture();
  assert.equal(capture.calls.length, 7);
  assert.equal(capture.calls[0].url, origin + '/SeRvIcEs/Content/GET/?t=1');
  assert.equal(capture.calls[0].request.shape, 'array');
  assert.deepEqual(capture.calls[0].request.keys, ['requests', 'contentId']);
  assert.equal(capture.calls[3].request.type, 'text/plain');
  assert.equal(capture.calls[4].method, 'DELETE');
  assert.equal(capture.calls[6].body, '<html>暫時無法讀取</html>');
  assert.match(capture.stopped, /20261212.*403/);
  assert.deepEqual(capture.counts, {
    get: { requests: 4, responses: 4 }, subscribe: { requests: 1, responses: 1 },
    unsubscribe: { requests: 1, responses: 1 }, other: { requests: 1, responses: 1 }
  });
  assert.deepEqual(capture.days.map(({ date, sport, status, source }) => [date, sport, status, source]).sort(), [
    ['2026-12-07', 'HKY', 'ok', 'get'], ['2026-12-08', 'HKY', 'ok', 'get'],
    ['2026-12-09', 'HKY', 'ok', 'other'], ['2026-12-10', 'HKY', 'ok', 'subscribe'],
    ['2026-12-11', 'ALL', 'empty', 'get']
  ]);
  assert.equal(capture.unclassified.length, 1);
  assert.match(capture.unclassified[0].reason, /缺少/);
});

test('Request、表單、Blob、ArrayBuffer、URLSearchParams 與原始串流本文', async () => {
  const page = mockPage(() => Promise.resolve(reply({ data: [game] })));
  const { context } = page;
  runInNewContext(snippet, context);
  const request = new Request(origin + path, { method: 'POST', body: wire(list) });
  const form = new FormData();
  form.set('contentId', JSON.stringify(list));
  form.set('ignored', 'private-form-value');
  const multipart = new Request(origin + path, { method: 'POST', body: form });
  const params = new URLSearchParams({ contentId: JSON.stringify(list) });
  const blob = new Blob([wire(list)], { type: 'application/json' });
  const bytes = new TextEncoder().encode(wire(list)).buffer;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(bytes)); controller.close(); } });
  const streamRequest = new Request(origin + path, {
    method: 'POST', body: new ReadableStream({ start(controller) {
      controller.enqueue(new Uint8Array(bytes)); controller.close();
    } }), duplex: 'half'
  });

  await Promise.all([request, multipart, streamRequest].map(input => context.fetch(input)));
  await Promise.all([form, params, blob, bytes, stream].map(body => context.fetch(path, { method: 'POST', body })));
  await tick();
  const capture = await page.capture();
  assert.equal(request.bodyUsed, false);
  assert.equal(multipart.bodyUsed, false);
  assert.equal(streamRequest.bodyUsed, false);
  assert.equal(stream.locked, false);
  assert.deepEqual(new Uint8Array(await new Response(stream).arrayBuffer()), new Uint8Array(bytes));
  assert.equal(capture.calls.length, 8);
  for (const call of capture.calls.slice(0, 7)) assert.ok(call.request.keys.includes('contentId'));
  assert.equal(capture.calls.at(-1).request.type, '串流本文');
  assert.deepEqual(capture.days.map(({ date, sport }) => [date, sport]), [
    ['2026-12-07', 'HKY'], ['2026-12-07', 'HKY']
  ]);
  assert.equal(capture.days.find(entry => !entry.contentId).callId, 8);
  assert.equal(capture.unclassified.length, 0);
  assert.doesNotMatch(JSON.stringify(capture), /private-form-value/);
});

test('優惠券依逐場的台北日期和球種拆分，同一天不同群組的清單分開保存', async () => {
  const second = { ...coupon, data: { ...coupon.data, idfwmarketgroup: '102.1', name: 'Main - Second',
    events: [{ ...coupon.data.events[0], idfoevent: '701.4' }] } };
  const responses = [reply(coupon), reply(second),
    new Response('<html><title>Just a moment...</title></html>', { status: 403 }),
    new Response(JSON.stringify(coupon), { status: 403 })];
  const page = mockPage(() => Promise.resolve(responses.shift()));
  runInNewContext(snippet, page.context);
  for (let index = 0; index < 4; index++) {
    await page.context.fetch(path, { method: 'POST', body: wire({ type: 'marketGroup', id: '1' }) });
  }
  await tick();
  const capture = await page.capture();
  assert.deepEqual(capture.days.map(({ date, sport, callId, source, marketGroup, payload }) =>
    [date, sport, callId, source, marketGroup.name, payload.data.map(row => row.idfoevent)]), [
    ['2026-12-06', 'HKY', 1, 'get', 'Main - Mixed', ['701.1']],
    ['2026-12-07', 'HKY', 1, 'get', 'Main - Mixed', ['701.2']],
    ['2026-12-07', 'FBL', 1, 'get', 'Main - Mixed', ['701.3']],
    ['2026-12-06', 'HKY', 2, 'get', 'Main - Second', ['701.4']]
  ]);
  assert.equal(capture.unclassified.length, 0);
  assert.equal(capture.calls[2].status, 403);
  assert.match(capture.calls[2].body, /Just a moment/);
});

test('可旁聽聯賽優惠券回應及分頁的完整推送，較早頁的資料仍保存', async () => {
  const group = { type:'eventGroup', id:'64236.1' };
  const id = page => ({ type:'pagedEventGroupByTournament', id:`202612060000/202612072359/ALL/10/${page}/64236.1` });
  const next = { ...game, idfoevent:'3512700.1' };
  const page = mockPage(() => Promise.resolve(reply({ data:{ idfwmarketgroup:group.id, events:[game] } })), iframe);
  const { context } = page;
  runInNewContext(snippet, context);
  await context.fetch(path, { method:'POST', body:wire(group) });
  await tick();
  const socket = new context.WebSocket(notificationUrl);
  socket.onmessage = () => {};
  socket.emit(JSON.stringify(notice(snapshot(id(0), { events:[game, { idfoevent:'_TOKEN_' }] }))));
  socket.emit(JSON.stringify(notice(snapshot(id(1), { events:[next] }))));
  await tick();
  const capture = await page.capture();
  const compact = ({ contentId, source, listIncomplete, payload }) =>
    [contentId.id, source, listIncomplete ?? false, payload.data.map(row => row.idfoevent)];
  assert.deepEqual(capture.days.map(compact), [
    [group.id, 'get', false, [game.idfoevent]],
    [id(0).id, 'websocket', true, [game.idfoevent, '_TOKEN_']],
    [id(1).id, 'websocket', false, [next.idfoevent]]
  ]);
  assert.equal(capture.pushes.length, 2);
  assert.equal(page.calls.length, 1);
});

test('XHR 文字、JSON、Blob 與二進位回應，原本事件與回傳值保持可用', async () => {
  const page = mockPage(() => assert.fail('XHR 旁聽不會另外呼叫 fetch'));
  const { context } = page;
  runInNewContext(snippet, context);
  const xhr = new context.XMLHttpRequest();
  const results = [];
  xhr.addEventListener('load', () => results.push(xhr.status));
  assert.equal(xhr.open('POST', path, true), '原始開啟結果');
  const data = new Blob([wire(list)], { type: 'application/json' });
  assert.equal(xhr.send(data), '原始送出結果');
  xhr.finish({ body: JSON.stringify(sample.payload) });

  const contentId = { type: 'event', id: game.idfoevent };
  const detailPayload = { version: 8, data: game };
  xhr.open('POST', iframe + path);
  xhr.send(wire(contentId));
  xhr.finish({ type: 'json', body: detailPayload });
  detailPayload.version = -1;

  const next = { ...list, id: 'ALL/20261208/0/500/D' };
  for (const [type, body] of [['blob', new Blob([JSON.stringify(sample.payload)])],
    ['arraybuffer', new TextEncoder().encode(JSON.stringify(sample.payload)).buffer]]) {
    xhr.open('POST', path);
    xhr.send(wire(next));
    xhr.finish({ type, body });
  }
  await tick();
  const capture = await page.capture();
  assert.deepEqual(results, [200, 200, 200, 200]);
  assert.equal(page.calls.length, 4);
  assert.equal(page.calls[0].body, data);
  assert.equal(page.calls[0].receiver, xhr);
  assert.deepEqual(capture.calls.map(call => call.transport), Array(4).fill('xhr'));
  assert.equal(capture.days.length, 2);
  assert.equal(capture.details[contentId.id].payload.version, 8);
  assert.equal(capture.calls[1].request.keys[0], 'contentId');
});

test('訂閱串流分段傳來清單時立刻分類，並保留完整本文及原頁面複本', async () => {
  let feed;
  const stream = new ReadableStream({ start(controller) { feed = controller; } });
  const response = new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } });
  const page = mockPage(() => Promise.resolve(response));
  runInNewContext(snippet, page.context);
  const sameResponse = await page.context.fetch('/services/content/subscribe', {
    method: 'POST', body: wire(list)
  });
  const first = 'data: ' + JSON.stringify({ data: [game] }) + '\r\n\r\n';
  const next = { type: 'eventListByDay', id: '20261208/0/500/D' };
  const second = 'data: {"contentId":' + JSON.stringify(next) + ',\n' +
    'data: "data":' + JSON.stringify({ eventList: [game] }) + '}\n\n';
  for (const text of [first.slice(0, 18), first.slice(18), second]) feed.enqueue(new TextEncoder().encode(text));
  await tick();
  let capture = await page.capture();
  assert.equal(capture.calls[0].finished, undefined);
  assert.equal(capture.calls[0].frames, 2);
  assert.equal(capture.days.length, 2);
  feed.close();
  assert.equal(sameResponse, response);
  assert.equal(await sameResponse.text(), first + second);
  await tick();
  capture = await page.capture();
  assert.equal(capture.calls[0].body, first + second);
  assert.equal(capture.calls[0].finished, true);

  const xhr = new page.context.XMLHttpRequest();
  xhr.open('POST', '/services/content/subscribe');
  xhr.send(wire(list));
  const row = JSON.stringify({ data: [game] });
  xhr.feed(row.slice(0, 10));
  xhr.feed(row.slice(10) + '\n');
  await tick();
  assert.equal((await page.capture()).calls[1].frames, 1);
  xhr.finish({ body: row + '\n' });
});

test('已開啟的 SockJS WebSocket 和之後的新連線只旁聽公開清單', async () => {
  const page = mockPage(() => Promise.resolve(reply({ subscribed: true })), iframe);
  const { context } = page;
  const existing = new context.WebSocket(notificationUrl);
  const unrelated = new context.WebSocket('wss://example.invalid/notification/listen/websocket');
  const original = [];
  const handler = function (event) { original.push([this, event.data]); };
  existing.onmessage = handler;
  runInNewContext(snippet, context);
  assert.equal(page.panel().接上通知([existing, unrelated]), '已接上 1 條通知連線');
  assert.equal(page.panel().接上通知(existing), '已接上 1 條通知連線');
  assert.equal(existing.onmessage, handler);
  assert.equal(page.calls.length, 0);
  await context.fetch('/services/content/subscribe', { method: 'POST', body: wire(sample.contentId) });
  const id = { ...sample.contentId, id: 'HKY/20261207/0/500/D/MEDIA[LIVESTR]' };
  const text = 'a' + JSON.stringify([JSON.stringify(notice(
    snapshot(id, { events: [game] }),
    snapshot({ type: 'market', id: 'private-market-marker' })
  ))]);
  existing.emit(text);
  unrelated.emit(text);
  const n = new context.WebSocket(notificationUrl);
  n.addEventListener('message', handler);
  n.onmessage = handler;
  n.emit(JSON.stringify(notice({ contentId: id, changeType: 'added', change: { ...game, idfoevent: '2.2' } })));
  n.emit(JSON.stringify(notice({ contentId: { type: 'market', id: 'private-market-marker' }, changeType: 'changed' })));
  n.emit(JSON.stringify({ notificationType: 'LISTENING_STARTED', data: 'private-subscriber' }));
  await tick();
  const capture = await page.capture();
  assert.deepEqual(capture.notification, { existing: 1, connections: 2, messages: 3 });
  assert.equal(original[0][0], existing);
  assert.equal(original[0][1], text);
  assert.equal(capture.calls[0].body, '{"subscribed":true}');
  assert.equal(capture.days.length, 1);
  assert.equal(capture.days[0].source, 'websocket');
  assert.equal(capture.days[0].pushId, 1);
  assert.deepEqual(capture.days[0].payload, sample.payload);
  assert.equal(capture.pushes.length, 2);
  assert.equal(JSON.parse(capture.pushes[1].body).data[0].changeType, 'added');
  assert.doesNotMatch(JSON.stringify(capture), /private-market-marker|private-subscriber/);
});

test('通知服務的 XHR 串流與 EventSource 備援都能擷取', async () => {
  const page = mockPage(() => assert.fail('通知旁聽不會另外呼叫 fetch'));
  const { context } = page;
  runInNewContext(snippet, context);
  const target = notificationUrl.replace('wss:', 'https:');
  const xhr = new context.XMLHttpRequest();
  xhr.open('POST', target.replace('websocket', 'xhr_streaming'));
  xhr.send();
  const frame = 'a' + JSON.stringify([JSON.stringify(notice(snapshot(sample.contentId)))]) + '\n';
  xhr.feed('o\n' + frame.slice(0, 20));
  xhr.feed(frame.slice(20));
  const other = { ...list, id: 'ALL/20261208/0/500/D' };
  const eventSource = new context.EventSource(target.replace('websocket', 'eventsource'));
  eventSource.onmessage = () => {};
  eventSource.emit('a' + JSON.stringify([JSON.stringify(notice(snapshot(other)))]));
  const capture = await page.capture();
  assert.equal(page.calls.length, 1);
  assert.deepEqual(capture.days.map(entry => entry.source), ['xhr-notification', 'eventsource']);
});

test('超量回應留下狀態和已辨識的鍵，頁面仍可讀完整回應', async () => {
  const body = JSON.stringify({ data: 'a'.repeat(4 * 1024 * 1024) });
  const page = mockPage(() => Promise.resolve(new Response(body)));
  runInNewContext(snippet, page.context);
  const response = await page.context.fetch(path);
  assert.equal(await response.text(), body);
  await tick();
  const capture = await page.capture();
  assert.equal(capture.calls[0].status, 200);
  assert.equal(capture.calls[0].body, null);
  assert.equal(capture.calls[0].truncated, true);
  assert.deepEqual(capture.calls[0].responseKeys, ['data']);
  assert.equal(capture.limits.omitted, 1);
  assert.match(page.panel().children[2].children[4].textContent, /超過容量/);
});

test('原生錯誤、先前保存的 fetch 與整頁重載保持原有行為', async () => {
  const error = Error('原頁面斷線');
  const page = mockPage(() => Promise.reject(error));
  const { context, events, logs } = page;
  const cached = context.fetch;
  runInNewContext(snippet, context);
  await assert.rejects(cached(path), error);
  assert.deepEqual((await page.capture()).calls, []);
  await assert.rejects(context.fetch(path), error);
  await tick();
  const capture = await page.capture();
  assert.equal(capture.calls[0].status, 0);
  assert.equal(capture.counts.get.responses, 0);
  events.dispatchEvent(new Event('pagehide'));
  assert.match(logs.at(-1), /整頁離開後請重貼/);
  const reloaded = mockPage(() => assert.fail('載入片段時不應請求'));
  runInNewContext(snippet, reloaded.context);
  assert.deepEqual((await reloaded.capture()).calls, []);
});

test('官網三個網域皆可安裝，其他網域完全不安裝', () => {
  for (const host of [origin, iframe, 'https://sportslottery.com.tw', 'https://example.invalid']) {
    const page = mockPage(() => assert.fail('安裝時不應呼叫原生 fetch'), host);
    const originalFetch = page.context.fetch;
    runInNewContext(snippet, page.context);
    assert.equal(Boolean(page.panel()), host !== 'https://example.invalid');
    assert.equal(originalFetch === page.context.fetch, host === 'https://example.invalid');
  }
});

test('手動備援只送一筆同源 ALL，區分正常與 403', async () => {
  for (const blocked of [false, true]) {
    const { context, calls, read } = mockPage(() => Promise.resolve(blocked ?
      new Response('<html>challenge</html>', { status: 403 }) : reply({ data: [game] })));
    await runInNewContext(backup, context);
    assert.equal(calls.length, 1);
    const [[url, options]] = calls;
    assert.equal(url, path);
    assert.equal(options.credentials, 'same-origin');
    assert.deepEqual(JSON.parse(options.body).contentId, list);
    const capture = await read();
    assert.equal(capture.days.length, 1);
    if (blocked) {
      assert.equal(capture.days[0].payload, null);
      assert.match(capture.stopped, /403/);
    } else {
      assert.deepEqual(capture.days[0].payload, { data: [game] });
      assert.equal(capture.stopped, null);
    }
  }
});

test('探索版只輸出疑似公開賽事鍵名和容量中繼資料', async () => {
  const { context, logs } = mockPage(() => assert.fail('探索版不應請求'));
  const localKeys = ['sports.cache', 'sessionToken'];
  Object.defineProperties(context, {
    localStorage: { value: { length: localKeys.length, key: i => localKeys[i], getItem: () => assert.fail('不得讀值') } },
    __SPORTS_STORE__: { get() { assert.fail('不得解參照全域狀態'); } },
    userStore: { get() { assert.fail('不得讀取帳號資料'); } }
  });
  context.indexedDB = {
    databases: async () => [{ name: 'eventsCache', version: 1 }, { name: 'sessionCache', version: 1 }],
    open: () => assert.fail('不得開啟資料庫')
  };
  context.navigator = { storage: { estimate: async () => ({ usage: 200, usageDetails: { indexedDB: 80 } }) } };
  context.performance = { getEntriesByType: () => [
    { name: origin + path + '?private=1', initiatorType: 'fetch' },
    { name: origin + '/assets/arbitrary-private-path.json', initiatorType: 'fetch' }
  ] };
  await runInNewContext(explore, context);
  const [title, metadata] = logs[0];
  assert.match(title, /唯讀探索/);
  const serialized = JSON.stringify(metadata);
  assert.match(serialized, /__SPORTS_STORE__|sports.cache|eventsCache/);
  assert.doesNotMatch(serialized, /userStore|sessionToken|sessionCache|private/);
  assert.equal(metadata.indexedDBUsageBytes, 80);
});

test('足球訂閱只回版本時，接上既有通知後才收到完整清單，403 留安全代號', async () => {
  const {refresh,navigation} = JSON.parse(await readFile(new URL('./fixtures/capture.football-refresh.sample.json',
    import.meta.url),'utf8'));
  const contentId = refresh.data[0].contentId;
  const page = mockPage((url) => Promise.resolve(url === path ? reply(navigation) :
    url.endsWith('/subscribe') ? reply({version:1}) : new Response('challenge',{status:403})),iframe);
  const {context} = page;
  const socket = new context.WebSocket(notificationUrl);
  runInNewContext(snippet, context);
  assert.equal(page.panel().接上通知([socket]),'已接上 1 條通知連線');
  await context.fetch(path,{method:'POST',body:wire({type:'sportTypeByDate',id:'202612070000/202612072359'})});
  const body = JSON.stringify({contentId,subscriberId:'private-subscriber',clientContext:{ipAddress:'private-ip'}});
  await context.fetch('/services/content/subscribe',{method:'POST',body});
  await context.fetch('/services/content/unsubscribe',{method:'POST',body});
  await tick();
  assert.equal((await page.capture()).days.length,0);
  socket.emit(JSON.stringify(refresh));
  const capture = await page.capture();
  assert.deepEqual(capture.calls[0].request.contentIds,[{type:'sportTypeByDate',id:'202612070000/202612072359'}]);
  assert.deepEqual(capture.calls.at(-1).request.contentIds,[contentId]);
  assert.equal(capture.calls.at(-1).status,403);
  assert.equal(capture.days.length,1);
  const [day] = capture.days;
  assert.deepEqual([day.sport,day.date,day.listIncomplete,day.payload.data[0].idfoevent],
    ['FBL','2026-12-07',true,'91001.1']);
  assert.match(page.panel().children[2].children[3].textContent,/2026-12-07 FBL 1 場/);
  assert.doesNotMatch(JSON.stringify(capture),/private-subscriber|private-ip/);
});
