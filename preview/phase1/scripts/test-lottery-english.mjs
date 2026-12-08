import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import capture from './fixtures/capture-english.sample.json' with {type:'json'};
import {captureLotteryLines} from './fetch-lottery-lines.mjs';
import {lotteryLeague} from './lottery-leagues.mjs';
import {nflTaiwanOdds, officialFootballLeague} from './odds.mjs';
import {writePregameData} from './pregame-data.mjs';
import {observedLines} from './pregame-markets.mjs';

const taipeiDate = '2026-12-09';
const fixtures = {
  nba: {id:'401937079',espnId:'401937079',start:'2026-12-09T00:00:00.000Z',status:'scheduled',
    away:{key:'BOS',name:'塞爾提克'},home:{key:'ATL',name:'老鷹'}},
  football: {id:'401915285',espnId:'401915285',start:'2026-12-08T20:00:00.000Z',status:'scheduled',
    away:{id:'382',key:'manchester city',name:'曼城'},home:{id:'83',key:'barcelona',name:'巴塞隆納'}},
  europa: {id:'401915491',espnId:'401915491',start:'2026-12-10T20:00:00.000Z',status:'scheduled',
    away:{id:'1010',key:'ofi crete',name:'OFI 克里特'},home:{id:'1929',key:'benfica',name:'本菲卡'}},
  hockey: {id:'nhl-2026020486',start:'2026-12-09T00:00:00.000Z',status:'scheduled',away:{key:'VGK'},home:{key:'MTL'}},
  nfl: {id:'401873109',espnId:'401873109',start:'2026-12-11T01:15:00.000Z',status:'scheduled',
    away:{key:'MIN',name:'明尼蘇達維京人'},home:{key:'NE',name:'新英格蘭愛國者'}},
};

test('運彩聯賽以去除空白後的完整名稱比對，已知聯賽 ID 仍須相符', () => {
  for (const [name,league] of [
    ['NBA - USA','nba'], ['國家冰球聯盟','nhl'], ['NHL - USA','nhl'], ['NFL - USA','nfl'],
    ['Premier League - England','eng.1'], ['LaLiga - Spain','esp.1'], ['Serie A - Italy','ita.1'],
    ['Bundesliga - Germany','ger.1'], ['Ligue 1 - France','fra.1'], ['J1 League - Japan','jpn.1'],
    ['A-League - Australia','aus.1'], ['UEFA Champions League - International Clubs','uefa.champions'],
    ['UEFA Europa League - International Clubs','uefa.europa'], ['歐足總歐洲聯賽','uefa.europa']
  ]) assert.equal(lotteryLeague(' ' + name + '\r'),league);
  for (const name of ['Premier League - Egypt','Championship - England','Serie B - Italy','LaLiga 2 - Spain',
    'AFC Champions League Elite','2. Liga - Austria','歐洲冠軍聯賽青年組']) {
    assert.equal(officialFootballLeague({tournamentname:name,idfotournament:'26032'}),undefined);
  }
  assert.equal(officialFootballLeague({tournamentname:'UEFA Champions League - International Clubs',idfotournament:'26032'}),
    'uefa.champions');
  assert.equal(officialFootballLeague({tournamentname:'UEFA Europa League - International Clubs',idfotournament:'26032'}),
    undefined);
});

test('足球聯賽名稱缺少時以已知 ID 備援',() => {
  const ids = {'26032':'uefa.champions','26552':'jpn.1','25835':'aus.1','99999':undefined};
  for (const [idfotournament,league] of Object.entries(ids)) {
    for (const tournamentname of [undefined,'',' \t\r']) {
      assert.equal(officialFootballLeague({idfotournament,tournamentname}),league);
    }
  }
});

test('足球離線匯入逐欄採用賽事與賽前主盤的聯賽資料',async t => {
  const dataDir = await mkdtemp(join(tmpdir(),'phase1-football-league-fallback-'));
  t.after(() => rm(dataDir,{recursive:true,force:true}));
  const oddsFile = join(dataDir,'official-odds-snapshots.json');
  await writeFile(oddsFile,'{}');
  await writeFile(join(dataDir,'today.json'),JSON.stringify({
    date:'2026-12-08',tomorrow:taipeiDate,leagues:[{id:'uefa.champions',sport:'football',games:[fixtures.football]}]
  }));
  const name = 'UEFA Champions League - International Clubs';
  const cases = [
    ['僅賽事有已知 ID',undefined,'26032',undefined,undefined,true],
    ['賽事有 ID，主盤有名稱','  ','26032',name,undefined,true],
    ['賽事有名稱，主盤有 ID',name,undefined,undefined,'26032',true],
    ['賽事有 ID，主盤名稱不在範圍',undefined,'26032','Premier League - Egypt',undefined,false],
    ['賽事有不相符的名稱，主盤有已知 ID','UEFA Europa League - International Clubs',undefined,undefined,'26032',false],
    ['賽事名稱不在範圍，主盤有相符名稱','Championship - England','26032',name,'26032',false]
  ];
  for (const [label,eventName,eventId,marketName,marketId,matched] of cases) {
    const source = structuredClone(capture);
    const list = source.days.find(day => day.date === taipeiDate && day.sport === 'FBL');
    const [event] = list.payload.data;
    event.tournamentname = eventName;
    event.idfotournament = eventId;
    for (const market of event.markets) {
      market.tournamentname = marketName;
      market.idfotournament = marketId;
    }
    source.days = [list];
    const result = await captureLotteryLines({input:source,dataDir,oddsFile,lock:join(dataDir,'import.lock'),
      dryRun:true,maxAgeMinutes:2_000_000,fetcher:() => assert.fail('匯入時應為離線')});
    assert.deepEqual(result.sports.FBL.matched.map(row => [row.espnId,row.league]),
      matched ? [[fixtures.football.id,'uefa.champions']] : [],label);
    assert.equal(result.sports.FBL.rawOnlyCount,matched ? 0 : 1,label);
  }
});

test('離線英文擷取依 ESPN 主客配對，保留原始線位與賠率並寫入賽前頁資料',async t => {
  const root = await mkdtemp(join(tmpdir(),'phase1-english-markets-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const dataDir = join(root,'data');
  const oddsFile = join(root,'official-odds-snapshots.json');
  const put = async (path,value) => {
    const file = join(root,path);
    await mkdir(dirname(file),{recursive:true});
    await writeFile(file,JSON.stringify(value));
  };
  const get = async path => JSON.parse(await readFile(join(root,path),'utf8'));
  const {nba,football,europa,hockey,nfl} = fixtures;
  const staleFootball = {...football,odds:{taiwan:{code:'1125',capturedAt:capture.capturedAt,spread:-3,
    spreadPrice:{away:1.9,draw:3,home:2}},international:{spread:-0.5}},provenance:{source:'ESPN'}};
  const snapshotAt = '2026-12-08T05:50:00.000Z';
  const initial = {date:'2026-12-08',tomorrow:taipeiDate,leagues:[
    {id:'nba',sport:'nba',games:[nba]},
    {id:'uefa.champions',sport:'football',games:[staleFootball]}
  ]};
  await put('data/today.json',initial);
  await put('data/status.json',{attemptedAt:snapshotAt});
  await put('data/football-preview/2026-12-11.json',{date:'2026-12-11',snapshotAt,leagues:[
    {id:'uefa.europa',sport:'football',games:[europa]}
  ]});
  await put('data/daily/2026-12-10.json',{date:'2026-12-10',leagues:[{id:'nfl',sport:'football',games:[nfl]}]});
  await put('data/hockey.json',{games:[hockey]});
  await put('official-odds-snapshots.json',{});

  const result = await captureLotteryLines({input:capture,dataDir,oddsFile,lock:join(root,'import.lock'),
    maxAgeMinutes:2_000_000,fetcher:() => assert.fail('匯入只讀保存的資料')});
  const [nbaMatch] = result.sports.BKB.matched;
  const [footballMatch,europaMatch] = result.sports.FBL.matched;
  const [hockeyMatch] = result.sports.HKY.matched;
  const [nflMatch] = result.sports.UFB.matched;
  assert.deepEqual([nbaMatch.espnId, footballMatch.espnId,europaMatch.espnId,hockeyMatch.gameId,nflMatch.espnId],
    [nba.id,football.id,europa.id,hockey.id,nfl.id]);
  assert.deepEqual(nbaMatch.pageMarket.spreadPrice,{away:1.72,home:1.72});
  assert.equal(nbaMatch.pageMarket.spread,5.5);
  assert.deepEqual(hockeyMatch.pageMarket.markets,{moneyline:{line:null,prices:{away:2.2,draw:3.5,home:2.15}},
    spread:{line:-2,prices:{away:1.28,draw:6.5,home:3.8}},total:{line:5.5,prices:{over:1.52,under:1.98}}});
  const raw = await get('data/lottery-raw/2026-12-11.json');
  const nflRow = raw.games.find(row => row.idfosporttype === 'UFB');
  assert.deepEqual(nflRow.markets[0].selections[0],{name:'Minnesota Vikings',externalreference:'5',price:1.3,line:null,istradable:true});
  const history = await get('data/odds-history/nfl-2026.json');
  const nflMarket = nflTaiwanOdds(history.games,nfl);
  assert.equal(nflMarket.spread,5.5);
  assert.deepEqual(nflMarket.spreadPrice,{away:1.73,home:1.7});
  assert.deepEqual(nflMarket.moneyline,{away:1.3,home:2.5});
  assert.deepEqual(nflMarket.totalPrice,{over:1.7,under:1.73});
  assert.equal(nflTaiwanOdds(history.games,{...nfl,home:nfl.away,away:nfl.home}),undefined);

  await writePregameData(dataDir,new Date(snapshotAt),undefined,oddsFile);
  let page = await get('data/pregame-analysis/' + football.id + '.json');
  assert.equal(page.code,'1125');
  assert.deepEqual(page.current.spread.taiwan.at(-1).prices,{away:1.70,draw:4,home:2.75});
  assert.equal(page.current.spread.taiwan.at(-1).line,-1);
  assert.equal(page.current.spread.international.at(-1).line,-0.5);
  const europaPage = await get('data/pregame-analysis/' + europa.id + '.json');
  assert.deepEqual(europaPage.current.moneyline.taiwan,[]);
  assert.equal(europaPage.current.total.taiwan.at(-1).line,3.5);

  staleFootball.odds.taiwan.capturedAt = '2026-12-08T05:55:00.000Z';
  await put('data/today.json',initial);
  await put('data/status.json',{attemptedAt:staleFootball.odds.taiwan.capturedAt});
  await writePregameData(dataDir,new Date('2026-12-08T06:00:00.000Z'),undefined,oddsFile);
  page = await get('data/pregame-analysis/' + football.id + '.json');
  assert.equal(page.current.spread.taiwan.at(-1).line,-3);

  const postKickoff = '2026-12-08T20:01:00.000Z';
  await put('data/odds-history/uefa.champions-2026.json',{games:[{
    id:football.id, start:football.start, away:football.away.key, home:football.home.key,
    taiwan:{code:'1125',close:{...staleFootball.odds.taiwan,capturedAt:postKickoff,spread:-7}}
  }]});
  await writePregameData(dataDir,new Date(postKickoff),undefined,oddsFile);
  page = await get('data/pregame-analysis/' + football.id + '.json');
  assert.equal(page.current.spread.taiwan.at(-1).line,-3);
});

test('NBA 單場賽前運彩依玩法取最新賽前觀測，較新的戰情室盤也可顯示',() => {
  const old = '2026-12-08T05:40:00Z', fresh = '2026-12-08T05:42:00Z', cutoff = Date.parse('2026-12-08T06:00:00Z');
  const row = (line,time) => ({line,firstObservedAt:time,lastObservedAt:time,status:'available',prices:{}});
  const fixture = {markets:{
    'taiwan/taiwan-official/total':[row(216.5,fresh)],
    'taiwan/taiwan-scoreboard/total':[row(213.5,old),row(214.5,'2026-12-08T05:45:00Z')],
    'taiwan/taiwan-official/spread':[row(5.5,fresh)],
    'taiwan/taiwan-scoreboard/spread':[row(6.5,old)],
  }};
  assert.equal(observedLines(fixture,'taiwan','total',cutoff).at(-1).line,214.5);
  assert.equal(observedLines(fixture,'taiwan','spread',cutoff).at(-1).line,5.5);
});
