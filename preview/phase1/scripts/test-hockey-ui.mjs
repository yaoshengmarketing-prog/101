import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import history from './fixtures/hockey-history.sample.json' with {type:'json'};
import sample from './fixtures/hockey-preview.sample.json' with {type:'json'};

const context = createContext({});
for (const file of ['format.js','hockey-markets.js','hockey.js','nba-tabs.js']) {
  runInContext(await readFile(new URL('../assets/'+file,import.meta.url),'utf8'),context);
}
const hockey = context.Phase1Hockey;
const tabs = context.Phase1NbaTabs;
const describe = (game,standings) => hockey.panels(game,[game.away.name,game.home.name],standings);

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
  assert.match(form,/<h2>戰績與賽程<\/h2>[\s\S]*<th scope="row">含加時・聯盟排名<\/th><td>西區第 4，41 分<\/td><td>東區第 9，32 分<\/td>/);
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
  const [completed,scheduled] = sample.games;
  const upcoming = tabs.layout(describe(scheduled),'#tab-markets',hockey.tabs);
  assert.match(upcoming,/role="tablist"/);
  assert.match(upcoming,/id="selector-markets"[^>]+aria-selected="true"/);
  assert.doesNotMatch(upcoming,/selector-score/);
  assert.match(upcoming,/運彩盤.*正規 60 分鐘/);
  assert.match(upcoming,/國際盤.*含延長及射門決勝/);
  assert.doesNotMatch(upcoming,/先前記錄/);
  assert.doesNotMatch(upcoming,/即將推出/);
  const ended = describe(completed);
  assert.match(ended.score,/3 : 3<small class="score-extra">（加時 4:3）<\/small>/);
  assert.match(ended.score,/83.3%/);
  assert.match(ended.score,/89.7%/);
});

test('可見欄名和球員隊名使用繁體中文，並掃描禁用用語', () => {
  const banned = /贏錢|優勢|獲利|穩賺|必勝|必贏|推薦|看好/;
  for (const game of sample.games) {
    for (const markup of [...Object.values(describe(game,sample.standings)),hockey.marketDetail(game,true),hockey.codeHtml(game)]) {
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
  assert.match(score,/5 : 5<small class="score-extra">（點球 5:6）<\/small>/);
  assert.deepEqual([...score.matchAll(/<th scope="col">(.*?)<\/th>/g)].map(([,label]) => label),
    ['隊伍','第1節','第2節','第3節','加時','點球']);
  assert.match(score,/<td>0<\/td><td>\+1<\/td><\/tr>/);
  const regulation = {...base,hockey:{score:{...parts,finish:'regulation'}}};
  assert.doesNotMatch(describe(regulation).score,/60 分鐘|hockey-finish/);
  assert.equal([...describe(regulation).score.matchAll(/<td><\/td><td><\/td>/g)].length,2);
});

test('近5場、近10場及對戰列沿用點球終場與60分鐘口徑，一場即顯示結算戰績', () => {
  const teams = [{key:'WPG',name:'溫尼伯噴射機'},{key:'UTA',name:'猶他猛獁'}];
  const row = {teams,start:'2026-12-03T02:30:00.000Z',finish:'shootout',score:[5,6],regulation:[5,5]};
  const game = {away:teams[0],home:teams[1],status:'scheduled',
    hockey:{recent:[Array.from({length:10},() => row),[]],meetings:[row]}};
  const form = describe(game).form;
  assert.match(form,/近5場/);
  assert.match(form,/展開近10場/);
  assert.match(form,/本季對戰（60 分鐘）<\/h2><p>溫尼伯噴射機 0 勝 1 和 0 負<\/p>/);
  assert.match(form,/5 : 5<small class="score-extra">（點球 5:6）<\/small>/);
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
    rest:[{days:1,backToBack:false,hours:47.5},{days:0,backToBack:true,hours:24}],
    goalie:[{name:'門將甲',season:{count:11,savePct:0.887,gaa:3.38}},{name:'門將乙',season:{count:3}}]}};
  const panel = describe(game).form;
  assert.match(panel,/場均進球／失球<small>60 分鐘<\/small><\/th><td>2.4／3<small>5 場<\/small><\/td><td>3.2／1.4/);
  assert.match(panel,/總進球<small>60 分鐘場均<\/small><\/th><td>6.0 球<\/td><td>累積中/);
  assert.doesNotMatch(panel,/含加時與點球場均/);
  assert.match(panel,/進入加時<small>含點球<\/small><\/th><td>30.0%<small>3／10 場/);
  assert.match(panel,/進入點球<\/th><td>20.0%<small>2／10 場/);
  assert.match(panel,/相差 1 球<small>60 分鐘<\/small><\/th><td>30.0%<small>3／10 場/);
  assert.match(panel,/相差至少 2 球<small>60 分鐘<\/small><\/th><td>40.0%<small>4／10 場/);
  assert.match(panel,/休息時間<small>距上一場開賽<\/small><\/th><td><span class="hockey-rest-part">休息 47\.5 小時<\/span><\/td><td><span class="hockey-rest-part">休息 24 小時<\/span><wbr><span class="hockey-rest-part">・背靠背<\/span><\/td>/);
  assert.match(panel,/本季撲救率<\/th><td>88.7%<\/td><td>累積中/);
  assert.match(panel,/本季每 60 分鐘平均失球<\/th><td>3.38<\/td><td>累積中/);
  assert.match(panel,/<summary>詳細資料<\/summary>[\s\S]*主客場場均進球／失球[\s\S]*<td>6<\/td>/);
  assert.match(panel,/相差剛好 2 球<\/th><td>10.0%<small>1／10 場/);
  assert.doesNotMatch(panel,/12\/07 01:14 更新/);
  assert.doesNotMatch(panel.replace(/<[^>]*>/g,' '),/[a-z]|\b來源\b|贏|優勢|利潤|價值|預測/i);
});

test('各節比分保留原統計，歷史不套用本場盤口', () => {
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
  const {markets:market,form} = describe(game);
  assert.doesNotMatch(market,/本場讓分|正規 60 分鐘大小|調整後領先／持平／落後/);
  const details = form.match(/<details class="hockey-section hockey-comparison-details"><summary>詳細資料<\/summary>[\s\S]*?<\/details>/)[0];
  assert.doesNotMatch(details,/含延長及射門決勝大小/);
  assert.doesNotMatch(details,/本場門檻/);
  assert.match(market,/第2節・勝／和／負（場）<\/th><td>10／0／0<\/td><td>累積中/);
  assert.doesNotMatch(market,/12\/07 01:14 更新/);
});

const marketTeam = count => ({
  regulation:{count,scored:[0,1,2,3,4,5,2,3,4,5].slice(0,count),allowed:Array(count).fill(3),odd:6,top:[['2 : 2',3],['4 : 1',2],['1 : 3',1]]},
  firstPeriod:{count,combined:1.5,result:{wins:3,draws:4,losses:3},goalTotals:[0,1,2,3,4,0,1,2,1,1].slice(0,count)},
  highestPeriod:{count,results:{1:1,2:3,3:4,tied:2}},
  goals:{count,first:{team:5,opponent:4,none:1},last:{team:6,opponent:3,none:1}},
  venueGoals:{count:9,first:{team:5,opponent:3,none:1},last:{team:6,opponent:2,none:1}},
});
const marketGame = lines => ({
  away:{key:'SJS',name:'鯊魚'},home:{key:'PIT',name:'企鵝'},status:'scheduled',
  hockey:{marketForm:{lines,teams:[marketTeam(10),marketTeam(9)],updatedAt:'2026-12-06T17:14:05Z'}},
});
const marketSections = markup => Object.fromEntries([...markup.matchAll(/<section class="hockey-section"><h2>([^<]+)<\/h2>(.*?)<\/section>/gs)]
  .map(([,title,section]) => [title,section]));

test('正規盤口各自顯示繁中欄名、計算值與少於十場的提示', async t => {
  const markup = describe(marketGame({})).markets;
  const sections = marketSections(markup);
  const checks = {
    第1球:[/本隊先進球/,/50\.0%/,/同場別 累積中/],
    最後進球球隊:[/本隊進最後一球/,/60\.0%/,/無進球/],
    '隊伍進球數':[/2\.5 球/,/3\.5 球/,/高於 6 場/,/等於 0 場/,/低於 4 場/],
    '隊伍失球數':[/2\.5 球/,/3\.5 球/,/高於 10 場/],
    第1節不讓分:[/>勝<\/th><td>3 場/,/>和<\/th><td>4 場/,/>負<\/th><td>3 場/],
    第1節大小:[/0\.5 球/,/1\.5 球/,/高於 8 場/,/低於 6 場/,/1\.50 球/],
    得分最高單節:[/第1節/,/第2節/,/第3節/,/同分<\/th><td>2 場/],
    單雙:[/單數<\/th><td>60\.0%/,/雙數<\/th><td>40\.0%/],
    正確比數:[/2 : 2（3 場）<\/span><span class="hockey-cell-line">4 : 1（2 場）/,/1 : 3（1 場）/],
  };
  for (const [title,patterns] of Object.entries(checks)) {
    await t.test(title,() => {
      const section = sections[title];
      assert.ok(section);
      assert.deepEqual([...section.matchAll(/<th scope="col">([^<]+)/g)].map(([,title]) => title),['項目','鯊魚','企鵝']);
      for (const pattern of patterns) assert.match(section,pattern);
      assert.match(section,/<td>(?:<span[^>]+>)?累積中/);
      assert.doesNotMatch(section.replace(/<[^>]*>/g,' '),/[a-z]|來源|贏錢|優勢|獲利|穩賺|必勝|必贏/i);
    });
  }
  assert.doesNotMatch(markup,/本場門檻/);
  assert.doesNotMatch(markup,/12\/07 01:14 更新/);
});

test('舊快照的本場盤口不改變固定球數對照，第1節與比分仍不重複', () => {
  const game = marketGame({awayTotal:3,firstPeriodTotal:1});
  const record = {wins:3,draws:4,losses:3};
  game.hockey.form = ['away','home'].map(() => ({
    regulation:{count:10,record,odd:6,totals:{'0–4':4,5:1,6:3,7:1,'8 以上':1},top:[['2 : 2',3]],sides:[null,null]},
    final:{count:10,record,goalTotals:Array(10).fill(6),totals:{'0–4':4,5:1,6:3,7:1,'8 以上':1},top:[['2 : 2',3]],sides:[null,null]},
    periods:Array(3).fill({count:10,combined:2,result:{wins:2,draws:5,losses:3},atEnd:{wins:2,draws:5,losses:3},sides:[null,null]}),
  }));
  const {markets,form} = describe(game);
  const sections = marketSections(markets);
  assert.equal(markets,describe({...game,hockey:{...game.hockey,marketForm:{...game.hockey.marketForm,lines:{}}}}).markets);
  assert.doesNotMatch(markets,/本場門檻/);
  assert.doesNotMatch(sections['各節比分對照'],/第1節/);
  assert.match(sections['各節比分對照'],/第2節/);
  assert.doesNotMatch(form,/60 分鐘常見比分|60 分鐘總進球奇數比率|第1節結束領先/);
  assert.match(form,/含加時戰績/);
  assert.match(form,/60 分鐘總進球分布/);
  assert.doesNotMatch(form,/含加時(?:・(?:客隊|主隊))?(?:總進球|兩隊都有進球|常見比分|球差|場均進球)/);
  const withoutMarketForm = describe({...game,hockey:{...game.hockey,marketForm:null}}).form;
  assert.match(withoutMarketForm,/60 分鐘常見比分/);
  assert.match(withoutMarketForm,/60 分鐘總進球奇數比率/);
});

test('歷史加時與射門決勝以 60 分鐘比分為主，缺檔與進行中保留原比分', () => {
  for (const [id,expected] of [[2026020495,'4 : 4（加時 4:5）'],[2026020482,'1 : 1（點球 2:1）']]) {
    const row = history.games.find(game => game.id === id);
    const [away,home] = row.teams.map(key => ({key,name:key}));
    const game = {status:'final',away,home,score:row.score,hockey:{score:row}};
    const result = game => describe(game).score.match(/class="hockey-result">(.*?)<\/p>/)?.[1];
    assert.equal(result(game).replace(/<[^>]*>/g,''),expected);
    const missing = {...game,hockey:{score:{...row,regulation:null}}};
    assert.match(result(missing),new RegExp('^' + row.score.join('–') + '<span'));
    assert.doesNotMatch(result({...game,status:'live'}),/score-extra/);
    assert.equal(hockey.regulationScore({...game,status:'scheduled'}),null);
  }
});

test('本季對戰按 60 分鐘計勝和負，核對主客互換並排除缺漏場次', () => {
  const away = {key:'SEA',name:'海怪'};
  const home = {key:'SJS',name:'鯊魚'};
  const row = {teams:[away,home],start:'2026-12-09T03:00:00Z',score:[4,5],regulation:[4,4],finish:'overtime'};
  const win = {...row,teams:[home,away],score:[1,3],regulation:[1,3],finish:'regulation'};
  const loss = {...row,score:[1,2],regulation:[1,2],finish:'regulation'};
  const missing = {...row,regulation:null};
  const form = (meetings,recent = [[row],[]]) => describe({away,home,status:'scheduled',hockey:{recent,meetings}}).form;
  assert.match(form([row,win,missing]),/本季對戰（60 分鐘）<\/h2><p>海怪 1 勝 1 和 0 負<\/p>/);
  assert.match(form([row,win,loss,missing]),/本季對戰（60 分鐘）<\/h2><p>海怪 1 勝 1 和 1 負/);
  assert.match(form([win],[]),/本季對戰（60 分鐘）<\/h2><p>海怪 1 勝 0 和 0 負<\/p>/);
  assert.match(form([missing]),/本季對戰（60 分鐘）<\/h2><table/);
  assert.match(form([]),/本季對戰（60 分鐘）<\/h2><\/section>/);
});
