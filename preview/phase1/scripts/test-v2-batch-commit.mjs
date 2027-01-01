import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { commitPlan } from './build-phase1.mjs';

test('冬季運動 v2 資料異動會觸發完整提交', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'phase1-v2-commit-'));
  const baselineDir = join(temp, 'baseline');
  const dataDir = join(temp, 'data');
  try {
    await mkdir(join(baselineDir, 'basketball-v2', 'games'), { recursive: true });
    await mkdir(join(dataDir, 'basketball-v2', 'games'), { recursive: true });
    const hub = '{"schema":2,"builtAt":"2026-12-23T11:00:00Z"}\n';
    await writeFile(join(baselineDir, 'basketball-v2', 'hub.json'), hub);
    await writeFile(join(dataDir, 'basketball-v2', 'hub.json'), hub);
    await writeFile(join(baselineDir, 'status.json'), JSON.stringify({ lastSuccessAt: '2026-12-23T11:00:00Z' }));
    await writeFile(join(dataDir, 'status.json'), JSON.stringify({ lastSuccessAt: '2026-12-23T11:00:00Z' }));
    assert.equal(await commitPlan({ dataDir, baselineDir, now: new Date('2026-12-23T11:10:00Z') }), 'none');

    await mkdir(join(dataDir, 'football-v2'));
    for (const name of ['coaches.json', 'venue-coordinates.json']) {
      const cache = join(dataDir, 'football-v2', name);
      await writeFile(cache, '{}\n');
      assert.equal(await commitPlan({ dataDir, baselineDir, now: new Date('2026-12-23T11:10:00Z') }), 'full');
      await rm(cache);
    }

    await writeFile(join(dataDir, 'basketball-v2', 'hub.json'), '{"schema":2,"builtAt":"2026-12-23T12:00:00Z"}\n');
    assert.equal(await commitPlan({ dataDir, baselineDir, now: new Date('2026-12-23T12:00:00Z') }), 'full');

    await writeFile(join(dataDir, 'basketball-v2', 'hub.json'), hub);
    await writeFile(join(dataDir, 'basketball-v2', 'games', 'nba-1.json'), '{"id":"1"}\n');
    assert.equal(await commitPlan({ dataDir, baselineDir, now: new Date('2026-12-23T12:00:00Z') }), 'full');

    await writeFile(join(dataDir, 'tennis-v2-preview.json'), '{"featured":true}\n');
    assert.equal(await commitPlan({ dataDir, baselineDir, now: new Date('2026-12-23T12:00:00Z') }), 'full');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
