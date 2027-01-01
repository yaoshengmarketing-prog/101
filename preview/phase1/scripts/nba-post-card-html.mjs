import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const width = 1080, height = 1350;
const footer = '運彩 101 免費整理公開的賽事數據';
const week = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', weekday: 'long' });
const shortDate = date => date.slice(5).replace('-', '/');
const escape = value => String(value).replace(/[&<>]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]);
const font = new URL('./nba-post-fonts/BarlowCondensed-Bold.ttf', import.meta.url).href;
const markets = ['運彩', '國際'];

function marketSummary(rows) {
  const counts = { away: 0, home: 0, over: 0, under: 0 };
  for (const row of rows) {
    if (!row.score) continue;
    const { spread, total } = row.markets[1] ?? {};
    if (spread?.coverSide && !spread.result?.includes('半')) counts[spread.coverSide]++;
    if (total?.result === '開大') counts.over++;
    if (total?.result === '開小') counts.under++;
  }
  return `<section class="summary"><h2>國際盤</h2>
    <p>客隊過盤 ${counts.away} · 主隊過盤 ${counts.home} · 開大 ${counts.over} · 開小 ${counts.under}</p>
  </section>`;
}

function marketValue(value, missing) {
  if (!value) return `<span class="missing">${missing}</span>`;
  return `${value.team ? escape(value.team) + ' ' : ''}<b>${escape(value.line)}</b>${
    value.result ? ` <span class="result">${escape(value.result)}</span>` : ''}`;
}

function renderRow(row) {
  const score = row.score ? row.score.map((points, side) =>
    `<span${points > row.score[1 - side] ? ' class="winner"' : ''}>${points}</span>`).join('<span>–</span>') : '–';
  return `<article class="row">
    <div class="kick${row.labels?.length ? ' has-game-context' : ''}">${row.time}${row.notice ? `<span class="notice">${row.notice}</span>` : ''}${row.labels?.map(label => `<span class="game-label">${escape(label)}</span>`).join('') ?? ''}</div>
    <div class="match">
      <div class="team away">${escape(row.away)}</div>
      <div class="score">${score}</div>
      <div class="team">${escape(row.home)}</div>
    </div>
    <div class="markets">
      ${markets.map((label, index) => {
        const { spread, total } = row.markets?.[index] ?? {};
        const missing = row.score ? '無盤' : '–';
        return `<div class="market-row"><span class="market-label">${label}</span>
          <span class="spread">${marketValue(spread, missing)}</span>
          <span class="total">${marketValue(total, missing)}</span></div>`;
      }).join('\n')}
    </div>
  </article>`;
}

export function cardHtml(card, index) {
  const rows = card.pages[index];
  const layout = card.games <= 5 ? 'spacious' : 'compact';
  const scale = 1 - Math.max(0, rows.length - 11) * 0.04;
  const complete = card.finals === card.games;
  const title = complete ? 'NBA 今晨結果' : '賽況快照';
  const pageLabel = card.pages.length > 1 ? `（${index + 1}/${card.pages.length}）` : '';
  const voided = card.games - card.finals - card.unfinished;
  const summary = complete ? `${card.finals} 場全部完賽` : [
    `${card.finals} 場完賽`,
    card.unfinished && `${card.unfinished} 場尚未完賽`,
    voided && `${voided} 場延賽／取消`,
  ].filter(Boolean).join('、');
  const allRows = card.pages.flat();

  return `<!doctype html>
<html lang="zh-Hant-TW">
<meta charset="utf-8">
<title>${title}${pageLabel}</title>
<style>
  @font-face {
    font-family: "Barlow Condensed";
    src: url("${font}") format("truetype");
    font-weight: 700;
  }
  :root {
    --bg: #f2f5f2;
    --ink: #162a23;
    --muted: #52655d;
    --line: #d9e2dc;
    --brand: #184c3a;
    --cover: #146c43;
    --time: #205d7b;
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
    padding: 34px 44px 32px;
    --score-width: 150px;
    --market-width: 374px;
    --market-columns: 38px minmax(0, 1fr) 120px;
    --team-size: calc(26px * var(--scale));
    --score-size: calc(38px * var(--scale));
    --market-size: calc(18px * var(--scale));
    --market-line: calc(20px * var(--scale));
  }
  .spacious {
    --score-width: 186px;
    --market-width: 400px;
    --market-columns: 44px minmax(0, 1fr) 124px;
    --team-size: 30px;
    --score-size: 50px;
    --market-size: 21px;
    --market-line: 28px;
  }
  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    margin-bottom: 12px;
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
  h1 { font-size: 60px; font-weight: 800; line-height: 1.1; letter-spacing: -0.02em; }
  .sub { font-size: 24px; color: var(--muted); font-weight: 600; margin: 4px 0 12px; }
  .summaries { margin-bottom: 10px; }
  .summary { border: 1px solid var(--line); border-radius: 10px; padding: 6px 12px; background: white; }
  .summary h2 { color: var(--muted); font-size: 17px; }
  .summary p { font-size: 19px; white-space: nowrap; }
  .rows { display: flex; flex-direction: column; gap: 6px; flex: 1; min-height: 0; }
  .columns, .row {
    display: grid;
    grid-template-columns: 80px minmax(0, 1fr) var(--market-width);
    align-items: center;
    gap: 14px;
    padding: 0 14px;
    border: 1px solid transparent;
  }
  .columns { color: var(--muted); font-size: 14px; font-weight: 700; padding-bottom: 4px; }
  .columns .match { text-align: center; }
  .columns .total { font-size: 12px; }
  .row {
    flex: 1 1 0;
    min-height: 0;
    background: white;
    border-color: var(--line);
    border-radius: 12px;
  }
  .spacious .rows { gap: 10px; }
  .kick { display:flex; flex-direction:column; align-items:flex-start; gap:4px; font-size: calc(24px * var(--scale)); font-weight: 700; color: var(--time); font-variant-numeric: tabular-nums; }
  .match { display: grid; grid-template-columns: minmax(0, 1fr) var(--score-width) minmax(0, 1fr); align-items: center; gap: 8px; }
  .compact .kick.has-game-context { gap: 1px; }
  .game-label { color: var(--muted); font-size: calc(12px * var(--scale)); line-height: 1; white-space: nowrap; }
  .team { font-size: var(--team-size); font-weight: 800; line-height: 1.1; white-space: nowrap; }
  .away { text-align: right; }
  .score {
    font: 700 var(--score-size)/1 "Barlow Condensed", sans-serif;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    text-align: center;
  }
  .winner, .result { color: var(--cover); font-weight: 800; }
  .market-row { display: grid; grid-template-columns: var(--market-columns); gap: 8px; align-items: baseline; }
  .markets { font-size: var(--market-size); line-height: var(--market-line); font-variant-numeric: tabular-nums; }
  .market-label { color: var(--muted); font-size: .82em; font-weight: 700; }
  .market-row + .market-row { border-top: 1px solid var(--line); }
  .spread, .total { white-space: normal; overflow-wrap: anywhere; }
  .total { text-align: right; border-inline-start: 1px solid var(--line); padding-inline-start: 8px; }
  .missing { color: var(--muted); }
  .notice { display: table; margin-inline-start: auto; padding: 0 6px; border-radius: 4px;
    color: var(--time); background: #e8f1f7; font-size: calc(16px * var(--scale)); font-weight: 700; line-height: 1.1; }
  footer {
    margin-top: 12px;
    padding-top: 10px;
    border-top: 2px solid var(--line);
    color: var(--muted);
    font-size: 22px;
    line-height: 1.45;
    font-weight: 500;
  }
</style>
<main class="card ${layout}">
  <header class="top">
    <div class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>運彩 101</span></div>
  </header>
  <h1>${title}${pageLabel}</h1>
  <p class="sub">${complete ? '' : 'NBA · '}${shortDate(card.date)} ${week.format(new Date(card.date + 'T00:00:00+08:00'))} · ${summary}</p>
  <div class="summaries">${marketSummary(allRows)}</div>
  <div class="columns">
    <span>開賽</span><div class="match"><span>${rows.some(row => row.neutral) ? '左側球隊' : '客隊'}</span><span>比分</span><span>${rows.some(row => row.neutral) ? '右側球隊' : '主隊'}</span></div>
    <div class="market-row"><span>盤別</span><span>讓分結果（含盤口）</span><span class="total">大小結果（含盤口）</span></div>
  </div>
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
      const textRange = node => {
        const text = document.createRange();
        text.selectNodeContents(node);
        return text;
      };
      const overflows = [...document.querySelectorAll('.row')].some(row => {
        const bounds = row.getBoundingClientRect();
        const markets = row.querySelector('.markets').getBoundingClientRect();
        const match = [...row.querySelectorAll('.team, .score')].map(node => textRange(node).getBoundingClientRect());
        const kickoff = row.querySelector('.kick').getBoundingClientRect();
        return markets.top < bounds.top || markets.bottom > bounds.bottom ||
          kickoff.top < bounds.top || kickoff.bottom > bounds.bottom ||
          [...row.querySelectorAll('.game-label')].some(node => {
            const label = textRange(node).getBoundingClientRect();
            return label.right > kickoff.right + 0.5 || label.top < bounds.top - 0.5 || label.bottom > bounds.bottom + 0.5;
          }) ||
          match.some((box, i) => box.right > (match[i + 1]?.left ?? markets.left) + 0.5) ||
          [...row.querySelectorAll('.score, .spread, .total')].some(node => {
            const text = textRange(node);
            if (node.matches('.score') && new Set([...text.getClientRects()].map(rect => rect.top)).size > 1) return true;
            return text.getBoundingClientRect().width > node.clientWidth + 0.5;
          });
      });
      return { fontLoaded: fonts.length > 0, overlaps: lastRow.bottom > footer.top, overflows };
    });
    if (!layout.fontLoaded || layout.overlaps || layout.overflows) throw new Error('圖卡字型或列高驗證失敗。');
    return await page.locator('.card').screenshot({ type: 'png' });
  } finally {
    await browser.close();
  }
}
