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
const game = { idfoevent: '1.1', idfosporttype: 'HKY', markets: [{ ismainline: true }] };
const wire = contentId => JSON.stringify({ contentId: { ...contentId, ignored: 'private' }, clientContext: { ignored: 'private' } });
const reply = payload => Response.json(payload, { headers: { 'Set-Cookie': 'private' } });
const tick = () => new Promise(resolve => setImmediate(resolve));

function mockPage(respond) {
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
      this.dispatchEvent(new Event('readystatechange'));
    }
    send(body) {
      calls.push({ url: this.url, method: this.method, body });
    }
    finish({ status = 200, body, type = '' }) {
      this.readyState = 4;
      this.status = status;
      this.responseURL = new URL(this.url, origin).href;
      this.responseType = type;
      if (type === 'json') this.response = body;
      else this.responseText = body;
      this.dispatchEvent(new Event('readystatechange'));
      this.dispatchEvent(new Event('load'));
    }
  }
  const context = {
    Date: class extends Date {
      constructor(...args) { super(...(args.length ? args : ['2026-12-06T16:30:00Z'])); }
    },
    Intl, Blob, AbortSignal, TextEncoder,
    URL: class extends URL {
      static createObjectURL(value) { blob = value; return 'blob:mock'; }
      static revokeObjectURL(value) { revoked.push(value); }
    },
    location: new URL('/sportsbook/daily-coupons', origin),
    XMLHttpRequest: FakeXHR,
    fetch(...args) {
      calls.push(args);
      return respond(...args);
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
  return { calls, downloads, revoked, logs, context, events, created, read: async () => JSON.parse(await blob.text()) };
}

test('fetch 只旁聽指定的公開 POST，原始 Promise 和回應保持可用', async () => {
  const payload = { version: 7, data: [game, { idfoevent: '_TOKEN_' }] };
  const response = reply(payload);
  const pending = Promise.resolve(response);
  const page = mockPage(url => url === path ? pending : Promise.resolve(reply(payload)));
  const { context, calls, created, downloads, revoked, read } = page;
  runInNewContext(snippet, context);
  assert.equal(calls.length, 0);
  const [summary, notice, navigation, download] = created.get('lottery-capture-v2').children;
  assert.equal(download.disabled, true);
  await context.fetch('/services/content/get-later', { method: 'POST', body: wire(list) });
  await context.fetch('https://example.invalid' + path, { method: 'POST', body: wire(list) });
  await context.fetch(path, { method: 'POST', body: wire({ type: 'account', id: 'private' }) });
  assert.equal(download.disabled, true);
  assert.equal(context.fetch(path, { method: 'POST', body: wire(list) }), pending);
  assert.equal(await pending, response);
  assert.deepEqual(await response.json(), payload);
  await tick();
  assert.match(summary.textContent, /1 天、1 場、1 筆清單/);
  assert.match(notice.textContent, /已攔到：ALL（HKY）／2026-12-07／1 場.*_TOKEN_/);
  assert.match(navigation.textContent, /重載前請先下載.*重貼/);
  download.click();
  const capture = await read();
  assert.deepEqual(capture, {
    schema: 2, via: 'hook', capturedAt: '2026-12-06T16:30:00.000Z', taipeiToday: '2026-12-07',
    days: [{
      date: '2026-12-07', sport: 'ALL', contentId: list, observedAt: '2026-12-06T16:30:00.000Z',
      http: 200, status: 'ok', payload
    }],
    details: {}, stopped: null
  });
  assert.deepEqual(downloads, [['capture.json', 'blob:mock']]);
  assert.deepEqual(revoked, ['blob:mock']);
  const installed = context.fetch;
  runInNewContext(snippet, context);
  assert.equal(installed, context.fetch);
});

test('Request 物件、XHR 文字／JSON 與重複回應，保留最後一份完整本文', async () => {
  const page = mockPage(() => Promise.resolve(reply({ data: [game] })));
  const { context, created, read } = page;
  runInNewContext(snippet, context);
  const request = new Request(origin + path, { method: 'POST', body: wire(list) });
  await (await context.fetch(request)).json();
  await tick();
  assert.equal(request.bodyUsed, false);

  const xhr = new context.XMLHttpRequest();
  const payload = { version: 9, data: [game, { ...game, idfoevent: '2.1' }] };
  xhr.open('POST', path);
  xhr.send(wire(list));
  xhr.finish({ body: JSON.stringify(payload) });

  const contentId = { type: 'event', id: '2.1' };
  const detailPayload = { version: 8, data: payload.data[1] };
  xhr.open('POST', 'https://www-talo-ssb-pr.sportslottery.com.tw' + path);
  xhr.send(wire(contentId));
  xhr.finish({ type: 'json', body: detailPayload });
  detailPayload.version = -1;

  xhr.open('POST', path);
  xhr.send(wire({ ...list, id: 'ALL/20261208/0/500/D' }));
  xhr.finish({ body: '<html>challenge body</html>', status: 403 });

  const [summary, , , download] = created.get('lottery-capture-v2').children;
  assert.match(summary.textContent, /1 天、2 場、1 筆清單、1 筆詳情/);
  download.click();
  const capture = await read();
  assert.deepEqual(capture.days.map(entry => entry.payload), [payload]);
  assert.deepEqual(capture.details[contentId.id], {
    contentId, observedAt: '2026-12-06T16:30:00.000Z', payload: { ...detailPayload, version: 8 }
  });
  assert.match(capture.stopped, /2026-12-08.*HTTP 403/);
  assert.doesNotMatch(JSON.stringify(capture), /challenge body|private/);
});

test('先前保存的 fetch 參照不受影響，重載會提示並由新頁重貼', async () => {
  const original = mockPage(() => Promise.resolve(reply({ data: [game] })));
  const cached = original.context.fetch;
  runInNewContext(snippet, original.context);
  await cached(path, { method: 'POST', body: wire(list) });
  await tick();
  assert.match(original.created.get('lottery-capture-v2').children[0].textContent, /0 場/);
  original.events.dispatchEvent(new Event('pagehide'));
  assert.match(original.logs.at(-1), /整頁離開後請重貼/);
  const reloaded = mockPage(() => assert.fail('載入片段時不應請求'));
  assert.equal(reloaded.created.size, 0);
  runInNewContext(snippet, reloaded.context);
  assert.match(reloaded.created.get('lottery-capture-v2').children[0].textContent, /0 場/);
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
