import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './index.js';

const origin = 'https://raw.githack.com';
const env = { ALLOWED_ORIGINS:origin, FLASHSCORE_FSIGN:'local-test-header' };
const request = (path, method = 'GET', source = origin) =>
  new Request('https://worker.example.test' + path,{ method,headers:{Origin:source} });

test('只把足球列表日期與八碼單場 ID 轉接到固定 HTTPS 上游', async t => {
  const mock = t.mock.method(globalThis,'fetch',async (url,options) => {
    assert.ok(url.startsWith('https://local-global.flashscore.ninja/2/x/feed/'));
    assert.deepEqual(options.headers,{'x-fsign':env.FLASHSCORE_FSIGN});
    assert.equal(options.redirect,'error');
    assert.ok(options.signal instanceof AbortSignal);
    return new Response('feed',{headers:{'Set-Cookie':'upstream=private'}});
  });
  for (const path of ['/football/list/-1','/football/list/0','/football/list/1','/football/match/YwsJMXZR']) {
    const result = await worker.fetch(request(path),env);
    assert.equal(result.status,200);
    assert.equal(result.headers.get('Access-Control-Allow-Origin'),origin);
    assert.equal(result.headers.get('Vary'),'Origin');
    assert.equal(result.headers.get('Cache-Control'),'no-store');
    assert.equal(result.headers.get('Set-Cookie'),null);
    assert.equal(await result.text(),'feed');
  }
  assert.deepEqual(mock.mock.calls.map(call => String(call.arguments[0]).split('/').at(-1)),
    ['f_1_-1_3_en_1','f_1_0_3_en_1','f_1_1_3_en_1','dc_1_YwsJMXZR']);
});

test('拒絕未允許的來源、方法、日期、路徑與查詢參數', async t => {
  const mock = t.mock.method(globalThis,'fetch',() => assert.fail('不應轉接'));
  const valid = '/football/list/0';
  assert.equal((await worker.fetch(request(valid,'GET','https://raw.githack.com.example.test'),env)).status,403);
  assert.equal((await worker.fetch(new Request('https://worker.example.test'+valid),env)).status,403);
  assert.equal((await worker.fetch(request(valid,'POST'),env)).status,405);
  assert.equal((await worker.fetch(request(valid,'OPTIONS'),env)).status,405);
  assert.equal((await worker.fetch(request(valid),{ ALLOWED_ORIGINS:origin })).status,503);
  for (const path of [valid + '?url=https://example.test','/football/list/2','/football/list/00',
    '/football/match/bad','/football/match/AA%2FAA','/2/x/feed/f_1_0_3_en_1']) {
    assert.equal((await worker.fetch(request(path),env)).status,404);
  }
  assert.equal(mock.mock.calls.length,0);
});

test('攔截上游拒絕、重新導向或非文字回應並提供可讀取的備援狀態', async t => {
  let reply = () => new Response('not allowed',{status:401});
  t.mock.method(globalThis,'fetch',async () => reply());
  for (const unexpected of [
    () => new Response('not allowed',{status:401}),
    () => new Response('<html/>',{headers:{'Content-Type':'text/html'}}),
    () => { throw new TypeError('redirect'); }
  ]) {
    reply = unexpected;
    const response = await worker.fetch(request('/football/match/YwsJMXZR'),env);
    assert.equal(response.status,502);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);
    assert.equal(await response.text(),'');
  }
});

test('上游逾時回 504', async t => {
  t.mock.method(globalThis,'fetch',async (_url,{signal}) => new Promise((resolve,reject) => {
    const guard = setTimeout(() => reject(new Error('未收到中止訊號')),3500);
    signal.addEventListener('abort',() => {
      clearTimeout(guard);
      reject(signal.reason);
    },{ once:true });
  }));
  const response = await worker.fetch(request('/football/list/0'),env);
  assert.equal(response.status,504);
});
