// 預覽頁派送：成功回傳狀態碼；GitHub 錯誤或例外都不丟出（不影響棒球／足球派送）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchPreview } from './worker.js';

test('派送 preview-phase1-data.yml 到 main', async () => {
  let seen;
  const status = await dispatchPreview({ GH_TOKEN: 'x' }, async (env, path, init) => { seen = { path, init }; return new Response(null, { status: 204 }); });
  assert.equal(status, 204);
  assert.equal(seen.path, '/repos/yaoshengmarketing-prog/101/actions/workflows/preview-phase1-data.yml/dispatches');
  assert.deepEqual(JSON.parse(seen.init.body), { ref: 'main' });
});
test('GitHub 回錯誤不丟出', async () => {
  assert.equal(await dispatchPreview({ GH_TOKEN: 'x' }, async () => new Response('bad', { status: 422 })), 422);
});
test('例外與缺密鑰不丟出', async () => {
  assert.equal(await dispatchPreview({ GH_TOKEN: 'x' }, async () => { throw new Error('boom'); }), null);
  assert.equal(await dispatchPreview({}), null);
});
