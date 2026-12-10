import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, sep} from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {decideSlot, decideSlotFromFiles} from './slot-gate.mjs';

const now = new Date('2030-02-10T07:00:00Z'); // 台北 15:00
const minute = 60_000;
const relativeTime = minutes => new Date(+now + minutes * minute).toISOString();

function fixture() {
  const audit = {checkedAt:relativeTime(-45)};
  return {
    env:{EVENT_NAME:'workflow_dispatch',INPUT_RETRY_COUNT:'0'},
    now,
    today:{date:'2030-02-10',tomorrow:'2030-02-11',leagues:[{games:[]}]},
    hockey:{date:'2030-02-10',games:[]},
    status:{
      date:'2030-02-10',
      lastSuccessAt:relativeTime(-10),
      integrity:{football:{...audit},nba:{...audit},nfl:{...audit},nhl:{...audit}},
      footballCards:{...audit},
      footballCorners:{audit:{checkedAt:relativeTime(-1440),attemptedAt:audit.checkedAt}},
    },
  };
}

for (const [label,env] of [
  ['定時備援',{EVENT_NAME:'schedule'}],
  ['強制對帳',{INPUT_INTEGRITY:'true'}],
  ['角球回補',{INPUT_CORNERS_BACKFILL:'true'}],
  ['自動重跑',{INPUT_RETRY_COUNT:'1'}],
  ['沿用定時回補',{INPUT_RETRY_SCHEDULED:'true'}],
  ['GitHub 重新執行',{GITHUB_RUN_ATTEMPT:'2'}],
]) {
  test(label + '一律執行', () => {
    const input = fixture();
    assert.equal(decideSlot(input).run,false);
    Object.assign(input.env,env);
    assert.equal(decideSlot(input).run,true);
  });
}

test('單純喚醒且沒有賽事或到期對帳，成功更新仍新鮮時略過', () => {
  const input = fixture();
  delete input.env.INPUT_RETRY_COUNT;
  assert.equal(decideSlot(input).run,false);
});

test('台北換日即執行，UTC 仍在昨天', () => {
  const input = fixture();
  input.now = new Date('2030-02-10T16:00:00Z');
  input.status.lastSuccessAt = '2030-02-10T15:55:00Z';
  assert.match(decideSlot(input).reason,/台北今天或明天/);
  assert.equal(decideSlot(input).run,true);
});

test('明天的日期錯誤也執行', () => {
  const input = fixture();
  input.today.tomorrow = input.today.date;
  assert.equal(decideSlot(input).run,true);
});

test('上次成功更新以滿 50 分鐘為界', () => {
  const input = fixture();
  input.status.lastSuccessAt = new Date(+now - 50 * minute + 1).toISOString();
  assert.equal(decideSlot(input).run,false);
  input.status.lastSuccessAt = relativeTime(-50);
  assert.equal(decideSlot(input).run,true);
});

test('缺少上次成功更新時間時執行', () => {
  const input = fixture();
  delete input.status.lastSuccessAt;
  assert.equal(decideSlot(input).run,true);
});

for (const [label,getAudit,field] of [
  ['足球比分',status => status.integrity.football,'checkedAt'],
  ['NBA',status => status.integrity.nba,'checkedAt'],
  ['NFL',status => status.integrity.nfl,'checkedAt'],
  ['NHL',status => status.integrity.nhl,'checkedAt'],
  ['足球罰牌',status => status.footballCards,'checkedAt'],
  ['足球角球',status => status.footballCorners.audit,'attemptedAt'],
]) {
  test(label + '對帳從台北 14:00 起到期', () => {
    const input = fixture();
    getAudit(input.status)[field] = relativeTime(-1440);
    input.status.lastSuccessAt = relativeTime(-70);
    input.now = new Date(+now - 60 * minute - 1);
    assert.equal(decideSlot(input).run,false);
    input.now = new Date(+now - 60 * minute);
    assert.deepEqual(decideSlot(input),{run:true,reason:label + '每日對帳到期'});
  });
}

test('角球優先使用 attemptedAt，缺少時回退 checkedAt', () => {
  const input = fixture();
  const audit = input.status.footballCorners.audit;
  assert.equal(decideSlot(input).run,false);
  delete audit.attemptedAt;
  assert.equal(decideSlot(input).run,true);
  audit.checkedAt = relativeTime(-30);
  assert.equal(decideSlot(input).run,false);
});

for (const [label,status,offset,run] of [
  ['開賽前 3 小時（含）','scheduled',180,true],
  ['離開賽超過 3 小時','scheduled',181,false],
  ['開賽後 5 小時（含）仍未完賽','scheduled',-300,true],
  ['開賽後超過 5 小時仍標記排程','scheduled',-301,false],
  ['進行中場次超過 5 小時仍需更新','live',-301,true],
  ['已完賽場次在開賽視窗內可略過','final',-60,false],
  ['完賽已超過 5 小時可略過','final',-420,false],
  ['延賽場次在開賽視窗內可略過','postponed',15,false],
  ['取消場次在開賽視窗內可略過','cancelled',15,false],
  ['腰斬場次在開賽視窗內可略過','abandoned',15,false],
  ['未知狀態在開賽視窗內仍需更新','unknown',15,true],
]) {
  test(label, () => {
    const input = fixture();
    input.today.leagues.push({games:[{status,start:relativeTime(offset),endedAt:relativeTime(offset + 60)}]});
    assert.equal(decideSlot(input).run,run);
  });
}

test('有效 JSON 中的錯誤格式也執行', () => {
  const input = fixture();
  assert.equal(decideSlot({...input,status:[]}).run,true);
  assert.equal(decideSlot({...input,today:{...input.today,leagues:[{}]}}).run,true);
  input.today.leagues[0].games = [{status:'scheduled',start:'時間無效'}];
  assert.equal(decideSlot(input).run,true);
});

for (const [label,status,offset,run] of [
  ['視窗內的排程','scheduled',180,true],
  ['視窗外的排程','scheduled',181,false],
  ['視窗外仍進行中','live',-301,true],
  ['視窗內已完賽','final',-60,false],
  ['視窗內延賽','postponed',15,false],
  ['視窗內取消','cancelled',15,false],
  ['視窗內腰斬','abandoned',15,false],
  ['視窗內狀態未知','unknown',15,true],
  ['視窗外狀態無法辨識','unexpected',181,true],
]) {
  test('NHL ' + label, () => {
    const input = fixture();
    input.hockey.games.push({id:'nhl-1',status,start:relativeTime(offset)});
    const result = decideSlot(input);
    assert.equal(result.run,run);
    if (status === 'unexpected') assert.match(result.reason,/格式無效/);
    else if (run) assert.match(result.reason,/進行中的賽事或未完賽場次/);
  });
}

test('NHL 快照日期不同時執行', () => {
  const input = fixture();
  input.hockey.date = '2030-02-09';
  assert.deepEqual(decideSlot(input),{run:true,reason:'冰球賽程快照的日期與今日賽程快照不同'});
});

test('NHL 快照的必要欄位格式無效時執行', () => {
  const input = fixture();
  const game = {id:'nhl-1',status:'final',start:relativeTime(-60)};
  for (const hockey of [
    [], {games:[]}, {...input.hockey,games:{}},
    {...input.hockey,games:[{...game,id:null}]},
    {...input.hockey,games:[{...game,start:'時間無效'}]},
  ]) {
    const result = decideSlot({...input,hockey});
    assert.equal(result.run,true);
    assert.match(result.reason,/格式無效/);
  }
});

test('更新狀態與冰球快照的 JSON 壞檔與缺檔都執行', async t => {
  const dir = await mkdtemp(join(tmpdir(),'phase1-slot-gate-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const {env,now,today,status,hockey} = fixture();
  const options = {env,now,dataDir:pathToFileURL(dir + sep)};
  await writeFile(join(dir,'today.json'),JSON.stringify(today));
  await writeFile(join(dir,'hockey.json'),JSON.stringify(hockey));
  assert.equal((await decideSlotFromFiles(options)).run,true);
  await writeFile(join(dir,'status.json'),'{');
  assert.equal((await decideSlotFromFiles(options)).run,true);
  await writeFile(join(dir,'status.json'),JSON.stringify(status));
  assert.equal((await decideSlotFromFiles(options)).run,false);
  await rm(join(dir,'hockey.json'));
  assert.equal((await decideSlotFromFiles(options)).run,true);
  await writeFile(join(dir,'hockey.json'),'{');
  assert.equal((await decideSlotFromFiles(options)).run,true);
  hockey.games.push({id:'nhl-1',status:'scheduled',start:relativeTime(60)});
  await writeFile(join(dir,'hockey.json'),JSON.stringify(hockey));
  assert.match((await decideSlotFromFiles(options)).reason,/進行中的賽事或未完賽場次/);
});
