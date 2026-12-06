import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import names from '../data/team-names.json' with { type:'json' };
import nbaCup from './fixtures/espn-scoreboard-nba-20261208.json' with { type:'json' };
import { commitPlan } from './build-phase1.mjs';
import { buildCoverRates, closingMarkets, draftKingsClose, footballLeagueRates, gradeSide,
  nbaFinals, nbaRatesFromGames } from './build-cover-rates.mjs';
import { nbaRates } from './odds.mjs';

const fixture = name => readFile(new URL('./fixtures/' + name,import.meta.url),'utf8');
const odds = async () => JSON.parse(await fixture('cover-rates/draftkings-close.json'));
const opening = async () => JSON.parse(await fixture('cover-rates/nba-opening-day.json'));
const bucket = (wins,losses,pushes,percent) => ({ wins,losses,pushes,percent });
const cupFinals = () => structuredClone(nbaCup).events.map(event => {
  for (const status of [event.status,event.competitions[0].status]) {
    Object.assign(status.type,{state:'post',name:'STATUS_FINAL',completed:true});
  }
  return event;
});

test('四分之一盤拆成兩半、贏半算勝、輸半算負、全走單獨記', () => {
  for (const [margin,line,outcome] of [
    [0,0.25,'wins'],[0,-0.25,'losses'],[1,-0.75,'wins'],[-1,0.75,'losses'],
    [-1,1.25,'wins'],[1,-1.25,'losses'],[0,0,'pushes'],[1,-1,'pushes'],
    [2,-1.5,'wins'],[-2,1.5,'losses'],
  ]) assert.equal(gradeSide(margin,line),outcome,margin + '/' + line);
});

test('NBA 只採例行賽完場，保留終場比分、正規化隊碼與主客順序', async () => {
  const payload = await opening();
  const [first,second,third] = payload.events;
  const excluded = [
    {...first,id:'preseason',season:{...first.season,type:1}},
    {...first,id:'other-season',season:{...first.season,year:2026}},
    {...first,id:'live',status:{type:{completed:false}}},
    {...first,id:'canceled',status:{type:{completed:true,name:'STATUS_CANCELED'}}},
  ];
  const parsed = nbaFinals({events:[first,second,third,...excluded]},'2026-10-20');
  assert.equal(parsed.length,3);
  assert.deepEqual(parsed[0],{id:'401909088',competition:'401909088',date:'2026-10-20',start:'2026-10-20T19:00Z',
    away:'BOS',home:'DET',score:[113,121]});
  assert.equal(parsed[1].home,'NY');
  assert.equal(parsed[2].home,'SA');
  assert.throws(() => nbaFinals({},'2026-10-20'),/賽程格式/);
});

test('Pinnacle 按玩法覆蓋終盤，其他玩法取 DraftKings 並保留來源', async () => {
  const payload = await odds();
  payload.items.unshift({ ...payload.items[0], provider:{name:'Other'}, close:{total:200} });
  const draftKings = draftKingsClose(payload);
  assert.deepEqual(draftKings,{home:1.5,away:-1.5,total:220.5});
  const picked = closingMarkets({spread:0},draftKings);
  assert.deepEqual(picked,{
    spread:{home:0,away:0,source:'pinnacle'},
    total:{line:220.5,source:'espn-draftkings'},
  });
  assert.deepEqual(closingMarkets(null,{home:-5.5,away:5.5,total:219},picked),{
    spread:picked.spread,total:{line:219,source:'espn-draftkings'},
  });
  assert.deepEqual(closingMarkets({spread:-2,total:224},draftKings),{
    spread:{home:-2,away:2,source:'pinnacle'},total:{line:224,source:'pinnacle'},
  });
  assert.deepEqual(draftKingsClose({items:[payload.items[0],{provider:{name:'DraftKings'},spread:4,overUnder:219}]}),
    {home:null,away:null,total:null});
});

test('NBA JSON 含全部 30 隊及完整切分，走盤獨立且百分比不計走盤', () => {
  const games = [
    {id:'1',home:'DET',away:'BOS',score:[100,106],...closingMarkets({spread:-6,total:206})},
    {id:'2',home:'BOS',away:'DET',score:[113,110],...closingMarkets({spread:2,total:220})},
    {id:'3',home:'DET',away:'BOS',score:[104,99],...closingMarkets({spread:0,total:205})},
  ];
  const snapshot = nbaRatesFromGames(games,names.nba);
  assert.deepEqual(Object.keys(snapshot),['schema','season','games','teams']);
  assert.equal(snapshot.schema,1);
  assert.equal(snapshot.season,'2026-27');
  assert.equal(snapshot.games,3);
  assert.equal(Object.keys(snapshot.teams).length,30);
  const { spread,total } = snapshot.teams.DET;
  assert.deepEqual(spread,{
    all:bucket(1,1,1,50),home:bucket(0,1,1,0),away:bucket(1,0,0,100),
    favorite:bucket(1,0,1,100),underdog:bucket(0,0,0,null),
  });
  assert.deepEqual(total,{all:bucket(1,1,1,50),home:bucket(0,1,1,0),away:bucket(1,0,0,100)});
  assert.deepEqual(snapshot.teams.LAL.spread.all,bucket(0,0,0,null));
});

test('NBA 盃樣本即使標記為完賽，待定或未對照隊伍均不計入過盤率', async () => {
  const [pending,unknown] = cupFinals();
  const [home,away] = unknown.competitions[0].competitors;
  Object.assign(home,{id:'2',team:{id:'2',abbreviation:'BOS'}});
  Object.assign(away,{id:'999',team:{id:'999',abbreviation:'BOZ'}});
  const [event] = (await opening()).events;
  assert.deepEqual(nbaFinals(nbaCup,'2026-12-08'),[]);
  const [normal] = nbaFinals({events:[event]},'2026-10-20');
  assert.deepEqual(nbaFinals({events:[pending,unknown,event]},'2026-10-20'),[normal]);

  const [knownGame,pendingGame,unknownGame] = [normal,
    {id:pending.id,away:'TBD',home:'BOS',score:[90,100]},
    {id:unknown.id,away:'BOZ',home:'BOS',score:[90,100]},
  ].map(game => ({...game,...closingMarkets({spread:-2,total:225})}));
  const result = nbaRatesFromGames([knownGame,pendingGame,unknownGame],names.nba);
  assert.deepEqual(result,nbaRatesFromGames([knownGame],names.nba));
  assert.equal(result.games,1);
  assert.equal(Object.hasOwn(result.teams,'TBD'),false);

  const game = {start:'2026-12-09T00:00Z',away:{key:'BOS'},home:{key:'DET'}};
  const archive = [knownGame,pendingGame,unknownGame].map(row => ({
    ...row,start:row.start ?? '2026-12-08T05:00Z',international:{close:{spread:-2,total:225}},
  }));
  const taiwan = archive.map(row => ({
    id:row.id,start:row.start,awayId:row.away,homeId:row.home,
    awayGoals:row.score[0],homeGoals:row.score[1],spread:-2,total:225,
  }));
  const rates = nbaRates(game,taiwan,archive);
  assert.deepEqual(rates,nbaRates(game,taiwan.slice(0,1),archive.slice(0,1)));
  assert.equal(rates.international[0].spread.samples,1);
});

test('五份足球 fixture 的 96 隊皆對應唯一中英文隊名，並以 AHCh 與全場比分結算', async () => {
  const counts = {E0:20,SP1:20,I1:20,D1:18,F1:18};
  const allTeams = [];
  for (const [code,count] of Object.entries(counts)) {
    const csv = await fixture('football-pregame/fd_' + code + '.csv');
    const {teams,games} = footballLeagueRates(csv,code,names.football);
    assert.ok(games > 0);
    assert.equal(Object.keys(teams).length,count);
    for (const [id,team] of Object.entries(teams)) {
      assert.match(names.football[id].taiwan,/\p{Script=Han}/u);
      assert.ok(names.football[id].english);
      assert.deepEqual(Object.keys(team),['spread']);
      assert.deepEqual(Object.keys(team.spread),['all','home','away','favorite','underdog']);
      allTeams.push(id);
    }
    if (code === 'E0') {
      assert.deepEqual(teams[306].spread.all,bucket(10,1,1,91));
      assert.deepEqual(teams[360].spread.all,bucket(1,10,1,9));
      const blankClose = csv.replace('Hull,Man United,2,0,2,0,1.5,1.5','Hull,Man United,2,0,2,0,1.5,');
      const updated = footballLeagueRates(blankClose,code,names.football);
      assert.equal(updated.games,games - 1);
      assert.deepEqual(updated.teams[306].spread.all,bucket(9,1,1,90));
      assert.throws(() => footballLeagueRates(csv.replace('Hull,Man United','Hull,Unknown'),code,names.football),/隊名未對照/);
    }
  }
  assert.equal(new Set(allTeams).size,96);
});

test('產生器只重抓近兩天或缺盤，重用舊完場，來源出錯保留快照並可獨立提交', async t => {
  const dir = await mkdtemp(join(tmpdir(),'cover-rates-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const baseline = join(dir,'baseline'), dataDir = join(dir,'data');
  const target = join(dataDir,'cover-rates');
  const archive = join(dataDir,'odds-history');
  await Promise.all([mkdir(baseline),mkdir(archive,{recursive:true})]);
  const {nba,football} = JSON.parse(await readFile(new URL('../data/team-names.json',import.meta.url),'utf8'));
  await writeFile(join(dataDir,'team-names.json'),JSON.stringify({nba,football}));
  const {events} = await opening(), close = await odds();
  const placeholders = cupFinals();
  const fetched = [];
  const csvs = new Map(await Promise.all(['E0','SP1','I1','D1','F1'].map(async code =>
    [code,await fixture('football-pregame/fd_' + code + '.csv')])));
  let unavailable = null;
  const fetcher = async path => {
    const url = new URL(path);
    const date = url.searchParams.get('dates');
    const code = url.pathname.match(/(\w+)\.csv$/)?.[1];
    fetched.push(date ?? code ?? url.pathname.split('/').at(-2));
    if (date) {
      if (date === unavailable) return {ok:false,status:503};
      const days = {20261020:[events[0]],20261021:[events[1]],20261022:[events[2],...placeholders]};
      return {ok:true,json:async () => ({events:days[date] ?? []})};
    }
    if (code) return code === unavailable ? {ok:false,status:503} :
      {ok:true,text:async () => csvs.get(code)};
    return {ok:true,json:async () => close};
  };
  const run = date => buildCoverRates({dataDir,now:new Date(date + 'T05:00:00Z'),fetcher});
  const first = await run('2026-10-22');
  assert.deepEqual(first.map(result => result.status),['fulfilled','fulfilled']);
  assert.equal(first[0].value.games,3);
  assert.deepEqual(fetched.filter(key => key.startsWith('401')).sort(),events.map(event => event.id).sort());
  assert.equal(await commitPlan({dataDir,baselineDir:baseline}),'full');
  const snapshot = file => readFile(join(target,file),'utf8');
  const files = ['nba.json','football.json','snapshot.js'];
  const [firstNba,firstFootball,firstBundle] = await Promise.all(files.map(snapshot));
  assert.ok(firstBundle.includes(firstNba.trim()) && firstBundle.includes(firstFootball.trim()));

  const cached = JSON.parse(await snapshot('nba-games.json'));
  cached.games.push({...cached.games[0],id:placeholders[0].id,away:'TBD'});
  await writeFile(join(target,'nba-games.json'),JSON.stringify(cached));

  // 最近盤口刷新。更早的首戰只讀快取並改採剛存進盤口歷史的 Pinnacle 終盤。
  await writeFile(join(archive,'nba-2026.json'),JSON.stringify({games:[
    {id:events[0].id,international:{close:{spread:-9,total:234}}},
    {id:events[1].id,international:{source:'espn-draftkings',close:{spread:-90,total:900}}},
  ]}));
  fetched.length = 0;
  unavailable = 'E0';
  const second = await run('2026-10-23');
  assert.deepEqual(second.map(result => result.status),['fulfilled','rejected']);
  assert.deepEqual(fetched.filter(key => key.startsWith('2026')),['20261021','20261022','20261023']);
  assert.deepEqual(fetched.filter(key => key.startsWith('401')),[events[2].id]);
  assert.equal(await snapshot('football.json'),firstFootball);
  const secondCache = await snapshot('nba-games.json');
  assert.ok(placeholders.every(event => !secondCache.includes(event.id)));
  const [firstGame,secondGame] = JSON.parse(secondCache).games;
  assert.equal(firstGame.spread.source,'pinnacle');
  assert.deepEqual(secondGame.spread,{home:1.5,away:-1.5,source:'espn-draftkings'});
  assert.notEqual(await snapshot('nba.json'),firstNba);
  const secondNba = await snapshot('nba.json');

  unavailable = '20261024';
  const third = await run('2026-10-24');
  assert.deepEqual(third.map(result => result.status),['rejected','fulfilled']);
  assert.equal(await snapshot('nba-games.json'),secondCache);
  assert.equal(await snapshot('nba.json'),secondNba);
});

test('賽前紀錄格式顯示勝負走、百分比與空樣本', async () => {
  const code = await readFile(new URL('../assets/app.js',import.meta.url),'utf8');
  const context = { URL,URLSearchParams,location:{href:'https://example.test/'},matchMedia:() => ({}),
    document:{currentScript:{dataset:{}},querySelector:() => null,getElementById:() => null} };
  runInNewContext(code.slice(0,code.lastIndexOf('\n  applyTheme();')) + '\n globalThis.record = rateText;\n})();',context);
  for (const [input,expected] of [
    [bucket(17,6,1,74),'17勝6負1走 74%'],[bucket(1,10,0,9),'1勝10負 9%'],
    [bucket(0,0,1,null),'0勝0負1走'],[bucket(0,0,0,null),'—'],[undefined,'—'],
  ]) assert.equal(context.record(input),expected);
});
