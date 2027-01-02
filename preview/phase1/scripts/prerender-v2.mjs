#!/usr/bin/env node
/** Pre-render winter-sport v2 hub and preview HTML from local JSON snapshots. */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function read(rel) {
  return readFileSync(join(ROOT, rel), "utf8");
}
function readJson(rel) {
  return JSON.parse(read(rel));
}

class El {
  constructor(id = "") {
    this.id = id;
    this.innerHTML = "";
    this.hidden = false;
    this.attrs = {};
    this.children = [];
  }
  setAttribute(key, value) { this.attrs[key] = String(value); }
  getAttribute(key) { return this.attrs[key] ?? null; }
  addEventListener() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return this; }
  scrollIntoView() {}
  appendChild(child) { this.children.push(child); return child; }
}

function makeDom(search = "") {
  const app = new El("app");
  const head = new El("head");
  const metas = [];
  const links = [];
  const documentElement = new El("html");
  const document = {
    title: "",
    head,
    body: app,
    documentElement,
    visibilityState: "visible",
    getElementById(id) { return id === "app" ? app : null; },
    querySelector(sel) {
      if (sel === 'meta[name="description"]') return metas[0] || null;
      if (sel === 'meta[name="color-scheme"]') return metas.find(el => el.attrs.name === "color-scheme") || null;
      if (sel === 'link[rel="canonical"]') return links[0] || null;
      if (sel === "[data-theme-toggle]") return null;
      return null;
    },
    querySelectorAll() { return []; },
    addEventListener() {},
    createElement(tag) {
      const el = new El(tag);
      if (tag === "meta") metas.push(el);
      if (tag === "link") links.push(el);
      return el;
    },
  };
  const location = { search, pathname: "/preview", href: "http://127.0.0.1/" };
  return { app, document, location, metas, links };
}

function loadScripts(context, files) {
  for (const file of files) {
    vm.runInContext(read(file), context, { filename: file });
  }
}

function pageHtml({ title, description, canonical, css, body, scripts, extraHead = "", appAttributes = "", pageData = "" }) {
  return `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <script>
  (function () {
    try {
      var theme = ${appAttributes ? '(localStorage.getItem("yc101-theme") || document.documentElement.getAttribute("data-theme"))' : 'localStorage.getItem("yc101-theme")'} === "dark" ? "dark" : "light";
      document.documentElement.setAttribute("data-theme", theme);
      var meta = document.querySelector('meta[name="color-scheme"]');
      if (meta) meta.setAttribute("content", theme);
    } catch (err) {
      ${appAttributes ? 'if (!document.documentElement.hasAttribute("data-theme")) ' : ""}document.documentElement.setAttribute("data-theme", "light");
    }
  })();
  </script>
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${canonical}">
  ${css.map(href => `<link rel="stylesheet" href="${href}">`).join("\n  ")}
  ${extraHead}
</head>
<body>
  <div class="wrap" id="app"${appAttributes}>${body}</div>${pageData}
  ${scripts.map(src => `<script src="${src}"></script>`).join("\n  ")}
</body>
</html>
`;
}

function escapeAttr(text) {
  return String(text || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}

function renderSport(files, search, runner) {
  const dom = makeDom(search);
  const sandbox = {
    window: null,
    document: dom.document,
    location: dom.location,
    URLSearchParams,
    console,
    localStorage: { getItem() { return "light"; }, setItem() {} },
    __V2_PRERENDER__: true,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  const context = vm.createContext(sandbox);
  loadScripts(context, files);
  runner(sandbox, dom);
  const description = (dom.document.querySelector('meta[name="description"]') || {}).attrs?.content
    || "";
  const canonical = (dom.document.querySelector('link[rel="canonical"]') || {}).attrs?.href || "";
  return {
    title: escapeAttr(dom.document.title),
    description: escapeAttr(description),
    canonical: escapeAttr(canonical),
    body: dom.app.innerHTML,
  };
}

function writePage(file, spec) {
  writeFileSync(join(ROOT, file), pageHtml(spec), "utf8");
  console.log("prerender", file);
}

function sitePages(liveOnly = false) {
  const data = readJson("data/phase1-site.json");
  const common = vm.createContext({});
  loadScripts(common, ["assets/v2-common.js"]);
  const footballLeagues = Object.keys(common.V2Common.FOOTBALL_LEAGUE_PAGES);
  const pages = [
    ["index-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderIndex(data, dom.app)],
    ["analysis-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderAnalysis(data, dom.app)],
    ["methodology-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderMethodology(dom.app)],
    ["nba-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderLeague(data, dom.app, "nba")],
    ["nhl-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderLeague(data, dom.app, "nhl")],
    ["atp-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderLeague(data, dom.app, "atp")],
    ["wta-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderLeague(data, dom.app, "wta")],
    ["nba-standings-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderStandings(data, dom.app, "nba")],
    ["epl-standings-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderStandings(data, dom.app, "epl")],
    ["bundesliga-standings-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderStandings(data, dom.app, "bundesliga")],
    ["nhl-standings-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderStandings(data, dom.app, "nhl")],
    ["tennis-rankings-v2.html", "", (sandbox, dom) => sandbox.Phase1Site.renderTennisRankings(data, dom.app)],
  ];
  const boot = {
    "index-v2.html": `Phase1Site.boot("index")`,
    "analysis-v2.html": `Phase1Site.boot("analysis")`,
    "methodology-v2.html": `Phase1Site.boot("methodology")`,
    "nba-v2.html": `Phase1Site.boot("league","nba")`,
    "nhl-v2.html": `Phase1Site.boot("league","nhl")`,
    "atp-v2.html": `Phase1Site.boot("league","atp")`,
    "wta-v2.html": `Phase1Site.boot("league","wta")`,
    "nba-standings-v2.html": `Phase1Site.boot("standings","nba")`,
    "epl-standings-v2.html": `Phase1Site.boot("standings","epl")`,
    "bundesliga-standings-v2.html": `Phase1Site.boot("standings","bundesliga")`,
    "nhl-standings-v2.html": `Phase1Site.boot("standings","nhl")`,
    "tennis-rankings-v2.html": `Phase1Site.boot("tennis-rankings")`,
  };
  for (const key of footballLeagues) {
    const file = `${key}-v2.html`;
    pages.push([file, "", (sandbox, dom) => sandbox.Phase1Site.renderLeague(data, dom.app, key)]);
    boot[file] = `Phase1Site.boot("league",${JSON.stringify(key)})`;
  }
  for (const scope of ["all", "basketball", "football", "hockey", "tennis", "nba", ...footballLeagues, "nhl"]) {
    const file = scope === "all" ? "live-scores.html" : `${scope}-live-scores.html`;
    pages.push([file, "", (sandbox, dom) => sandbox.Phase1Site.renderLiveScores(data, dom.app, scope), scope]);
    boot[file] = `Phase1Site.boot("live",${JSON.stringify(scope)})`;
  }
  for (const [file, search, runner, scope] of pages) {
    const live = Boolean(scope);
    if (liveOnly && !live) continue;
    let liveState;
    const scripts = ["assets/v2-common.js", ...((live || boot[file].includes('boot("league"')) ? ["assets/v2-live-engine.js"] : []), "assets/phase1-site.js"];
    const rendered = renderSport(scripts, search, (sandbox, dom) => {
      runner(sandbox, dom);
      if (live) liveState = sandbox.Phase1Site.livePageSnapshot(data, scope);
    });
    const json = live ? JSON.stringify(liveState).replace(/</g, "\\u003c") : "";
    writePage(file, {
      ...rendered,
      css: ["assets/phase1-site.css"],
      scripts,
      appAttributes: live ? ' data-live-page=""' : "",
      pageData: live ? `\n  <script type="application/json" id="live-page-data">${json}</script>` : "",
      extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>${boot[file]});</script>`,
    });
  }
}

function basketball() {
  const hub = readJson("data/basketball-v2/hub.json");
  const preview = readJson("data/basketball-v2-preview.json");
  const hubPage = renderSport(
    ["assets/v2-common.js", "assets/basketball-v2.js"],
    "",
    (sandbox, dom) => sandbox.BasketballV2.renderHub(hub, dom.app),
  );
  writePage("basketball-v2-hub.html", {
    ...hubPage,
    css: ["assets/basketball-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/basketball-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>{fetch("data/basketball-v2/hub.json",{cache:"no-store"}).then(r=>{if(!r.ok) throw new Error("load"); return r.json();}).then(data=>BasketballV2.renderHub(data,document.getElementById("app"))).catch(()=>{document.getElementById("app").innerHTML="<p>資料載入失敗</p>";});});</script>`,
  });
  const gamePage = renderSport(
    ["assets/v2-common.js", "assets/basketball-v2.js"],
    "",
    (sandbox, dom) => sandbox.BasketballV2.renderGame(preview, dom.app),
  );
  writePage("basketball-v2-preview.html", {
    ...gamePage,
    css: ["assets/basketball-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/basketball-v2.js"],
    extraHead: `<script>
document.addEventListener("DOMContentLoaded",()=>{
  const params = new URLSearchParams(location.search);
  const league = params.get("league");
  const game = params.get("game");
  const dataUrl = (league && game) ? \`data/basketball-v2/games/\${league}-\${game}.json\` : "data/basketball-v2-preview.json";
  fetch("data/basketball-v2-preview.json",{cache:"no-store"}).then(r => { if (!r.ok) throw new Error("load"); return r.json(); })
    .then(featured => {
      if (!league || !game || (String(featured.game.leagueId) === String(league) && String(featured.game.id) === String(game))) {
        BasketballV2.renderGame(featured, document.getElementById("app"));
        return featured;
      }
      return fetch(dataUrl,{cache:"no-store"}).then(r => { if (!r.ok) throw new Error("load"); return r.json(); })
        .then(data => BasketballV2.renderGame(data, document.getElementById("app")));
    })
    .catch(() => {
      document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
    });
});
</script>`,
  });
}

function football() {
  const hub = readJson("data/football-v2/hub.json");
  const preview = readJson("data/football-v2-preview.json");
  const hubPage = renderSport(
    ["assets/v2-common.js", "assets/football-v2.js"],
    "",
    (sandbox, dom) => sandbox.FootballV2.renderHub(hub, dom.app),
  );
  writePage("football-v2-hub.html", {
    ...hubPage,
    css: ["assets/football-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/football-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>FootballV2.bootHub());</script>`,
  });
  const gamePage = renderSport(
    ["assets/v2-common.js", "assets/football-v2.js"],
    "",
    (sandbox, dom) => sandbox.FootballV2.render(preview, { range: "split" }),
  );
  writePage("football-v2-preview.html", {
    ...gamePage,
    css: ["assets/football-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/football-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>FootballV2.bootPreview());</script>`,
  });
}

function hockey() {
  const hub = readJson("data/hockey-v2/hub.json");
  const preview = readJson("data/hockey-v2-preview.json");
  const hubPage = renderSport(
    ["assets/v2-common.js", "assets/hockey-v2.js"],
    "",
    (sandbox, dom) => sandbox.HockeyV2.renderHub(hub, dom.app),
  );
  writePage("hockey-v2-hub.html", {
    ...hubPage,
    css: ["assets/hockey-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/hockey-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>HockeyV2.bootHub());</script>`,
  });
  const gamePage = renderSport(
    ["assets/v2-common.js", "assets/hockey-markets.js", "assets/hockey-v2.js"],
    "",
    (sandbox, dom) => sandbox.HockeyV2.render(preview),
  );
  writePage("hockey-v2-preview.html", {
    ...gamePage,
    css: ["assets/hockey-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/hockey-markets.js", "assets/hockey-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>HockeyV2.bootPreview());</script>`,
  });
}

function tennis() {
  const hub = readJson("data/tennis-v2/hub.json");
  const preview = readJson("data/tennis-v2-preview.json");
  const hubPage = renderSport(
    ["assets/v2-common.js", "assets/tennis-v2.js"],
    "",
    (sandbox, dom) => sandbox.TennisV2.renderHub(hub, dom.app),
  );
  writePage("tennis-v2-hub.html", {
    ...hubPage,
    css: ["assets/tennis-v2-hub.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/tennis-v2.js"],
    extraHead: `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%233d4a2a'/%3E%3Cpath d='M8 16c4-8 12-8 16 0-4 8-12 8-16 0z' fill='%23f3efe6'/%3E%3C/svg%3E"><script>document.addEventListener("DOMContentLoaded",()=>TennisV2.bootHub());</script>`,
  });
  const gamePage = renderSport(
    ["assets/v2-common.js", "assets/tennis-v2.js"],
    "",
    (sandbox, dom) => sandbox.TennisV2.render(preview, { range: preview.jia.defaultSampleKey, missingGame: false }),
  );
  writePage("tennis-v2-preview.html", {
    ...gamePage,
    css: ["assets/tennis-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/v2-live-engine.js", "assets/tennis-v2.js"],
    extraHead: `<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='14' fill='%233d4a2a'/%3E%3Cpath d='M8 16c4-8 12-8 16 0-4 8-12 8-16 0z' fill='%23f3efe6'/%3E%3C/svg%3E"><script>document.addEventListener("DOMContentLoaded",()=>TennisV2.bootPreview());</script>`,
  });
}

function nfl() {
  const hub = readJson("data/nfl-v2/hub.json");
  const preview = readJson("data/nfl-v2-preview.json");
  const hubPage = renderSport(
    ["assets/v2-common.js", "assets/nfl-v2.js"],
    "",
    (sandbox, dom) => sandbox.NflV2.renderHub(hub, dom.app),
  );
  writePage("nfl-v2.html", {
    ...hubPage,
    css: ["assets/nfl-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/nfl-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>NflV2.bootHub());</script>`,
  });
  const gamePage = renderSport(
    ["assets/v2-common.js", "assets/nfl-v2.js"],
    "",
    (sandbox, dom) => sandbox.NflV2.renderSingle(preview, dom.app),
  );
  writePage("nfl-v2-preview.html", {
    ...gamePage,
    css: ["assets/nfl-v2.css", "assets/v2-match.css"],
    scripts: ["assets/v2-common.js", "assets/nfl-v2.js"],
    extraHead: `<script>document.addEventListener("DOMContentLoaded",()=>NflV2.bootSingle());</script>`,
  });
}

const liveOnly = process.argv.includes("--live-only");
if (!liveOnly) {
  const { syncV2Lottery } = await import("./v2-lottery.mjs");
  const updated = await syncV2Lottery(join(ROOT, "data"));
  console.log("新版單場頁運彩盤已更新", updated.length, "個檔案");
  basketball();
  football();
  hockey();
  tennis();
  nfl();
}
sitePages(liveOnly);
