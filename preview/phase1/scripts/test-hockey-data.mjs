import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScores, espnHockey, hockeyRest, internationalHockey, leagueHockey, nhlProjectedLineup, projectedGoalies,
  scopeScore, settleHockey, teamKey, teamRecords, verifiedGoalie } from './hockey.mjs';
import preview from '../data/hockey.json' with {type:'json'};
import { day } from './sports.mjs';
import { hockeyLotteryIndex, hockeyLotteryMarket } from './hockey-lottery.mjs';
import { verifyHockey } from './hockey-collector.mjs';
import capture from './fixtures/hockey-lottery-capture.sample.json' with {type:'json'};
import raw from './fixtures/hockey-lottery-raw.sample.json' with {type:'json'};
import captureDetails from './fixtures/hockey-lottery-detail-v3.sample.json' with {type:'json'};
import goalieFixture from './fixtures/hockey-goalies.sample.json' with {type:'json'};
import hockeyPreview from './fixtures/hockey-preview.sample.json' with {type:'json'};

const final = {status:'final',score:[4,3],hockey:{score:{regulation:[3,3],periods:[[1,0],[1,3],[1,0]]}}};
const regular = {scope:'regulation'};
const spread = {kind:'spread',line:0};

test('分盤的正規、指定節與含延長終場互不混用', () => {
  const three = {kind:'moneyline',options:['away','home','draw']};
  assert.equal(settleHockey(final,{...three,...regular}),'draw');
  assert.equal(settleHockey(final,{...three,scope:'includingExtra'}),'away');
  assert.equal(settleHockey(final,{...three,scope:2}),'home');
  assert.deepEqual(scopeScore({...final,score:[3,4]},'regulation'),[3,3]);
  assert.equal(scopeScore({...final,status:'live'},'includingExtra'),null);
  assert.equal(scopeScore({...final,score:[4,3],hockey:{}},'regulation'),null);
  assert.equal(scopeScore(final,6),null);
});

test('整數讓分三選項判和局，兩選項明定才退回', () => {
  const game = {...final,hockey:{score:{regulation:[3,1]}}};
  const selection = {...regular,...spread,line:2,tieRule:'refund'};
  assert.equal(settleHockey(game,{...selection,options:['away','home','draw']}),'draw');
  assert.equal(settleHockey(game,{...selection,options:['away','home']}),'push');
  assert.equal(settleHockey(game,{...selection,tieRule:null,options:['away','home']}),null);
  assert.equal(settleHockey(game,{...selection,line:2.25,options:['away','home']}),null);
});

test('大小剛好依選項和規則處理，射門決勝只取官方終場', () => {
  const options = ['over','under'];
  const total = {...regular,kind:'total',line:6,options};
  assert.equal(settleHockey(final,{...total,tieRule:'refund'}),'push');
  assert.equal(settleHockey(final,total),null);
  assert.equal(settleHockey(final,{...total,options:[...options,'exact']}),'exact');
  assert.equal(settleHockey(final,{...total,line:5.5}),'over');
  assert.equal(settleHockey({...final,hockey:{score:{...final.hockey.score,finish:'shootout'}}},{...total,scope:'includingExtra'}),'over');
});

test('比分允許免費備援，缺分留空，兩邊衝突不猜', () => {
  assert.deepEqual(compareScores(null,{score:[0,1]}),{score:[0,1],check:'single'});
  assert.deepEqual(compareScores({score:[0,1]},{score:[0,1]}),{score:[0,1],check:'verified'});
  assert.deepEqual(compareScores(null,null),{score:null,check:'missing'});
  assert.deepEqual(compareScores({score:[1,0]},{score:[0,1]}),{score:null,check:'conflict'});
});

test('聯盟排名只收錄 ESPN 與 NHL 一致的分區、名次和積分', () => {
  const stats = [{name:'overall',summary:'19-7-3'},{name:'playoffSeed',value:4},
    {name:'gamesPlayed',value:29},{name:'points',value:41}];
  const espn = {children:[{abbreviation:'West',standings:{entries:[{team:{abbreviation:'COL'},stats}]}}]};
  const row = {teamAbbrev:{default:'COL'},conferenceAbbrev:'W',conferenceSequence:4,
    gamesPlayed:29,wins:19,losses:7,otLosses:3,points:41};
  const verified = teamRecords(espn,{standings:[row]}).get('COL')?.table;
  assert.equal(verified?.conference,'West');
  assert.equal(verified?.rank,4);
  assert.equal(verified?.points,41);
  for (const changes of [{conferenceAbbrev:'E'},{conferenceSequence:5},{points:40}]) {
    const result = teamRecords(espn,{standings:[{...row,...changes}]}).get('COL');
    assert.deepEqual(result?.overall,[19,7,3]);
    assert.equal(result?.table,undefined);
  }
  assert.equal(teamRecords(espn,null).size,0);
  assert.equal(teamRecords(null,{standings:[row]}).size,0);
});

test('跨午夜及跨時區用場館的開賽日，另算實際相隔時間', () => {
  const previous = {start:'2026-12-05T07:30:00Z',zone:'America/Los_Angeles'};
  const next = {start:'2026-12-06T00:30:00Z',zone:'America/New_York'};
  assert.deepEqual(hockeyRest(next,previous),{days:0,backToBack:true,hours:17});
  assert.deepEqual(hockeyRest({...next,start:'2026-12-07T00:30:00Z'},previous),{days:1,backToBack:false,hours:41});
  assert.equal(hockeyRest({...next,zone:'Asia/Invalid'},previous),null);
  assert.equal(hockeyRest(previous,next),null);
});

test('先發門將候選有錯隊隊碼、錯名或錯隊證據就隱藏', () => {
  const team = {id:17,key:'COL'};
  const candidate = {athlete:{id:'5622',team:{id:'17'},displayName:'Scott Wedgewood'},status:{type:'confirmed'}};
  const independent = {team:'COL',name:'Scott Wedgewood',confirmed:true};
  assert.deepEqual(verifiedGoalie(candidate,team,independent),{name:'Scott Wedgewood',confirmed:true});
  assert.equal(verifiedGoalie({...candidate,athlete:{...candidate.athlete,team:{id:'13'}}},team,independent),null);
  assert.equal(verifiedGoalie(candidate,team,{...independent,team:'NYR'}),null);
  assert.equal(verifiedGoalie(candidate,team,{...independent,name:'Joonas Korpisalo'}),null);
  assert.equal(verifiedGoalie({...candidate,status:{type:'expected'}},team,independent).confirmed,false);
});

test('聯盟賽前文章須對日期、客主方向及先發順序，編輯名單仍標預計', () => {
  const {game,official,lineupArticle} = goalieFixture;
  const [league] = leagueHockey({gameWeek:[{games:[official]}]});
  const [espn] = espnHockey({events:[game]});
  const at = '2026-12-06T17:14:00Z';
  const lineup = nhlProjectedLineup(lineupArticle,league,at);
  assert.deepEqual(lineup.goalies.map(row => row.name),['Yaroslav Askarov','Sergei Murashov']);
  assert.equal(nhlProjectedLineup({...lineupArticle,datePublished:'2026-12-05T14:46:00Z'},league,at),null);
  assert.equal(nhlProjectedLineup({...lineupArticle,dateModified:'2026-12-06T17:15:00Z'},league,at),null);
  assert.equal(nhlProjectedLineup(lineupArticle,{...league,nicknames:league.nicknames.toReversed()},at),null);
  const edited = {...lineupArticle,articleBody:lineupArticle.articleBody
    .replace('Yaroslav Askarov\n\nAlex Nedeljkovic','Alex Nedeljkovic\n\nYaroslav Askarov')};
  const changed = nhlProjectedLineup(edited,league,at);
  assert.equal(projectedGoalies(espn,[changed],new Set())[0],null);
  espn.probables[0] = {...espn.probables[0],status:{type:'confirmed'}};
  assert.equal(projectedGoalies(espn,[lineup],new Set())[0].confirmed,false);
});

// Capture 的賽事及票面取自 12/06 ALL、12/07 HKY 公開回應。raw 使用 #178 匯入器產出。
const dates = capture.days.map(row => row.date);
const now = Date.parse(capture.capturedAt);
const sharks = {start:'2026-12-07T04:00:00+08:00',teams:['SJS','PIT'],status:'scheduled'};
const market = (index,game = sharks) => hockeyLotteryMarket(index,game,'nhl',teamKey);

test('隊伍與第1節只採已匯入的明確大小線，沒有同場線位就留空', () => {
  const imported = structuredClone(capture);
  imported.details = structuredClone(captureDetails.details);
  imported.details['3512611.1'].payload.data.markets.push(
    {idfomarket:'測試1',name:'[客隊]大小 2.5',externalreference:'測試/total=2.5',ismainline:true},
    {idfomarket:'測試2',name:'主隊大小3.5',externalreference:'測試',ismainline:true},
    {idfomarket:'測試3',name:'第1節[總分]大小',externalreference:'測試/total=1.5',ismainline:true},
    {idfomarket:'測試4',name:'[主隊]大小 2.5',externalreference:'測試/total=2.5',ismainline:false},
    {idfomarket:'測試5',name:'第2節大小',externalreference:'測試/total=1.5',ismainline:true},
  );
  const lookup = value => market(hockeyLotteryIndex({capture:value,dates,now})).markets;
  const loaded = lookup(imported);
  assert.equal(loaded.awayTotal.line,2.5);
  assert.equal(loaded.homeTotal.line,3.5);
  assert.equal(loaded.firstPeriodTotal.line,1.5);
  const old = lookup(capture);
  assert.equal(old.awayTotal,undefined);
  assert.equal(old.homeTotal,undefined);
  assert.equal(old.firstPeriodTotal,undefined);
  imported.details['3512611.1'].payload.data.markets.push(
    {idfomarket:'測試6',name:'客隊大小1.5',externalreference:'測試/total=1.5',ismainline:true},
  );
  assert.equal(lookup(imported).awayTotal,undefined);
});

test('真實 schema 2 capture 與 #178 raw 對到同一張正規票，排除其他冰球聯賽', () => {
  const fromCapture = hockeyLotteryIndex({capture,dates,now});
  assert.deepEqual([...fromCapture.keys()],['2026-12-06/4400','2026-12-07/4414']);
  const [khl] = capture.days[0].payload.data;
  const khlGame = {start:khl.tsstart,teams:[khl.participantname_away.trim(),khl.participantname_home.trim()],status:'scheduled'};
  assert.equal(hockeyLotteryMarket(fromCapture,khlGame,'khl',name => name)?.markets.moneyline.prices.draw,3.65);
  assert.equal(hockeyLotteryMarket(fromCapture,khlGame,'nhl',name => name),null);
  const fromRaw = hockeyLotteryIndex({raw:[raw],dates,now});
  const ticket = market(fromCapture);
  assert.deepEqual(ticket,market(fromRaw));
  assert.equal(ticket.code,'4414');
  assert.equal(ticket.availability,'open');
  assert.deepEqual(ticket.markets,{
    moneyline:{line:null,prices:{away:2.5,draw:3.6,home:1.9}},
    spread:{line:-2,prices:{away:1.4,draw:6.5,home:3.1}},
    total:{line:6.5,prices:{over:1.79,under:1.71}}
  });
  const inRunning = {...raw,games:raw.games.map(row => ({...row,
    markets:row.markets.map(market => ({...market,is4inrunning:true}))}))};
  assert.deepEqual(market(hockeyLotteryIndex({raw:[inRunning],dates,now})).markets,{});
  assert.equal(market(fromRaw,{...sharks,teams:[...sharks.teams].reverse()}),null);
  assert.equal(market(fromRaw,{...sharks,start:'2026-12-07T04:16:00+08:00'}),null);
  assert.equal(market(hockeyLotteryIndex({capture,dates,now:now+31*60_000})),null);
});

test('運彩按台北日期與編號索引，較新的停開覆蓋同一場，重複編號同日不猜', () => {
  const [row] = raw.games;
  const moved = {...row,tsstart:'2026-12-06T22:00:00+08:00'};
  const closed = {...row,istradable:false,lastObservedAt:new Date(now+1000).toISOString()};
  const files = [{...raw,date:dates[0],games:[moved]},{...raw,games:[closed]}];
  const index = hockeyLotteryIndex({capture,raw:files,dates,now:now+1000});
  assert.ok(index.has('2026-12-06/4414'));
  assert.equal(market(index,{...sharks,start:moved.tsstart})?.availability,'open');
  assert.equal(market(index)?.availability,'closed');
  const ambiguous = {...raw,games:[row,{...row,idfoevent:'different',participantname_away:'不同隊'}]};
  assert.equal(market(hockeyLotteryIndex({raw:[ambiguous],dates,now})),null);
});

test('國際盤第 6 期正規三主盤與第 0 期含決勝分開，其他聯盟不混入', () => {
  const offer = (period,type,prices) => ({period,type,prices,status:'open',isAlternate:false,matchupId:42});
  const price = (designation,price,points) => ({designation,price,points});
  const matchup = {id:42,type:'matchup',league:{id:1456},units:'Regular',startTime:'2026-12-07T04:07:00+08:00',
    participants:[{name:'San Jose Sharks',alignment:'away'},{name:'Pittsburgh Penguins',alignment:'home'}]};
  const rows = [
    offer(6,'moneyline',[price('away',170),price('home',110),price('draw',210)]),
    offer(0,'moneyline',[price('away',125),price('home',-140)]),
    offer(6,'spread',[price('home',130,-0.5),price('away',-150,0.5)]),
    offer(6,'total',[price('over',110,5.5),price('under',-120,5.5)]),
    offer(0,'total',[price('over',115,6.5),price('under',-125,6.5)]),
    offer(1,'total',[price('over',115,1.5),price('under',-125,1.5)])
  ];
  const odds = internationalHockey(sharks,[matchup],rows,capture.capturedAt);
  assert.deepEqual(Object.keys(odds.regulation.markets),['moneyline','spread','total']);
  assert.equal(odds.regulation.markets.moneyline.prices.draw,3.1);
  assert.equal(odds.regulation.markets.spread.line,-0.5);
  assert.equal(odds.regulation.markets.total.line,5.5);
  assert.equal(odds.includingExtra.markets.total.line,6.5);
  assert.equal(odds.includingExtra.markets.moneyline.prices.draw,undefined);
  assert.deepEqual(internationalHockey(sharks,[{...matchup,league:{id:1484}}],rows,capture.capturedAt),{});
  assert.deepEqual(internationalHockey(sharks,[{...matchup,isLive:true}],rows,capture.capturedAt),{});
  assert.deepEqual(internationalHockey(sharks,[matchup],rows.map(row => ({...row,isLive:true})),capture.capturedAt),{});
});

test('交付快照只有台北兩日，兩隊中文且未開賽比分留空', () => {
  assert.equal(new Set(preview.games.map(game => game.id)).size,preview.games.length);
  for (const game of preview.games) {
    assert.ok([preview.date,preview.tomorrow].includes(day(game.start)));
    assert.match(game.away.name,/^[\p{Script=Han}]+$/u);
    assert.match(game.home.name,/^[\p{Script=Han}]+$/u);
    if (game.status === 'scheduled') assert.equal(game.score,null);
  }
});

test('固定完賽樣本的正規與加時比分分開，保留雙方門將撲救紀錄', () => {
  verifyHockey(hockeyPreview);
  const [sample] = hockeyPreview.games;
  assert.deepEqual(scopeScore(sample,'includingExtra'),[4,3]);
  assert.deepEqual(scopeScore(sample,'regulation'),[3,3]);
  assert.deepEqual(sample.hockey.goalie.map(({saves,shots}) => [saves,shots]),[[15,18],[35,39]]);
});
