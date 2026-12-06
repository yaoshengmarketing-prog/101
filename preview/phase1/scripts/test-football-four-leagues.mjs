import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';
import live from '../assets/live.js';
import format from '../assets/format.js';
import {day, espnGames, espnStandings, footballTeam, leagues, scoreboard} from './sports.mjs';
import {archiveOdds, freezeOdds, matchOdds, parseOfficialFootball, parseTaiwanList} from './odds.mjs';
import {archiveFootballLine, marketRates} from './football-pregame.mjs';
import {parseScoreboard} from './cover-ledger-sources.mjs';

const ids = ['uefa.champions','uefa.europa','jpn.1','aus.1'];
const assets = await Promise.all(['live','detail','format','app'].map(name =>
  readFile(new URL('../assets/' + name + '.js',import.meta.url),'utf8')));
const styles = await readFile(new URL('../assets/home.css',import.meta.url),'utf8');
const teams = [footballTeam('107'), footballTeam('104')];
const eventId = '401862874';
const date = '2026-12-09';
const league = leagues.find(row => row.id === 'uefa.europa');

function render(code, width = 390) {
  const roots = {main:{},view:{}};
  const context = {
    URL, URLSearchParams, location:{href:'https://example.test/'}, matchMedia:() => ({matches:width >= 1024}),
    localStorage:{getItem:() => null}, document:{getElementById:id => roots[id],currentScript:null,querySelector:() => null,querySelectorAll:() => []},
  };
  for (const source of assets.slice(0,3)) runInNewContext(source,context);
  const app = assets[3];
  runInNewContext(app.slice(0,app.lastIndexOf('\n  applyTheme();')) + '\n' + code + '\n})();',context);
  return roots.main.innerHTML ?? roots.view.innerHTML;
}

test('四聯賽接上賽程、單場白名單與中文篩選', () => {
  for (const id of ids) {
    const config = leagues.find(row => row.id === id);
    assert.ok(live.allowed(scoreboard(config,date)));
    assert.ok(live.summaryUrl({espnId:eventId},config));
  }
  assert.equal(live.summaryUrl({espnId:eventId},{id:'uefaXeuropa'}),null);
  const labels = render(`
    data = {date:'2026-12-09',tomorrow:'2026-12-10',leagues:[],lottery:[]};
    state.sport = 'football';
    renderHome();`);
  for (const [id,label] of Object.entries(live.extraFootball)) assert.ok(labels.includes(`data-sport="${id}" aria-pressed="false">${label}`));
  const selected = render(`
    data = {date:'2026-12-09',tomorrow:'2026-12-10',leagues:Object.entries(live.extraFootball).map(([id,name],i) =>
      ({id,name,sport:'football',games:[{id:String(i+1),status:'scheduled',start:'2026-12-08T20:00Z',
        pregame:{},away:{name:'客隊'},home:{name:'主隊'}}]}))};
    state.sport = 'uefa.europa'; renderView();`);
  assert.match(selected,/data-game="2"/);
  assert.doesNotMatch(selected,/data-game="[134]"/);
});

test('歐霸比對戰情室已證實字串，排除歐協；新聯賽盤口缺值時省去整列', () => {
  const event = (tournament,code) => `<li><span class="events_league__item">足球·${tournament}·未開賽</span></div><a data-event-details="true" href="/events/football/2026-12-09/game-${code}"><time datetime="2026-12-08T20:00Z"></time></a><span class="editorial_away__t">本菲卡</span><span class="editorial_home__t">里昂</span></li>`;
  assert.deepEqual(parseTaiwanList(event('歐足聯歐洲聯賽','1234') + event('歐洲協會聯賽','4321')).games.map(row => row.league),['uefa.europa']);
  const code = `
    const game = {id:'1',status:'scheduled',start:'2026-12-08T20:00Z',pregame:{},
      away:{name:'本菲卡'},home:{name:'里昂'},odds:{international:{total:2.5}}};
    const league = {id:'uefa.europa',name:'歐霸',sport:'football'};
    get('view').innerHTML = desktop.matches ? desktopRow(game,league) : tileHtml(game,league,'list');`;
  for (const width of [390,1440]) {
    const html = render(code,width);
    assert.match(html,/國際盤/);
    assert.doesNotMatch(html,/運彩盤|盤口尚無資料|讓分<\/th>/);
  }
});

const competition = ({extra = [1,0], shootout, included = false, leg = 2, state = 'post'}) => {
  const kicks = shootout ?? [0,0];
  const base = [1,1];
  const played = base.map((value,i) => value + extra[i]);
  const aggregate = played.map((value,i) => value + 1);
  return {
    id:eventId, leg:{value:leg},
    status:{type:{name:shootout ? 'STATUS_FINAL_PEN' : 'STATUS_FINAL_AET',state,completed:state === 'post'}},
    competitors:teams.map((team,i) => ({
      homeAway:i ? 'home' : 'away', team:{id:team.id}, score:String(played[i] + (included ? kicks[i] : 0)),
      linescores:[i,1-i,extra[i],0,...(shootout ? [kicks[i]] : [])].map(value => ({value})),
      ...(shootout ? {shootoutScore:kicks[i]} : {}),
    })).reverse(),
    series:[{title:'Round of 16',leg,totalCompetitions:2,completed:state === 'post',
      competitors:teams.map((team,i) => ({id:team.id,aggregateScore:aggregate[i],winner:i===0})).reverse()}],
  };
};

test('第二戰分開顯示本場、正規、兩回合總比分和延長；點球不計入比分或對帳', () => {
  const game = {id:eventId,espnId:eventId,date:'2026-12-08T20:00Z',season:{year:2026,slug:'round-of-16'}};
  const extraGame = competition({});
  const penGame = competition({extra:[0,0],shootout:[5,4],included:true});
  for (const [round, expected, aggregate] of [[extraGame,[2,1],[3,2]],[penGame,[1,1],[2,2]]]) {
    const event = {...game,competitions:[round]};
    const raw = {events:[event]};
    const [fixture] = espnGames(raw,league);
    assert.deepEqual(fixture.score,expected);
    assert.deepEqual(fixture.tie,{aggregate,winner:0});
    assert.deepEqual(fixture.regulationScore,[1,1]);
    assert.deepEqual(live.parse(raw,'football').get(eventId).score,expected);
    assert.deepEqual(parseScoreboard(raw,league,date)[0].score,[1,1]);
    const season = [], archive = [];
    const withOdds = {...fixture,odds:{taiwan:{spread:0,total:2.5}}};
    archiveFootballLine(season,withOdds,league.id);
    archiveOdds(archive,withOdds,league.id);
    assert.deepEqual([season[0].awayGoals,season[0].homeGoals],[1,1]);
    assert.deepEqual(archive[0].score,[1,1]);
    const html = render(`const model = Phase1Detail.parse({header:{competitions:[${JSON.stringify(round)}]}},'football');
      get('view').innerHTML = Phase1Detail.render(model,{awayHtml:'波隆那',homeHtml:'羅馬'});`);
    assert.match(html,new RegExp('本場比分 ' + expected.join('–')));
    assert.match(html,new RegExp('兩回合總比分 ' + aggregate.join('–')));
    assert.match(html,/正規 1–1/);
    assert.match(html,/晉級：波隆那/);
    assert.equal(html.includes('點球 5–4'),round === penGame);
  }
  assert.equal(live.footballResult(competition({leg:1})).tie,undefined);
  assert.equal(live.footballResult(competition({state:'in'})).tie.winner,null);
  const missing = structuredClone(extraGame);
  missing.competitors[0].linescores = [];
  assert.equal(live.footballResult(missing).regulationScore,null);
  assert.deepEqual(espnGames({events:[{...game,season:{slug:'qualifying-playoff'},competitions:[extraGame]}]},league),[]);
});

test('台灣日期、票面編號、三主盤及暫停保留同一筆有效值', () => {
  const base = {listcode:'1070',idfotournament:'26032',tournamentname:'歐洲冠軍聯賽',ismainline:true,
    idfobolifestate:'O',istradable:true};
  const selections = ['A','D','H'].map(hadvalue => ({hadvalue,currentpriceup:'1',currentpricedown:'2'}));
  const event = {participantname_away:'薩巴赫.馬薩齊爾\r', participantname_home:'比亞雷亞爾',
    tsstart:'2026-12-09T01:45:00+08:00',markets:[
      {...base,name:'不讓分',selections},
      {...base,name:'讓分 2:0',externalreference:'14/hcp=0:2',selections},
      {...base,name:'[總分]大小 3.5',externalreference:'18/total=3.5',
        selections:['12','13'].map(externalreference => ({...selections[0],externalreference}))}
    ]};
  const [row] = parseOfficialFootball({data:[event]});
  const fixture = {start:'2026-12-08T17:45Z',away:footballTeam('21922'),home:footballTeam('102')};
  assert.equal(day(fixture.start),date);
  assert.equal(matchOdds(fixture,[row],row.league,'taiwan').row.odds.code,'1070');
  assert.equal(row.odds.spread,-2);
  assert.equal(row.odds.total,3.5);
  assert.deepEqual(Object.keys(row.odds.moneyline),['away','draw','home']);
  assert.deepEqual(row.odds.totalPrice,{over:1.5,under:1.5});
  event.markets[1].istradable = false;
  const [paused] = parseOfficialFootball({data:[event]});
  const preserved = freezeOdds({taiwan:row.odds},{taiwan:paused.odds},false);
  assert.equal(preserved.taiwan.spread,-2);
  assert.match(format.lineProgress({odds:preserved},{football:true,hideMissing:true})[0],/暫停/);
  assert.deepEqual(parseOfficialFootball({errorType:'CONTENT_NOT_FOUND',data:['2026-12-11']}),[]);
});

test('歐冠與歐霸使用十個中文欄名、三個有文字與不同底色的分區及台北更新時間', () => {
  for (const id of ids.slice(0,2)) {
    const html = render(`
      const id = '${id}';
      const team = {name:'本菲卡'};
      update = {standings:{[id]:{updatedAt:'2026-12-09T21:23:00Z'}}};
      get('view').innerHTML = standingsTable({id,name:'歐戰',sport:'football',
        standings:{provenance:{source:'ESPN',url:'https://www.fotmob.com'},value:Array.from({length:36},(_,i) =>
          ({rank:36-i,team,played:i === 0 ? 0 : 5,wins:2,draws:2,losses:1,points:8,goalsFor:5,
            goalsAgainst:i === 1 ? null : 3,difference:2}))}});`);
    assert.deepEqual([...html.matchAll(/scope="col">([^<]+)/g)].map(([,label]) => label),
      ['排名','球隊','已賽','勝','和','負','進球','失球','淨勝球','積分']);
    assert.deepEqual([...html.matchAll(/<tbody class="stand-zone-(\w+)">([\s\S]+?)<\/tbody>/g)]
      .map(([,zone,body]) => [zone,(body.match(/scope="row"/g) ?? []).length]),
    [['direct',8],['playoff',16],['out',12]]);
    assert.deepEqual([...html.matchAll(/<li class="stand-zone-\w+">([^<]+)/g)].map(([,label]) => label),
      ['直接晉級16強','附加賽','淘汰']);
    assert.match(html,/第 1–8 名・直接晉級16強/);
    assert.match(html,/第 9–24 名・附加賽/);
    assert.match(html,/第 25–36 名・淘汰/);
    assert.match(html,/12\/10 05:23 更新/);
    assert.equal((html.match(/累積中/g) ?? []).length,2);
    assert.doesNotMatch(html,/ESPN|FotMob|來源|贏|利潤|優勢|推薦/i);
  }
  for (const selector of [/^\.stand-zone-\w+\{--stand-zone:(#[\da-f]+)\}/gm,
    /^\[data-theme=dark\] \.stand-zone-\w+\{--stand-zone:(#[\da-f]+)\}/gm]) {
    assert.equal(new Set([...styles.matchAll(selector)].map(([,color]) => color)).size,4);
  }
  assert.match(styles,/\.stand-europe .tbl tbody tr>:first-child\{box-shadow:inset 4px 0 var\(--stand-zone\)/);
});

const tieTable = (ranks, played) => `
  const id = 'uefa.champions';
  const names = ['本菲卡','皇家馬德里','巴黎聖日耳曼'];
  get('view').innerHTML = standingsTable({id,name:'歐冠',sport:'football',
    standings:{provenance:{url:'x'},value:${JSON.stringify(ranks)}.map((rank,i) =>
      ({rank,team:{name:names[i % 3] + i},played:${played},wins:2,draws:2,losses:1,points:8 - (i > 20 ? 1 : 0),
        goalsFor:5,goalsAgainst:3,difference:2}))}});`;
const sections = html => [...html.matchAll(/<tbody class="stand-zone-(\w+)">([\s\S]+?)<\/tbody>/g)]
  .map(([,zone,body]) => [zone,(body.match(/scope="row"/g) ?? []).length,body.match(/<span>([^<]+)/)[1]]);

test('第 8 名並列時仍顯示完整 36 隊，並列隊伍集中標示並列且不硬分區', () => {
  const ranks = [...Array.from({length:7},(_,i) => i+1),8,8,...Array.from({length:27},(_,i) => i+10)];
  assert.equal(ranks.length,36);
  const html = render(tieTable(ranks,7));
  assert.equal((html.match(/scope="row"/g) ?? []).length,36);
  assert.deepEqual(sections(html),[['direct',7,'第 1–7 名・直接晉級16強'],
    ['tie',2,'第 8 名並列・直接晉級16強與附加賽的交界'],['playoff',15,'第 10–24 名・附加賽'],['out',12,'第 25–36 名・淘汰']]);
  assert.equal((html.match(/<small>並列/g) ?? []).length,2);
  assert.equal((html.match(/<small>暫列<\/small>/g) ?? []).length,24);
  assert.deepEqual([...html.matchAll(/<li class="stand-zone-\w+">([^<]+)/g)].map(([,label]) => label),
    ['直接晉級16強','附加賽','淘汰','並列']);
  assert.doesNotMatch(html,/積分榜累積中|<small>累積中/);
});

test('第 24 名並列時仍顯示完整 36 隊；聯賽階段踢完後不再標暫列', () => {
  const ranks = [...Array.from({length:23},(_,i) => i+1),24,24,...Array.from({length:11},(_,i) => i+26)];
  assert.equal(ranks.length,36);
  const open = render(tieTable(ranks,7));
  assert.equal((open.match(/scope="row"/g) ?? []).length,36);
  assert.deepEqual(sections(open),[['direct',8,'第 1–8 名・直接晉級16強'],['playoff',15,'第 9–23 名・附加賽'],
    ['tie',2,'第 24 名並列・附加賽與淘汰的交界'],['out',11,'第 26–36 名・淘汰']]);
  assert.equal((open.match(/<small>暫列<\/small>/g) ?? []).length,25);
  const done = render(tieTable(ranks,8));
  assert.equal((done.match(/scope="row"/g) ?? []).length,36);
  assert.doesNotMatch(done,/暫列/);
  assert.equal((done.match(/<small>並列<\/small>/g) ?? []).length,2);
});

test('兩個分界同時並列時各自成區，一般榜維持三區並標暫列', () => {
  const ranks = [...Array.from({length:7},(_,i) => i+1),8,8,...Array.from({length:14},(_,i) => i+10),24,24,...Array.from({length:11},(_,i) => i+26)];
  assert.equal(ranks.length,36);
  const html = render(tieTable(ranks,6));
  assert.equal((html.match(/scope="row"/g) ?? []).length,36);
  assert.deepEqual(sections(html).map(([zone,count]) => [zone,count]),
    [['direct',7],['tie',2],['playoff',14],['tie',2],['out',11]]);
  const plain = render(tieTable(Array.from({length:36},(_,i) => i+1),6));
  assert.deepEqual(sections(plain).map(([zone,count]) => [zone,count]),[['direct',8],['playoff',16],['out',12]]);
  assert.equal((plain.match(/<small>暫列<\/small>/g) ?? []).length,24);
  assert.doesNotMatch(plain,/並列/);
});

test('資料端接受同名次並列的 36 隊榜單', () => {
  const teamIds = ['86','160','2572','83','364','244','359','382','2250','124','362','110','570','432','132','436','134',
    '1068','360','2980','4411','437','11420','102','104','493','510','114','166','148','887','142','21922','175','494','521'];
  const entries = teamIds.map((id,i) => ({team:{id,displayName:'隊' + i},
    stats:[['gamesPlayed',7],['wins',2],['ties',2],['losses',3],['pointsFor',5],['pointsAgainst',3],
      ['pointDifferential',2],['points',8],['rank',i === 8 ? 8 : i+1]].map(([name,value]) => ({name,value}))}));
  const rows = espnStandings({children:[{name:'League Phase',standings:{entries}}]},{...league,europe:true,teams:36});
  assert.equal(rows.length,36);
  assert.equal(rows.filter(row => row.rank === 8).length,2);
});

test('歐戰榜沒有資料時仍顯示在累積中，聯賽頁提供個別入口', () => {
  const html = render(`
    data = {date:'2026-12-09',tomorrow:'2026-12-10',leagues:[
      {id:'uefa.champions',name:'歐冠',sport:'football',games:[],standings:{value:[]}},
      {id:'uefa.europa',name:'歐霸',sport:'football',games:[],standings:null}],lottery:[]};
    state.sport = 'uefa.europa'; state.view = 'standings'; renderView();`);
  assert.match(html,/歐霸/);
  assert.doesNotMatch(html,/歐冠|<table/);
  assert.match(html,/積分榜累積中/);
  const leaguePage = render(`
    data = {date:'2026-12-09',tomorrow:'2026-12-10',leagues:[],lottery:[]};
    state.sport = 'uefa.europa'; renderHome();`);
  assert.match(leaguePage,/href="\?league=uefa\.europa&amp;view=standings">聯賽階段積分榜/);
});

test('足球隊名及每項至少十場才顯示比率', () => {
  const names = ['21922','622','22167','5327'].map(id => footballTeam(id).name);
  assert.deepEqual(names,['薩巴赫.馬薩齊爾','費倫茲瓦洛斯','町田澤維亞','雪梨FC']);
  const nine = Array.from({length:9},() => ({awayId:'1',homeId:'2',awayGoals:0,homeGoals:1,spread:-0.5,total:2.5}));
  const rate = marketRates(nine,'2',format.coverMinimum);
  assert.deepEqual(rate,{spread:{accumulating:true},over:{accumulating:true}});
  assert.equal(marketRates([...nine,nine[0]],'2',format.coverMinimum).spread.samples,10);
  const analysis = render(`
    const team = {id:'1',name:'本菲卡'};
    get('view').innerHTML = footballPregame({home:team,away:team,pregame:{}},'uefa.europa','1');`);
  assert.match(analysis,/讓分過盤率 累積中/);
  assert.doesNotMatch(analysis,/開始日期|0%/);
});
