(function (global) {
  const C = global.V2Common;
  const MISSING = "暫無此項資料（來源未提供）";
  const NO_GAME = "今日無賽事";

  function nav(current) {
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

  function padDate(value) {
    const text = String(value || "").replace(/-/g, "/");
    const parts = text.split("/");
    if (parts.length !== 3) return text;
    return `${parts[0].padStart(4, "0")}/${parts[1].padStart(2, "0")}/${parts[2].padStart(2, "0")}`;
  }

  function scoreLine(row) {
    const awayWin = Number(row.awayScore) > Number(row.homeScore);
    const homeWin = Number(row.homeScore) > Number(row.awayScore);
    const away = awayWin ? `<b>${row.away}</b>` : row.away;
    const home = homeWin ? `<b>${row.home}</b>` : row.home;
    const mark = row.winner ? `（${row.winner}勝）` : "（和局）";
    const finish = row.finish ? `　${row.finish}` : "";
    return `${away} ${row.awayScore} 比 ${row.homeScore} ${home}<span class="winner">${mark}</span>${finish}`;
  }

  function gameLink(game) {
    const tennis = game.sport === "tennis";
    const names = tennis
      ? `${game.jia || game.away}（甲）對 ${game.yi || game.home}（乙）`
      : `${game.away}（客）對 ${game.home}（主）`;
    return `<a class="game-link" href="${game.href}">
      <span class="when">${game.taiwanDate}　${game.kickoffKind ? C.kickoffLabel(game) : game.taiwanTime}　${game.status || ""}　${game.league || ""}</span>
      <strong>${names}</strong>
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
        sport: "tennis", league: g.tour, taiwanDate: padDate(g.taiwanDate), taiwanTime: String(g.taiwanTime || "").split(" ").pop(), kickoffKind: g.kickoffKind, sessionOrder: g.sessionOrder,
        status: g.status, jia: g.jia, yi: g.yi, href: `tennis-v2-preview.html?game=${encodeURIComponent(g.game)}`
      })).join("")}</div>` : ""}
      ${standings.length ? `<h3>${tennis ? "世界排名（官方週榜）" : "目前排名"}</h3><div class="chips">${standings.slice(0, 8).map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.record ? `　${r.record}` : ""}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>` : ""}
      <p class="note"><a href="${pack.href}">查看${sportLabel}</a></p>`;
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
  }

  function analysisCard(row) {
    const awayTag = row.awayLabel || "客";
    const homeTag = row.homeLabel || "主";
    return `<a class="analysis-card" href="${row.href}">
      <span class="badge">${row.league}</span>
      <span class="when">${row.taiwanDate}　${row.kickoffKind ? C.kickoffLabel(row) : row.taiwanTime}　台灣時間</span>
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
    root.querySelectorAll("[data-sport]").forEach(btn => btn.addEventListener("click", () => {
      renderAnalysis(data, root, { sport: btn.getAttribute("data-sport"), league: "全部" });
    }));
    root.querySelectorAll("[data-league]").forEach(btn => btn.addEventListener("click", () => {
      renderAnalysis(data, root, { sport: selectedSport, league: btn.getAttribute("data-league") });
      const again = root.querySelector(`[data-league="${btn.getAttribute("data-league")}"]`);
      if (again) again.focus();
    }));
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
  }

  function loadSite() {
    return fetch("data/phase1-site.json").then(r => {
      if (!r.ok) throw new Error("load");
      return r.json();
    });
  }

  function boot(kind, key) {
    const root = document.getElementById("app");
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
    }).catch(() => {
      root.innerHTML = `${nav("")}<p>暫無此項資料（資料載入失敗）</p>`;
    });
  }

  global.Phase1Site = {
    nav, renderIndex, renderAnalysis, renderLeague, renderStandings, renderTennisRankings, renderMethodology, boot,
  };
})(typeof window !== "undefined" ? window : globalThis);
