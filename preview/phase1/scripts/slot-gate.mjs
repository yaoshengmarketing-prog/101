import {appendFile, readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {integrityDue} from './match-integrity.mjs';
import {day, shift} from './sports.mjs';

const MINUTE = 60_000;
const HEARTBEAT_AGE = 50 * MINUTE;
const HOURS_AFTER_START = 5 * 60 * MINUTE;
const HOURS_BEFORE_START = 3 * 60 * MINUTE;
const INACTIVE_STATUSES = new Set(['final','postponed','cancelled','abandoned']);
const AUDITS = [
  ['足球比分',['integrity','football']],
  ['NBA',['integrity','nba']],
  ['NFL',['integrity','nfl']],
  ['NHL',['integrity','nhl']],
  ['足球罰牌',['footballCards']],
  ['足球角球',['footballCorners','audit']],
];

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const timestamp = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;

function auditTime(status, path) {
  let audit = status;
  for (const key of path) {
    audit = audit?.[key];
    if (audit != null && !isRecord(audit)) throw new Error('對帳資料格式無效');
  }
  const value = path[0] === 'footballCorners' ? audit?.attemptedAt ?? audit?.checkedAt : audit?.checkedAt;
  if (value != null && !Number.isFinite(timestamp(value))) throw new Error('對帳時間格式無效');
  return value;
}

function gameNeedsUpdate(game, now) {
  const start = timestamp(game?.start);
  const status = game?.status;
  // today.json 與 hockey.json 都使用正規化的狀態，例如 live／cancelled。
  if (!Number.isFinite(start) || !['scheduled','live','unknown'].includes(status) && !INACTIVE_STATUSES.has(status)) {
    throw new Error('賽事狀態或開賽時間無效');
  }
  return status === 'live' || !INACTIVE_STATUSES.has(status) &&
    start >= now - HOURS_AFTER_START && start <= now + HOURS_BEFORE_START;
}

export function decideSlot({env = {}, today, status, hockey, now}) {
  const {
    EVENT_NAME, INPUT_INTEGRITY, INPUT_CORNERS_BACKFILL, INPUT_RETRY_COUNT = '',
    INPUT_RETRY_SCHEDULED, GITHUB_RUN_ATTEMPT = '1',
  } = env;
  if (EVENT_NAME !== 'workflow_dispatch' || INPUT_INTEGRITY === 'true' || INPUT_CORNERS_BACKFILL === 'true' ||
      !['','0'].includes(INPUT_RETRY_COUNT) || INPUT_RETRY_SCHEDULED === 'true' || GITHUB_RUN_ATTEMPT !== '1') {
    return {run:true, reason:'定時備援、帶參數觸發或重跑，執行完整更新'};
  }

  try {
    const time = +now;
    const taipeiDate = day(time);
    if (!isRecord(today) || !Array.isArray(today.leagues) || !isRecord(status)) {
      throw new Error('快照格式無效');
    }
    if (today.date !== taipeiDate || today.tomorrow !== shift(taipeiDate,1)) {
      return {run:true, reason:'賽程快照的日期與台北今天或明天不同'};
    }
    if (status.date !== today.date) throw new Error('更新狀態日期與賽程快照不符');
    if (!isRecord(hockey) || typeof hockey.date !== 'string' ||
        !Array.isArray(hockey.games) || hockey.games.some(game => typeof game?.id !== 'string' || !game.id.trim())) {
      throw new Error('冰球賽程快照格式無效');
    }
    if (hockey.date !== today.date) {
      return {run:true, reason:'冰球賽程快照的日期與今日賽程快照不同'};
    }

    const lastSuccess = timestamp(status.lastSuccessAt);
    if (!Number.isFinite(lastSuccess) || lastSuccess > time || time - lastSuccess >= HEARTBEAT_AGE) {
      return {run:true, reason:'上次成功更新時間缺漏、無效或已滿 50 分鐘'};
    }

    for (const [label,path] of AUDITS) {
      if (integrityDue(auditTime(status,path),time)) {
        return {run:true, reason:label + '每日對帳到期'};
      }
    }
    for (const league of [...today.leagues,hockey]) {
      if (!Array.isArray(league?.games)) throw new Error('聯賽賽程格式無效');
      if (league.games.some(game => gameNeedsUpdate(game,time))) {
        return {run:true, reason:'有進行中的賽事或未完賽場次落在開賽時間視窗內'};
      }
    }
    return {run:false, reason:'無近期賽事或到期對帳，上次成功更新未滿 50 分鐘'};
  } catch {
    return {run:true, reason:'賽程快照、更新狀態或時間格式無效，執行完整更新'};
  }
}

export async function decideSlotFromFiles({env,now,dataDir = new URL('../data/',import.meta.url)}) {
  const [today,status,hockey] = await Promise.all(['today','status','hockey'].map(async name => {
    try {
      return JSON.parse(await readFile(new URL(name + '.json',dataDir),'utf8'));
    } catch {
      return null;
    }
  }));
  return decideSlot({env,today,status,hockey,now});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const {run,reason} = await decideSlotFromFiles({env,now:new Date()});
  const message = 'run=' + run + '，' + reason;
  console.log(message);
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT,`run=${run}\nreason=${reason}\n`);
  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY,message + '\n');
}
