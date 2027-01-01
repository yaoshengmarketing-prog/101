import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import live from '../assets/live.js';
import { day, espnGames, footballTeam, leagues } from './sports.mjs';
import { europeContext, finalRound, knockoutSeries, leagueSituation, matchVenue, officialOrder, playoffDraw, rotationContext, travel } from './europe.mjs';
import { allTeamFixtures, datePreviews, enrichEurope, europeSeasonSchedule } from './europe-preview.mjs';
import { commitPlan } from './build-phase1.mjs';

const team = index => ({id:String(index+1),name:'球隊' + (index+1)});
const game = (id,away,home,more = {}) => ({
  id:String(id), away:team(away), home:team(home), status:'scheduled', stage:'league-phase',
  start:'2027-01-27T20:00Z',score:null,...more,
});
const table = (points = index => 75-index*2, played = 5) => Array.from({length:36},(_,index) => ({
  team:team(index), rank:index+1, points:points(index), played, wins:1, goalsFor:4, difference:0,
}));
const kickoff = '2026-12-10T17:45Z';

test('積分上下限保守標示前八、前二十四、出局和暫列，平分視為可追平', () => {
  const rows = table(i => i < 7 ? 16 : i === 7 ? 14 : i < 23 ? 7 : i === 23 ? 5 : i < 35 ? 4 : 0);
  rows.forEach(row => { row.played = 7; });
  const situation = leagueSituation(rows,[],true);
  assert.equal(situation[0].status,'已確定前8');
  assert.equal(situation[7].status,'已確定前8');
  assert.equal(situation[21].status,'暫列');
  assert.equal(situation[35].status,'已出局');
  assert.equal(situation[7].topEight,0);
  assert.equal(situation[35].topTwentyFour,-5);
  assert.equal(situation[0].topEight,2);
  rows[8].points = 11;
  assert.equal(leagueSituation(rows,[],true)[7].status,'已確定前24');
  assert.equal(leagueSituation(rows,[],false)[0].status,'暫列');
  rows[35].points = 2;
  assert.equal(leagueSituation(rows,[],true)[35].status,'暫列');
});

test('補賽算剩餘對手，榜單與賽程場數不符時維持暫列', () => {
  const rows = table();
  const fixtures = [game(1,0,1,{status:'postponed'}),game(2,2,0),game(3,3,0)];
  const row = leagueSituation(rows,fixtures,true)[0];
  assert.equal(row.remaining,3);
  assert.deepEqual(row.opponents.map(item => [item.team.id,item.rank]),[['2',2],['3',3],['4',4]]);
  assert.equal(leagueSituation(rows,fixtures.slice(1),true)[0].opponents,null);
  assert.equal(europeContext(rows,fixtures,true).situation[0].status,'暫列');
});

test('同分按客場進球、勝場、客場勝場排序，全同分時保留跨線並列', () => {
  const rows = table();
  Object.assign(rows[7],{points:rows[8].points,awayGoals:2,wins:1,awayWins:1});
  Object.assign(rows[8],{awayGoals:3,wins:3,awayWins:2});
  rows[8].rank = 36; // 上游名次不同。
  const order = () => officialOrder(rows,[]);
  assert.equal(order()[7].team.id,'9');
  rows[7].awayGoals = 3;
  assert.equal(order()[7].team.id,'9');
  rows[7].wins = 3;
  assert.equal(order()[7].team.id,'9');
  rows[7].awayWins = 2;
  assert.deepEqual(order().slice(7,9).map(row => [row.rank,row.tied]),[[8,true],[8,true]]);
  rows[8].awayGoals = null;
  assert.deepEqual(order().slice(7,9).map(row => row.rank),[8,8]);
  const finals = [game(1,7,8,{status:'final',score:[2,0]}),game(2,8,7,{status:'final',score:[1,0]})];
  rows[7].played = rows[8].played = 2;
  assert.equal(officialOrder(rows,finals)[7].team.id,'8');
});

test('最終排序使用對手合計數據，缺紀律分保留並列，紀律同分才查球會係數', () => {
  const rows = table(undefined,8);
  const a = rows[23], b = rows[24];
  Object.assign(a,{points:b.points,awayGoals:1,awayWins:0,coefficient:1});
  Object.assign(b,{awayGoals:1,awayWins:0,coefficient:99});
  const fixtures = Array.from({length:8},(_,i) => game(i,23,i));
  fixtures.push(...Array.from({length:8},(_,i) => game(i+8,24,i+1)));
  const order = () => officialOrder(rows,fixtures);
  assert.equal(order()[23].team.id,a.team.id);
  fixtures[15] = game(16,24,0);
  assert.deepEqual(order().slice(23,25).map(row => [row.rank,row.tied]),[[24,true],[24,true]]);
  a.discipline = 1;
  b.discipline = 2;
  assert.equal(order()[23].team.id,a.team.id);
  b.discipline = 1;
  assert.equal(order()[23].team.id,b.team.id);
});

function roundFixtures(round) {
  return Array.from({length:18},(_,i) => game(i, i*2,i*2+1,{round}));
}
test('末輪只有完整十八場、全隊各一場且時間一致才標，跨輪不合併', () => {
  const eighth = roundFixtures(8);
  assert.equal(finalRound(eighth).ids.length,18);
  assert.equal(finalRound(eighth.slice(1)),null);
  assert.equal(finalRound(roundFixtures(7)),null);
  assert.equal(finalRound([...eighth.slice(1),game(50,0,1,{round:7})]),null);
  assert.equal(finalRound([{...eighth[0],start:'2027-01-27T19:00Z'},...eighth.slice(1)]),null);
  assert.equal(finalRound([{...eighth[0],status:'postponed'},...eighth.slice(1)]),null);
  const all = Array.from({length:8},(_,round) => eighth.map((match,i) => ({
    ...match,round:undefined,id:String(round*18+i),start:new Date(Date.UTC(2027,0,1+round)).toISOString(),
  }))).flat();
  assert.equal(finalRound(all).ids[0],'126');
  assert.equal(finalRound(all.slice(1)),null);
});

test('附加賽四組籤位，聯賽階段結束且賽程確認後才列對手和次回合主隊', () => {
  const tie = { stage:'knockout-round-playoffs',teams:[team(8),team(22)],secondHome:team(8) };
  const pending = playoffDraw(table(),[tie]);
  assert.equal(pending.finished,false);
  assert.deepEqual(pending.brackets.map(row => [row.seed,row.other]),[[9,23],[11,21],[13,19],[15,17]]);
  assert.ok(pending.brackets.every(row => !row.matches.length));
  const done = playoffDraw(table(undefined,8),[tie]);
  assert.equal(done.finished,true);
  assert.equal(done.brackets[0].matches[0].secondHome.id,'9');
  assert.equal(done.brackets[1].matches.length,0);
});

function twoLegs(score, details) {
  const stage = 'knockout-round-playoffs';
  return [game(1,0,24,{stage,leg:1,status:'final',score:[0,2],knockoutScore:{regulation:[0,2]}}),
    game(2,24,0,{stage,leg:2,status:'final',score,knockoutScore:details})];
}

test('首、次回合統一隊伍順序，計入延長，點球另列，僅終場比分不補階段', () => {
  const [tie] = knockoutSeries(twoLegs([0,2],{regulation:[0,1],extra:[0,2],penalties:[4,5]}));
  assert.deepEqual(tie.legs[1],{id:'2',status:'final',score:[2,0],regulation:[1,0],extra:[2,0],penalties:[5,4]});
  assert.deepEqual(tie.aggregate,[2,2]);
  assert.deepEqual(knockoutSeries(twoLegs([1,2],{regulation:[0,2],extra:[1,2]}))[0].aggregate,[2,3]);
  const [unknown] = knockoutSeries(twoLegs([1,2],null));
  assert.equal(unknown.legs[1].regulation,null);
  assert.deepEqual(unknown.aggregate,[2,3]);
  const [confirmed] = knockoutSeries(twoLegs([4,7],{penalties:[4,5],aggregate:[2,2],ambiguousScore:true}));
  assert.deepEqual(confirmed.legs[1].score,[2,0]);
  assert.deepEqual(confirmed.aggregate,[2,2]);
});

test('既有比賽解析擷取階段、回合與正式終場，無階段字樣不當作九十分鐘', () => {
  const league = leagues.find(row => row.id === 'uefa.europa');
  const event = name => ({id:2,date:kickoff,season:{slug:'knockout-round-playoffs'},
    competitions:[{leg:{value:2},status:{type:{name,state:'post'}},
      competitors:[{homeAway:'away',score:'2',team:{id:'111',displayName:'Juventus'}},
        {homeAway:'home',score:'1',team:{id:'364',displayName:'Liverpool'}}]}]});
  const parse = name => espnGames({events:[event(name)]},league)[0];
  assert.equal(parse('STATUS_FULL_TIME').leg,2);
  assert.deepEqual(parse('STATUS_FULL_TIME').knockoutScore.regulation,[2,1]);
  assert.equal(parse('STATUS_FINAL').knockoutScore.regulation,null);
});

test('歐戰主客場資料只數完賽比分，排除中立場、資格賽與進行中', () => {
  const events = [
    game(1,0,1,{status:'final',score:[2,0]}),game(2,2,0,{status:'final',score:[1,1]}),
    game(3,3,0,{status:'live',score:[1,1]}),game(4,0,4,{status:'final',score:[4,0],neutralSite:true}),
    game(5,5,0,{stage:'qualifying',status:'final',score:[0,2]}),
  ];
  const [home,away] = europeContext(table(),events,true).records.get('1');
  assert.deepEqual(home,{played:1,wins:0,draws:1,losses:0,goalsFor:1,goalsAgainst:1});
  assert.deepEqual(away,{played:1,wins:1,draws:0,losses:0,goalsFor:2,goalsAgainst:0});
  assert.equal(europeContext(table(),events,false).records.get('1'),null);
});

test('前後任何賽事以台北日曆計算，下一場國內聯賽同時核對兩隊排名資料', () => {
  const fixtures = [
    {id:'1', status:'final', start:'2026-12-06T17:00Z',league:'ita.1',teamId:'1',opponent:team(7)},
    {id:'2', status:'scheduled', start:'2026-12-12T20:00Z',league:'ita.coppa',teamId:'1',opponent:team(8)},
    {id:'3', status:'scheduled', start:'2026-12-14T20:00Z',league:'ita.1',teamId:'1',opponent:team(9)},
  ];
  const context = rotationContext({id:'4',start:kickoff},fixtures,new Map([['ita.1',table()]]),day);
  assert.deepEqual(context.previous,{date:'2026-12-07',days:4,scheduled:false});
  assert.deepEqual(context.next,{date:'2026-12-13',days:2,scheduled:true});
  assert.deepEqual(context.nextDomestic,{date:'2026-12-15',days:4,scheduled:true,team:team(9),rank:10});
  assert.equal(rotationContext({id:'4',start:kickoff},fixtures,new Map(),day).nextDomestic,null);
  assert.equal(allTeamFixtures({team:{id:'1'},requestedSeason:{year:2025},events:[]},'1',2026),null);
});

test('中立地用已識別的實際比賽場，時差按日期處理夏令時與缺座標', () => {
  const venue = matchVenue({away:{id:'111'},venue:{id:'1228',city:'布加勒斯特',name:'朱萊什蒂球場'},start:kickoff});
  assert.equal(venue.city,'布加勒斯特');
  assert.equal(venue.timeDifference,60);
  assert.ok(venue.distance > 1400 && venue.distance < 1500);
  const norway = ['', '', 58.9, 5.7, 'Europe/Oslo'];
  const northAmerica = ['', '', null, null, 'America/New_York'];
  assert.deepEqual(travel(norway,northAmerica,'2026-03-20T19:00Z'),{timeDifference:300});
  assert.deepEqual(travel(norway,northAmerica,'2026-04-01T19:00Z'),{timeDifference:360});
  assert.deepEqual(travel(['','',0,0],['','',0,1],kickoff),{distance:111});
  assert.equal(matchVenue({away:{id:'111'},start:kickoff}),null);
});

const leaguesForPreview = (games,complete = true) => ['uefa.champions','uefa.europa'].map((id,index) => ({
  complete,previewGames:index ? [] : games,league:{id,freshStandings:true,sport:'football',name:index ? '歐霸' : '歐冠',
    standings:{value:table(),provenance:{updatedAt:'2026-12-06T14:00Z'}}},
}));

test('指定日期按台北明天與未來日期重建，失敗或空表不覆寫既有版，過去日期不再寫入', () => {
  const fixture = game(1,0,1,{start:kickoff});
  const prior = new Map([['2026-12-10',{leagues:[]}],['2026-12-05',{leagues:[]}]]);
  const options = {date:'2026-12-06',stamp:'2026-12-06T14:00Z',prior};
  const marked = datePreviews({...options,leagues:leaguesForPreview([fixture])});
  assert.deepEqual([...marked.keys()],['2026-12-10','2026-12-11']);
  assert.equal(marked.get('2026-12-11').leagues[0].games[0].id,'1');
  assert.equal(datePreviews({...options,leagues:leaguesForPreview([],false)}).size,0);
  assert.equal(datePreviews({...options,leagues:leaguesForPreview([fixture],false)}).size,0);
  const incomplete = new Map([['2026-12-11',{leagues:[{id:'uefa.champions',games:[game(2,1,2,{start:kickoff})]}]}]]);
  assert.equal(datePreviews({...options,prior:incomplete,leagues:leaguesForPreview([fixture])}).size,0);
});

test('八月至六月月賽程嚴格檢查賽季，預覽場次仍有逐日比分查詢地址', async () => {
  const config = leagues.find(row => row.id === 'uefa.europa');
  const data = new Map();
  const request = async (item,source,url,decode,parse) => {
    const month = url.match(/dates=(\d+)/)?.[1];
    data.set(item,month);
    let result;
    try { result = parse({events:month === '202609' ? [{season:{year:2025}}] : []}); }
    catch { result = null; }
    return {data:result,provenance:{source,url}};
  };
  const inventory = await europeSeasonSchedule(config,'2026-12-06',request);
  assert.equal(inventory.complete,false);
  assert.equal(data.size,11);
  assert.ok([...data.values()].includes('202706'));
  const result = await enrichEurope({id:config.id,games:[]},
    {complete:true,games:[game(1,0,1,{start:kickoff,espnId:'1',provenance:{source:'ESPN',url:'monthly'}})]},
    new Map(),'2026-12-06',async () => ({data:null}));
  assert.equal(live.allowed(result.previewGames[0].provenance.url),true);
});

test('預覽內容變動走完整提交，只有新檢查時間時沿用每小時狀態提交', async () => {
  const before = await mkdtemp(join(tmpdir(),'europe-before-'));
  const after = await mkdtemp(join(tmpdir(),'europe-after-'));
  const day = '2026-12-11';
  for (const dir of [before,after]) await mkdir(join(dir,'football-preview'));
  await writeFile(join(before,'status.json'),JSON.stringify({footballPreviews:{[day]:{updatedAt:'2026-12-06T13:00Z'}}}));
  await writeFile(join(after,'status.json'),JSON.stringify({footballPreviews:{[day]:{updatedAt:'2026-12-06T14:00Z'}}}));
  assert.equal(await commitPlan({dataDir:after,baselineDir:before,now:new Date('2026-12-06T14:01Z')}),'heartbeat');
  await writeFile(join(after,'football-preview',day+'.json'),'{}');
  assert.equal(await commitPlan({dataDir:after,baselineDir:before}),'full');
});

test('單場和聯賽新面板顯示中文、累積中、資料缺口、階段待確認和末輪標記', async () => {
  const assets = await Promise.all(['live','detail','format','app'].map(name =>
    readFile(new URL('../assets/' + name + '.js',import.meta.url),'utf8')));
  const [tie] = knockoutSeries(twoLegs([1,2],null));
  const main = {};
  const context = {URL,URLSearchParams,location:{search:'?day=today',href:'https://example.test/?game=1',search:'?game=1'},
    matchMedia:() => ({matches:false}),localStorage:{getItem:() => null},
    document:{getElementById:() => main,currentScript:null,querySelector:() => null,querySelectorAll:() => []}};
  for (const source of assets.slice(0,3)) runInNewContext(source,context);
  const script = assets[3];
  const fixture = game(1,0,1,{start:kickoff, europe:{tie,simultaneous:true,
    records:[[{played:1},{played:2,wins:1,draws:0,losses:1,goalsFor:3,goalsAgainst:2}],null]}});
  const league = {id:'uefa.europa',sport:'football',name:'歐霸',games:[fixture]};
  runInNewContext(script.slice(0,script.lastIndexOf('\n  applyTheme();')) + `
    data={leagues:[${JSON.stringify(league)}]}; renderGamePage();
  })();`,context);
  const html = main.innerHTML;
  assert.match(html,/末輪・同時開球/);
  assert.match(html,/90 分鐘 0–2/);
  assert.match(html,/終場比分 2–1・階段待確認/);
  assert.match(html,/兩回合總比分 2–3/);
  assert.match(html,/已無客場進球優先規則/);
  assert.match(html,/<p>累積中<\/p>/);
  assert.doesNotMatch(html,/已賽 [12] 場|1 勝 0 和 1 負/);
  assert.match(html,/運彩盤口尚未取得/);
  assert.match(html,/預期進球資料尚未取得/);
  assert.doesNotMatch(html,/傷停與停賽|出賽機率|可能輪換|贏|利潤|優勢|推薦|預測|ESPN|FotMob/);
});
