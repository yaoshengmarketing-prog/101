// 把 preview/phase1 組成正式站 pawpawsports.com 的發布資料夾（.production-site）。
// GitHub Pages 預覽版不受影響：原始檔不改，只在輸出資料夾裡改正式站需要的地方。
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const SITE_URL = 'https://pawpawsports.com';
export const HOME_TITLE = '運彩 101｜今日賽程、比分與盤口數據';
// 只給開發用、不該公開的東西。
const EXCLUDED_DIRS = new Set(['scripts', 'docs', 'review']);
const INDEXED_PAGES = { 'index.html': '/', 'schedule.html': '/schedule', 'results.html': '/results' };
const assert = (condition, message) => { if (!condition) throw new Error(message); };

function canonicalTag(page) {
  const href = SITE_URL + INDEXED_PAGES[page];
  if (page !== 'index.html') return '<link rel="canonical" href="' + href + '">';
  // 單場頁是首頁加 ?game=，正規網址保留場次與日期參數，其他參數不算。
  return '<link rel="canonical" href="' + href + '">\n  <script>(()=>{const p=new URLSearchParams(location.search),q=new URLSearchParams();'
    + "for(const k of ['game','date'])if(p.get(k))q.set(k,p.get(k));"
    + "if(q.has('game'))document.querySelector('link[rel=canonical]').href='" + SITE_URL + "/?'+q;})();<\/script>";
}

export function productionHtml(page, html) {
  let out = html.replace(/\s*<meta\s+name=["']robots["'][^>]*>/gi, '');
  out = out.replace(/<title>([^<]*)<\/title>/i, (_, title) =>
    '<title>' + (page === 'index.html' ? HOME_TITLE : title.replace(/（預覽）|\(預覽\)/g, '').trim()) + '</title>');
  out = out.replace(/\s*<div class="preview-bar"[^>]*>[^<]*<\/div>/i, '');
  out = out.replace(/(<\/title>)/i, '$1\n  ' + canonicalTag(page));
  assert(!/noindex/i.test(out), page + ' 仍有 noindex');
  assert(!/<title>[^<]*預覽/.test(out), page + ' 標題仍有預覽');
  assert(!/data-phase1-caption/.test(out), page + ' 仍有預覽列');
  return out;
}

export function robotsTxt() {
  return 'User-agent: *\nAllow: /\n\nSitemap: ' + SITE_URL + '/sitemap.xml\n';
}

export function sitemapXml(lastmod) {
  const urls = Object.values(INDEXED_PAGES).map(loc =>
    '  <url><loc>' + SITE_URL + loc + '</loc><lastmod>' + lastmod + '</lastmod><changefreq>hourly</changefreq></url>').join('\n');
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls + '\n</urlset>\n';
}

export function notFoundHtml() {
  return '<!doctype html>\n<html lang="zh-Hant-TW"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">'
    + '<title>找不到頁面｜運彩 101</title></head><body style="font-family:sans-serif;text-align:center;padding:48px 16px">'
    + '<h1>找不到這個頁面</h1><p><a href="/">回到運彩 101 首頁</a></p></body></html>\n';
}

export function headersFile() {
  return [
    '/data/*', '  Cache-Control: no-cache',
    '/card/*.json', '  Cache-Control: no-cache',
    '/card/*', '  X-Robots-Tag: noindex', ''
  ].join('\n');
}

export async function browserModules(src) {
  const names = new Set();
  for (const file of await fs.readdir(path.join(src, 'assets'))) {
    if (!file.endsWith('.js')) continue;
    const code = await fs.readFile(path.join(src, 'assets', file), 'utf8');
    for (const match of code.matchAll(/['"]scripts\/([\w.-]+\.mjs)['"]/g)) names.add(match[1]);
  }
  // 連同它們互相引用的同資料夾模組。
  for (const name of [...names]) {
    const code = await fs.readFile(path.join(src, 'scripts', name), 'utf8');
    for (const match of code.matchAll(/from\s+['"]\.\/([\w.-]+\.mjs)['"]/g)) names.add(match[1]);
  }
  return [...names].sort();
}

export async function prepareProduction(src, out, now = new Date()) {
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  for (const entry of await fs.readdir(src)) {
    if (EXCLUDED_DIRS.has(entry) || entry.startsWith('.') || entry.endsWith('.md')) continue;
    await fs.cp(path.join(src, entry), path.join(out, entry), { recursive: true,
      filter: file => !file.endsWith('.md') });
  }
  // 網頁會在瀏覽器直接載入少數 scripts/*.mjs（例如運彩聯賽與玩法對照），只帶這些過去。
  for (const name of await browserModules(src)) {
    await fs.mkdir(path.join(out, 'scripts'), { recursive: true });
    await fs.copyFile(path.join(src, 'scripts', name), path.join(out, 'scripts', name));
  }
  for (const page of Object.keys(INDEXED_PAGES)) {
    const file = path.join(out, page);
    await fs.writeFile(file, productionHtml(page, await fs.readFile(file, 'utf8')));
  }
  const lastmod = now.toISOString().slice(0, 10);
  await fs.writeFile(path.join(out, 'robots.txt'), robotsTxt());
  await fs.writeFile(path.join(out, 'sitemap.xml'), sitemapXml(lastmod));
  await fs.writeFile(path.join(out, '_headers'), headersFile());
  // 有 404.html 時 Cloudflare Pages 不會把找不到的網址都回首頁（避免重複內容）。
  await fs.writeFile(path.join(out, '404.html'), notFoundHtml());
  for (const required of ['data/today.json', 'data/today.js', 'assets/app.js', 'assets/home.css']) {
    await fs.access(path.join(out, required));
  }
  JSON.parse(await fs.readFile(path.join(out, 'data/today.json'), 'utf8'));
  return out;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const root = process.cwd();
  prepareProduction(path.join(root, 'preview/phase1'), path.join(root, '.production-site'))
    .then(out => console.log('正式站資料夾已組好：' + out))
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
