import { mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { day, shift } from './sports.mjs';
import { LEDGER_SEASON, internationalRecord, ledgerLeagues, missingStatus, readLedgerFiles, readLedgerJson,
  reconcileLedgerGame, summarizeLedger, taiwanOffer, taiwanRecords, vanishedLedgerGame } from './cover-ledger.mjs';
import { auditRequester, fetchSchedule, finishedList, needsSecondary, scoreDates, secondaryLookup } from './cover-ledger-sources.mjs';

const defaultData = fileURLToPath(new URL('../data/',import.meta.url));
const defaultOut = fileURLToPath(new URL('../ledger/',import.meta.url));
const ledgerName = league => `${league}-${LEDGER_SEASON}.json`;
const games = value => value?.games ?? [];
const stampDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0,10) === date;

function asOf({date, now}) {
  if (date && !stampDate(date)) throw new Error('--date 必須為有效的 YYYY-MM-DD');
  return now ?? (date ? new Date(date + 'T23:59:59.999+08:00') : new Date());
}

const ledgerText = ({games,...header}) => JSON.stringify(header).slice(0,-1) +
  ',"games":[\n' + games.map(row => JSON.stringify(row)).join(',\n') + '\n]}\n';

async function writeLedgers(out, contents, priorSummary) {
  await mkdir(out,{recursive:true});
  const lockFile = join(out,'.audit.lock');
  const lock = await open(lockFile,'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error('有另一個程序正在寫入對帳紀錄', {cause:error});
    throw error;
  });
  const changed = [], replaced = [];
  let stage;
  try {
    const current = await readLedgerJson(join(out,'summary.json'));
    if (JSON.stringify(current) !== JSON.stringify(priorSummary)) throw new Error('對帳紀錄已由另一個程序更新');
    stage = await mkdtemp(join(out,'.audit-'));
    for (const [file,content] of contents) {
      const previous = await readFile(join(out,file),'utf8').catch(error => {
        if (error.code === 'ENOENT') return null;
        throw error;
      });
      if (content === previous) continue;
      await writeFile(join(stage,file),content);
      if (previous !== null) await writeFile(join(stage,file + '.previous'),previous);
      changed.push({file,exists:previous !== null});
    }
    for (const entry of changed) {
      await rename(join(stage,entry.file),join(out,entry.file));
      replaced.push(entry);
    }
  } catch (error) {
    for (const {file,exists} of replaced.reverse()) {
      if (exists) await rename(join(stage,file + '.previous'),join(out,file));
      else await rm(join(out,file));
    }
    throw error;
  } finally {
    await lock.close();
    await rm(lockFile);
    if (stage) await rm(stage,{recursive:true,force:true});
  }
}

function activeGames(previous, fetched, dates, now) {
  const prior = new Map(games(previous).map(row => [row.id,row]));
  const current = new Map();
  for (const game of fetched) {
    if (Date.parse(game.start) > +now || (game.endedAt && Date.parse(game.endedAt) > +now)) continue;
    if (!current.has(game.id) || prior.get(game.id)?.scheduleDate === game.scheduleDate) current.set(game.id,game);
  }
  const vanished = [];
  for (const row of prior.values()) {
    if (current.has(row.id)) continue;
    if (dates.has(row.scheduleDate)) vanished.push(vanishedLedgerGame(row));
    else current.set(row.id,{...row,score:row.espn});
  }
  return { prior, current:[...current.values()], vanished };
}

export async function auditCoverLedger({
  dataDir = defaultData, out = defaultOut, date, now = asOf({date}), fetcher = fetch, wait, warn = () => {},
} = {}) {
  const today = date ?? day(now);
  if (!stampDate(today) || day(now) !== today) throw new Error('審計時間必須在指定的台灣日期內');
  const read = (...path) => readLedgerJson(join(dataDir,...path));
  const [previousFiles, priorSummary, names, nbaLines, footballLines, nbaCache] = await Promise.all([
    readLedgerFiles(out),readLedgerJson(join(out,'summary.json')),read('team-names.json'),
    read('nba-lines',LEDGER_SEASON + '.json'),read('football-lines',LEDGER_SEASON + '.json'),read('cover-rates','nba-games.json'),
  ]);
  const through = priorSummary?.scheduleThrough;
  if (!names?.nba) throw new Error('找不到 NBA 隊名資料：' + join(dataDir,'team-names.json'));
  if (through && today < through) throw new Error('指定日期早於帳本最近一次審計日期');
  const priorLedgers = new Map(previousFiles.filter(row => row.season === LEDGER_SEASON).map(row => [row.league,row]));
  // NFL 沒有自己的歷史管線，也沒有國際盤：只從運彩開始記錄的那一週起對帳，不回補整季。
  const nflStarts = games(await read('odds-history',ledgerName('nfl'))).filter(row => row.taiwan)
    .map(row => Date.parse(row.start)).filter(Number.isFinite);
  const nflFirst = nflStarts.length ? shift(day(new Date(Math.min(...nflStarts))),-1) : today;
  const datesFor = league => scoreDates(league.id === 'nfl' && !priorLedgers.get('nfl') ?
    {...league,openingDay:[league.openingDay,nflFirst].sort().at(-1)} : league,today,priorLedgers.get(league.id),through);
  const dates = new Map(ledgerLeagues.map(league => [league.id,datesFor(league)]));
  const request = auditRequester(fetcher,wait);
  const schedule = Map.groupBy(await fetchSchedule(request,ledgerLeagues.flatMap(league =>
    dates.get(league.id).map(date => ({league,date})))),game => game.league);
  const optional = async load => {
    try { return await load(); }
    catch (error) { warn('輔助資料暫時無法使用：' + error.message); return null; }
  };
  const leagues = await Promise.all(ledgerLeagues.map(async ({id}) => {
    const [history,backfill] = (await Promise.all(['odds-history','odds-backfill']
      .map(directory => read(directory,ledgerName(id))))).map(games);
    const local = taiwanRecords(id,games(id === 'nba' ? nbaLines : footballLines),history,priorLedgers.get(id));
    const fetched = (schedule.get(id) ?? []).filter(game => id !== 'nfl' || !local.recordStart || game.start >= local.recordStart);
    const current = activeGames(priorLedgers.get(id),fetched,new Set(dates.get(id)),now);
    return { id,local,history,backfill,...current };
  }));
  const offerDates = new Map();
  for (const league of leagues.filter(row => row.id !== 'nfl')) {
    const sport = league.id === 'nba' ? 'basketball' : 'football';
    if (!offerDates.has(sport)) offerDates.set(sport,new Set());
    const target = offerDates.get(sport);
    for (const game of league.current) {
      if ((!league.local.recordStart || game.start >= league.local.recordStart) && !league.local.forGame(game).hasRecord &&
          !['recorded','not_offered'].includes(league.prior.get(game.id)?.taiwan.status)) target.add(day(game.start));
    }
  }
  const offers = new Map();
  for (const [sport,target] of offerDates) {
    if (target.size) offers.set(sport,await optional(() => finishedList(sport,target,request)));
  }

  const rows = await Promise.all(leagues.map(async ({id,local,history,backfill,prior,current,vanished}) => {
    const match = await secondaryLookup(id,id.includes('.') ? current : current.filter(game => needsSecondary(game,prior.get(game.id))),
      request,optional,names.nba);
    const rows = current.map(game => {
      const inspected = local.forGame(game);
      const secondary = match(game);
      const international = internationalRecord(game,games(nbaCache),secondary,history,backfill);
      return reconcileLedgerGame(game,{
        previous:prior.get(game.id), now, recordStart:local.recordStart, local:inspected, secondary, international,
        offer:inspected.hasRecord ? 'offer_unverified' : taiwanOffer(game,offers.get(id === 'nba' ? 'basketball' : 'football')),
      });
    });
    const ledger = { schema:1, league:id, season:LEDGER_SEASON, taiwanRecordStart:local.recordStart,
      games:[...rows,...vanished].sort((a,b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id)) };
    return [ledger,summarizeLedger(ledger,now,local.unmappedTeams)];
  }));
  const summary = { schema:1, auditedAt:now.toISOString(), scheduleThrough:today,
    leagues:Object.fromEntries(rows.map(([ledger,counts]) => [ledger.league,counts])) };
  await writeLedgers(out,[
    ...rows.map(([ledger]) => [ledgerName(ledger.league),ledgerText(ledger)]),
    ['summary.json',JSON.stringify(summary,null,2) + '\n'],
  ],priorSummary);
  return { summary, ledgers:rows.map(([ledger]) => ledger) };
}

function printAudit({summary,ledgers}, logger) {
  for (const {id,name} of ledgerLeagues) {
    const counts = summary.leagues[id];
    logger.log(`${name}（${id}）｜完賽 ${counts.finalGames}｜運彩已記錄 ${counts.recordedGames}｜運彩缺漏 ${counts.missing}｜國際缺漏 ${counts.internationalMissing}｜待核對 ${counts.pending}｜衝突 ${counts.conflicts}`);
  }
  for (const ledger of ledgers) {
    for (const game of ledger.games) {
      const issues = [];
      if (missingStatus(game.taiwan.status)) issues.push('運彩 ' + [game.taiwan.status,game.taiwan.reason,game.taiwan.missingReason].filter(Boolean).join('／'));
      if (missingStatus(game.international.status)) issues.push('國際 ' + [game.international.status,game.international.reason].filter(Boolean).join('／'));
      if (game.scoreCheck === 'conflict') issues.push('比分衝突');
      if (issues.length) logger.log(`${ledger.league} ${game.id} ${game.start} ${game.away} @ ${game.home}｜${issues.join('｜')}`);
    }
    const {unmappedTeams} = summary.leagues[ledger.league];
    if (unmappedTeams.length) logger.log(`${ledger.league} 隊名未對照｜${unmappedTeams.join('、')}`);
  }
}

export async function runCoverLedgerCli(args = process.argv.slice(2), {logger = console,...dependencies} = {}) {
  try {
    const {values} = parseArgs({args,options:{data:{type:'string'},out:{type:'string'},date:{type:'string'}}});
    const result = await auditCoverLedger({dataDir:values.data,out:values.out,date:values.date,...dependencies,
      warn:message => logger.error(message)});
    printAudit(result,logger);
    return Object.values(result.summary.leagues).some(row => row.conflicts) ? 2 : 0;
  } catch (error) {
    logger.error('對帳失敗：' + error.message);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runCoverLedgerCli();
}
