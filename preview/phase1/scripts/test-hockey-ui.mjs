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
const describe = game => hockey.panels(game,[game.away.name,game.home.name]);
const gameAt = id => snapshot.games.find(game => game.id === 'nhl-'+id);

test('低樣本顯示累積中，沒有數據就整塊隱藏', () => {
  assert.equal(hockey.record([2,1,1]),'累積中');
  assert.match(hockey.record([3,1,1]),/3 勝/);
  assert.equal(hockey.record(null),'');
  const game = {away:{name:'天鵝'},home:{name:'野狼'},status:'scheduled',hockey:{standings:[{overall:[2,1,0]},null]}};
  const panels = describe(game);
  assert.match(panels.form,/累積中/);
  assert.equal(panels.score,'');
  assert.equal(panels.markets,'');
  assert.equal(panels.injuries,'');
  assert.doesNotMatch(tabs.layout(panels,'',hockey.tabs),/tablist|tabpanel/);
});

test('有內容才顯示該分頁，支援選定的直連分頁', () => {
  const upcoming = tabs.layout(describe(gameAt(2026020476)),'#tab-markets',hockey.tabs);
  assert.match(upcoming,/role="tablist"/);
  assert.match(upcoming,/id="selector-markets"[^>]+aria-selected="true"/);
  assert.doesNotMatch(upcoming,/selector-score/);
  assert.match(upcoming,/阿斯卡洛夫/);
  assert.match(upcoming,/預計/);
  assert.match(upcoming,/運彩盤.*正規 60 分鐘/);
  assert.match(upcoming,/國際盤.*含延長及射門決勝/);
  assert.match(upcoming,/先前記錄/);
  assert.doesNotMatch(upcoming,/即將推出/);
  const ended = describe(gameAt(2026020470));
  assert.match(ended.score,/4–3/);
  assert.match(ended.score,/正規 3–3/);
  assert.match(ended.score,/83.3%/);
  assert.match(ended.score,/89.7%/);
});

test('可見欄名和球員隊名使用繁體中文，並掃描禁用用語', () => {
  const banned = /贏|優勢|獲利|穩賺|必勝|推薦|看好/;
  for (const game of snapshot.games) {
    for (const markup of [...Object.values(describe(game)),hockey.marketDetail(game,true),hockey.codeHtml(game)]) {
      const visible = markup.replace(/<[^>]*>/g,' ');
      assert.doesNotMatch(visible,/[a-z]/i,game.id);
      assert.doesNotMatch(visible,banned,game.id);
      for (const [,label] of markup.matchAll(/<(?:th|dt|h2)\b[^>]*>([^<]+)/g)) assert.match(label,/\p{Script=Han}/u);
    }
  }
});
