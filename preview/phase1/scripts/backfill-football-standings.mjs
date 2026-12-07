// Fill kickoff dates for already stored results. Scores come from the checked-in football archives.
import {readFile, writeFile, rename, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {leagues, espnGames, espnSite, day} from './sports.mjs';
import {footballSeason} from './football-pregame.mjs';
import {rememberStandingGame} from './football-standings-history.mjs';

const directory = process.argv[2] ?? fileURLToPath(new URL('../data/',import.meta.url));
const json = async file => JSON.parse(await readFile(join(directory,file),'utf8'));
const today = await json('today.json');
const year = footballSeason(today.date);
const file = 'football-history/' + year + '.json';
const archive = await json(file);
const status = await json('status.json');
const days = (await readdir(join(directory,'daily'))).filter(name => name.endsWith('.json') && name.slice(0,10) <= today.date);
const snapshots = [...await Promise.all(days.map(name => json('daily/' + name))),today];

for (const league of leagues.filter(row => row.sport === 'football')) {
  const current = today.leagues.find(row => row.id === league.id);
  const teams = new Map((current?.standings?.value ?? []).map(row => [row.team.key,row.team]));
  if (!teams.size) continue;
  const cutoff = Date.parse(status.standings?.[league.id]?.updatedAt ?? status.sources?.[current.standings.provenance.url]);
  const within = game => Number.isFinite(Date.parse(game.start)) && footballSeason(game.start) === year && day(game.start) <= today.date &&
    (!Number.isFinite(cutoff) || Date.parse(game.endedAt ?? game.start) < cutoff) &&
    teams.has(game.away?.key) && teams.has(game.home?.key);
  // Domestic odds history has dated final scores for matches already processed by the pipeline.
  const saved = league.europe ? [] : (await json('odds-history/' + league.id + '-' + year + '.json')).games;
  for (const row of saved) {
    const game = {...row,home:teams.get(row.home),away:teams.get(row.away),status:'final'};
    if (within(game) && !archive[league.id + '/' + game.id]) rememberStandingGame(archive,league,game);
  }
  for (const game of snapshots.flatMap(snapshot => snapshot.leagues.find(row => row.id === league.id)?.games ?? [])) {
    if (!within(game)) continue;
    const prior = archive[league.id + '/' + (game.espnId ?? game.id)];
    rememberStandingGame(archive,league,game,{datesOnly:!!prior});
  }
  let dated = 0;
  for (let month = new Date(Date.UTC(year,7,1)); month.toISOString().slice(0,7) <= today.date.slice(0,7); month.setUTCMonth(month.getUTCMonth() + 1)) {
    const key = month.toISOString().slice(0,7).replace('-','');
    const response = await fetch(`${espnSite}/${league.api}/scoreboard?dates=${key}&limit=200`,
      {signal:AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error(`${league.id} ${key} 賽程取得失敗：${response.status}`);
    const payload = await response.json();
    if (!Array.isArray(payload.events) || payload.events.length >= 200) throw new Error(`${league.id} ${key} 賽程不完整`);
    for (const game of espnGames({...payload,events:payload.events.filter(event => Number(event.season?.year) === year)},league)) {
      if (within(game) && rememberStandingGame(archive,league,game,{datesOnly:true})) dated++;
    }
  }
  const expected = Object.keys(archive).filter(key => key.startsWith(league.id + '/')).length;
  console.log(`${league.id}：已核對開球時間 ${dated}／${expected}`);
}
const target = join(directory,file);
const temporary = target + '.' + process.pid + '.tmp';
await writeFile(temporary,JSON.stringify(archive,null,2) + '\n');
await rename(temporary,target);
