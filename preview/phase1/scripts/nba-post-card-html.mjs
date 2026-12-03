import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { day } from './sports.mjs';
import { taipeiTime } from './nba-post-card-data.mjs';

export const width = 1080, height = 1350;
const footer = '本站只整理公開賽事數據，不提供、不媒介任何投注。';
const week = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', weekday: 'long' });
const shortDate = date => date.slice(5).replace('-', '/');
const escape = value => String(value).replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const font = weight => new URL(`./nba-post-fonts/BarlowCondensed-${weight}.ttf`, import.meta.url).href;

function renderRow(row) {
  const score = row.notice ?? row.score.join('–');
  return `<article class="row">
    <div class="kick">${row.time}</div>
    <div class="match">
      <div class="team away">${escape(row.away)}</div>
      <div class="${row.notice ? 'notice' : 'score'}">${score}</div>
      <div class="team">${escape(row.home)}</div>
    </div>
    ${row.notice ? '' : `<div class="res${row.coveredBy ? ' cover' : ''}">${escape(row.cover)}</div><div class="tot">${row.size}</div>`}
  </article>`;
}

export function cardHtml(card, index, generatedAt) {
  const rows = card.pages[index];
  const rowHeight = Math.min(80, Math.floor((960 - 8 * (rows.length - 1)) / rows.length));
  const scale = rows.length <= 11 ? 1 : 1 - (rows.length - 11) * 0.04;
  const title = 'NBA 今晨結果' + (card.pages.length > 1 ? `（${index + 1}/${card.pages.length}）` : '');
  const summary = card.fallback ? `${card.finals} 場完賽、${card.unfinished} 場尚未完賽` : `${card.finals} 場全部完賽`;

  return `<!doctype html>
<html lang="zh-Hant-TW">
<meta charset="utf-8">
<title>${title}</title>
<style>
  @font-face {
    font-family: "Barlow Condensed";
    src: url("${font('Bold')}") format("truetype");
    font-weight: 700;
  }
  @font-face {
    font-family: "Barlow Condensed";
    src: url("${font('SemiBold')}") format("truetype");
    font-weight: 600;
  }
  :root {
    --bg: #f2f5f2;
    --ink: #162a23;
    --muted: #52655d;
    --line: #d9e2dc;
    --brand: #184c3a;
    --cover: #176649;
    --final: #50605a;
    --time: #205d7b;
    --row-height: ${rowHeight}px;
    --scale: ${scale};
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font: 24px/1.4 "Noto Sans CJK TC", "Noto Sans TC", "Source Han Sans TC", sans-serif;
    color: var(--ink);
  }
  .card {
    width: ${width}px;
    height: ${height}px;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border-top: 16px solid var(--brand);
    padding: 48px 52px 40px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 22px;
  }
  .brand {
    display: inline-flex;
    align-items: center;
    gap: 14px;
    font-size: 40px;
    font-weight: 800;
    letter-spacing: 0.02em;
    line-height: 1;
  }
  .brand-mark {
    display: flex;
    flex: none;
    align-items: flex-end;
    justify-content: center;
    gap: 4px;
    width: 52px;
    height: 52px;
    padding: 12px;
    background: var(--brand);
    border-radius: 12px;
  }
  .brand-mark i { width: 5px; background: white; border-radius: 2px; height: 10px; }
  .brand-mark i:nth-child(2) { height: 16px; }
  .brand-mark i:nth-child(3) { height: 24px; }
  .updated { font-size: 24px; font-weight: 700; color: var(--muted); letter-spacing: 0.02em; white-space: nowrap; }
  h1 { font-size: 64px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; margin-bottom: 10px; }
  .sub { font-size: 26px; color: var(--muted); font-weight: 600; margin-bottom: 28px; }
  .rows { display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 0; }
  .row {
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr) 168px 92px;
    align-items: center;
    gap: 8px 12px;
    background: white;
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 0 20px;
    min-height: var(--row-height);
  }
  .kick { font-size: calc(22px * var(--scale)); font-weight: 700; color: var(--time); font-variant-numeric: tabular-nums; }
  .match { display: grid; grid-template-columns: minmax(0, 1fr) 168px minmax(0, 1fr); align-items: center; gap: 4px; }
  .team { font-size: calc(30px * var(--scale)); font-weight: 800; line-height: 1.1; white-space: nowrap; }
  .away { text-align: right; }
  .score {
    font: 700 calc(42px * var(--scale))/1 "Barlow Condensed", sans-serif;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    text-align: center;
  }
  .notice, .res, .tot { color: var(--final); font-weight: 700; white-space: nowrap; }
  .notice { font-size: calc(24px * var(--scale)); text-align: center; }
  .res { font-size: calc(26px * var(--scale)); line-height: 1.15; text-align: right; }
  .res.cover { font-weight: 800; color: var(--cover); }
  .tot { font-size: calc(24px * var(--scale)); text-align: right; }
  footer {
    margin-top: auto;
    padding-top: 16px;
    border-top: 2px solid var(--line);
    color: var(--muted);
    font-size: 22px;
    line-height: 1.45;
    font-weight: 500;
  }
</style>
<main class="card">
  <header class="top">
    <div class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>運彩 101</span></div>
    <div class="updated">${shortDate(day(generatedAt))} ${taipeiTime.format(generatedAt)} 更新</div>
  </header>
  <h1>${title}</h1>
  <p class="sub">${shortDate(card.date)} ${week.format(new Date(card.date + 'T00:00:00+08:00'))} · ${summary} · 國際盤</p>
  <div class="rows">${rows.map(renderRow).join('\n')}</div>
  <footer>${footer}</footer>
</main>
</html>
`;
}

const chromePath = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium']
  .find(file => existsSync(file));
const require = createRequire(import.meta.url);

export function browserAvailable() {
  if (!chromePath || !existsSync(chromePath)) return false;
  try { return Boolean(require.resolve('playwright-core')); }
  catch (error) { if (error.code === 'MODULE_NOT_FOUND') return false; throw error; }
}

export async function renderPng(html, work) {
  if (!browserAvailable()) throw new Error('產圖需要 Chrome 與 playwright-core。');
  const { chromium } = require('playwright-core');
  const pageFile = join(work, 'card.html');
  await writeFile(pageFile, html);
  const browser = await chromium.launch({
    executablePath: chromePath, args: ['--font-render-hinting=medium'], timeout: 30000,
  });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, offline: true });
    page.setDefaultTimeout(15000);
    await page.goto(pathToFileURL(pageFile).href);
    const layout = await page.evaluate(async () => {
      const fonts = await document.fonts.load('700 42px "Barlow Condensed"', '103–119');
      await document.fonts.ready;
      const footer = document.querySelector('footer').getBoundingClientRect();
      const lastRow = document.querySelector('.row:last-child').getBoundingClientRect();
      const wrapped = [...document.querySelectorAll('.score')].some(score => {
        const text = document.createRange();
        text.selectNodeContents(score);
        return text.getClientRects().length !== 1 || text.getBoundingClientRect().width > score.clientWidth;
      });
      return { fontLoaded: fonts.length > 0, overlaps: lastRow.bottom > footer.top, wrapped };
    });
    if (!layout.fontLoaded || layout.overlaps || layout.wrapped) throw new Error('圖卡字型或列高驗證失敗。');
    return await page.locator('.card').screenshot({ type: 'png' });
  } finally {
    await browser.close();
  }
}
