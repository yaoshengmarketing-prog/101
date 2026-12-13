import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { prepareProduction, productionHtml, robotsTxt, sitemapXml, HOME_TITLE } from './prepare-production-pages.mjs';

test('首頁移除 noindex、預覽字樣並加上正式網址', () => {
  const html = '<head><title>運彩 101｜今日賽程與比分（預覽）</title>\n  <meta name="robots" content="noindex">\n</head><body>\n<div class="preview-bar" data-phase1-caption>預覽版・NBA</div>\n<main></main>';
  const out = productionHtml('index.html', html);
  assert.match(out, new RegExp('<title>' + HOME_TITLE + '</title>'));
  assert.doesNotMatch(out, /noindex|預覽|preview-bar/);
  assert.match(out, /<link rel="canonical" href="https:\/\/pawpawsports\.com\/">/);
});

test('賽程頁正規網址不帶 .html', () => {
  const out = productionHtml('schedule.html', '<head><meta name="robots" content="noindex"><title>賽程｜運彩 101</title></head>');
  assert.match(out, /href="https:\/\/pawpawsports\.com\/schedule"/);
});

test('robots 與 sitemap 都指向正式網址', () => {
  assert.match(robotsTxt(), /Sitemap: https:\/\/pawpawsports\.com\/sitemap\.xml/);
  assert.match(robotsTxt(), /Allow: \//);
  const xml = sitemapXml('2026-12-13');
  assert.equal((xml.match(/<loc>https:\/\/pawpawsports\.com\//g) || []).length, 3);
});

test('以實際 preview/phase1 組出正式站', async () => {
  const out = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'prod-site-')), 'site');
  try {
    await prepareProduction(path.resolve('preview/phase1'), out, new Date('2026-12-13T00:00:00Z'));
    for (const page of ['index.html', 'schedule.html', 'results.html']) {
      const html = await fs.readFile(path.join(out, page), 'utf8');
      assert.doesNotMatch(html, /noindex/);
      assert.doesNotMatch(html, /\/101\/preview\/phase1/);
    }
    await fs.access(path.join(out, 'scripts/lottery-leagues.mjs'));
    await fs.access(path.join(out, 'scripts/lottery-markets.mjs'));
    await assert.rejects(fs.access(path.join(out, 'scripts/build-phase1.mjs')));
    await assert.rejects(fs.access(path.join(out, 'README.md')));
    await fs.access(path.join(out, 'robots.txt'));
    assert.match(await fs.readFile(path.join(out, '404.html'), 'utf8'), /noindex/);
    await fs.access(path.join(out, 'data/today.json'));
  } finally {
    await fs.rm(path.dirname(out), { recursive: true, force: true });
  }
});
