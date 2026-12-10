import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// 即時比分版面的頁面結構：兩個首頁都要有看板選單、快速查看抽屜與完整的腳本；畫面檔案不能出現彩券或棒球字樣。
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

for (const [name, path, prefix] of [['根目錄首頁', '../../../index.html', 'preview/phase1/assets/'], ['preview 首頁', '../index.html', 'assets/']]) {
  test(`${name}：有冰球、我的看板、積分榜獨立選單、快速查看與共用腳本`, async () => {
    const html = await read(path);
    assert.equal(html.match(/data-nav="board"/g)?.length, 2, '主選單與手機選單各一個「我的看板」');
    assert.equal(html.match(/data-nav="standings"/g)?.length, 2);
    assert.doesNotMatch(html, /\bNFL\b/);
    for (const nav of ['main-nav', 'tabbar']) {
      const menu = html.match(new RegExp(`<nav class="${nav}"[^>]*>(.*?)</nav>`, 's'))?.[1];
      assert.ok(menu, nav);
      assert.deepEqual([...menu.matchAll(/data-nav="([^"]+)"/g)].map(match => match[1]),
        [...(nav === 'main-nav' ? ['all'] : []),'nba','football','nfl','hockey','board','standings']);
      assert.match(menu, /<a href="#main" data-nav="nfl">美式足球<\/a>/);
    }
    assert.match(html, /<aside class="peek" id="peek"[^>]*hidden>/);
    const cardPath = prefix.replace(/assets\/$/, '') + 'card/daily-card.html';
    assert.ok(html.includes('<p>運彩 101 免費整理公開的賽事數據</p>'));
    assert.ok(html.includes(`href="${cardPath}">每日圖卡</a>`));
    for (const script of ['live.js', 'detail.js', 'format.js', 'hockey.js', 'app.js']) assert.ok(html.includes(prefix + script), script);
    assert.ok(html.indexOf(prefix + 'live.js') < html.indexOf(prefix + 'app.js'));
  });
}

test('畫面檔案沒有彩券或棒球字樣，也沒有右側積分榜欄的舊版面', async () => {
  const banned = /樂透|威力彩|大樂透|今彩|賓果|棒球|MLB|CPBL|NPB|中職/;
  for (const file of ['app.js', 'detail.js', 'live.js', 'format.js', 'home.css']) {
    const text = await read('../assets/' + file);
    assert.doesNotMatch(text, banned, file);
  }
  const css = await read('../assets/home.css');
  assert.doesNotMatch(css, /\.layout\{|\.side \.card/);
  assert.match(css, /aspect-ratio:1\/1/);
});

test('不使用付費服務或金鑰：即時查詢的腳本只連 ESPN 公開網址', async () => {
  const text = (await Promise.all(['detail.js', 'live.js'].map(file => read('../assets/' + file)))).join('\n');
  const hosts = new Set([...text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)].map(match => match[1]));
  assert.deepEqual([...hosts], ['site.api.espn.com']);
  const app = await read('../assets/app.js');
  assert.doesNotMatch(text + app, /api[_-]?key|authorization|bearer/i);
  assert.equal(app.match(/fetch\(/g).length <= 3, true, 'app.js 的 fetch 只有資料快照與賽程查詢');
});

test('兩個首頁的手機底欄保留七項，第一項直達新賽程', async () => {
  for (const [path,href] of [['../../../index.html','preview/phase1/schedule.html'],['../index.html','schedule.html']]) {
    const menu = (await read(path)).match(/<nav class="tabbar"[^>]*>(.*?)<\/nav>/s)?.[1];
    const links = [...menu.matchAll(/<a\b[^>]*>/g)];
    assert.equal(links.length,7);
    assert.ok(menu.startsWith(`<a href="${href}">賽程比分</a>`));
    assert.match(await read(path.replace(/index\.html$/,'') + href),/data-sr="schedule"/);
  }
});
