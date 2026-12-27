import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const footballLeagues = Object.entries({ epl: "英超", laliga: "西甲", seriea: "義甲", bundesliga: "德甲", ligue1: "法甲", ucl: "歐冠" });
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
    ...footballLeagues.map(([key]) => `${key}-live-scores.html`),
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
      const links = [...markup.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)<\/a>/g)];
      assert.deepEqual(links.map(([, href]) => href), groups[index][1]);
      assert.deepEqual(links.filter(([, , current]) => current).map(([, href]) => href),
        groups[index][1].filter(href => href === page));
      if (index === 1) {
        assert.deepEqual(links.map(([, , , label]) => label),
          ["NBA 即時比分", ...footballLeagues.map(([, name]) => `${name}即時比分`), "NHL 即時比分"]);
      }
    }
    if (livePages.includes(page)) {
      assert.ok(hero.indexOf('aria-label="比賽狀態篩選"') > navs[1].index + navs[1][0].length);
    }
  });
}

test("每張預渲染頁的主力聯賽導覽順序與目前頁標記", () => {
  const files = readdirSync(new URL("../", import.meta.url)).filter(file => /-v2(?:-[\w-]+)?\.html$/.test(file));
  const expected = [
    ["nba-v2.html", "NBA 美國職籃"],
    ...footballLeagues.map(([key, name]) => [`${key}-v2.html`, name]),
    ["nhl-v2.html", "NHL 北美冰球"],
    ["atp-v2.html", "ATP 男子職網"],
    ["wta-v2.html", "WTA 女子職網"],
    ["bundesliga-standings-v2.html", "德甲積分榜"],
    ["tennis-rankings-v2.html", "ATP／WTA 世界排名"],
  ];
  for (const file of new Set([...files, ...livePages, ...expected.map(([href]) => href)])) {
    const html = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const markup = html.match(/<div class="nav-tier"><span class="nav-label">主力聯賽<\/span>([\s\S]*?)<\/div>/)[1];
    const links = [...markup.matchAll(/<a href="([^"]+)"( aria-current="page")?>([^<]+)<\/a>/g)];
    assert.deepEqual(links.map(([, href, , label]) => [href, label]), expected, file);
    assert.deepEqual(links.filter(([, , current]) => current).map(([, href]) => href),
      expected.map(([href]) => href).filter(href => href === file), file);
  }
});
