import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { day, shift } from './sports.mjs';
import { boxGoalies, compareScores, espnHockey, gameKey, hockeyInjuries, hockeyRest, hockeyTeamStats, internationalHockey,
  leagueHockey, projectedGoalies, scoreBackup, scoreDetails, taiwanHockey, taiwanPageMatches, teamKey, teamName, teamRecords } from './hockey.mjs';

const {values} = parseArgs({options:{
  evidence:{type:'string'}, at:{type:'string'}, output:{type:'string'}, audit:{type:'string'},
  'archive-at':{type:'string'}
}});
if (!values.evidence) throw new Error('請以 --evidence 指定本機核對資料目錄');
const asOf = new Date(values.at ?? Date.now()).toISOString();
const date = day(asOf), tomorrow = shift(date,1);
const output = values.output ?? fileURLToPath(new URL('../data/hockey.json',import.meta.url));
const files = new Set(await readdir(values.evidence));
const text = name => files.has(name) ? readFile(join(values.evidence,name),'utf8') : null;
async function json(name) {
  const value = await text(name+'.raw');
  if (!value) return null;
  // 拒絕頁有時是 HTML。它不能當成空清單，也不能蓋掉別端的資料。
  if (!/^[\s﻿]*[\[{]/.test(value)) return null;
  return JSON.parse(value);
}
const index = rows => new Map(rows.map(row => [gameKey(row),row]));
const documents = await Promise.all([...files].filter(file => /^\d{8}\.raw$/.test(file)).sort().map(file => json(file.slice(0,-4))));
const espn = index(documents.flatMap(espnHockey));
const nhl = index((await Promise.all(['nhl-prev','nhl'].map(json))).flatMap(leagueHockey));
const scores = index(scoreBackup(await json('365')));
const records = teamRecords(await json('espn-standing'),await json('nhl-standing'));
const [injuries, projections] = await Promise.all(['espn-injuries','projected-goalies'].map(json));
const [pinMatches, pinMarkets] = await Promise.all(['pin-matches','pin-markets'].map(json));
const pinHeaders = await text('pin-markets.headers');
const pinModified = pinHeaders?.match(/^last-modified: (.+)$/im)?.[1];
const pinTime = Number.isFinite(Date.parse(pinModified)) ? new Date(pinModified).toISOString() : asOf;
const archiveAt = values['archive-at'] ? new Date(values['archive-at']).toISOString() : null;
const coupons = (await Promise.all([['tw-morning',archiveAt,true],['tw-'+date.replaceAll('-',''),asOf,false],
  ['tw-'+tomorrow.replaceAll('-',''),asOf,false]].map(async ([file,stamp,historical]) =>
  stamp ? (await json(file))?.data?.map(row => ({row,stamp,historical})) ?? [] : []))).flat();
const missing = new Set();
const checks = [];

async function buildGame(key) {
  const primary = espn.get(key), backup = scores.get(key), official = nhl.get(key);
  // NHL 只用來核對。兩個免費預覽來源都缺賽程時，不能把核對資料當正式賽程。
  if (!primary && !backup || [primary,backup,official].filter(Boolean).length < 2) return null;
  const row = primary ?? backup;
  const {start,teams} = row;
  if (![date,tomorrow].includes(day(start))) return null;
  const {score,check} = compareScores(primary,backup);
  const status = !primary?.score && backup?.score ? backup.status : row.status;
  const id = 'nhl-' + (official?.id ?? primary?.id ?? backup.id);
  const suffix = official?.id % 1000;
  const [rail, box, summary, alternate] = await Promise.all([
    json('rail-'+suffix),json('box-'+suffix),json('summary-'+primary?.id),json('365-'+backup?.id)
  ]);
  const parts = scoreDetails(primary,official,rail,score);
  const goalie = summary && box && primary ? boxGoalies(primary,summary,box,missing) :
    primary ? projectedGoalies(primary,projections,missing) : [];
  const injury = primary ? hockeyInjuries(primary,injuries,alternate?.game,missing) : [];
  const stats = summary && rail && primary ? hockeyTeamStats(primary,summary,rail) : {};
  const standings = teams.map(team => records.get(team) ?? null);
  const rest = teams.map(team => {
    const previous = [...nhl.values()].filter(other => other.status === 'final' && other.stage === official?.stage &&
      other.start < start && other.teams.includes(team)).sort((a,b) => b.start.localeCompare(a.start))[0];
    // 上一場和開球日期需核對，未完成或改期的場次不算打過。
    return previous && espn.get(gameKey(previous))?.status === 'final' ? hockeyRest(official,previous) : null;
  });

  const entries = coupons.filter(({row}) => row.tournamentname?.trim() === '國家冰球聯盟' &&
    gameKey({start:new Date(row.tsstart).toISOString(),teams:[row.participantname_away,row.participantname_home].map(teamKey)}) === key);
  const entry = entries.at(-1);
  const code = entry?.row?.listcode;
  const page = await text('esl-'+code+'.raw');
  const taiwan = entry && taiwanPageMatches(page,row,code) ? taiwanHockey(entry.row,page,entry.stamp,entry.historical) : null;
  const international = status === 'scheduled' ? internationalHockey(row,pinMatches,pinMarkets,taiwan,pinTime) : {};
  checks.push({id,start,teams,status,schedule:[primary && 'ESPN',backup && '365Scores',official && 'NHL'].filter(Boolean),
    score,scoreCheck:check,officialScore:official?.score ?? null,parts,goalie,standings,rest,injury,stats,taiwan,international});
  return {id,start,status,sport:'hockey',away:teamName(teams[0]),home:teamName(teams[1]),score,
    hockey:{score:parts,goalie,standings,rest,injury,stats,taiwan,international,updatedAt:asOf}};
}

const games = (await Promise.all([...new Set([...espn.keys(),...scores.keys()])].map(buildGame)))
  .filter(Boolean).sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
if (!games.length) throw new Error('兩個日期內沒有可核對的賽事，保留原快照');
if (new Set(games.map(game => game.id)).size !== games.length) throw new Error('賽事識別重複，保留原快照');
const snapshot = {schema:1,date,tomorrow,updatedAt:asOf,games};
const serialize = value => JSON.stringify(value,null,2)+'\n';
const temporary = output+'.'+process.pid+'.tmp';
try {
  if (await readFile(output,'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; }) !== serialize(snapshot)) {
    await writeFile(temporary,serialize(snapshot),{flag:'wx'});
    await rename(temporary,output);
  }
} finally { await rm(temporary,{force:true}); }
if (values.audit) {
  checks.sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
  await writeFile(values.audit,serialize({date,tomorrow,asOf,checks,untranslated:[...missing].sort()}));
}
console.log(`${date} 至 ${tomorrow} 台北賽程，${games.length} 場，${checks.filter(row => row.scoreCheck === 'verified').length} 場雙源比分`);
