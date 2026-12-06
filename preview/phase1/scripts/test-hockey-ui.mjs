import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import snapshot from '../data/hockey.json' with {type:'json'};

const context = createContext({});
for (const file of ['hockey.js','nba-tabs.js']) {
  runInContext(await readFile(new URL('../assets/'+file,import.meta.url),'utf8'),context);
}
const hockey = context.Phase1Hockey;
const tabs = context.Phase1NbaTabs;
const describe = (game,standings) => hockey.panels(game,[game.away.name,game.home.name],standings);
const gameAt = id => snapshot.games.find(game => game.id === 'nhl-'+id);

test('低樣本顯示累積中，沒有數據就整塊隱藏', () => {
  assert.equal(hockey.record([2,1,1]),'累積中');
  assert.match(hockey.record([3,1,1]),/3 勝/);
  assert.equal(hockey.record(null),'');
  const game = {away:{name:'天鵝'},home:{name:'野狼'},status:'scheduled',hockey:{standings:[{overall:[2,1,0]},null]}};
  const panels = describe(game);
  assert.match(panels.form,/累積中/);
  assert.equal(panels.score,'');
  assert.match(panels.markets,/運彩盤[\s\S]*<p>–<\/p>/);
  assert.equal(panels.injuries,'');
  assert.doesNotMatch(tabs.layout(panels,'',hockey.tabs),/selector-score|selector-injuries/);
});

test('單場近況按客隊與主隊隊碼顯示繁中分區、名次與積分', () => {
  const updatedAt = '2026-12-06T13:44:27.384Z';
  const game = {away:{key:'COL',name:'科羅拉多雪崩'},home:{key:'NYR',name:'紐約遊騎兵'},hockey:{updatedAt}};
  const west = {team:{key:'COL'},conference:'West',rank:4,points:41};
  const east = {team:{key:'NYR'},conference:'East',rank:9,points:32};
  const form = describe(game,{value:[east,west],updatedAt}).form;
  assert.match(form,/<h2>截至更新的戰績與賽程<\/h2>[\s\S]*<th scope="row">含加時・聯盟排名<\/th><td>西區第 4，41 分<\/td><td>東區第 9，32 分<\/td>/);
  assert.doesNotMatch(form,/East|West/);
  for (const value of [[west], [west,{...east,conference:'North'}], [west,{...east,points:null}]]) {
    assert.match(describe(game,{value,updatedAt}).form,/含加時・聯盟排名<\/th><td>西區第 4，41 分<\/td><td>累積中<\/td>/);
  }
  assert.match(describe(game,{value:[{...east,points:0}],updatedAt}).form,/含加時・聯盟排名<\/th><td>累積中<\/td><td>東區第 9，0 分<\/td>/);
});

test('雙方均無本次核對排名時隱藏排名列，保留戰績', () => {
  const updatedAt = '2026-12-06T13:44:27.384Z';
  const game = {away:{key:'COL',name:'科羅拉多雪崩'},home:{key:'NYR',name:'紐約遊騎兵'},
    hockey:{updatedAt,standings:[{overall:[19,7,3]},null]}};
  const row = {team:{key:'COL'},conference:'West',rank:4,points:41};
  for (const standings of [undefined,{value:[],updatedAt},{value:[{...row,rank:0}],updatedAt},
    {value:[row],updatedAt:'2026-12-06T12:44:27.384Z'}]) {
    const form = describe(game,standings).form;
    assert.doesNotMatch(form,/含加時・聯盟排名/);
    assert.match(form,/含加時本季戰績/);
  }
});

test('有資料才顯示非運彩欄位、運彩缺檔顯示橫線，支援直連分頁', () => {
  const missing = {away:{name:'天鵝'},home:{name:'野狼'},status:'scheduled'};
  assert.match(hockey.marketDetail(missing,true),/<b>運彩盤<\/b> –/);
  const legacy = {...missing,hockey:{taiwan:{code:'4414',availability:'recorded',markets:{total:{line:6.5}}}}};
  assert.match(hockey.marketDetail(legacy,true),/<b>運彩盤<\/b> –/);
  assert.equal(hockey.codeHtml(legacy),'');
  if (snapshot.date !== '2026-12-06') return;
  const upcoming = tabs.layout(describe(gameAt(2026020476)),'#tab-markets',hockey.tabs);
  assert.match(upcoming,/role="tablist"/);
  assert.match(upcoming,/id="selector-markets"[^>]+aria-selected="true"/);
  assert.doesNotMatch(upcoming,/selector-score/);
  assert.match(upcoming,/運彩盤.*正規 60 分鐘/);
  if (gameAt(2026020476).hockey.international?.includingExtra) assert.match(upcoming,/國際盤.*含延長及射門決勝/);
  assert.doesNotMatch(upcoming,/先前記錄/);
  assert.doesNotMatch(upcoming,/即將推出/);
  const ended = describe(gameAt(2026020470));
  assert.match(ended.score,/4–3<span class="hockey-finish">加時<\/span>/);
  assert.match(ended.score,/60 分鐘 3 : 3/);
  assert.match(ended.score,/83.3%/);
  assert.match(ended.score,/89.7%/);
});

test('可見欄名和球員隊名使用繁體中文，並掃描禁用用語', () => {
  const banned = /贏錢|優勢|獲利|穩賺|必贏|推薦|看好/;
  for (const game of snapshot.games) {
    for (const markup of [...Object.values(describe(game,snapshot.standings)),hockey.marketDetail(game,true),hockey.codeHtml(game)]) {
      const visible = markup.replace(/<[^>]*>/g,' ');
      assert.doesNotMatch(visible,/[a-z]/i,game.id);
      assert.doesNotMatch(visible,banned,game.id);
      for (const [,label] of markup.matchAll(/<(?:th|dt|h2)\b[^>]*>([^<]+)/g)) assert.match(label,/\p{Script=Han}/u);
    }
  }
});

test('桌機及手機主導覽的冰球排在美式足球之後', async () => {
  const html = await readFile(new URL('../index.html',import.meta.url),'utf8');
  for (const name of ['main-nav','tabbar']) {
    const nav = html.match(new RegExp('<nav class="' + name + '"[^>]*>(.*?)</nav>','s'))?.[1];
    assert.match(nav,/data-nav="nfl">美式足球<\/a><a href="#main" data-nav="hockey">冰球<\/a>/);
  }
});

test('加時與點球只顯示一組終場，三節、加時、點球欄固定且未打留空', () => {
  const base = {away:{name:'噴射機'},home:{name:'猛獁'},status:'final',score:[5,6]};
  const parts = {periods:[[2,1],[2,3],[1,1]],regulation:[5,5],overtime:[0,0]};
  const shootout = {...base,hockey:{score:{...parts,finish:'shootout',decidingSide:1}}};
  const score = describe(shootout).score;
  assert.equal([...score.matchAll(/class="hockey-result"/g)].length,1);
  assert.match(score,/5–6<span class="hockey-finish">點球<\/span>/);
  assert.match(score,/60 分鐘 5 : 5/);
  assert.deepEqual([...score.matchAll(/<th scope="col">(.*?)<\/th>/g)].map(([,label]) => label),
    ['隊伍','第1節','第2節','第3節','加時','點球']);
  assert.match(score,/<td>0<\/td><td>\+1<\/td><\/tr>/);
  const regulation = {...base,hockey:{score:{...parts,finish:'regulation'}}};
  assert.doesNotMatch(describe(regulation).score,/60 分鐘|hockey-finish/);
  assert.equal([...describe(regulation).score.matchAll(/<td><\/td><td><\/td>/g)].length,2);
});

test('近5場、近10場及對戰列沿用點球終場與60分鐘口徑，少樣本標累積中', () => {
  const teams = [{key:'WPG',name:'溫尼伯噴射機'},{key:'UTA',name:'猶他猛獁'}];
  const row = {teams,start:'2026-12-03T02:30:00.000Z',finish:'shootout',score:[5,6],regulation:[5,5]};
  const game = {away:teams[0],home:teams[1],status:'scheduled',
    hockey:{recent:[Array.from({length:10},() => row),[]],meetings:[row]}};
  const form = describe(game).form;
  assert.match(form,/近5場（含加時）/);
  assert.match(form,/展開近10場（含加時）/);
  assert.match(form,/本季對戰（含加時）/);
  assert.match(form,/累積中（1 場）/);
  assert.match(form,/5–6<span class="hockey-finish">點球<\/span><small class="hockey-regulation">60 分鐘 5 : 5<\/small>/);
});

test('賽前對照區分球場、60 分鐘球差、近況總進球、門將樣本與點球', () => {
  const teams = [{key:'SJS',name:'鯊魚'},{key:'PIT',name:'企鵝'}];
  const match = {teams,finish:'shootout',score:[3,4],regulation:[3,3]};
  const form = {final:{count:10},overtime:3,shootout:2,regulation:{count:10,sides:[
    {count:5,scored:2.4,allowed:3.0,margins:{0:2,1:2,2:1,3:0,'4 以上':0}},
    {count:5,scored:3.2,allowed:1.4,margins:{0:1,1:1,2:0,3:2,'4 以上':1}}
  ]}};
  const game = {away:teams[0],home:teams[1],status:'scheduled',hockey:{formScope:'regularSeason',
    updatedAt:'2026-12-06T17:14:05Z',form:[form,form],recent:[Array(5).fill(match),[match]],
    rest:[{days:1,backToBack:false},{days:0,backToBack:true}],
    goalie:[{name:'門將甲',season:{count:11,savePct:0.887,gaa:3.38}},{name:'門將乙',season:{count:3}}]}};
  const panel = describe(game).form;
  assert.match(panel,/場均進球／失球<small>60 分鐘<\/small><\/th><td>2.4／3<small>5 場<\/small><\/td><td>3.2／1.4/);
  assert.match(panel,/總進球<small>60 分鐘場均<\/small><\/th><td>6.0 球<\/td><td>累積中/);
  assert.match(panel,/總進球<small>含加時與點球場均<\/small><\/th><td>7.0 球<\/td><td>累積中/);
  assert.match(panel,/進入加時<small>含點球<\/small><\/th><td>30.0%<small>3／10 場/);
  assert.match(panel,/進入點球<\/th><td>20.0%<small>2／10 場/);
  assert.match(panel,/相差 1 球<small>60 分鐘<\/small><\/th><td>30.0%<small>3／10 場/);
  assert.match(panel,/相差至少 2 球<small>60 分鐘<\/small><\/th><td>40.0%<small>4／10 場/);
  assert.match(panel,/休息天數<small>依賽程<\/small><\/th><td>1 天<\/td><td>0 天<small>連兩天出賽/);
  assert.match(panel,/本季撲救率<\/th><td>88.7%<\/td><td>累積中/);
  assert.match(panel,/本季每 60 分鐘平均失球<\/th><td>3.38<\/td><td>累積中/);
  assert.match(panel,/<summary>詳細資料<\/summary>[\s\S]*主客場場均進球／失球[\s\S]*<td>6／7<\/td>/);
  assert.match(panel,/相差剛好 2 球<\/th><td>10.0%<small>1／10 場/);
  assert.match(panel,/12\/07 01:14 更新/);
  assert.doesNotMatch(panel.replace(/<[^>]*>/g,' '),/[a-z]|\b來源\b|贏|優勢|利潤|價值|預測/i);
});

test('盤口對照按場別的有號球差算讓分，大小各用對應的終場口徑', () => {
  const teams = [{key:'SJS',name:'鯊魚'},{key:'PIT',name:'企鵝'}];
  const makeForm = count => ({
    regulation:{count,goalTotals:Array(count).fill(6),sides:[
      {count:0,goalMargins:Array(count).fill(-2),margins:{0:0,1:0,2:count,3:0,"4 以上":0}},
      {count:0,goalMargins:Array(count).fill(2),margins:{0:0,1:0,2:count,3:0,"4 以上":0}},
    ]},
    final:{count,goalTotals:Array(count).fill(7)},overtime:count,shootout:count,
    periods:Array(3).fill({count,combined:2,result:{wins:count,draws:0,losses:0}}),
  });
  const game = {away:teams[0],home:teams[1],status:'scheduled',hockey:{formScope:'regularSeason',
    updatedAt:'2026-12-06T17:14:05Z',form:[makeForm(10),makeForm(9)],
    taiwan:{markets:{total:{line:6.5},spread:{line:-2}}},
    international:{includingExtra:{markets:{total:{line:6.5}}}},
  }};
  const market = describe(game).markets;
  assert.match(market,/本場讓分<\/th><td>\+2 球<\/td><td>-2 球/);
  assert.match(market,/調整後領先／持平／落後（場）<\/th><td>0／10／0<\/td><td>累積中/);
  assert.match(market,/正規 60 分鐘大小[\s\S]*?高於／等於／低於（場）<\/th><td>0／0／10/);
  assert.match(market,/含延長及射門決勝大小[\s\S]*?高於／等於／低於（場）<\/th><td>10／0／0/);
  assert.match(market,/第2節・勝／和／負（場）<\/th><td>10／0／0<\/td><td>累積中/);
  assert.match(market,/12\/07 01:14 更新/);
});
