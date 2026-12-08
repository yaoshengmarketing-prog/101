#!/usr/bin/env node
import {readdir,appendFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {cornerDataDir,cornerPair,readCornerJson,sameCornerGame,writeCornerJson} from './football-corners.mjs';
import {cardLeagueName,completedCardGames} from './football-card-fixtures.mjs';
import {cardDirectories,cardKey} from './football-cards.mjs';
import {validCardQuote} from './football-card-lines.mjs';
import {footballReferee,localizedReferee} from './football-referee-names.mjs';
import {footballSeason} from './football-pregame.mjs';
import {integrityDue} from './match-integrity.mjs';

const time = Date.parse;
const validDate = value => Number.isFinite(time(value));
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const positiveId = value => typeof value === 'string' && /^\d+$/.test(value) && Number(value) > 0;

export function checkCardArchive(archive,history = {},{lines = false} = {}) {
  const errors = [];
  if (!Number.isInteger(archive?.season) || !isRecord(archive.matches) ||
      !validDate(archive.updatedAt) || (!lines && !isRecord(archive.assignments))) return ['年度檔格式無效'];
  const validFixture = (key,row) => positiveId(row?.eventId) && cardLeagueName(row.league) &&
    key === cardKey(row.league,row.eventId) && validDate(row.start) && footballSeason(row.start) === archive.season &&
    Array.isArray(row.teams) && row.teams.length === 2 && row.teams.every(positiveId) && row.teams[0] !== row.teams[1];
  const referee = (key,row) => {
    if (typeof row?.referee?.name !== 'string' || footballReferee(row.referee.name)?.key !== row.referee.key) {
      errors.push(key+' 主裁姓名或代號無效');
    } else if (!localizedReferee(row.referee)) {
      errors.push(key+' 主裁缺少繁體中文譯名 '+row.referee.name);
    }
  };
  const pregame = row => time(row.observedAt) < time(row.start) && time(row.observedAt) <= time(archive.updatedAt);
  for (const [key,row] of Object.entries(archive.matches)) {
    if (!validFixture(key,row)) {
      errors.push(key+' 賽事識別格式無效');
      continue;
    }
    if (history[key] && !sameCornerGame(row,history[key])) errors.push(key+' 主客隊或開賽時間與比分底稿不符');
    if (lines) {
      const markets = ['total','spread'].filter(kind => row[kind] != null);
      if (!pregame(row) || row.source !== 'pinnacle' || !['Bookings','Cards'].includes(row.unit) ||
          !markets.length || markets.some(kind => !validCardQuote(row[kind],kind))) errors.push(key+' 賽前罰牌盤無效');
      continue;
    }
    const hasCards = row.yellow != null || row.red != null;
    if ((!hasCards && !row.referee) || (hasCards && !(cornerPair(row.yellow) && cornerPair(row.red))) ||
        ['fouls','bookings'].some(field => row[field] != null && (!hasCards || !cornerPair(row[field]))) ||
        time(row.start) >= time(archive.updatedAt) || row.endedAt != null &&
        !(time(row.start) < time(row.endedAt) && time(row.endedAt) <= time(archive.updatedAt))) errors.push(key+' 完賽罰牌格式無效');
    if (row.referee != null) referee(key,row);
  }
  for (const [key,row] of Object.entries(archive.assignments ?? {})) {
    if (!validFixture(key,row) || !pregame(row)) errors.push(key+' 主裁指派格式無效');
    referee(key,row);
  }
  return errors;
}

export async function checkFootballCards({dataDir = cornerDataDir,now = new Date(),scheduled = false,force = false,
  log = console.log} = {}) {
  const status = await readCornerJson(dataDir,'status.json') ?? {};
  if (scheduled && !force && !integrityDue(status.footballCards?.checkedAt,now)) return null;
  const errors = [];
  for (const directory of cardDirectories) {
    const files = await readdir(join(dataDir,directory)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [];
    });
    for (const file of files.filter(name => /^\d{4}\.json$/.test(name))) {
      const season = Number(file.slice(0,4));
      const archive = await readCornerJson(dataDir,directory,file);
      const history = await completedCardGames(dataDir,season,now);
      const lines = directory === 'football-card-lines';
      if (archive?.season !== season) errors.push(directory+'/'+file+' 年度不符');
      errors.push(...checkCardArchive(archive,history,{lines}));
      if (lines || !archive?.matches) continue;
      for (const [league,entries] of Map.groupBy(Object.entries(history),([key]) => key.split('/')[0])) {
        const matches = entries.flatMap(([key,row]) => sameCornerGame(archive.matches[key],row) ? [archive.matches[key]] : []);
        log(`${season} ${cardLeagueName(league)} 完賽 ${entries.length}・有黃紅牌 ${matches.filter(row => row.yellow).length}・有犯規 ${matches.filter(row => row.fouls).length}・有主裁 ${matches.filter(row => row.referee && !row.refereeUnconfirmed).length}`);
      }
    }
  }
  for (const error of new Set(errors)) log('::error::'+error);
  if (scheduled) {
    await writeCornerJson(dataDir,['status.json'],{...status,footballCards:{...status.footballCards,checkedAt:now.toISOString()}});
  }
  return {ok:errors.length === 0,errors};
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkFootballCards({dataDir:process.env.PHASE1_DATA_DIR,
    scheduled:process.argv.includes('--scheduled'),force:process.env.INTEGRITY_FORCE === 'true'});
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT,`result=${result ? String(result.ok) : 'skipped'}\n`);
  if (result && !result.ok) process.exitCode = 1;
}
