import assert from 'node:assert/strict';
import test from 'node:test';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import names from '../data/team-names.json' with {type:'json'};
import nflArchive from './fixtures/cover-ledger/nfl-odds-history-20261205.json' with {type:'json'};
import nflDaylist from './fixtures/nfl-daylist-20261207.json' with {type:'json'};
import format from '../assets/format.js';
import { nbaRates } from './odds.mjs';
import { footballAnalysis, marketRates } from './football-pregame.mjs';
import { footballLeagueRates, nbaRatesFromGames } from './build-cover-rates.mjs';
import { COVER_MIN_SAMPLES, internationalRecord, ledgerLeagues, loadLedgerExclusions, matchLedgerFixture,
  nflTeams, reconcileLedgerGame, summarizeLedger, taiwanOffer, taiwanRecords, vanishedLedgerGame } from './cover-ledger.mjs';
import { auditRequester, finishedList, parseBasketballReference, parseNflSchedule, parseScoreboard,
  scoreDates, secondaryLookup } from './cover-ledger-sources.mjs';
import { runCoverLedgerCli } from './audit-cover-ledger.mjs';

const read = file => readFile(new URL('./fixtures/' + file,import.meta.url),'utf8');
const readJson = async file => JSON.parse(await readFile(file,'utf8'));
const getLeague = id => ledgerLeagues.find(row => row.id === id);
const yes = {spread:true,total:true}, no = {spread:false,total:false};
const tip = '2026-12-02T02:00:00.000Z';
const end = '2026-12-02T04:30:00.000Z';
const game = { id:'123', league:'nba', start:tip, endedAt:end, scheduleDate:'2026-12-01', away:'LAC', home:'PHX', score:[104,94] };
const local = { markets:yes, stored:game.score, archiveScore:null, hasRecord:true, unmappedTeams:[] };
const empty = { ...local, markets:no, stored:null, hasRecord:false };
const secondary = {score:game.score};
const international = {markets:yes,source:'pinnacle',score:game.score};
const pastGrace = new Date('2026-12-03T16:31:00Z');
const reconcile = (changes = {}, fixture = game) => reconcileLedgerGame(fixture,{
  now:pastGrace,recordStart:tip,local,secondary,international,offer:'offer_unverified',...changes,
});

test('三方比分一致才核對完成，依各玩法辨識運彩缺盤及缺比分', () => {
  const full = reconcile();
  assert.deepEqual([full.espn,full.stored,full.second],[game.score,game.score,game.score]);
  assert.equal(full.scoreCheck,'match');
  assert.equal(full.taiwan.status,'recorded');
  assert.equal(full.international.status,'recorded');
  assert.equal(full.taiwan.recordedAt,pastGrace.toISOString());
  assert.equal(full.excluded,false);
  assert.deepEqual(reconcile({local:{...local,markets:{spread:true,total:false}}}).taiwan,{
    markets:{spread:true,total:false},status:'missing_odds',reason:'missing_total',recordedAt:pastGrace.toISOString(),
  });
  assert.equal(reconcile({local:{...local,stored:null}}).taiwan.status,'missing_score');
  assert.equal(reconcile({recordStart:'2026-12-03T00:00:00Z'}).taiwan.status,'before_record');
  assert.equal(reconcile({local:empty}).taiwan.reason,'offer_unverified');
  assert.equal(reconcile({local:empty,offer:'listed_not_captured'}).taiwan.reason,'listed_not_captured');
  assert.equal(reconcile({local:{...local,disagrees:true}}).taiwan.reason,'sources_disagree');
  assert.equal(reconcile({international:{...international,score:null}}).international.status,'missing_score');
});

test('36 小時內待核對，逾時轉缺漏或單一外部比分來源', () => {
  const absent = {local:empty,secondary:null,international:{markets:no}};
  const early = reconcile({...absent,now:new Date('2026-12-03T16:29:00Z')});
  assert.deepEqual([early.scoreCheck,early.taiwan.status,early.international.status],['pending','pending','pending']);
  const late = reconcile(absent);
  assert.deepEqual([late.scoreCheck,late.taiwan.status,late.international.status],['single_source','missing_odds','missing_odds']);
  assert.equal(late.excluded,false);
  assert.equal(reconcile({...absent,local}).taiwan.status,'recorded');
  assert.equal(reconcile(absent,{...game,endedAt:null}).scoreCheck,'pending');
});

test('只用同聯賽、同日的完整已結束清單佐證未開盤', () => {
  const date = '2026-12-02';
  const other = { final:true, league:'nba', date, start:tip, away:'溜馬', home:'騎士' };
  const list = { games:[other], coveredDates:new Set([date]) };
  const offer = taiwanOffer(game,list);
  assert.equal(offer,'absent_from_taiwan_finished_list');
  const absent = reconcile({local:empty,offer});
  assert.equal(absent.taiwan.status,'not_offered');
  assert.equal(absent.taiwan.confirmedAt,pastGrace.toISOString());
  assert.equal(reconcile({local:empty,offer,now:new Date('2026-12-03T16:29:00Z')}).taiwan.status,'pending');
  assert.equal(reconcile({offer}).taiwan.status,'recorded');
  assert.equal(taiwanOffer(game,{...list,coveredDates:new Set()}),'offer_unverified');
  assert.equal(taiwanOffer(game,{...list,games:[{...other,date:'2026-12-01'}]}),'offer_unverified');
  assert.equal(taiwanOffer(game,{...list,games:[{...other,league:'eng.1'}]}),'offer_unverified');
  assert.equal(taiwanOffer(game,{...list,games:[{...other,final:false}]}),'offer_unverified');
  assert.equal(taiwanOffer(game,{...list,games:[{...other,away:'沒對照'}]}),'offer_unverified');
  assert.equal(taiwanOffer(game,{...list,games:[other,{...other,away:'太陽',home:'快艇'}]}),'listed_not_captured');
  assert.deepEqual(reconcile({previous:absent,now:new Date('2026-12-04')}).taiwan,{
    ...absent.taiwan,recordedAt:'2026-12-04T00:00:00.000Z',
  });
});

test('運彩清單同日跨頁須查完，仍可辨識分頁上的賽事', async () => {
  const date = '2026-12-02';
  const card = (code,away,home) => `<li><a data-event-details="true" href="/events/basketball/${date}/game-${code}"></a>
    <time datetime="${tip}"></time><div><span class="events_league">美國職籃 已結束</span></div>
    <span class="editorial_away__name">${away}</span><span class="editorial_home__name">${home}</span></li>`;
  const requests = [];
  const pages = [
    card(1,'溜馬','騎士') + '<nav aria-label="已結束賽事分頁"><a href="/events?sport=basketball&amp;pastOffset=20">下一頁</a></nav>',
    card(2,'快艇','太陽'),
  ];
  const list = await finishedList('basketball',new Set([date]),async (url,type,parse) => {
    requests.push(url);
    assert.equal(type,'text');
    return parse(pages.shift());
  });
  assert.match(requests[1],/&pastOffset=20$/);
  assert.equal(requests.length,2);
  assert.equal(taiwanOffer(game,list),'listed_not_captured');
});

test('合併只延續已確認紀錄，發現衝突時排除，重新核對一致後才解除', () => {
  const initial = reconcile();
  const now = new Date('2026-12-05T08:00:00Z');
  const lost = reconcile({previous:initial,local:empty,secondary:null,international:{markets:no},now});
  assert.deepEqual(lost,initial);
  const conflict = reconcile({previous:initial,secondary:{score:[105,94]},now});
  assert.equal(conflict.scoreCheck,'conflict');
  assert.deepEqual(conflict.excludeReasons,['score_conflict']);
  assert.equal(conflict.taiwan.status,'recorded');
  assert.equal(reconcile({previous:conflict,secondary:null,now}).scoreCheck,'conflict');
  assert.equal(reconcile({previous:conflict,local:empty,now}).scoreCheck,'conflict');
  const resolved = reconcile({previous:conflict,now});
  assert.equal(resolved.scoreCheck,'match');
  assert.equal(resolved.excluded,false);
  assert.equal(resolved.resolvedAt,now.toISOString());
  assert.equal(resolved.firstSeenAt,initial.firstSeenAt);
  assert.equal(resolved.taiwan.recordedAt,initial.taiwan.recordedAt);
  const vanished = vanishedLedgerGame(resolved);
  assert.equal(vanished.id,initial.id);
  assert.equal(vanished.excluded,true);
  assert.deepEqual(vanished.excludeReasons,['vanished_from_schedule']);
  assert.deepEqual(vanishedLedgerGame(vanished),vanished);
  assert.equal(reconcile({previous:vanished,now}).excluded,false);
  assert.equal(reconcile({local:{...local,archiveScore:[105,94]}}).scoreCheck,'conflict');
  assert.equal(reconcile({international:{...international,score:[105,94]}}).scoreCheck,'conflict');
});

test('運彩起始時間從兩種紀錄取最早值，且只可提前，賽事比對優先用 ID', () => {
  const line = {...game,awayId:game.away,homeId:game.home,awayGoals:104,homeGoals:94,spread:6.5,total:198.5};
  const old = '2026-11-30T01:00:00.000Z', oldest = '2026-11-29T01:00:00.000Z';
  const history = [{...game,id:'other',start:old,taiwan:{close:{spread:5.5}}},
    {...game,id:'different',start:oldest,international:{close:{spread:5.5}}},
    {...game,taiwan:{close:{spread:6.5,total:198.5}},score:game.score}];
  assert.equal(taiwanRecords('nba',[line],history,{taiwanRecordStart:tip}).recordStart,old);
  assert.equal(taiwanRecords('nba',[],[],{taiwanRecordStart:oldest}).recordStart,oldest);
  assert.equal(taiwanRecords('nba',[],[],null).recordStart,null);
  assert.equal(taiwanRecords('nba',[line],history,null).forGame(game).disagrees,false);
  const near = {...game,id:'other',score:[1,2]};
  assert.equal(matchLedgerFixture([near,game],game),game);
  assert.equal(matchLedgerFixture([near],game),near);
  assert.equal(matchLedgerFixture([{...near,start:'2026-12-02T05:00:00Z'}],game).id,'other');
  assert.equal(matchLedgerFixture([{...near,start:'2026-12-02T05:00:01Z'}],game),undefined);
});

test('Basketball Reference 以美東日期讀比分，辨識快艇的英文別名並略過未完賽', async () => {
  const rows = parseBasketballReference(await read('cover-ledger/bbref-december.html'),names.nba);
  assert.equal(rows.length,3);
  assert.deepEqual(rows[0],{date:'2026-12-01',start:'2026-12-02T00:00:00.000Z',away:'IND',home:'CLE',score:[124,107]});
  assert.deepEqual(rows[2],{date:'2026-12-01',start:tip,away:'LAC',home:'PHX',score:game.score});
  assert.throws(() => parseBasketballReference('<p>Forbidden</p>',names.nba),/找不到/);
});

test('NFL 內嵌資料支援跳脫引號、HTML 引號及資料不可用，隊名表有 32 個唯一縮寫', async () => {
  const text = await read('cover-ledger/nfl-week-13.txt');
  const plain = text.replaceAll('\\"','"');
  const expected = [{start:'2026-12-04T01:16:50.000Z',away:'KC',home:'LAR',score:[17,10]}];
  assert.deepEqual(parseNflSchedule(text),expected);
  assert.deepEqual(parseNflSchedule(plain.replaceAll('"','&quot;')),expected);
  assert.deepEqual(parseNflSchedule(text.replace('FINAL','PREGAME')),[]);
  assert.deepEqual(parseNflSchedule(text.slice(0,100)),[]);
  const abbreviations = 'ARI ATL BAL BUF CAR CHI CIN CLE DAL DEN DET GB HOU IND JAX KC LV LAC LAR MIA MIN NE NO NYG NYJ PHI PIT SF SEA TB TEN WSH';
  const teamRows = Object.values(nflTeams);
  assert.equal(teamRows.length,32);
  assert.equal(new Set(teamRows.map(([,english]) => english)).size,32);
  assert.deepEqual(teamRows.map(([key]) => key).sort(),abbreviations.split(' ').sort());
  const knownNames = new Set([...nflArchive.games.flatMap(row => [row.away,row.home]),
    ...nflDaylist.data.flatMap(row => [row.participantname_away.trim(),row.participantname_home.trim()])]);
  assert.equal(knownNames.size,26);
  for (const name of knownNames) assert.ok(nflTeams[name],name);
  assert.deepEqual(Object.keys(nflTeams).filter(name => !knownNames.has(name)).sort(),
    ['巴爾的摩烏鴉','印第安那波利斯小馬','堪薩斯城酋長','拉斯維加斯突擊者','洛杉磯公羊','紐約噴射機'].sort());
});

test('完賽時間缺失時以開賽後 4 小時估算寬限，已記錄場次一律列入可統計場數', () => {
  const legacy = {...game,endedAt:undefined,start:'2026-12-02T02:00:00.000Z'};
  const at = iso => reconcile({now:new Date(iso)},legacy);
  assert.equal(at('2026-12-03T17:59:00Z').taiwan.status,'recorded');
  const unchecked = reconcile({now:new Date('2026-12-03T17:59:00Z'),secondary:null,local:{...local,markets:no,stored:null,hasRecord:false}},legacy);
  assert.equal(unchecked.taiwan.status,'pending');
  const old = reconcile({now:new Date('2026-12-09T00:00:00Z'),secondary:null,local:{...local,markets:no,stored:null,hasRecord:false}},legacy);
  assert.equal(old.taiwan.status,'missing_odds');
  const ledger = {taiwanRecordStart:tip,games:[at('2026-12-03T17:59:00Z'),unchecked]};
  const counts = summarizeLedger(ledger,new Date('2026-12-03T17:59:00Z'));
  assert.equal(counts.recordedGames,1);
  assert.equal(counts.eligibleGames,1);
});

test('NFL 兩來源比分一致才記錄，未對照的名稱只列缺漏與摘要', () => {
  const fixture = {...game,league:'nfl',away:'KC',home:'LAR',score:[17,10]};
  const archive = [{...fixture,id:'3511783.1',away:'堪薩斯城酋長',home:'洛杉磯公羊',taiwan:{close:{spread:0,total:45}}}];
  const use = history => {
    const book = taiwanRecords('nfl',[],history,null);
    return { recordStart:book.recordStart,local:book.forGame(fixture),
      secondary:{score:fixture.score},international:internationalRecord(fixture,[],null) };
  };
  const input = use(archive);
  const checked = reconcile(input,fixture);
  assert.equal(checked.stored,null);
  assert.equal(checked.taiwan.status,'recorded');
  assert.equal(checked.international.status,'not_tracked');
  assert.equal(reconcile({...input,secondary:null},fixture).taiwan.status,'missing_score');
  const missing = reconcile(use([{...archive[0],home:'未對照隊伍'}]),fixture);
  assert.equal(missing.taiwan.status,'missing_odds');
  assert.equal(missing.taiwan.reason,'team_unmapped');
  assert.deepEqual(summarizeLedger({games:[missing],taiwanRecordStart:tip},pastGrace).unmappedTeams,['未對照隊伍']);
});

test('ESPN 只收指定球季完賽，略過取消、棄賽、NBA 季前賽和 NFL 季後賽', () => {
  const events = [event(game),event({...game,id:'abandoned'},{name:'STATUS_ABANDONED'}),
    event({...game,id:'cancel'},{name:'STATUS_CANCELED'}),event({...game,id:'late'},{name:'STATUS_POSTPONED'}),
    event({...game,id:'forfeit'},{name:'STATUS_FORFEITED'}),event({...game,id:'live'},{completed:false}),
    {...event({...game,id:'preseason'}),season:{year:2027,type:1}}];
  assert.deepEqual(parseScoreboard({events},getLeague('nba'),'2026-12-01').map(row => row.id),[game.id]);
  assert.deepEqual(parseScoreboard({events:[{...event(game),season:{year:2026,type:3}}]},getLeague('nfl'),'2026-12-01'),[]);
  assert.throws(() => parseScoreboard({bad:true},getLeague('nba'),'2026-12-01'),/賽程/);
});

test('增量查詢含未定案、最近三天與今天，漏跑日期也會補查', () => {
  const league = getLeague('nba');
  assert.deepEqual(scoreDates(league,'2026-10-21',null),['2026-10-20','2026-10-21']);
  const prior = {games:[
    {...reconcile(),scheduleDate:'2026-11-12'},
    {...reconcile({secondary:null}),scheduleDate:'2026-11-13'},
  ]};
  assert.deepEqual(scoreDates(league,'2026-12-05',prior,'2026-12-01'),
    ['2026-11-13','2026-12-02','2026-12-03','2026-12-04','2026-12-05']);
  assert.equal(scoreDates(league,'2026-12-07',prior,'2026-11-30')[1],'2026-12-01');
});

test('Basketball Reference 連續請求相隔四秒；只重試一次', async t => {
  // 固定測試時鐘；不可把第一個回應耗掉的時間誤算為等待時間。
  let now = 10000;
  t.mock.method(Date,'now',() => now);
  const url = 'https://www.basketball-reference.com/page';
  for (const [elapsed,expectedDelay,retryOk] of [
    [0,4000,true],
    [150,3850,true],
    [4100,0,true],
    [150,3850,false],
  ]) {
    const delays = [], starts = [];
    const initial = now;
    const fetcher = async (requested,options) => {
      assert.equal(requested,url);
      assert.match(options.headers['User-Agent'],/Chrome/);
      starts.push(now);
      if (starts.length === 1) now += elapsed;
      return starts.length === 2 && retryOk ? new Response('ok') : new Response(null,{status:503});
    };
    const request = auditRequester(fetcher,async ms => { delays.push(ms); now += ms; });
    const result = request(url,'text',value => value);
    if (retryOk) assert.equal(await result,'ok');
    else await assert.rejects(result,error => error.message.includes('HTTP 503') &&
      error.cause?.message === 'HTTP 503');
    assert.deepEqual(starts,[initial,initial+Math.max(4000,elapsed)]);
    assert.deepEqual(delays,expectedDelay ? [expectedDelay] : []);
  }
});

test('次要來源失敗時仍保留缺值', async () => {
  const errors = [];
  const missing = await secondaryLookup('nfl',[{...game,week:13}],async () => { throw new Error('offline'); },
    async read => { try { return await read(); } catch (error) { errors.push(error.message); return null; } });
  assert.deepEqual(errors,['offline']);
  assert.equal(missing({...game,week:13}),undefined);
});

test('各國際盤過盤率路徑均排除衝突、缺盤和缺比分，各玩法分母獨立', async () => {
  const row = {id:'good',start:tip,awayId:'LAC',homeId:'PHX',awayGoals:100,homeGoals:110,spread:-2,total:215};
  const lines = [row,{...row,id:'conflict',homeGoals:90,total:170},{...row,id:'score',awayGoals:null},
    {...row,id:'spread',spread:null,total:200},{...row,id:'total',total:null,spread:-20}];
  const excluded = new Set(['conflict']);
  const match = {start:'2026-12-04',away:{key:'LAC'},home:{key:'PHX'}};
  const arch = lines.map(row => ({ ...row,away:row.awayId,home:row.homeId,score:[row.awayGoals,row.homeGoals],
    international:{close:{spread:row.spread,total:row.total}} }));
  const stats = nbaRates(match,arch,excluded);
  assert.equal(stats.taiwan,undefined);
  assert.deepEqual(stats.international[1],{spread:{samples:2,percent:50},total:{samples:2,percent:50}});
  const nbaGames = arch.map(row => ({...row,spread:{home:row.spread,away:row.spread === null ? null : -row.spread},total:{line:row.total}}));
  const counts = nbaRatesFromGames(nbaGames,names.nba,excluded).teams.PHX;
  assert.deepEqual(counts.spread.all,{wins:1,losses:1,pushes:0,percent:50});
  assert.deepEqual(counts.total.all,{wins:1,losses:1,pushes:0,percent:50});
  const football = marketRates(lines,'PHX',0,excluded);
  assert.deepEqual(football,{spread:{samples:2,percent:50,wins:1},over:{samples:2,percent:50,wins:1}});
  const csv = await read('football-pregame/fd_E0.csv');
  const baseline = footballLeagueRates(csv,'E0',names.football);
  const fixture = {id:'espn-id',start:'2026-08-21T19:00:00Z',away:'388',home:'359'};
  assert.equal(footballLeagueRates(csv,'E0',names.football,new Set([fixture.id]),[fixture]).games,baseline.games - 1);
  const withoutScore = csv.replace('Arsenal,Coventry,3,0','Arsenal,Coventry,,0');
  assert.equal(footballLeagueRates(withoutScore,'E0',names.football).games,baseline.games - 1);

  const played = {homeId:'359',awayId:'388',homeGoals:3,awayGoals:0,start:fixture.start,spread:-2,total:2.5};
  const input = {schedules:[[],[]],csv:[played],excluded:new Set([fixture.id]),fixtures:[fixture]};
  const analysis = footballAnalysis({home:{id:'359'},away:{id:'388'},start:tip},input);
  assert.equal(analysis.sides[1].international,null);
  assert.equal(analysis.sides[1].record.played,1);
  const missingTotal = footballAnalysis({home:{id:'359'},away:{id:'388'},start:tip},
    {schedules:[[],[]],csv:[{...played,total:null}]});
  assert.equal(missingTotal.sides[1].international.over,null);
});

test('舊國際盤彙整共用 10 場門檻，9 場累積中，走盤不計', () => {
  assert.equal(COVER_MIN_SAMPLES,format.coverMinimum);
  assert.equal(COVER_MIN_SAMPLES,10);
  const row = {homeId:'363',awayId:'384',homeGoals:2,awayGoals:1,spread:-0.5,total:2.5};
  const nine = Array.from({length:9},() => row);
  assert.deepEqual(marketRates([...nine,{...row,spread:-1,total:3}],'363',COVER_MIN_SAMPLES),
    {spread:{accumulating:true},over:{accumulating:true}});
  assert.deepEqual(marketRates([...nine,{...row,total:null}],'363',COVER_MIN_SAMPLES),
    {spread:{percent:100,wins:10,samples:10},over:{accumulating:true}});

});

function event(game, status = {}) {
  const season = game.league === 'nba' ? 2027 : 2026;
  return {id:game.id,date:game.start,season:{year:season,type:2},week:{number:game.week},
    status:{type:{name:'STATUS_FINAL',completed:true,...status}},
    competitions:[{id:game.id,endDate:game.endedAt,competitors:['away','home'].map((side,index) =>
      ({homeAway:side,team:{abbreviation:game[side],id:game[side]},score:String(game.score[index])}))}]};
}

test('CLI 離線寫入各聯賽、摘要與排除清單，回傳 0／1／2 並保留穩定的聯賽檔', async t => {
  const root = await mkdtemp(join(tmpdir(),'ledger-test-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const out = join(root,'ledger'), data = join(root,'data');
  assert.deepEqual(await loadLedgerExclusions(out),new Map());
  await Promise.all(['nba-lines','odds-history','cover-rates'].map(path => mkdir(join(data,path),{recursive:true})));
  await copyFile(new URL('../data/team-names.json',import.meta.url),join(data,'team-names.json'));
  await writeFile(join(data,'nba-lines','2026.json'),JSON.stringify({games:[{
    ...game,awayId:'LAC',homeId:'PHX',awayGoals:104,homeGoals:94,spread:4,total:201.5,
  }]}));
  await writeFile(join(data,'odds-history','nba-2026.json'),JSON.stringify({games:[{
    ...game,taiwan:{close:{spread:4,total:201.5}},
  }]}));
  await writeFile(join(data,'cover-rates','nba-games.json'),JSON.stringify({games:[{
    ...game,spread:{home:1.5,away:-1.5,source:'pinnacle'},total:{line:200,source:'espn-draftkings'},
  }]}));
  const nbaHtml = await read('cover-ledger/bbref-december.html');
  const soccer = {id:'soccer',league:'eng.1',start:'2026-12-01T20:00:00Z',endedAt:'2026-12-01T22:00:00Z',away:'384',home:'363',score:[1,2]};
  const nfl = {id:'nfl-game',league:'nfl',start:'2026-12-04T01:15:00Z',endedAt:'2026-12-04T04:00:00Z',away:'KC',home:'LAR',score:[17,10],week:13};
  const nflText = await read('cover-ledger/nfl-week-13.txt');
  const messages = [], calls = [];
  let failure = '', changed = false, vanished = false, active = 0, max = 0;
  const fetcher = async url => {
    const address = new URL(url);
    calls.push(url);
    const date = address.searchParams.get('dates');
    if (date) {
      active++;
      max = Math.max(active,max);
      await new Promise(resolve => setImmediate(resolve));
      active--;
      if (date === failure) return new Response(null,{status:503});
      const cases = [
        ['basketball/nba','20261201',vanished ? [] : [event(changed ? {...game,score:[105,94]} : game)]],
        ['soccer/eng.1','20261201',[event(soccer)]],
        ['football/nfl','20261203',[event(nfl)]],
      ];
      const found = cases.find(([path,day]) => address.pathname.endsWith(path + '/scoreboard') && day === date);
      return Response.json({events:found?.[2] ?? []});
    }
    if (address.hostname === 'www.basketball-reference.com') return new Response(nbaHtml);
    if (address.hostname === 'www.nfl.com') return new Response(nflText);
    if (address.hostname === 'football-data.co.uk') {
      return new Response('Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,AHCh,B365C>2.5\n01/12/26,20:00,Chelsea,Crystal Palace,2,1,-1,1.9');
    }
    return new Response('接下來的賽事');
  };
  const run = (date,clock = '14:00:00Z') => runCoverLedgerCli(['--data',data,'--out',out,'--date',date],{
    now:new Date(date + 'T' + clock),fetcher,wait:async () => {},logger:{log:line => messages.push(line),error:line => messages.push(line)},
  });
  assert.equal(await run('2026-12-03'),0);
  assert.ok(max > 1 && max <= 6);
  assert.equal((await readdir(out)).length,ledgerLeagues.length + 1);
  for (const league of ['uefa.champions','uefa.europa','jpn.1','aus.1']) {
    assert.equal((await readJson(join(out,league + '-2026.json'))).league,league);
  }
  const file = join(out,'nba-2026.json');
  const initial = await readFile(file,'utf8');
  const [first] = JSON.parse(initial).games;
  assert.equal(first.scoreCheck,'match');
  assert.equal(first.taiwan.status,'recorded');
  assert.deepEqual(first.international.marketSources,{spread:'pinnacle',total:'espn-draftkings'});
  assert.equal(initial.split('\n').filter(line => line.startsWith('{"id"')).length,1);
  assert.doesNotMatch(initial,/auditedAt/);
  const summary = join(out,'summary.json');
  assert.equal((await readJson(summary)).leagues['eng.1'].internationalMissing,1);
  const [football] = (await readJson(join(out,'eng.1-2026.json'))).games;
  assert.equal(football.scoreCheck,'match');
  assert.equal(football.international.status,'missing_odds');
  assert.ok(messages.some(line => /NBA.*完賽 1.*運彩已記錄 1/.test(line)));
  assert.ok(calls.filter(url => url.includes('/soccer/')).every(url => /dates=\d{8}$/.test(url)));

  calls.length = 0;
  assert.equal(await run('2026-12-04'),0);
  assert.equal(await readFile(file,'utf8'),initial);
  assert.equal((await readJson(join(out,'nfl-2026.json'))).games[0].scoreCheck,'match');
  assert.ok(calls.some(url => url.endsWith('/2026/REG13/')));
  assert.ok(!calls.some(url => url.includes('basketball-reference')));
  assert.equal(calls.filter(url => url.includes('/basketball/nba/scoreboard')).length,4);
  const beforeFailure = await readFile(summary,'utf8');
  const beforeFiles = await Promise.all((await readdir(out)).map(name => readFile(join(out,name),'utf8')));
  failure = '20261205';
  calls.length = 0;
  assert.equal(await run('2026-12-05'),1);
  assert.ok(calls.some(url => calls.filter(other => url === other).length === 2));
  assert.deepEqual(await Promise.all((await readdir(out)).map(name => readFile(join(out,name),'utf8'))),beforeFiles);
  assert.equal(await readFile(summary,'utf8'),beforeFailure);

  failure = '';
  changed = true;
  assert.equal(await run('2026-12-04','15:00:00Z'),2);
  assert.deepEqual(await loadLedgerExclusions(out),new Map([['nba',new Set([game.id])]]));
  assert.equal((await readJson(summary)).leagues.nba.conflicts,1);
  assert.ok(messages.some(line => line.includes(game.id) && line.includes('比分衝突')));
  changed = false;
  assert.equal(await run('2026-12-04','15:20:00Z'),0);
  assert.equal((await readJson(file)).games[0].resolvedAt,'2026-12-04T15:20:00.000Z');
  assert.deepEqual(await loadLedgerExclusions(out),new Map());
  vanished = true;
  assert.equal(await run('2026-12-04','15:40:00Z'),0);
  assert.deepEqual((await readJson(file)).games[0].excludeReasons,['vanished_from_schedule']);
  assert.deepEqual(await loadLedgerExclusions(out),new Map([['nba',new Set([game.id])]]));
  assert.equal((await readJson(summary)).leagues.nba.finalGames,0);
  assert.equal((await readJson(summary)).leagues.nba.vanished,1);
});

test('CLI 指定錯誤日期時不發請求、不寫帳本', async t => {
  const root = await mkdtemp(join(tmpdir(),'ledger-date-'));
  t.after(() => rm(root,{recursive:true,force:true}));
  const code = await runCoverLedgerCli(['--out',join(root,'ledger'),'--date','2026-02-30'],{
    fetcher:() => assert.fail('意外發出請求'),logger:{error:message => assert.match(message,/YYYY-MM-DD/)},
  });
  assert.equal(code,1);
  assert.deepEqual(await readdir(root),[]);
});
