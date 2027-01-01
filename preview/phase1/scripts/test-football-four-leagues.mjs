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
const assets = await Promise.all(['live','detail','format','football-standings','app'].map(name =>
  readFile(new URL('../assets/' + name + '.js',import.meta.url),'utf8')));
const styles = await readFile(new URL('../assets/home.css',import.meta.url),'utf8');
const teams = [footballTeam('107'), footballTeam('104')];
const eventId = '401862874';
const date = '2026-12-09';
const league = leagues.find(row => row.id === 'uefa.europa');

function render(code, width = 390) {
  const roots = {main:{},view:{}};
  const context = {
    URL, URLSearchParams, location:{search:'?day=today',href:'https://example.test/'}, matchMedia:() => ({matches:width >= 1024}),
    localStorage:{getItem:() => null}, document:{getElementById:id => roots[id],currentScript:null,querySelector:() => null,querySelectorAll:() => []},
  };
  for (const source of assets.slice(0,-1)) runInNewContext(source,context);
  const app = assets.at(-1);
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
    const suffix = round === penGame ? '（加時 1:1，點球 5:4）' : '（加時 2:1）';
    assert.ok(html.includes('本場比分 1 : 1<small class="score-extra">' + suffix + '</small>'));
    assert.deepEqual([...html.matchAll(/class="gd-score"[^>]*>(\d+)</g)].map(match => match[1]),['1','1']);
    assert.match(html,new RegExp('兩回合總比分 ' + aggregate.join('–')));
    assert.match(html,/晉級：波隆那/);
    assert.match(html,/加總 2｜平手/);
    assert.equal(html.includes('點球 5:4'),round === penGame);
  }
  assert.equal(live.footballResult(competition({leg:1})).tie,undefined);
  assert.equal(live.footballResult(competition({state:'in'})).tie.winner,null);
  const missing = structuredClone(extraGame);
  missing.competitors[0].linescores = [];
  assert.equal(live.footballResult(missing).regulationScore,null);
  const fallback = render(`const model = Phase1Detail.fromScoreboard(${JSON.stringify(missing)},'football');
    get('view').innerHTML = Phase1Detail.render(model,{awayHtml:'波隆那',homeHtml:'羅馬'});`);
  assert.match(fallback,/本場比分 2–1（延長）｜階段待確認/);
  assert.doesNotMatch(fallback,/score-extra/);
  assert.deepEqual(espnGames({events:[{...game,season:{slug:'qualifying-playoff'},competitions:[extraGame]}]},league),[]);
});

const regulationCases = [
  {name:'加時無點球', score:[3,2], regulationScore:[2,2], extraTime:[1,0],
    totals:['2','2'], sum:'加總 4｜平手', suffix:'（加時 3:2）'},
  {name:'加時加點球', score:[1,1], regulationScore:[1,1], extraTime:[0,0], shootout:[4,2],
    totals:['1','1'], sum:'加總 2｜平手', suffix:'（加時 1:1，點球 4:2）'},
  {name:'正規比分缺漏', score:[3,2], extraTime:[1,0],
    totals:['3','2'], sum:'加總 5｜–'},
  {name:'一般完賽', score:[2,1], totals:['2','1'], sum:'加總 3｜客隊贏 1 球'},
];

for (const {name,score,regulationScore,extraTime,shootout,totals,sum,suffix} of regulationCases) {
  test(`足球${name}的手機卡片、桌面列與單場詳情比分`, () => {
    const firstHalf = [1,0];
    const secondHalf = extraTime && !regulationScore ? null : (regulationScore ?? score).map((value,i) => value - firstHalf[i]);
    const game = {id:eventId,status:'final',start:'2026-12-08T20:00Z',pregame:{},
      away:{name:'客隊'},home:{name:'主隊'},score,extended:!!extraTime,regulationScore,
      periodScores:{firstHalf,secondHalf,extraTime,shootout}};
    const setup = `const game = ${JSON.stringify(game)};
      const league = {id:'uefa.europa',name:'歐霸',sport:'football'};`;
    const mobile = render(setup + "get('view').innerHTML = tileHtml(game,league,'list');");
    const desktop = render(setup + "get('view').innerHTML = desktopRow(game,league);",1440);
    const detail = render(setup + `get('view').innerHTML = Phase1Detail.render(
      cardModel(game,league),{awayHtml:'客隊',homeHtml:'主隊'});`);
    const scores = (html, pattern) => [...html.matchAll(pattern)].map(match => match[1]);

    assert.deepEqual(scores(mobile,/class="gt-sc"[^>]*>(\d+)</g),totals);
    assert.deepEqual(scores(desktop,/<b data-score-side="[^"]+">(\d+)</g),totals);
    assert.deepEqual(scores(detail,/class="gd-score"[^>]*>(\d+)</g),totals);
    for (const html of [mobile,detail]) {
      assert.deepEqual(scores(html,/class="gd-total"[^>]*>(\d+)</g),totals);
      assert.ok(html.includes(sum));
    }
    for (const html of [mobile,desktop,detail]) {
      assert.equal(html.includes('>延長</th>'),!!extraTime);
      assert.equal(html.includes('>點球</th>'),!!shootout);
      if (shootout) {
        assert.match(html,/<td>0<\/td><td>4<\/td>/);
        assert.match(html,/<td>0<\/td><td>2<\/td>/);
      }
      if (suffix) assert.ok(html.includes(suffix));
      if (extraTime && !regulationScore) {
        assert.match(html,/階段待確認/);
        assert.doesNotMatch(html,/贏 \d+ 球|獲勝/);
      }
    }
    assert.equal(desktop.includes(sum),!!regulationScore);
  });
}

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

const tableMarkup = html => html.split('<table class="tbl fs-table">')[1].split('</table>')[0];
const leagueRows = ranks => ranks.map((rank,i) => ({rank,id:String(i + 1)}));
const renderEurope = (id, ranks, played) => render(`
  data = {date:'2026-12-09'};
  update = {standings:{'${id}':{updatedAt:'2026-12-09T21:23:00Z'}}};
  get('view').innerHTML = standingsTable({id:'${id}',name:'歐戰',sport:'football',
    europe:{situation:${JSON.stringify(leagueRows(ranks))}.map(({id}) => ({
      team:{id},remaining:${played === 8 ? 0 : 1},opponents:${played === 8 ? '[]' : '[{}]'}
    }))},
    standings:{provenance:{source:'ESPN',url:'https://www.fotmob.com'},value:${JSON.stringify(leagueRows(ranks))}.map(({rank,id}) =>
      ({rank,team:{id,name:'測試隊' + id},played:${played},wins:2,draws:2,losses:1,points:8,
        goalsFor:5,goalsAgainst:3,difference:2}))}});`);
const positions = html => [...tableMarkup(html).matchAll(/<tr class="[^"]*stand-zone-([a-z]+)"/g)]
  .reduce((counts,[,zone]) => ({...counts,[zone]:(counts[zone] ?? 0) + 1}),{});
const sequence = Array.from({length:36},(_,i) => i + 1);

test('歐冠與歐霸保持單一榜表、中文欄位、三個區間且略去更新時間', () => {
  for (const id of ids.slice(0,2)) {
    const html = renderEurope(id,sequence,5);
    const table = tableMarkup(html);
    assert.deepEqual([...table.matchAll(/<th scope="col"[^>]*>(?:<span class="fs-label-full">)?([^<]+)</g)].map(([,label]) => label.trim()),
      ['排名','球隊','已賽','勝','和','負','積分','進球','失球','淨勝球','和局比例','近 5 場','備註']);
    assert.equal((table.match(/<tbody>/g) ?? []).length,1);
    assert.deepEqual(positions(html),{direct:8,playoff:16,out:12});
    assert.match(html,/第 1–8 名 直接晉級十六強/);
    assert.match(html,/第 9–24 名 附加賽/);
    assert.match(html,/第 25–36 名 淘汰區/);
    assert.doesNotMatch(html,/12\/10 05:23 更新/);
    assert.doesNotMatch(html,/ESPN|FotMob|來源|贏|獲利|優勢|推薦/i);
    assert.match(table,/累積中/);
  }
  assert.match(styles,/\.fs-table tbody tr\[class\*=stand-zone-\] td:first-child\{box-shadow:inset var\(--fs-zone-bar\) 0 var\(--stand-zone\)/);
});

test('第八名並列集中標示交界，仍顯示完整三十六隊', () => {
  const ranks = sequence.map(rank => rank === 9 ? 8 : rank);
  const html = renderEurope(ids[0],ranks,7);
  assert.equal((tableMarkup(html).match(/scope="row"/g) ?? []).length,36);
  assert.deepEqual(positions(html),{direct:7,tie:2,playoff:15,out:12});
  assert.equal((tableMarkup(html).match(/直接晉級十六強與附加賽分界並列/g) ?? []).length,2);
  assert.equal((tableMarkup(html).match(/暫列/g) ?? []).length,36);
});

test('第二十四名並列沒有被硬分區，踢完後不再標暫列', () => {
  const ranks = sequence.map(rank => rank === 25 ? 24 : rank);
  const open = renderEurope(ids[0],ranks,7);
  assert.deepEqual(positions(open),{direct:8,playoff:15,tie:2,out:11});
  assert.equal((tableMarkup(open).match(/附加賽與淘汰區分界並列/g) ?? []).length,2);
  const done = renderEurope(ids[0],ranks,8);
  assert.doesNotMatch(tableMarkup(done),/暫列/);
  assert.deepEqual(positions(done),positions(open));
});

test('兩個分界同時並列各自保留標籤', () => {
  const ranks = sequence.map(rank => rank === 9 || rank === 25 ? rank - 1 : rank);
  assert.deepEqual(positions(renderEurope(ids[0],ranks,6)),{direct:7,tie:4,playoff:14,out:11});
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
  assert.doesNotMatch(html,/歐冠|class="tbl fs-table"/);
  assert.match(html,/積分榜累積中/);
  const leaguePage = render(`
    data = {date:'2026-12-09',tomorrow:'2026-12-10',leagues:[],lottery:[]};
    state.sport = 'uefa.europa'; renderHome();`);
  assert.match(leaguePage,/href="\?league=uefa\.europa&amp;view=standings">聯賽階段積分榜/);
});

test('足球隊名及每項至少十場才顯示比率', () => {
  const names = ['21922','622','22167','5327'].map(id => footballTeam(id).name);
  assert.deepEqual(names,['薩巴赫.馬薩齊爾','費倫茨瓦羅斯','町田澤維亞','雪梨FC']);
  const nine = Array.from({length:9},() => ({awayId:'1',homeId:'2',awayGoals:0,homeGoals:1,spread:-0.5,total:2.5}));
  const rate = marketRates(nine,'2',format.coverMinimum);
  assert.deepEqual(rate,{spread:{accumulating:true},over:{accumulating:true}});
  assert.equal(marketRates([...nine,nine[0]],'2',format.coverMinimum).spread.samples,10);
  const analysis = render(`
    const team = {id:'1',name:'本菲卡'};
    get('view').innerHTML = footballPregame({home:team,away:team,pregame:{}},'uefa.europa','1');`);
  assert.doesNotMatch(analysis,/讓分過盤率/);
  assert.doesNotMatch(analysis,/開始日期|0%/);
});
