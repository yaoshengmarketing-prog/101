(function (global) {
  const SITE = "https://yaoshengmarketing-prog.github.io/101/preview/phase1/";
  const BRAND = "運彩101";
  const ODDS_NOTE = "國際盤與台灣運彩結算口徑不同";
  const LEAGUE_LABELS = {
    nba: "NBA 美國職籃",
    ncaam: "NCAA 美國大學籃球",
    cba: "CBA 中國職籃",
    euroleague: "歐洲籃球聯賽",
    easl: "東亞超級聯賽",
    nhl: "NHL 北美冰球",
    ncaa: "NCAA 美國大學冰球",
    atp: "ATP 男子職網",
    wta: "WTA 女子職網",
    "eng.1": "英超",
    "esp.1": "西甲",
    "ita.1": "義甲",
    "ger.1": "德甲",
    "fra.1": "法甲",
    "uefa.champions": "歐冠",
    "uefa.europa": "歐霸",
    "uefa.europa.conf": "歐協",
    "jpn.1": "日本職業聯賽",
    "aus.1": "澳洲職業聯賽",
  };
  const NAME_ALIASES = {
    "美國職籃": "NBA 美國職籃",
    "美國大學男籃": "NCAA 美國大學籃球",
    "美國大學籃球": "NCAA 美國大學籃球",
    "中職籃": "CBA 中國職籃",
    "中國職籃": "CBA 中國職籃",
    "北美職冰": "NHL 北美冰球",
    "NHL": "NHL 北美冰球",
  };

  function leagueLabel(idOrName) {
    if (!idOrName) return "";
    const raw = String(idOrName);
    return LEAGUE_LABELS[raw] || NAME_ALIASES[raw] || raw;
  }

  function parseTaiwanDate(value) {
    const text = String(value || "");
    const m = text.match(/(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
    if (!m) return null;
    return { year: m[1], month: String(Number(m[2])), day: String(Number(m[3])) };
  }

  function mdDate(value) {
    const parts = parseTaiwanDate(value);
    return parts ? `${parts.month}/${parts.day}` : "";
  }

  function isoDate(value) {
    const parts = parseTaiwanDate(value);
    if (!parts) return "";
    return `${parts.year}-${parts.month.padStart(2, "0")}-${parts.day.padStart(2, "0")}`;
  }

  function kickoffStamp(game) {
    const parts = parseTaiwanDate(game.taiwanDate);
    const date = parts
      ? `${parts.year}-${parts.month.padStart(2, "0")}-${parts.day.padStart(2, "0")}`
      : String(game.taiwanDate || "");
    let time = String(game.taiwanTime || "");
    if (time.includes(" ")) time = time.split(" ").pop();
    if (time.length === 4) time = `0${time}`;
    return `${date} ${time || "99:99"}`;
  }

  function sortByKickoff(games) {
    return [...(games || [])].sort((a, b) => kickoffStamp(a).localeCompare(kickoffStamp(b), "zh-Hant"));
  }

  function gameTitle(away, home, taiwanDate, league) {
    const md = mdDate(taiwanDate);
    const leagueText = leagueLabel(league);
    return `${away}對${home}｜${md} ${leagueText}賽前數據｜${BRAND}`;
  }

  function gameHeading(away, home, taiwanDate, league) {
    const md = mdDate(taiwanDate);
    const leagueText = leagueLabel(league);
    return `${away}對${home}｜${md} ${leagueText}賽前數據`;
  }

  function hubTitle(sportLabel) {
    return `${sportLabel}賽前數據｜${BRAND}`;
  }

  function absUrl(path) {
    return SITE + String(path || "").replace(/^\.\//, "");
  }

  function setHead({ title, description, canonical }) {
    if (title) document.title = title;
    if (description) {
      let meta = document.querySelector('meta[name="description"]');
      if (!meta) {
        meta = document.createElement("meta");
        meta.setAttribute("name", "description");
        document.head.appendChild(meta);
      }
      meta.setAttribute("content", description);
    }
    if (canonical) {
      let link = document.querySelector('link[rel="canonical"]');
      if (!link) {
        link = document.createElement("link");
        link.setAttribute("rel", "canonical");
        document.head.appendChild(link);
      }
      link.setAttribute("href", canonical);
    }
  }

  function missingText(value, fallback) {
    if (value === null || value === undefined || value === "" || value === "null" || value === "undefined") {
      return fallback || "來源未提供";
    }
    return String(value);
  }

  function scoreLineNamed(left, lg, rg, right) {
    const leftWin = Number(lg) > Number(rg);
    const rightWin = Number(rg) > Number(lg);
    const leftHtml = leftWin ? `<b>${left}</b>` : left;
    const rightHtml = rightWin ? `<b>${right}</b>` : right;
    const mark = leftWin ? `（${left}勝）` : rightWin ? `（${right}勝）` : "（和局）";
    return `${leftHtml}${lg} 比 ${rg}${rightHtml}<span class="winner">${mark}</span>`;
  }

  function bindHubTabs(root) {
    const tabs = [...root.querySelectorAll("[role=tab]")];
    const panels = [...root.querySelectorAll(".hub-card")];
    function applyKey(key, tab) {
      tabs.forEach((item) => item.setAttribute("aria-selected", item === tab ? "true" : "false"));
      panels.forEach((panel) => {
        const id = panel.getAttribute("data-panel");
        if (!id) { panel.hidden = false; return; }
        panel.hidden = key === "all" ? id !== "all" : id !== key && id !== (tab && tab.textContent);
      });
    }
    function keyFromLocation() {
      const params = new URLSearchParams(location.search);
      return params.get("league") || params.get("tour") || "all";
    }
    tabs.forEach((tab) => {
      tab.addEventListener("click", (ev) => {
        ev.preventDefault();
        const href = tab.getAttribute("href") || "";
        const url = new URL(href, location.href);
        if (history && history.pushState) history.pushState({}, "", url.pathname.split("/").pop() + url.search);
        const key = url.searchParams.get("league") || url.searchParams.get("tour") || "all";
        applyKey(key, tab);
      });
    });
    if (typeof global.addEventListener === "function") global.addEventListener("popstate", () => {
      const key = keyFromLocation();
      const tab = tabs.find((item) => {
        const href = item.getAttribute("href") || "";
        const url = new URL(href, location.href);
        return (url.searchParams.get("league") || url.searchParams.get("tour") || "all") === key;
      }) || tabs[0];
      applyKey(key, tab);
    });
  }

  function siteNav(current) {
    const item = (href, label) => `<a href="${href}"${current === href ? ' aria-current="page"' : ""}>${label}</a>`;
    return `<nav class="site-nav" aria-label="全站導覽">
      <div class="nav-tier"><span class="nav-label">全站入口</span>
        ${item("index-v2.html", "首頁")}
        ${item("analysis-v2.html", "運彩分析")}
        ${item("methodology-v2.html", "資料來源與統計方法")}
      </div>
      <div class="nav-tier"><span class="nav-label">球種總覽</span>
        ${item("basketball-v2-hub.html", "籃球總覽")}
        ${item("football-v2-hub.html", "足球總覽")}
        ${item("tennis-v2-hub.html", "網球總覽")}
        ${item("nhl-v2.html", "NHL 北美冰球")}
      </div>
      <div class="nav-tier"><span class="nav-label">主力聯賽</span>
        ${item("nba-v2.html", "NBA 美國職籃")}
        ${item("epl-v2.html", "英超")}
        ${item("nhl-v2.html", "NHL 北美冰球")}
        ${item("atp-v2.html", "ATP 男子職網")}
        ${item("wta-v2.html", "WTA 女子職網")}
        ${item("bundesliga-standings-v2.html", "德甲積分榜")}
        ${item("tennis-rankings-v2.html", "ATP／WTA 世界排名")}
      </div>
    </nav>`;
  }

  global.V2Common = {
    bindHubTabs, siteNav,
    SITE, BRAND, ODDS_NOTE, LEAGUE_LABELS,
    leagueLabel, mdDate, isoDate, kickoffStamp, sortByKickoff,
    gameTitle, gameHeading, hubTitle, absUrl, setHead, missingText, scoreLineNamed,
  };
})(typeof window !== "undefined" ? window : globalThis);
