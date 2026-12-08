#!/usr/bin/env node
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {cornerDataDir,cornerRequester,cornerSeason,cornerWindow,readCornerJson,writeCornerJson} from './football-corners.mjs';
import {cardFixtureDirectory,scoreboardCardFixtures,supplementalCardLeagues} from './football-card-fixtures.mjs';
import {scoreboardIncidentCards} from './football-cards.mjs';
import {day,easternDay,espnSite} from './sports.mjs';
import {integrityDue} from './match-integrity.mjs';

export async function refreshCardFixtures({dataDir = cornerDataDir,now = new Date(),force = false,
  network = {},log = console.log} = {}) {
  const status = await readCornerJson(dataDir,'status.json') ?? {};
  const cards = status.footballCards ?? {};
  if (cards.blocked?.espn || !force && !integrityDue(cards.fixturesAt,now)) return;
  const requester = cornerRequester({budget:40000,...network});
  const from = cornerWindow(now);
  const months = new Set([easternDay(from).slice(0,7),easternDay(now).slice(0,7)]);
  const fetched = new Map();
  let complete = true;
  for (const league of supplementalCardLeagues) {
    for (const month of months) {
      const response = await requester.request(espnSite+'/soccer/'+league+'/scoreboard?limit=200&dates='+month.replace('-',''));
      if (!response.data?.events || response.data.events.length >= 200) {
        complete = false;
        if (requester.state.stopped || response.reason === 'budget') break;
        continue;
      }
      const competitions = new Map(response.data.events.map(event => [league+'/'+event.id,event.competitions?.[0]]));
      for (const [key,row] of scoreboardCardFixtures(response.data,league,now)) {
        if (Date.parse(row.start) < from) continue;
        const incidents = scoreboardIncidentCards(competitions.get(key),row);
        fetched.set(key,incidents ? {...row,incidents} : row);
      }
    }
    if (requester.state.stopped || requester.state.lastError === 'budget') break;
  }
  for (const [season,entries] of Map.groupBy([...fetched],([,row]) => cornerSeason(row.start))) {
    const file = [cardFixtureDirectory,season+'.json'];
    const prior = await readCornerJson(dataDir,...file) ?? {};
    const next = {...prior,...Object.fromEntries(entries)};
    if (!isDeepStrictEqual(next,prior)) await writeCornerJson(dataDir,file,next);
  }
  const stopped = requester.state.stopped;
  const next = {...cards,fixturesAt:now.toISOString(),
    ...(['HTTP 403','verification'].includes(stopped) ? {blocked:{...cards.blocked,espn:stopped}} : {})};
  if (day(cards.fixturesAt ?? '1970-01-01') !== day(now) || !isDeepStrictEqual(next.blocked,cards.blocked)) {
    await writeCornerJson(dataDir,['status.json'],{...status,footballCards:next});
  }
  log(`足球罰牌國際賽程核對 ${fetched.size} 場${complete ? '' : '，部分賽程保留舊資料'}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await refreshCardFixtures({dataDir:process.env.PHASE1_DATA_DIR,force:process.env.INTEGRITY_FORCE === 'true'});
}
