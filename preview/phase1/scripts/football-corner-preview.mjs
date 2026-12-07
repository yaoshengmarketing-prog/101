import {dirname,join,resolve} from 'node:path';
import {mkdir,rename,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {isDeepStrictEqual} from 'node:util';
import {footballCornerAnalysis} from './football-pregame.mjs';
import {day, shift} from './sports.mjs';
import {cornerDataDir, cornerSeason, cornerLeagues, readCornerArchive, completedCornerGames,
  readCornerJson} from './football-corners.mjs';
import {cornerFixtureSnapshots} from './football-corner-lines.mjs';

// 日期快照的既有欄位照原格式，角球聚合獨立用一行保存。
export async function writeFootballPreviewSnapshot(file,snapshot) {
  const {corners,...base} = snapshot;
  const formatted = JSON.stringify(base,null,2);
  const text = corners ? formatted.slice(0,-2) + ',\n  "corners": ' + JSON.stringify(corners) + '\n}' : formatted;
  const temporary = file + '.' + process.pid + '.tmp';
  await mkdir(dirname(file),{recursive:true});
  await writeFile(temporary,text + '\n');
  await rename(temporary,file);
}

export async function writeFootballCornerPreviews({dataDir = cornerDataDir, now = new Date()} = {}) {
  const [{today,previews},status] = await Promise.all([cornerFixtureSnapshots(dataDir,now),readCornerJson(dataDir,'status.json')]);
  if (!today?.leagues) return 0;
  const asOf = now.toISOString(), date = day(now);
  const current = today.leagues.filter(row => cornerLeagues.has(row.id));
  const dates = [...previews.keys()];
  if (today.date === date && current.some(row => row.games.length) && !previews.get(date)) dates.unshift(date);
  const archives = new Map();
  let changed = 0;
  for (const dateKey of dates) {
    const existing = previews.get(dateKey);
    const days = [dateKey,shift(dateKey,1)];
    const snapshot = existing ?? {schema:1,date:dateKey,tomorrow:days[1],timeZone:'Asia/Taipei',snapshotAt:asOf,
      lottery:[],leagues:current.filter(row => row.games.length)};
    const corners = {};
    for (const league of [...snapshot.leagues,...current]) {
      if (!cornerLeagues.has(league.id)) continue;
      const standings = league.standings;
      const at = standings?.provenance?.updatedAt ?? snapshot.standingsUpdatedAt?.[league.id] ??
        status?.sources?.[standings?.provenance?.url];
      for (const game of league.games ?? []) {
        if (!Number.isFinite(Date.parse(game.start)) || !days.includes(day(game.start)) ||
            game.timeValid === false || !['scheduled','live','final'].includes(game.status) ||
            !/^\d+$/.test(String(game.espnId ?? game.id))) continue;
        const id = league.id + '/' + game.id;
        const saved = existing?.corners?.[id];
        if (Date.parse(game.start) <= now && saved && Date.parse(saved.start) === Date.parse(game.start) &&
            saved.teams?.[0] === String(game.home?.id) && saved.teams?.[1] === String(game.away?.id)) {
          corners[id] = saved;
          continue;
        }
        const season = cornerSeason(game.start);
        if (!archives.has(season)) {
          const [archive,lines,history] = await Promise.all([readCornerArchive(dataDir,'football-corners',season),
            readCornerArchive(dataDir,'football-corner-lines',season),completedCornerGames(dataDir,season,now)]);
          archives.set(season,{archive,lines,history});
        }
        const data = footballCornerAnalysis(game,league.id,{...archives.get(season),asOf,standings:{rows:standings?.value,at}});
        if (data) corners[id] = data;
        else delete corners[id];
      }
    }
    if (!isDeepStrictEqual(corners,existing?.corners ?? {})) {
      const {corners:previous,...rest} = snapshot;
      await writeFootballPreviewSnapshot(join(dataDir,'football-preview',dateKey + '.json'),{
        ...rest,...(Object.keys(corners).length ? {corners} : {}),
      });
      changed++;
    }
  }
  return changed;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const now = process.env.PHASE1_NOW ? new Date(process.env.PHASE1_NOW) : undefined;
  const changed = await writeFootballCornerPreviews({dataDir:process.env.PHASE1_DATA_DIR,now});
  console.log(`足球賽前角球更新 ${changed} 份日期資料`);
}
