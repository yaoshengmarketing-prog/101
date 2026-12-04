import assert from 'node:assert/strict';
import test from 'node:test';
import worker from './worker.js';

const baseballCron = '*/15 0-3,13-23 * * *';
const footballExtraCron = '*/15 8-12 * * *';
const middayCron = '*/15 4-7 * * *';
const previewUrl = 'https://api.github.com/repos/yaoshengmarketing-prog/101/actions/workflows/preview-phase1-data.yml/dispatches';
const cardUrl = 'https://api.github.com/repos/yaoshengmarketing-prog/101/actions/workflows/nba-post-card.yml/dispatches';
const nflUrl = 'https://api.github.com/repos/yaoshengmarketing-prog/101/actions/workflows/nfl-odds.yml/dispatches';
const baseballUrl = 'https://api.github.com/repos/yaoshengmarketing-prog/101/actions/workflows/live-data.yml/dispatches';

async function fire(cron, time, env) {
  const pending = [];
  const scheduledTime = Date.parse(`2026-12-04T${time}:37+08:00`);
  await worker.scheduled({ cron, scheduledTime }, env, { waitUntil: promise => pending.push(promise) });
  return Promise.all(pending);
}

function stubFetch(t, respond = () => new Response(null, { status: 204 })) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) });
    return respond(url);
  });
  return calls;
}

const env = { GH_TOKEN: 'test-token' };
const sportsEnv = {
  ...env,
  DB: {
    prepare: () => ({ bind: () => ({
      all: async () => ({ results: [] }),
      run: async () => ({ meta: { changes: 1 } }),
    }) }),
  },
};

test('新 cron 的 16 拍只派 NBA 圖卡，台灣 15:45 才帶保底輸入', async t => {
  const calls = stubFetch(t);
  for (const hour of [12, 13, 14, 15]) {
    for (const minute of ['00', '15', '30', '45']) {
      const time = `${hour}:${minute}`;
      const body = time === '15:45' ? { ref: 'main', inputs: { fallback: 'true' } } : { ref: 'main' };
      assert.deepEqual(await fire(middayCron, time, env), [204], time);
      assert.deepEqual(calls.splice(0), [{ url: cardUrl, method: 'POST', body }], time);
    }
  }
});

test('既有兩條 cron 繼續派預覽，NBA 圖卡從台灣 11:45 開始且不超過 15:45', async t => {
  const calls = stubFetch(t, url => url.startsWith('https://site.api.espn.com/')
    ? Response.json({ events: [] }) : new Response(null, { status: 204 }));

  for (const [cron, time, expected] of [
    [baseballCron, '11:30', [previewUrl, baseballUrl]],
    [baseballCron, '11:45', [previewUrl, cardUrl, baseballUrl]],
    [footballExtraCron, '16:00', [previewUrl, nflUrl]],
  ]) {
    await fire(cron, time, sportsEnv);
    assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.url).sort(), expected.sort(), time);
    for (const call of calls.filter(call => call.url === previewUrl || call.url === cardUrl)) {
      assert.deepEqual(call.body, { ref: 'main' });
    }
    calls.length = 0;
  }
});

test('三條既有 cron 的全天 96 拍只在台北 10:00、16:00、22:00 派 NFL', async t => {
  const calls = stubFetch(t, url => url.startsWith('https://site.api.espn.com/')
    ? Response.json({ events: [] }) : new Response(null, { status: 204 }));
  const nflTimes = [];
  for (let hour = 0; hour < 24; hour++) {
    const cron = hour >= 12 && hour < 16 ? middayCron : hour >= 16 && hour < 21 ? footballExtraCron : baseballCron;
    for (const minute of ['00', '15', '30', '45']) {
      const time = `${String(hour).padStart(2, '0')}:${minute}`;
      await fire(cron, time, sportsEnv);
      for (const call of calls.splice(0).filter(call => call.url === nflUrl)) {
        assert.deepEqual(call, { url: nflUrl, method: 'POST', body: { ref: 'main' } });
        nflTimes.push(time);
      }
    }
  }
  assert.deepEqual(nflTimes, ['10:00', '16:00', '22:00']);
});

test('NBA 派送的 HTTP 錯誤、例外和缺密鑰只寫 console', async t => {
  const logs = t.mock.method(console, 'log', () => {});
  let reject = false;
  const calls = stubFetch(t, url => {
    if (url !== cardUrl) return new Response(null, { status: 204 });
    if (reject) throw new Error('offline');
    return new Response('bad input', { status: 422 });
  });

  await fire(baseballCron, '11:45', sportsEnv);
  assert.deepEqual(calls.splice(0).map(call => call.url).sort(), [previewUrl, cardUrl, baseballUrl].sort());
  reject = true;
  await fire(middayCron, '12:00', env);
  assert.equal(calls.splice(0).length, 1);
  await fire(middayCron, '12:00', {});
  assert.equal(calls.length, 0);
  assert.deepEqual(logs.mock.calls.map(call => call.arguments[0]), [
    'nba-post-card.yml dispatch HTTP 422：bad input',
    'nba-post-card.yml dispatch 失敗：offline',
    'nba-post-card.yml dispatch 失敗：GH_TOKEN 尚未設定',
  ]);
});
