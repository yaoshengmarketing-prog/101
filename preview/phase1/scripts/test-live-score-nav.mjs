import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const groups = [
  ["球種即時比分", [
    "live-scores.html",
    "basketball-live-scores.html",
    "football-live-scores.html",
    "hockey-live-scores.html",
    "tennis-live-scores.html",
  ]],
  ["主力聯賽即時比分", [
    "nba-live-scores.html",
    "epl-live-scores.html",
    "nhl-live-scores.html",
  ]],
];

const livePages = groups.flatMap(([, pages]) => pages);
for (const page of ["index-v2.html", ...livePages]) {
  test(`${page} 的即時比分導覽`, () => {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), "utf8");
    const hero = html.match(/<header class="hero">([\s\S]*?)<\/header>/)[1];
    const navs = [...hero.matchAll(/<nav class="live-score-nav" aria-label="([^"]+)">([\s\S]*?)<\/nav>/g)];
    assert.deepEqual(navs.map(([, label]) => label), groups.map(([label]) => label));
    for (const [index, [, , markup]] of navs.entries()) {
      const links = [...markup.matchAll(/<a href="([^"]+)"( aria-current="page")?>[^<]+<\/a>/g)];
      assert.deepEqual(links.map(([, href]) => href), groups[index][1]);
      assert.deepEqual(links.filter(([, , current]) => current).map(([, href]) => href),
        groups[index][1].filter(href => href === page));
    }
    if (livePages.includes(page)) {
      assert.ok(hero.indexOf('aria-label="比賽狀態篩選"') > navs[1].index + navs[1][0].length);
    }
  });
}
