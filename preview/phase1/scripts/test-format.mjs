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

test('沒有傷兵資料就不顯示；只有一隊有資料時另一隊算 0', () => {
  assert.equal(injurySummary({pregame:{}}),null);
  assert.equal(injurySummary({pregame:{sides:[{},{}]}}),null);
  assert.deepEqual([...injurySummary({pregame:{sides:[side([]),{}]}}).out],[0,0]);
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

test('lineProgress：兩個來源各一行，各用自己的門檻與資料時間', () => {
  const odds = {
    taiwan:{ total:218.5, spread:-5.5, updatedAt:'2026-12-01T16:10:00Z' },
    international:{ total:215, spread:-4.5, provenance:{ updatedAt:'2026-12-01T16:20:00Z' } }
  };
  const [taiwan,international] = lines({ status:'live', score:[90,95], odds });
  assert.match(taiwan,/^運彩 主讓 5.5｜未過盤｜大小 218.5｜距門檻 33.5 分｜更新於 .*00:10$/);
  assert.match(international,/^國際 主讓 4.5｜已過盤｜大小 215｜距門檻 30 分｜更新於 .*00:20$/);
});

test('lineProgress：缺盤不補位，大小分超過門檻仍只顯示距離', () => {
  const odds = { taiwan:{ total:218.5, spread:-5.5 } };
  assert.deepEqual(lines({ status:'live', score:[120,110], odds }),[
    '運彩 主讓 5.5｜未過盤｜大小 218.5｜距門檻 11.5 分｜更新時間尚無資料','國際 尚無資料'
  ]);
  assert.deepEqual(lines({ status:'scheduled', score:null, odds }),['運彩 主讓 5.5｜大小 218.5｜更新時間尚無資料','國際 尚無資料']);
  assert.deepEqual(lines({ status:'live', score:[10,10], odds:{ international:{ spread:3 } } }),['運彩 尚無資料','國際 主受讓 3｜已過盤｜更新時間尚無資料']);
  assert.deepEqual(lines({ status:'final', score:[100,105], odds:{ international:{ spread:-5 } } }),['運彩 尚無資料','國際 主讓 5｜剛好到盤｜更新時間尚無資料']);
});
