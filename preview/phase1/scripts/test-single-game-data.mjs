import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {createContext,runInContext} from 'node:vm';

const assetNames = ['live','detail','format','hockey','nba-tabs','pregame','app'];
const assets = Object.fromEntries(await Promise.all(assetNames.map(async name =>
  [name,await readFile(new URL('../assets/'+name+'.js',import.meta.url),'utf8')])));
const day = '2026-12-19';
const start = day+'T22:00:00.000Z';
const prior = '2026-12-16T22:00:00.000Z';
const away = {key:'BOS',id:'1',name:'客隊甲',short:'客隊甲'};
const home = {key:'NYK',id:'2',name:'主隊乙',short:'主隊乙'};
const game = {id:'401000',away,home,start,status:'scheduled'};
const analysis = {
  schema:4,id:game.id,kickoff:start,season:2026,names:[away.name,home.name],
  sides:[{},{}],
};
const rows = (html,cssClass) => [...html.matchAll(new RegExp(
  '<table class="[^"]*'+cssClass+'[^"]*">.*?<tbody>(.*?)</tbody>','gs'))]
  .map(([,body]) => [...body.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([,row]) => row));

async function singleGame(league,fixture,files = {},hash = '') {
  const url = new URL('https://phase1.test/index.html');
  if (hash) url.hash = hash;
  else url.searchParams.set('game',fixture.id);
  const main = {querySelector:() => null,querySelectorAll:() => [],addEventListener() {}};
  const data = {
    'today.json':{schema:1,date:day,tomorrow:'2026-12-20',leagues:league.sport === 'hockey' ? [] : [
      {...league,games:[fixture]},
    ]},
    ...files,
  };
  const context = createContext({
    document:{hidden:true,documentElement:{dataset:{}},querySelector:() => null,querySelectorAll:() => [],
      getElementById:id => id === 'main' ? main : null,addEventListener() {}},
    window:{addEventListener() {}},location:url,URL,URLSearchParams,
    setTimeout:() => 1,clearTimeout() {},
    matchMedia:() => ({matches:false,addEventListener() {}}),
    Date:class extends Date { static now() { return Date.parse(day+'T04:00:00Z'); } },
    fetch:async request => {
      assert.equal(request.origin,url.origin);
      const value = data[request.pathname.replace(/^\/data\//,'')];
      return value === undefined ? {ok:false} : {ok:true,json:async () => value};
    },
  });
  for (const name of assetNames.slice(0,-1)) runInContext(assets[name],context);
  const bootstrap = assets.app.lastIndexOf('\n  refresh(true).catch(');
  await runInContext(assets.app.slice(0,bootstrap)+'\n  return refresh(true);\n})();',context);
  return main.innerHTML;
}

test('美國職籃單場保留傷兵異動時間與歷史盤結算', async () => {
  const event = {...game,sport:'nba'};
  const first = day+'T08:42:00Z';
  const second = day+'T09:18:00Z';
  const snap = (line,prices,firstObservedAt,flags = {}) =>
    ({line,prices,firstObservedAt,lastObservedAt:firstObservedAt,...flags});
  const history = [
    {id:'400099',league:'nba',start:prior,side:1,opponent:home.name,score:[110,104],rest:2},
    {id:'400098',league:'nba',start:'2026-12-13T22:00:00Z',side:0,opponent:home.name,score:[104,110]},
  ];
  const change = {gameId:game.id,team:away.key,kind:'injury',player:'球員甲',from:'出賽待定',to:'缺陣',at:first};
  const html = await singleGame({id:'nba',sport:'nba'},event,{
    ['pregame-analysis/'+game.id+'.json']:{...analysis,league:'nba',teams:[away.key,home.key],
      sides:[{games:history,injuries:{rows:[{name:change.player,status:change.to}]}},{}]},
    'nba-line-snapshots/2026.json':{games:{[game.id+'/'+start]:{away:away.key,home:home.key,markets:{
      'international/pinnacle/spread':[snap(-5.5,{home:1.92,away:1.96},first),
        snap(-5.5,{home:1.89,away:1.99},second,{sameLinePriceChanged:true})],
      'international/pinnacle/total':[snap(215.5,{over:1.9,under:1.97},first)],
      'international/pinnacle/moneyline':[snap(null,{home:1.47,away:2.81},first)],
      'taiwan/taiwan-scoreboard/total':[snap(217.5,{over:1.7,under:1.73},first)],
    }}}},
    'odds-history/nba-2026.json':{games:[{id:game.id,start,league:'nba',away:away.key,home:home.key,
      international:{source:'pinnacle',open:{spread:-5.5,spreadPrice:{home:1.92,away:1.96}}}}]},
    'nba-changes.json':[change,{...change,gameId:'400099',player:'他場球員'}],
    'cover-rates/nba-games.json':{games:[
      {...history[0],away:away.key,home:home.key,score:[104,110],spread:{away:6,home:-6,source:'pinnacle'},total:{line:213.5}},
      {...history[1],home:away.key,away:home.key,score:[110,104],spread:{home:88,source:'taiwan'}},
    ]},
  });
  assert.doesNotMatch(html,/盤口變動|賠率變動|17:18/);
  assert.match(html,/球員甲[\s\S]*12\/19 16:42<\/time> 出賽待定 → 缺陣/);
  assert.doesNotMatch(html,/他場球員/);
  const [table] = rows(html,'pa-history-table');
  assert.equal(table.length,history.length);
  assert.match(table[0],/國際盤讓分">.*\+6.*走盤.*國際盤大小分">.*213\.5.*<small>大<\/small>/);
  assert.match(table[1],/國際盤讓分">—.*國際盤大小分">—/);
});

test('美國職籃有盤口快照與開盤資料時仍省略變動區與捷徑', async () => {
  const firstObservedAt = '2026-12-18T20:31:00Z';
  const lastObservedAt = '2026-12-18T21:01:00Z';
  const nextAt = day+'T01:31:00Z';
  const opening = (line,prices) => ({line,prices,firstObservedAt,lastObservedAt});
  const next = (line,prices) => ({line,prices,firstObservedAt:nextAt,lastObservedAt:nextAt,lineChanged:false});
  const spreadPrice = {away:1.92,home:1.90};
  const moneyline = {away:1.66,home:2.27};
  const totalPrice = {over:1.93,under:1.89};
  const capture = day+'T03:00:00Z';
  const html = await singleGame({id:'nba',sport:'nba'},game,{
    'nba-line-snapshots/2026.json':{games:{[game.id+'/'+start]:{away:away.key,home:home.key,markets:{
      'international/espn-draftkings/spread':[opening(3.5,spreadPrice)],
      'international/espn-draftkings/moneyline':[opening(null,moneyline)],
      'international/espn-draftkings/total':[opening(213.5,{...totalPrice,under:1.9})],
      'international/pinnacle/spread':[next(4,{away:1.94,home:1.94})],
      'international/pinnacle/moneyline':[next(null,{away:1.58,home:2.5})],
      'international/pinnacle/total':[next(212,{over:1.93,under:1.93})],
      'taiwan/taiwan-scoreboard/total':[{...next(212.5,{over:1.75,under:1.68}),
        firstObservedAt:day+'T08:00:00Z',lastObservedAt:day+'T11:00:00Z'}],
    }}}},
    'odds-history/nba-2026.json':{games:[{id:game.id,start,league:'nba',away:away.key,home:home.key,
      international:{source:'pinnacle',open:{spread:3.5,spreadPrice,total:213.5,totalPrice,moneyline}},
      taiwan:{open:{total:212.5,totalPrice:{over:1.73,under:1.7},capturedAt:capture}}}]},
  });
  assert.match(html,/class="pa-nav"/);
  assert.doesNotMatch(html,/market-movement|pa-movement-table|盤口變動|賠率變動|首次記錄時間|最後記錄時間/);
});

test('足球單場的最近場明細可核對進失球、角球、紅黃牌、四分之一球結算和休息天數', async () => {
  const league = {id:'eng.1',sport:'football'};
  const past = {id:'400021',start:prior,league:league.id,side:1,opponent:'對手甲',
    score:[2,2],half:[1,0],spread:-0.25,total:4.25,rest:5};
  const history = [past,{...past,id:'400020',spread:null,total:null,rest:null}];
  const key = league.id+'/'+past.id;
  const saved = {start:prior,teams:[home.id,away.id]};
  const html = await singleGame(league,{...game,sport:'football',odds:{international:{spread:-0.5}},
    internationalOpen:{spread:-0.25}},{
    ['pregame-analysis/'+game.id+'.json']:{...analysis,league:league.id,teams:[away.id,home.id],cards:{},
      sides:[{games:history,cards:{yellow:{n:6,values:[1.5,2.5]},red:{n:6,values:[0,0.5]}}},{}]},
    ['football-preview/'+day+'.json']:{corners:{[league.id+'/'+game.id]:{
      start,teams:[home.id,away.id],sides:[{venue:[5,3,7],half:[9,1,4]},{venue:[6,8,2],half:[10,4,2]}],
    }}},
    'football-corners/2026.json':{matches:{[key]:{...saved,full:[8,3]}}},
    'football-cards/2026.json':{matches:{[key]:{...saved,yellow:[4,2],red:[1,0]}}},
  });
  assert.doesNotMatch(html,/market-movement|pa-movement-table|盤口變動/);
  assert.match(html,/場均獲得角球.*場均失角球.*8\.00 個.*2\.00 個/s);
  assert.match(html,/0\.0 張.*對手 0\.5 張.*每場吃紅牌/s);
  const [table] = rows(html,'pa-history-table');
  assert.equal(table.length,history.length);
  assert.match(table[0],/進球／失球">2：2.*角球／失角球">3：8.*本隊／對手）">2：4.*本隊／對手）">0：1/);
  assert.match(table[0],/\+0\.25.*贏一半.*4\.25.*小一半.*5 天/);
  assert.match(table[1],/國際盤讓球">—.*國際盤大小球">—.*距上一場">—/);
});

test('冰球比分區分正規時間與含加時，未取得的休息時間留空', async () => {
  const fixture = {...game,id:'nhl-401000',hockey:{formScope:'regularSeason',
    rest:[{days:0,hours:23.5,backToBack:true},null],
    meetings:[{teams:[away,home],start:prior,regulation:[2,2],score:[3,2],finish:'overtime'}],
  }};
  const render = ice => singleGame({id:'hockey',sport:'hockey'},ice,
    {'hockey.json':{schema:1,date:day,games:[ice]}},'#hockey/'+ice.id+'/tab-form');
  const html = await render(fixture);
  const rest = /休息 23\.5 小時<\/span><wbr><span class="hockey-rest-part">・背靠背<\/span><\/td><td>—/;
  assert.match(html,rest);
  assert.match(html,/60 分鐘比分（客：主）[\s\S]*<td>2：2<\/td>\s*<td>3–2.*加時/);
  assert.match(html,/看更多明細.*收合/);
  const standings = await render({...fixture,hockey:{...fixture.hockey,formScope:undefined}});
  assert.match(standings,/<h2>戰績與賽程<\/h2>/);
  assert.match(standings,rest);
  const missing = await render({...fixture,hockey:{...fixture.hockey,rest:[null,null]}});
  assert.doesNotMatch(missing,/距上一場開賽|休息 0 小時/);
});

test('美式足球單場只在全場盤口表顯示不讓分，保留天氣、戰績和兩隊休息差', async () => {
  const fixture = {...game,sport:'nfl',season:2026,records:['6-5','7-4'],
    weather:{celsius:0,condition:'陰天'},pregame:{sides:[
      {record:{overall:'8-5'},rest:{days:4,shortWeek:true}},
      {rest:{days:13,afterBye:true}},
    ]},
    odds:{taiwan:{spread:10,total:40},international:{source:'pinnacle',moneyline:{away:1.2,home:5},spread:10.5,total:41.5,
      spreadPrice:{away:1.96,home:1.9},totalPrice:{over:1.91,under:1.97},
      open:{spread:9.5,total:40,moneyline:{away:1.22,home:4.85}},
      markets:{half:{total:21.5,moneyline:{away:1.32,home:3.9}},first:{total:7.5,moneyline:{away:2.1,home:2.9}}}}},
  };
  const html = await singleGame({id:'nfl',sport:'nfl'},fixture);
  assert.match(html,/class="nba-game-page nfl-game-page"/);
  assert.match(html,/陰天・攝氏 0 度.*休息 4 天・短週.*休息 13 天・輪空週歸隊.*休息差 9 天/s);
  assert.match(html,/8 勝 5 負.*7 勝 4 負/s);
  const full = html.match(/<table[^>]+aria-label="全場盤口">(.*?)<\/table>/s)?.[1];
  assert.ok(full);
  assert.deepEqual([...full.matchAll(/<th scope="col">(.*?)<\/th>/g)].map(([,heading]) => heading),['讓分','大小','不讓分']);
  assert.match(full,/>運彩<\/th>.*<td><span class="nfl-moneyline-value">–<\/span><\/td><\/tr>/);
  assert.match(full,/>國際<\/th>.*<td><span class="nfl-moneyline-value"><span class="nfl-price">客 1\.20<\/span> <span class="nfl-price">主 5\.00<\/span><\/span><\/td><\/tr>/);
  assert.doesNotMatch(full,/nfl-market-price|1\.96|1\.90|1\.91|1\.97/);
  const periods = html.match(/<details class="pa-detail" data-pa-detail="nfl-markets"[^>]*>.*?<\/details>/s)?.[0];
  assert.ok(periods);
  assert.doesNotMatch(periods,/^<details[^>]*\sopen(?:\s|>)/);
  assert.match(periods,/aria-label="上半場".*21\.5.*aria-label="第1節".*7\.5/s);
  assert.doesNotMatch(periods,/不讓分|1\.32|3\.90|2\.10|2\.90/);
  assert.equal(html.match(/不讓分/g)?.length,1);
  assert.doesNotMatch(html,/盤口變動|nfl-movement/);
});

test('NBA、足球與美式足球單場的預設畫面均無盤口變動區', async () => {
  for (const league of [{id:'nba',sport:'nba'},{id:'eng.1',sport:'football'},{id:'nfl',sport:'nfl'}]) {
    const fixture = {...game,sport:league.sport,odds:{international:{spread:-1,open:{spread:-2}}}};
    const html = await singleGame(league,fixture);
    assert.match(html,/pa-matchup|nfl-peek-matchup/,league.id);
    assert.doesNotMatch(html,/盤口變動|market-movement|pa-movement-table|nfl-movement/,league.id);
  }
});
