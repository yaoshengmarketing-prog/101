(function (global) {
  const C = global.V2Common;
  const MISSING = "暫無此項資料（來源未提供）";
  const NO_GAME = "今日無賽事";
  const THEME_KEY = "yc101-theme";
  const LIVE_PAGES = {
    all: "live-scores.html",
    basketball: "basketball-live-scores.html",
    football: "football-live-scores.html",
    hockey: "hockey-live-scores.html",
    tennis: "tennis-live-scores.html",
    nba: "nba-live-scores.html",
    epl: "epl-live-scores.html",
    nhl: "nhl-live-scores.html",
  };

  function currentTheme() {
    try {
      return localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
    } catch (err) {
      return "light";
    }
  }

  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    if (document.documentElement) document.documentElement.setAttribute("data-theme", next);
    const meta = document.querySelector && document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", next);
    const btn = document.querySelector && document.querySelector("[data-theme-toggle]");
    if (btn) btn.textContent = next === "dark" ? "淺色模式" : "深色模式";
  }

  function bindTheme() {
    if (C && C.bindTheme) {
      C.bindTheme();
      return;
    }
    applyTheme(currentTheme());
  }

  function nav(current) {
    return C.siteNav(current);
  }

  function padDate(value) {
    const text = String(value || "").replace(/-/g, "/");
    const parts = text.split("/");
    if (parts.length !== 3) return text;
    return `${parts[0].padStart(4, "0")}/${parts[1].padStart(2, "0")}/${parts[2].padStart(2, "0")}`;
  }

  function mdClock(game) {
    const date = padDate(game.taiwanDate);
    const parts = date.split("/");
    const md = parts.length === 3 ? `${Number(parts[1])}/${Number(parts[2])}` : date;
    let time = String(game.taiwanTime || "");
    if (time.includes(" ")) time = time.split(" ").pop();
    return `${md} ${time}`.trim();
  }

  function hasScore(row) {
    return row && row.awayScore != null && row.homeScore != null && row.awayScore !== "" && row.homeScore !== "";
  }

  function isLive(status) {
    return ["進行中", "live", "in"].includes(String(status || ""));
  }

  function isFinal(status) {
    return ["已結束", "已完賽", "完賽", "final"].includes(String(status || ""));
  }

  function liveState(game) {
    if (isLive(game.status)) return "進行中";
    if (isFinal(game.status)) return "已完賽";
    return "未開賽";
  }

  function scoreLine(row, withFinish) {
    const awayWin = Number(row.awayScore) > Number(row.homeScore);
    const homeWin = Number(row.homeScore) > Number(row.awayScore);
    const away = awayWin ? `<b>${row.away}</b>` : row.away;
    const home = homeWin ? `<b>${row.home}</b>` : row.home;
    const mark = row.winner ? `（${row.winner}勝）` : "（和局）";
    const finish = withFinish !== false && row.finish ? `　${row.finish}` : "";
    return `${away} ${row.awayScore} 比 ${row.homeScore} ${home}<span class="winner">${mark}</span>${finish}`;
  }

  function namedSides(game) {
    if (game.sport === "tennis") {
      return {
        away: game.jia || game.away,
        home: game.yi || game.home,
        scheduled: `${game.jia || game.away}（甲）對 ${game.yi || game.home}（乙）`,
      };
    }
    return {
      away: game.away,
      home: game.home,
      scheduled: `${game.away}（客）對 ${game.home}（主）`,
    };
  }

  function gameLink(game) {
    const sides = namedSides(game);
    const scored = hasScore(game) && (isFinal(game.status) || isLive(game.status));
    const line = scored
      ? (isLive(game.status)
        ? `${sides.away} ${game.awayScore} 比 ${game.homeScore} ${sides.home}`
        : scoreLine({ ...game, away: sides.away, home: sides.home }))
      : sides.scheduled;
    return `<a class="game-link" href="${game.href}">
      <span class="when">${game.taiwanDate}　${game.taiwanTime}　${game.status || ""}　${game.league || ""}</span>
      <strong>${line}</strong>
    </a>`;
  }

  function resultCard(row) {
    return `<article class="game-link">
      <span class="when">${row.taiwanDate}　${row.taiwanTime}</span>
      <strong>${scoreLine(row)}</strong>
    </article>`;
  }

  function fallbackCard(sportLabel, pack) {
    const results = pack.results || [];
    const standings = pack.standings || [];
    const upcoming = pack.upcoming || [];
    if (!results.length && !standings.length && !upcoming.length) {
      return `<div class="status-box">${NO_GAME}</div><p class="note">${MISSING}</p>`;
    }
    const tennis = sportLabel === "網球";
    const intro = tennis
      ? `${NO_GAME}。以下列出即將開打場次與世界排名（官方週榜）。`
      : `${NO_GAME}。以下為最近完賽與目前排名。`;
    return `<div class="status-box">${intro}</div>
      ${results.length ? `<h3>最近完賽</h3><div class="game-list">${results.slice(0, 6).map(resultCard).join("")}</div>` : ""}
      ${upcoming.length ? `<h3>即將開打</h3><div class="game-list">${upcoming.slice(0, 6).map(g => gameLink({
        sport: "tennis", league: g.tour, taiwanDate: padDate(g.taiwanDate), taiwanTime: String(g.taiwanTime || "").split(" ").pop(),
        status: g.status, jia: g.jia, yi: g.yi, href: `tennis-v2-preview.html?game=${encodeURIComponent(g.game)}`
      })).join("")}</div>` : ""}
      ${standings.length ? `<h3>${tennis ? "世界排名（官方週榜）" : "目前排名"}</h3><div class="chips">${standings.slice(0, 8).map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.record ? `　${r.record}` : ""}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>` : ""}
      <p class="note"><a href="${pack.href}">查看${sportLabel}</a></p>`;
  }

  function liveQuickLink(href, label) {
    return `<p class="quick-links"><a href="${href}">${label}</a></p>`;
  }

  function liveScoreNav(currentPage) {
    const groups = [
      ["球種即時比分", [
        ["all", "全部即時比分"],
        ["basketball", "籃球即時比分"],
        ["football", "足球即時比分"],
        ["hockey", "冰球即時比分"],
        ["tennis", "網球即時比分"],
      ]],
      ["主力聯賽即時比分", [
        ["nba", "NBA 即時比分"],
        ["epl", "英超即時比分"],
        ["nhl", "NHL 即時比分"],
      ]],
    ];
    return groups.map(([label, links]) => `<nav class="live-score-nav" aria-label="${label}">
          <span class="nav-label">${label}</span>
          ${links.map(([key, name]) => {
            const href = LIVE_PAGES[key];
            return `<a href="${href}"${href === currentPage ? ' aria-current="page"' : ""}>${name}</a>`;
          }).join("\n          ")}
        </nav>`).join("\n        ");
  }

  function renderIndex(data, root) {
    const dates = data.dates || {};
    const games = data.todayGames || [];
    const sports = [
      ["basketball", "籃球"],
      ["football", "足球"],
      ["hockey", "冰球"],
      ["tennis", "網球"],
    ];
    root.innerHTML = `${nav("index-v2.html")}
      <header class="hero">
        <div class="kicker"><span>運彩101</span><span>台灣時間</span></div>
        <h1>${C.pageSeo("index-v2.html").h1}</h1>
        <p class="note">本頁整理今日公開賽程，並連到各場單場數據。沒有比賽的球種會改列最近完賽與排名，不補假數字。</p>
        ${liveQuickLink("live-scores.html", "查看今日即時比分")}
        ${liveScoreNav()}
      </header>
      <section class="block">
        <h2>今日賽事</h2>
        ${games.length ? `<div class="game-list">${games.map(gameLink).join("")}</div>` : `<div class="status-box">${NO_GAME}</div>`}
      </section>
      ${sports.map(([key, label]) => {
        const rows = games.filter(g => g.sport === key);
        if (rows.length) return "";
        return `<section class="block"><h2>${label}</h2>${fallbackCard(label, (data.sportFallbacks || {})[key] || {})}</section>`;
      }).join("")}`;
    C.setHead({
      title: C.pageSeo("index-v2.html").title,
      description: C.pageSeo("index-v2.html").description,
      canonical: C.absUrl("index-v2.html"),
    });
    bindTheme();
  }

  function analysisCard(row) {
    const awayTag = row.awayLabel || "客";
    const homeTag = row.homeLabel || "主";
    return `<a class="analysis-card" href="${row.href}">
      <span class="badge">${row.league}</span>
      <span class="when">${row.taiwanDate}　${row.taiwanTime}　台灣時間</span>
      <strong>${row.away}（${awayTag}）對 ${row.home}（${homeTag}）</strong>
      <div class="pair">
        <div class="side away">${row.away}（${awayTag}）<br>${row.awayAvg}<br>${row.awaySeason}<br>近況 ${row.awayForm}<br>過／倒：${row.awayAts}<br>大小：${row.awayOu}</div>
        <div class="side home">${row.home}（${homeTag}）<br>${row.homeAvg}<br>${row.homeSeason}<br>近況 ${row.homeForm}<br>過／倒：${row.homeAts}<br>大小：${row.homeOu}</div>
      </div>
      <p class="note">${row.injuryLabel || "傷兵／先發"}：${row.injury}</p>
      <p class="note">國際盤：${row.odds}</p>
      <p class="note">${row.oddsNote}</p>
    </a>`;
  }

  function renderAnalysis(data, root, filter) {
    const rows = data.analysis || [];
    const sports = ["全部", "籃球", "足球", "冰球", "網球"];
    const selectedSport = (filter && filter.sport) || "全部";
    const selectedLeague = (filter && filter.league) || "全部";
    const sportRows = rows.filter(r => selectedSport === "全部" || r.sportLabel === selectedSport);
    const leagues = ["全部", ...new Set(sportRows.map(r => r.league).filter(Boolean))];
    const league = leagues.includes(selectedLeague) ? selectedLeague : "全部";
    const shown = sportRows.filter(r => league === "全部" || r.league === league);
    root.innerHTML = `${nav("analysis-v2.html")}
      <header class="hero">
        <div class="kicker"><span>運彩101</span><span>賽前真實數據對照</span></div>
        <h1>${C.pageSeo("analysis-v2.html").h1}</h1>
        <p class="note">同一畫面比較多場賽前公開數字。本頁只整理已核對資料，不做勝負預測，也不提供保證。</p>
        <div class="filters" role="group" aria-label="球種篩選">
          ${sports.map(name => `<button type="button" data-sport="${name}" aria-pressed="${name === selectedSport ? "true" : "false"}">${name}</button>`).join("")}
        </div>
        <div class="filters" role="group" aria-label="聯賽篩選">
          ${leagues.map(name => `<button type="button" data-league="${name}" aria-pressed="${name === league ? "true" : "false"}">${name}</button>`).join("")}
        </div>
      </header>
      <section class="block">
        <h2>多場賽前對照</h2>
        ${shown.length ? `<div class="card-list">${shown.map(analysisCard).join("")}</div>` : `<div class="status-box">目前沒有符合篩選的場次</div>`}
      </section>`;
    C.setHead({
      title: C.pageSeo("analysis-v2.html").title,
      description: C.pageSeo("analysis-v2.html").description,
      canonical: C.absUrl("analysis-v2.html"),
    });
    bindTheme();
    root.querySelectorAll("[data-sport]").forEach(btn => btn.addEventListener("click", () => {
      renderAnalysis(data, root, { sport: btn.getAttribute("data-sport"), league: "全部" });
    }));
    root.querySelectorAll("[data-league]").forEach(btn => btn.addEventListener("click", () => {
      renderAnalysis(data, root, { sport: selectedSport, league: btn.getAttribute("data-league") });
      const again = root.querySelector(`[data-league="${btn.getAttribute("data-league")}"]`);
      if (again) again.focus();
    }));
  }

  function leagueLiveHref(key) {
    return { nba: "nba-live-scores.html", epl: "epl-live-scores.html", nhl: "nhl-live-scores.html", atp: "tennis-live-scores.html", wta: "tennis-live-scores.html" }[key];
  }

  function renderLeague(data, root, key, day) {
    const league = (data.leagues || {})[key] || {};
    const selected = day || "today";
    const page = { nba: "nba-v2.html", epl: "epl-v2.html", nhl: "nhl-v2.html", atp: "atp-v2.html", wta: "wta-v2.html" }[key];
    const titles = {
      nba: "NBA 美國職籃",
      epl: "英超",
      nhl: "NHL 北美冰球",
      atp: "ATP 男子職網",
      wta: "WTA 女子職網",
    };
    let body = "";
    if (selected === "yesterday") {
      const rows = league.yesterday || [];
      body = rows.length ? `<div class="game-list">${rows.map(resultCard).join("")}</div>` : `<div class="status-box">昨日無賽事</div>`;
    } else if (selected === "tomorrow") {
      const rows = league.tomorrow || [];
      body = rows.length ? `<div class="game-list">${rows.map(gameLink).join("")}</div>` : `<div class="status-box">明日無賽事</div>`;
    } else {
      const rows = league.today || [];
      if (rows.length) body = `<div class="game-list">${rows.map(gameLink).join("")}</div>`;
      else {
        const upcoming = league.upcoming || [];
        const tennis = league.sport === "tennis";
        const intro = tennis ? `${NO_GAME}。以下列出即將開打場次與世界排名（官方週榜）。` : `${NO_GAME}。以下為最近完賽與目前排名。`;
        body = `<div class="status-box">${intro}</div>
          ${(league.fallbackResults || []).length ? `<h3>最近完賽</h3><div class="game-list">${league.fallbackResults.slice(0, 8).map(resultCard).join("")}</div>` : ""}
          ${upcoming.length ? `<h3>即將開打</h3><div class="game-list">${upcoming.slice(0, 8).map(gameLink).join("")}</div>` : ""}
          ${(league.fallbackStandings || []).length ? `<h3>${tennis ? "世界排名（官方週榜）" : "目前排名"}</h3><div class="chips">${league.fallbackStandings.slice(0, 8).map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.record ? `　${r.record}` : ""}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>` : `<p class="note">${MISSING}</p>`}`;
      }
    }
    root.innerHTML = `${nav(page)}
      <header class="hero">
        <div class="kicker"><span>${titles[key]}</span><span>台灣時間</span></div>
        <h1>${C.pageSeo(page).h1}</h1>
        <p class="note">昨日賽果、今日賽程與明日賽程放在同一頁切換。沒有比賽時改列最近完賽與排名。</p>
        <p class="note"><a href="${league.standingsHref}">查看排名或積分榜</a></p>
        ${liveQuickLink(leagueLiveHref(key), `查看 ${titles[key]} 即時比分`)}
        <div class="switcher" role="tablist" aria-label="日期切換">
          <button type="button" role="tab" data-day="yesterday" aria-selected="${selected === "yesterday" ? "true" : "false"}">昨日賽果</button>
          <button type="button" role="tab" data-day="today" aria-selected="${selected === "today" ? "true" : "false"}">今日賽程</button>
          <button type="button" role="tab" data-day="tomorrow" aria-selected="${selected === "tomorrow" ? "true" : "false"}">明日賽程</button>
        </div>
      </header>
      <section class="block">${body}</section>`;
    C.setHead({
      title: C.pageSeo(page).title,
      description: C.pageSeo(page).description,
      canonical: C.absUrl(page),
    });
    bindTheme();
    root.querySelectorAll("[data-day]").forEach(btn => btn.addEventListener("click", () => {
      renderLeague(data, root, key, btn.getAttribute("data-day"));
    }));
  }

  function standingsTable(rows, view, showPoints) {
    const cells = (row) => {
      if (view === "home") return [row.homeRecord || MISSING, avgPair(row.homeAvgFor, row.homeAvgAgainst), row.atsHome || row.ats || MISSING];
      if (view === "away") return [row.awayRecord || MISSING, avgPair(row.awayAvgFor, row.awayAvgAgainst), row.atsAway || row.ats || MISSING];
      if (view === "ats") {
        const ats = row.ats && row.ats !== MISSING
          ? `${row.ats}${row.atsPercent != null ? `　${row.atsPercent}%` : ""}`
          : MISSING;
        const ou = row.ou && row.ou !== MISSING
          ? `${row.ou}${row.ouPercent != null ? `　${row.ouPercent}%` : ""}`
          : (row.ou || MISSING);
        return [ats, ou, avgPair(row.avgFor, row.avgAgainst)];
      }
      const base = [row.record || MISSING];
      if (showPoints) base.push(row.points != null ? `${row.points} 分` : MISSING);
      base.push(avgPair(row.avgFor, row.avgAgainst));
      return base;
    };
    const heads = view === "ats"
      ? ["國際盤過盤", "大小", "場均得失"]
      : view === "home"
        ? ["主場戰績", "主場場均得失", "主場過盤"]
        : view === "away"
          ? ["客場戰績", "客場場均得失", "客場過盤"]
          : showPoints
            ? ["總戰績", "積分", "場均得失"]
            : ["總戰績", "場均得失"];
    return `<div class="table-wrap" tabindex="0" role="region" aria-label="排名表">
      <table>
        <thead><tr><th>名次</th><th>球隊</th>${heads.map(h => `<th>${h}</th>`).join("")}</tr></thead>
        <tbody>
          ${rows.map(row => {
            const extra = cells(row);
            return `<tr>
              <td data-label="名次">${row.conference || ""}${row.rank ? `第 ${row.rank} 名` : ""}</td>
              <td data-label="球隊">${row.name}</td>
              ${heads.map((head, idx) => `<td data-label="${head}">${extra[idx] || ""}</td>`).join("")}
            </tr>`;
          }).join("")}
        </tbody>
      </table>
    </div>`;
  }

  function avgPair(scored, conceded) {
    if (scored == null || conceded == null) return MISSING;
    return `得 ${scored}、失 ${conceded}`;
  }

  function renderStandings(data, root, key, view) {
    const selected = view || "all";
    const pages = {
      nba: ["nba-standings-v2.html", "NBA 美國職籃戰績排名", data.standings && data.standings.nba],
      epl: ["epl-standings-v2.html", "英超積分榜", data.standings && data.standings.epl],
      bundesliga: ["bundesliga-standings-v2.html", "德甲積分榜", data.standings && data.standings.bundesliga],
      nhl: ["nhl-standings-v2.html", "NHL 北美冰球戰績排名", data.standings && data.standings.nhl],
    };
    const [page, title, rows] = pages[key];
    const list = rows || [];
    root.innerHTML = `${nav(page)}
      <header class="hero">
        <div class="kicker"><span>${title}</span><span>本季公開戰績</span></div>
        <h1>${C.pageSeo(page).h1}</h1>
        <p class="note">同一頁可切換總戰績、主場、客場與國際盤過盤率。來源未提供的項目會直接標明，不寫成 0。</p>
        <div class="switcher" role="tablist" aria-label="排名看法">
          <button type="button" data-view="all" aria-selected="${selected === "all" ? "true" : "false"}">總戰績</button>
          <button type="button" data-view="home" aria-selected="${selected === "home" ? "true" : "false"}">主場</button>
          <button type="button" data-view="away" aria-selected="${selected === "away" ? "true" : "false"}">客場</button>
          <button type="button" data-view="ats" aria-selected="${selected === "ats" ? "true" : "false"}">國際盤過盤率</button>
        </div>
      </header>
      <section class="block">
        ${list.length ? standingsTable(list, selected, key !== "nba") : `<p class="note">${MISSING}</p>`}
        ${selected === "ats" && list.length && list.every(r => r.ats === MISSING) ? `<p class="note">${MISSING}</p>` : ""}
      </section>`;
    C.setHead({
      title: C.pageSeo(page).title,
      description: C.pageSeo(page).description,
      canonical: C.absUrl(page),
    });
    bindTheme();
    root.querySelectorAll("[data-view]").forEach(btn => btn.addEventListener("click", () => {
      renderStandings(data, root, key, btn.getAttribute("data-view"));
    }));
  }

  function rankingPanel(data, tour, selected) {
    const ranks = ((data.tennisRankings || {})[tour]) || [];
    const rankDate = (((data.tennisRankings || {}).dates) || {})[tour] || "";
    const label = tour === "wta" ? "WTA 女子職網" : "ATP 男子職網";
    return `<section class="block" data-rank-panel="${tour}" ${tour === selected ? "" : "hidden"}>
        <h2>${label}　世界排名（官方週榜）</h2>
        ${rankDate ? `<p class="note">官方週榜日期 ${rankDate}</p>` : ""}
        ${ranks.length ? `<ol class="game-list">${ranks.map(r => `<li class="game-link"><strong>第 ${r.rank} 名　${r.name}</strong></li>`).join("")}</ol>` : `<p class="note">${MISSING}</p>`}
      </section>`;
  }

  function renderTennisRankings(data, root, tour) {
    const selected = tour || "atp";
    root.innerHTML = `${nav("tennis-rankings-v2.html")}
      <header class="hero">
        <div class="kicker"><span>網球</span><span>世界排名（官方週榜）</span></div>
        <h1>${C.pageSeo("tennis-rankings-v2.html").h1}</h1>
        <p class="note">本頁列出世界排名（官方週榜），不是即時排名。</p>
        <div class="switcher" role="tablist" aria-label="巡迴賽切換">
          <button type="button" data-tour="atp" aria-selected="${selected === "atp" ? "true" : "false"}">ATP 男子職網</button>
          <button type="button" data-tour="wta" aria-selected="${selected === "wta" ? "true" : "false"}">WTA 女子職網</button>
        </div>
      </header>
      ${rankingPanel(data, "atp", selected)}
      ${rankingPanel(data, "wta", selected)}`;
    C.setHead({
      title: C.pageSeo("tennis-rankings-v2.html").title,
      description: C.pageSeo("tennis-rankings-v2.html").description,
      canonical: C.absUrl("tennis-rankings-v2.html"),
    });
    bindTheme();
    root.querySelectorAll("[data-tour]").forEach(btn => btn.addEventListener("click", () => {
      const next = btn.getAttribute("data-tour");
      root.querySelectorAll("[data-tour]").forEach(item => item.setAttribute("aria-selected", item === btn ? "true" : "false"));
      root.querySelectorAll("[data-rank-panel]").forEach(panel => {
        panel.hidden = panel.getAttribute("data-rank-panel") !== next;
      });
    }));
  }

  function renderMethodology(root) {
    root.innerHTML = `${nav("methodology-v2.html")}
      <header class="hero">
        <div class="kicker"><span>運彩101</span><span>閱讀說明</span></div>
        <h1>${C.pageSeo("methodology-v2.html").h1}</h1>
        <p class="note">本站只整理可以核對的公開比賽數字，不做勝負預測，也不提供保證。</p>
      </header>
      <section class="block prose">
        <h2>我們整理什麼</h2>
        <p>頁面上的比分、戰績、得失分、排名與國際盤過盤紀錄，都來自本站每日更新的公開資料。沒有來源的項目會寫「暫無此項資料（來源未提供）」，不會寫成 0。</p>
        <h2>國際盤與台灣運彩</h2>
        <p>國際盤與台灣運彩結算口徑不同。國際盤過盤以「過／倒」表示，走盤另計。台灣運彩若尚未公布，頁面會直接寫待公布。</p>
        <h2>統計範圍</h2>
        <p>全季是本季已完成比賽。主場、客場只計算該隊在該場地的比賽。近十場是最近十場已完成比賽。足球比分以正規時間含補時為準；冰球過盤若有資料，會依該頁說明是否含延長賽與射門決勝。</p>
        <h2>沒有比賽與資料不足</h2>
        <p>當天沒有公開賽程時，頁面寫「今日無賽事」，並改列最近完賽與排名。讀取失敗時寫「暫無此項資料（資料載入失敗）」。這兩種情況不會混在同一句。</p>
        <h2>更新時間</h2>
        <p>預覽資料由每日自動排程更新。頁面會預先寫入可閱讀的靜態內容，之後再以同一份資料重繪。</p>
      </section>`;
    C.setHead({
      title: C.pageSeo("methodology-v2.html").title,
      description: C.pageSeo("methodology-v2.html").description,
      canonical: C.absUrl("methodology-v2.html"),
    });
    bindTheme();
  }

  function scopeGames(data, scope) {
    const today = data.dates && data.dates.today;
    const games = (data.todayGames || []).filter(g => g.taiwanDate === today || !today);
    if (scope === "basketball") return games.filter(g => g.sport === "basketball");
    if (scope === "football") return games.filter(g => g.sport === "football");
    if (scope === "hockey") return games.filter(g => g.sport === "hockey");
    if (scope === "tennis") return games.filter(g => g.sport === "tennis");
    if (scope === "nba") return games.filter(g => g.league === "NBA 美國職籃" || g.leagueId === "nba");
    if (scope === "epl") return games.filter(g => g.league === "英超" || g.leagueId === "eng.1");
    if (scope === "nhl") return games.filter(g => g.league === "NHL 北美冰球" || g.leagueId === "nhl");
    return games;
  }

  function upcomingFor(data, scope) {
    const leagues = data.leagues || {};
    if (scope === "nba") return leagues.nba && leagues.nba.tomorrow || [];
    if (scope === "epl") return leagues.epl && leagues.epl.tomorrow || [];
    if (scope === "nhl") return leagues.nhl && leagues.nhl.tomorrow || [];
    if (scope === "tennis" || scope === "atp" || scope === "wta") {
      const upcoming = ((data.sportFallbacks || {}).tennis || {}).upcoming || [];
      return upcoming.map(g => ({
        sport: "tennis",
        league: g.tour,
        taiwanDate: padDate(g.taiwanDate),
        taiwanTime: String(g.taiwanTime || "").split(" ").pop(),
        status: g.status || "即將開打",
        jia: g.jia,
        yi: g.yi,
        away: g.jia,
        home: g.yi,
        href: `tennis-v2-preview.html?game=${encodeURIComponent(g.game || g.id)}`,
      }));
    }
    const tomorrow = data.dates && data.dates.tomorrow;
    const pool = []
      .concat((leagues.nba && leagues.nba.tomorrow) || [])
      .concat((leagues.epl && leagues.epl.tomorrow) || [])
      .concat((leagues.nhl && leagues.nhl.tomorrow) || [])
      .concat((leagues.atp && (leagues.atp.tomorrow || leagues.atp.upcoming)) || [])
      .concat((leagues.wta && (leagues.wta.tomorrow || leagues.wta.upcoming)) || []);
    if (scope === "basketball") return pool.filter(g => g.sport === "basketball" || g.leagueId === "nba");
    if (scope === "football") return ((data.todayGames || []).concat(pool)).filter(g => g.sport === "football" && g.taiwanDate === tomorrow);
    if (scope === "hockey") return pool.filter(g => g.sport === "hockey" || g.leagueId === "nhl");
    return pool;
  }

  function recentFor(data, scope) {
    const fallbacks = data.sportFallbacks || {};
    const leagues = data.leagues || {};
    if (scope === "nba") return (leagues.nba && (leagues.nba.fallbackResults || leagues.nba.yesterday)) || fallbacks.basketball.results || [];
    if (scope === "epl") return (leagues.epl && (leagues.epl.fallbackResults || leagues.epl.yesterday)) || fallbacks.football.results || [];
    if (scope === "nhl") return (leagues.nhl && (leagues.nhl.fallbackResults || leagues.nhl.yesterday)) || fallbacks.hockey.results || [];
    if (scope === "basketball") return (fallbacks.basketball && fallbacks.basketball.results) || [];
    if (scope === "football") return (fallbacks.football && fallbacks.football.results) || [];
    if (scope === "hockey") return (fallbacks.hockey && fallbacks.hockey.results) || [];
    if (scope === "tennis") return [];
    return []
      .concat((fallbacks.basketball && fallbacks.basketball.results) || [])
      .concat((fallbacks.football && fallbacks.football.results) || [])
      .concat((fallbacks.hockey && fallbacks.hockey.results) || []);
  }

  function progressText(game) {
    const bits = [];
    const period = game.period;
    if (period !== "" && period != null) {
      const text = String(period);
      if (/^\d+$/.test(text)) {
        if (game.sport === "hockey") bits.push(`第 ${text} 局`);
        else if (game.sport === "basketball") bits.push(`第 ${text} 節`);
        else bits.push(text);
      } else {
        bits.push(text);
      }
    }
    if (game.clock) bits.push(String(game.clock));
    return bits.join(" ");
  }

  function leagueName(game) {
    return game.league || game.leagueName || game.tour || "";
  }

  function scoreCard(game) {
    const sides = namedSides(game);
    const state = liveState(game);
    const scored = hasScore(game) && (state === "進行中" || state === "已完賽");
    let line = sides.scheduled;
    if (scored && state === "進行中") line = `${sides.away} ${game.awayScore} 比 ${game.homeScore} ${sides.home}`;
    if (scored && state === "已完賽") line = scoreLine({ ...game, away: sides.away, home: sides.home }, false);
    const finish = state === "已完賽" && game.finish ? `　${game.finish}` : "";
    const progress = state === "進行中" && progressText(game) ? `　<span class="progress">${progressText(game)}</span>` : "";
    const cta = state === "進行中" ? "查看即時數據 →" : state === "已完賽" ? "查看賽後數據 →" : "查看兩隊數據 →";
    const league = leagueName(game);
    const when = state === "未開賽"
      ? `${mdClock(game)}${league ? `　${league}` : ""}`
      : (league || "");
    return `<a class="score-card" href="${game.href}">
      <span class="status-pill ${state === "進行中" ? "live" : state === "已完賽" ? "final" : ""}">${state}${finish}${progress}</span>
      ${when ? `<span class="when">${when}</span>` : ""}
      <strong class="score-line">${line}</strong>
      ${game.oddsLine ? `<span class="when">國際盤：${game.oddsLine}</span>` : ""}
      <span class="cta">${cta}</span>
    </a>`;
  }

  function sortLive(rows) {
    const rank = { "進行中": 0, "未開賽": 1, "已完賽": 2 };
    return [...rows].sort((a, b) => {
      const left = rank[liveState(a)] ?? 9;
      const right = rank[liveState(b)] ?? 9;
      if (left !== right) return left - right;
      return `${a.taiwanDate || ""} ${a.taiwanTime || ""}`.localeCompare(`${b.taiwanDate || ""} ${b.taiwanTime || ""}`);
    });
  }

  function liveListHtml(data, scope, filter) {
    const selected = filter || "全部";
    const todayRows = sortLive(scopeGames(data, scope));
    const shown = todayRows.filter(g => selected === "全部" || liveState(g) === selected);
    if (todayRows.length) {
      return shown.length
        ? `<div class="score-list" data-score-list>${shown.map(scoreCard).join("")}</div>`
        : `<div class="status-box" data-score-list>目前沒有符合篩選的場次</div>`;
    }
    const upcoming = upcomingFor(data, scope).slice(0, 8);
    const recent = recentFor(data, scope).slice(0, 8);
    if (selected === "進行中") {
      return `<div class="status-box" data-score-list>目前沒有進行中的賽事</div>`;
    }
    if (selected === "未開賽") {
      return `<div data-score-list>
        <div class="status-box">${NO_GAME}</div>
        ${upcoming.length ? `<h3>即將開打</h3><div class="score-list">${upcoming.map(scoreCard).join("")}</div>` : `<p class="note">目前沒有未開賽場次</p>`}
      </div>`;
    }
    if (selected === "已完賽") {
      return `<div data-score-list>
        <div class="status-box">${NO_GAME}</div>
        ${recent.length ? `<h3>最近完賽</h3><div class="game-list">${recent.map(resultCard).join("")}</div>` : `<p class="note">目前沒有完賽紀錄</p>`}
      </div>`;
    }
    return `<div data-score-list>
      <div class="status-box">${NO_GAME}</div>
      ${upcoming.length ? `<h3>即將開打</h3><div class="score-list">${upcoming.map(scoreCard).join("")}</div>` : ""}
      ${recent.length ? `<h3>最近完賽</h3><div class="game-list">${recent.map(resultCard).join("")}</div>` : `<p class="note">${MISSING}</p>`}
    </div>`;
  }

  function renderLiveScores(data, root, scope, filter) {
    const page = LIVE_PAGES[scope] || LIVE_PAGES.all;
    const selected = filter || "全部";
    const stamp = data.updatedAtTaiwan || "";
    root.innerHTML = `${nav(page)}
      <header class="hero">
        <div class="kicker"><span>運彩101</span><span>台灣時間</span></div>
        <h1>${C.pageSeo(page).h1}</h1>
        <p class="note">本頁列出公開賽程的進行中比分、完賽結果與未開賽場次。數字只取自本站已保存資料，不會假裝每秒更新。</p>
        <p class="note" data-updated-at>資料更新時間：${stamp || "來源未提供"} 台灣時間</p>
        ${liveScoreNav(page)}
        <div class="filters" role="group" aria-label="比賽狀態篩選">
          ${["全部", "進行中", "未開賽", "已完賽"].map(name => `<button type="button" data-status="${name}" aria-pressed="${name === selected ? "true" : "false"}">${name}</button>`).join("")}
        </div>
      </header>
      <section class="block">
        <h2>今日比分</h2>
        ${liveListHtml(data, scope, selected)}
      </section>`;
    C.setHead({
      title: C.pageSeo(page).title,
      description: C.pageSeo(page).description,
      canonical: C.absUrl(page),
    });
    bindTheme();
    root.querySelectorAll("[data-status]").forEach(btn => btn.addEventListener("click", () => {
      renderLiveScores(data, root, scope, btn.getAttribute("data-status"));
    }));
  }

  function loadSite(bust) {
    const url = bust ? `data/phase1-site.json?t=${Date.now()}` : "data/phase1-site.json";
    return fetch(url).then(r => {
      if (!r.ok) throw new Error("load");
      return r.json();
    });
  }

  function startLivePoll(scope, root, current) {
    let latest = current && current.updatedAt;
    let timer = null;
    const tick = () => {
      if (document.visibilityState && document.visibilityState !== "visible") return;
      loadSite(true).then(data => {
        if (!data || data.updatedAt === latest) return;
        latest = data.updatedAt;
        const pressed = root.querySelector('[data-status][aria-pressed="true"]');
        renderLiveScores(data, root, scope, pressed ? pressed.getAttribute("data-status") : "全部");
      }).catch(() => {});
    };
    const arm = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(tick, 60000);
    };
    if (document.addEventListener) {
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") {
          tick();
          arm();
        } else if (timer) {
          clearInterval(timer);
          timer = null;
        }
      });
    }
    arm();
  }

  function boot(kind, key) {
    const root = document.getElementById("app");
    bindTheme();
    if (kind === "methodology") {
      renderMethodology(root);
      return;
    }
    loadSite().then(data => {
      if (kind === "index") renderIndex(data, root);
      else if (kind === "analysis") renderAnalysis(data, root);
      else if (kind === "league") renderLeague(data, root, key);
      else if (kind === "standings") renderStandings(data, root, key);
      else if (kind === "tennis-rankings") renderTennisRankings(data, root);
      else if (kind === "live") {
        renderLiveScores(data, root, key || "all");
        startLivePoll(key || "all", root, data);
      }
    }).catch(() => {
      root.innerHTML = `${nav("")}<p>暫無此項資料（資料載入失敗）</p>`;
      bindTheme();
    });
  }

  global.Phase1Site = {
    nav, renderIndex, renderAnalysis, renderLeague, renderStandings, renderTennisRankings, renderMethodology, renderLiveScores, boot, applyTheme,
  };
})(typeof window !== "undefined" ? window : globalThis);
