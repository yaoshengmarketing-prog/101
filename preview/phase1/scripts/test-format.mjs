import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const context = {};
runInNewContext(await readFile(new URL('../assets/format.js', import.meta.url),'utf8'),context);
const { injurySummary, oddsSummary } = context.Phase1Format;
const side = rows => ({ injuries:{ value:rows } });

test('傷兵摘要只把「缺陣」算進缺陣，其餘列出賽未定', () => {
  const game = { pregame:{ sides:[
    side([{name:'A',status:'缺陣'},{name:'B',status:'出賽待定'},{name:'C',status:'缺陣'},{name:'D',status:'可能出賽'}]),
    side([{name:'E',status:'出賽機率低'},{name:'F',status:'待確認'},{name:'G',status:'每日觀察'}])
  ] } };
  const result = injurySummary(game);
  assert.deepEqual([...result.out],[2,0]);
  assert.deepEqual([...result.doubt],[2,3]);
});

test('沒有傷兵資料就不顯示；單側缺漏與來源的零筆傷兵可區分', () => {
  assert.equal(injurySummary({pregame:{}}),null);
  assert.equal(injurySummary({pregame:{sides:[{},{}]}}),null);
  assert.deepEqual([...injurySummary({pregame:{sides:[side([]),{}]}}).out],[0,null]);
});

test('盤口沒有資料時完全不顯示，有運彩編號或盤口才出現', () => {
  assert.equal(oddsSummary({}),null);
  assert.equal(oddsSummary({odds:{}}),null);
  assert.equal(oddsSummary({odds:{taiwan:{code:null},international:{source:null}}}),null);
  assert.deepEqual({...oddsSummary({odds:{taiwan:{code:1014}}})},{code:'1014',taiwan:false,international:false});
  assert.deepEqual({...oddsSummary({odds:{international:{source:'平博',spread:-3.5}}})},{code:null,taiwan:false,international:true});
});

test('首頁、根目錄首頁與圖卡不再出現彩球或棒球字樣', async () => {
  const words = /彩球|天天樂|六合彩|539|開獎|棒球|MLB|中職|日職|lottery|baseball/i;
  for (const file of ['../index.html','../../../index.html','../card/daily-card.html','../assets/app.js','../assets/home.css','../assets/site.css']) {
    const text = await readFile(new URL(file, import.meta.url),'utf8');
    assert.doesNotMatch(text,words,file);
  }
});

test('根目錄首頁讀取第一階段的資料與即時比分', async () => {
  const html = await readFile(new URL('../../../index.html', import.meta.url),'utf8');
  for (const asset of ['preview/phase1/assets/live.js','preview/phase1/assets/detail.js','preview/phase1/assets/format.js','preview/phase1/assets/app.js','data-feed="preview/phase1/data/today.json"'])
    assert.ok(html.includes(asset),asset);
});

// ---- 預留的盤口進度欄位：沒有賠率資料就完全不顯示，不放假數字 ----
const lines = game => JSON.parse(JSON.stringify(context.Phase1Format.lineProgress(game)));

test('lineProgress：沒有盤口資料時什麼都不回傳', () => {
  assert.deepEqual(lines({ status:'live', score:[90,88] }),[]);
  assert.deepEqual(lines({ status:'live', score:[90,88], odds:{ taiwan:{} } }),[]);
  assert.deepEqual(lines(null),[]);
});

test('lineProgress：運彩只列盤口，國際盤結算，進行中寫目前總分，省略資料時間', () => {
  const teams = { away:{name:'灰熊'}, home:{name:'活塞'} };
  const odds = {
    taiwan:{ total:218.5, spread:-5.5, updatedAt:'2026-12-01T16:10:00Z' },
    international:{ total:215, spread:-4.5, provenance:{ updatedAt:'2026-12-01T16:20:00Z' } }
  };
  const [taiwan,international] = lines({ ...teams, status:'live', score:[90,95], odds });
  assert.match(taiwan,/^運彩 活塞 -5\.5｜大小 218\.5$/);
  assert.match(international,/^國際 活塞 -4\.5（目前活塞過盤）｜大小 215｜目前 185 分$/);
});

test('lineProgress：缺盤不補位，完賽寫開大開小與過盤隊名，不用距門檻', () => {
  const teams = { away:{name:'客隊'}, home:{name:'主隊'} };
  const odds = { taiwan:{ total:218.5, spread:-5.5 } };
  assert.deepEqual(lines({ ...teams, status:'live', score:[120,110], odds }),[
    '運彩 主隊 -5.5｜大小 218.5','國際 尚無資料'
  ]);
  assert.deepEqual(lines({ ...teams, status:'scheduled', score:null, odds }),['運彩 主隊 -5.5｜大小 218.5','國際 尚無資料']);
  assert.deepEqual(lines({ ...teams, status:'live', score:[10,10], odds:{ international:{ spread:3 } } }),['運彩 尚無資料','國際 客隊 -3（目前主隊過盤）']);
  assert.deepEqual(lines({ ...teams, status:'final', score:[100,105], odds:{ international:{ spread:-5 } } }),['運彩 尚無資料','國際 主隊 -5（走盤）']);
  assert.deepEqual(lines({ away:{name:'黃蜂'}, home:{name:'塞爾提克'}, status:'final', score:[99,105],
    odds:{ international:{ spread:-12.5, total:205 } } }),['運彩 尚無資料','國際 塞爾提克 -12.5（黃蜂過盤）｜大小 205｜開小']);
  const finals = lines({ away:{name:'黃蜂'}, home:{name:'塞爾提克'}, status:'final', score:[99,105],
    odds:{ international:{ spread:-12.5, total:205 } } });
  assert.doesNotMatch(finals.join('｜'), /距門檻|主讓|主受讓|已過盤|未過盤|剛好到盤/);
});

test('lineProgress：12/02 十一場完賽的國際過盤與開大開小對得上 PR #130', () => {
  // 開賽以台灣時間 12/03 凌晨為準；盤口與結果對照 /workspace/dual-ai/sports-cards-facts-2026-12-03.md。
  const games = [
    {away:'灰熊',home:'活塞',score:[89,97],spread:-3.5,total:215,cover:'活塞 -3.5（活塞過盤）',size:'開小'},
    {away:'金塊',home:'76人',score:[103,119],spread:8,total:228.5,cover:'金塊 -8（76人過盤）',size:'開小'},
    {away:'黃蜂',home:'塞爾提克',score:[99,105],spread:-12.5,total:205,cover:'塞爾提克 -12.5（黃蜂過盤）',size:'開小'},
    {away:'魔術',home:'獨行俠',score:[104,96],spread:-1,total:218,cover:'獨行俠 -1（魔術過盤）',size:'開小'},
    {away:'尼克',home:'公鹿',score:[103,114],spread:5,total:221,cover:'尼克 -5（公鹿過盤）',size:'開小'},
    {away:'湖人',home:'鵜鶘',score:[129,123],spread:8,total:229.5,cover:'湖人 -8（鵜鶘過盤）',size:'開大'},
    {away:'籃網',home:'雷霆',score:[119,111],spread:-12,total:223,cover:'雷霆 -12（籃網過盤）',size:'開大'},
    {away:'溜馬',home:'老鷹',score:[127,119],spread:-6,total:227,cover:'老鷹 -6（溜馬過盤）',size:'開大'},
    {away:'暴龍',home:'馬刺',score:[109,120],spread:-16,total:212.5,cover:'馬刺 -16（暴龍過盤）',size:'開大'},
    {away:'國王',home:'太陽',score:[101,116],spread:-9,total:221.5,cover:'太陽 -9（太陽過盤）',size:'開小'},
    {away:'灰狼',home:'快艇',score:[124,122],spread:4,total:221,cover:'灰狼 -4（快艇過盤）',size:'開大'},
  ];
  assert.equal(games.length,11);
  for (const row of games) {
    const [taiwan,international] = lines({
      away:{name:row.away},home:{name:row.home},status:'final',score:row.score,
      odds:{international:{spread:row.spread,total:row.total}},
    });
    assert.equal(taiwan,'運彩 尚無資料');
    assert.equal(international,`國際 ${row.cover}｜大小 ${row.total}｜${row.size}`, `${row.away}@${row.home}`);
    assert.doesNotMatch(international,/距門檻|主讓|主受讓/);
  }
});

test('卡片重點依客隊角度顯示交手與單側或雙側主要缺陣', () => {
  const {nbaCardNotes} = context.Phase1Format;
  const game = {away:{key:'SAC'},home:{key:'DEN'},pregame:{}};
  const notes = () => ({...nbaCardNotes(game,['國王','金塊'])});
  assert.deepEqual(notes(),{meetings:null,out:null});
  game.pregame.nbaMeetings = {rows:[]};
  assert.deepEqual(notes(),{meetings:'本季首次交手',out:null});
  game.pregame.nbaMeetings.rows.push({teams:['DEN','SAC'],score:[90,105]},{teams:['SAC','DEN'],score:[101,100]});
  game.pregame.nbaOut = {names:[['甲','乙'],['丙']],counts:[3,1]};
  assert.deepEqual(notes(),{meetings:'本季交手：國王 2 勝 0 負',out:'主要缺陣　客：甲、乙 等 3 人　主：丙'});
  game.pregame.nbaOut = {names:[[],['丙']],counts:[2,1]};
  assert.equal(notes().out,'主要缺陣　主：丙');
  game.pregame.nbaOut = {names:[['Leonard'],['丙']],counts:[2,1]};
  assert.equal(notes().out,'主要缺陣　客：Leonard 等 2 人　主：丙');
  game.pregame.nbaOut = {names:[[],[]],counts:[0,null]};
  assert.equal(notes().out,null);
});
