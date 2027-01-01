(function (global) {
  const C = global.V2Common;
  const MISSING = "暫無此項資料（來源未提供）";
  const NO_GAME = "今日無賽事";
  const THEME_KEY = "yc101-theme";
  const FOOTBALL_LEAGUE_PAGES = C.FOOTBALL_LEAGUE_PAGES;
  const LIVE_PAGES = {
    all: "live-scores.html",
    basketball: "basketball-live-scores.html",
    football: "football-live-scores.html",
    hockey: "hockey-live-scores.html",
    tennis: "tennis-live-scores.html",
    nba: "nba-live-scores.html",
    ...Object.fromEntries(Object.keys(FOOTBALL_LEAGUE_PAGES).map(key => [key, `${key}-live-scores.html`])),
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
        ...Object.entries(FOOTBALL_LEAGUE_PAGES).map(([key, id]) => [key, `${C.leagueLabel(id)}即時比分`]),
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


  // 2027-01-01 定案：預設先呈現還沒開打的比賽（今天未開賽 → 明天 → 後天），已結束退到下方。
  const dashDate = value => String(value || "").replace(/\//g, "-");
  function upcomingWindow(data) {
    const dates = data.dates || {};
    const today = dashDate(dates.today);
    const plus = days => today ? new Date(Date.parse(today + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10) : "";
    return [
      [today, "今天"],
      [dashDate(dates.tomorrow) || plus(1), "明天"],
      [dashDate(dates.dayAfter) || plus(2), "後天"],
    ];
  }
  function dayHeading(date, tag) {
    const [, m, d] = dashDate(date).split("-");
    return m && d ? m + "/" + d + "（" + tag + "）" : tag;
  }
  function upcomingRows(data) {
    if (Array.isArray(data.upcoming) && data.upcoming.length) return data.upcoming;
    const window = upcomingWindow(data).map(([date]) => date);
    const pool = [...(data.todayGames || []), ...(data.analysis || [])];
    const seen = new Set();
    return pool.filter(g => {
      const key = g.href || (g.taiwanDate + g.away + g.home);
      if (seen.has(key) || !window.includes(dashDate(g.taiwanDate)) || isFinal(g.status)) return false;
      seen.add(key);
      return true;
    });
  }
  function upcomingSections(data, rows, link) {
    return upcomingWindow(data).map(([date, tag]) => {
      const items = rows.filter(g => dashDate(g.taiwanDate) === date && (tag !== "今天" || !isFinal(g.status) && !isLive(g.status)));
      if (!items.length) return "";
      const title = tag === "今天" ? "今天未開賽 " : "即將開打 ";
      return '<section class="block" data-upcoming-day="' + date + '"><h2>' + title + dayHeading(date, tag) + '<small>　' + items.length + ' 場</small></h2><div class="game-list">' + items.map(link).join("") + "</div></section>";
    }).join("");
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
        <p class="note">本頁先列出還沒開打的比賽（今天未開賽、明天、後天），點進去可看完整賽前數據。今天已結束的比賽收在下方。不補假數字。</p>
        ${liveQuickLink("live-scores.html", "查看今日即時比分")}
        ${liveScoreNav()}
      </header>
      ${upcomingSections(data, upcomingRows(data), gameLink) || `<section class="block"><div class="status-box">今天到後天目前沒有未開賽的比賽</div></section>`}
      ${games.some(g => isLive(g.status)) ? `<section class="block"><h2>進行中</h2><div class="game-list">${games.filter(g => isLive(g.status)).map(gameLink).join("")}</div></section>` : ""}
      ${games.some(g => isFinal(g.status)) ? `<details class="block finished-block"><summary><h2>今天已結束　${games.filter(g => isFinal(g.status)).length} 場</h2></summary><div class="game-list">${games.filter(g => isFinal(g.status)).map(gameLink).join("")}</div></details>` : ""}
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

  function analysisStats(row, side, tag) {
    const average = (text, fallback) => {
      const match = /^(.*?)場均得 ([−-]?\d+(?:\.\d+)?)、失 ([−-]?\d+(?:\.\d+)?)$/.exec(text);
      return match ? [[`${match[1]}場均得`, match[2]], [`${match[1]}場均失`, match[3]]] : [[fallback, text]];
    };
    const ou = row[side + "Ou"];
    const ouMatch = /^(\d+) 開大 (\d+) 開小$/.exec(ou) || /^近十場開大 (\d+)、開小 (\d+)$/.exec(ou);
    const span = ou?.startsWith("近十場") ? "近十場" : "";
    const season = row[side + "Season"];
    const record = /^(\d+ 勝 \d+ 敗)，共 (\d+) 場$/.exec(season);
    return `<div class="side ${side}"><strong>${row[side]}（${tag}）</strong>${C.statGrid([
      ...average(row[side + "Avg"], "同場地場均"),
      ...(record ? [["全季戰績", record[1]], ["全季場次", record[2]]] : average(season, "全季")),
      ["近況戰績", row[side + "Form"]],
      ...C.marketCounts(row[side + "Ats"], { 過: "讓分過", 倒: "讓分倒", 走: "讓分走" }, "讓分"),
      ...(ouMatch ? [[span + "開大", ouMatch[1]], [span + "開小", ouMatch[2]]] : [["大小", ou]])
    ])}</div>`;
  }

  function givingSpreadText(text, away, home) {
    const raw = String(text ?? "");
    const received = raw.match(/主隊受讓\s*([0-9.]+)\s*球/);
    if (received) return raw.replace(received[0], `${away} -${received[1]}`);
    const gave = raw.match(/主隊讓\s*([0-9.]+)\s*球/);
    if (gave) return raw.replace(gave[0], `${home} -${gave[1]}`);
    const basket = raw.match(/主隊讓分\s*(-?[0-9.]+)/);
    if (basket) {
      const spread = Number(basket[1]);
      if (spread === 0) return raw.replace(basket[0], "平手");
      const giver = spread < 0 ? home : away;
      return raw.replace(basket[0], `${giver} -${Math.abs(spread)}`);
    }
    return raw;
  }

  function analysisCard(row) {
    const awayTag = row.awayLabel || "客";
    const homeTag = row.homeLabel || "主";
    return `<a class="analysis-card" href="${row.href}">
      <span class="badge">${row.league}</span>
      <span class="when">${row.taiwanDate}　${row.taiwanTime}　台灣時間</span>
      <strong>${row.away}（${awayTag}）對 ${row.home}（${homeTag}）</strong>
      <div class="pair">
        ${analysisStats(row, "away", awayTag)}
        ${analysisStats(row, "home", homeTag)}
      </div>
      <p class="note">${row.injuryLabel || "傷兵／先發"}：${row.injury}</p>
      ${C.oddsStats(givingSpreadText(row.odds, row.away, row.home))}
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
    const windowDates = upcomingWindow(data).map(([date]) => date);
    const finalHrefs = new Set((data.todayGames || []).filter(g => isFinal(g.status) || isLive(g.status)).map(g => g.href));
    const inWindow = r => windowDates.includes(dashDate(r.taiwanDate));
    const filtered = sportRows.filter(r => league === "全部" || r.league === league);
    const shown = filtered.filter(r => inWindow(r) && !finalHrefs.has(r.href))
      .sort((a, b) => (dashDate(a.taiwanDate) + " " + (a.taiwanTime || "")).localeCompare(dashDate(b.taiwanDate) + " " + (b.taiwanTime || "")));
    const finishedShown = filtered.filter(r => !shown.includes(r));
    root.innerHTML = `${nav("analysis-v2.html")}
      <header class="hero">
        <div class="kicker"><span>運彩101</span><span>賽前真實數據對照</span></div>
        <h1>${C.pageSeo("analysis-v2.html").h1}</h1>
        <p class="note">同一畫面比較多場賽前公開數字。本頁只整理已核對資料，不做勝負預測，也不提供保證。</p>
      </header>
      <section class="block">
        <h2>即將開打：今天未開賽、明天與後天</h2>
        ${upcomingWindow(data).map(([date, tag]) => {
          const items = shown.filter(r => dashDate(r.taiwanDate) === date);
          return items.length ? `<h3 class="day-heading" data-upcoming-day="${date}">${tag === "今天" ? "今天未開賽" : "即將開打"} ${dayHeading(date, tag)}　${items.length} 場</h3><div class="card-list">${items.map(analysisCard).join("")}</div>` : "";
        }).join("") || `<div class="status-box">目前沒有符合篩選的未開賽場次</div>`}
      </section>
      <div class="filters" role="group" aria-label="球種篩選">
        ${sports.map(name => `<button type="button" data-sport="${name}" aria-pressed="${name === selectedSport ? "true" : "false"}">${name}</button>`).join("")}
      </div>
      <div class="filters" role="group" aria-label="聯賽篩選">
        ${leagues.map(name => `<button type="button" data-league="${name}" aria-pressed="${name === league ? "true" : "false"}">${name}</button>`).join("")}
      </div>
      ${finishedShown.length ? `<details class="block finished-block"><summary><h2>已結束與其他日期的場次　${finishedShown.length} 場</h2></summary><div class="card-list">${finishedShown.map(analysisCard).join("")}</div></details>` : ""}`;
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
    return key === "atp" || key === "wta" ? LIVE_PAGES.tennis : LIVE_PAGES[key];
  }

  function renderLeague(data, root, key, day, scores) {
    const league = (data.leagues || {})[key] || {};
    const selected = day || "upcoming";
    const page = `${key}-v2.html`;
    const name = C.leagueLabel(FOOTBALL_LEAGUE_PAGES[key]) || {
      nba: "NBA 美國職籃",
      nhl: "NHL 北美冰球",
      atp: "ATP 男子職網",
      wta: "WTA 女子職網",
    }[key];
    const scoreLink = row => C.liveGameLink(C.liveGame(row, league.sport, data.updatedAt), row.href, row.league);
    let body = "";
    if (selected === "upcoming") {
      const windowDates = upcomingWindow(data);
      const rows = [...(league.today || []), ...(league.tomorrow || []), ...(league.dayAfter || []), ...(league.upcoming || [])];
      const seen = new Set();
      const open = rows.filter(row => {
        const key = row.href || row.id || (row.taiwanDate + row.away + row.home);
        if (seen.has(key) || isFinal(row.status) || isLive(row.status)) return false;
        seen.add(key);
        return windowDates.some(([date]) => dashDate(row.taiwanDate) === date);
      });
      const liveRows = (league.today || []).filter(row => isLive(row.status));
      const doneRows = (league.today || []).filter(row => isFinal(row.status));
      const parts = windowDates.map(([date, tag]) => {
        const items = open.filter(row => dashDate(row.taiwanDate) === date);
        return items.length ? `<h3 class="day-heading" data-upcoming-day="${date}">${tag === "今天" ? "今天未開賽" : "即將開打"} ${dayHeading(date, tag)}　${items.length} 場</h3><div class="game-list">${items.map(scoreLink).join("")}</div>` : "";
      }).filter(Boolean);
      if (liveRows.length) parts.push(`<h3>進行中</h3><div class="game-list">${liveRows.map(scoreLink).join("")}</div>`);
      if (!parts.length) {
        const nextRows = (league.upcoming || []).filter(row => !isFinal(row.status));
        parts.push(`<div class="status-box">今天到後天沒有未開賽的比賽</div>`);
        if (nextRows.length) parts.push(`<h3>之後即將開打</h3><div class="game-list">${nextRows.slice(0, 8).map(scoreLink).join("")}</div>`);
        const recent = league.fallbackResults || [];
        if (recent.length && !doneRows.length) parts.push(`<h3>最近完賽</h3><div class="game-list">${recent.slice(0, 6).map(resultCard).join("")}</div>`);
      }
      if (!(league.today || []).length) {
        parts.unshift(`<p class="note">今日無賽事</p>`);
        const recent = league.fallbackResults || [];
        const standings = league.fallbackStandings || [];
        if (recent.length) parts.push(`<details class="finished-block"><summary><h3>最近完賽</h3></summary><div class="game-list">${recent.slice(0, 8).map(resultCard).join("")}</div></details>`);
        if (standings.length) parts.push(`<h3>目前排名</h3><div class="chips">${standings.slice(0, 8).map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.record ? `　${r.record}` : ""}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>`);
      }
      if (doneRows.length) parts.push(`<details class="finished-block"><summary><h3>今天已結束　${doneRows.length} 場</h3></summary><div class="game-list">${doneRows.map(scoreLink).join("")}</div></details>`);
      body = parts.join("");
    } else if (selected === "dayAfter") {
      const rows = league.dayAfter || [];
      body = rows.length ? `<div class="game-list">${rows.map(scoreLink).join("")}</div>` : `<div class="status-box">後天無賽事</div>`;
    } else if (selected === "yesterday") {
      const rows = league.yesterday || [];
      body = rows.length ? `<div class="game-list">${rows.map(resultCard).join("")}</div>` : `<div class="status-box">昨日無賽事</div>`;
    } else if (selected === "tomorrow") {
      const rows = league.tomorrow || [];
      body = rows.length ? `<div class="game-list">${rows.map(scoreLink).join("")}</div>` : `<div class="status-box">明日無賽事</div>`;
    } else {
      const rows = league.today || [];
      if (rows.length) body = `<div class="game-list">${rows.map(scoreLink).join("")}</div>`;
      else {
        const results = league.fallbackResults || [];
        const upcoming = (league.upcoming && league.upcoming.length) ? league.upcoming : (league.tomorrow || []);
        const standings = league.fallbackStandings || [];
        const tennis = league.sport === "tennis";
        const intro = tennis ? `${NO_GAME}。以下列出即將開打場次與世界排名（官方週榜）。` : (upcoming.length ? `${NO_GAME}。以下列出即將開打的明日賽程、最近完賽與目前排名。` : `${NO_GAME}。以下為最近完賽與目前排名。`);
        body = [
          `<div class="status-box">${intro}</div>`,
          results.length && `<h3>最近完賽</h3><div class="game-list">${results.slice(0, 8).map(resultCard).join("")}</div>`,
          upcoming.length && `<h3>即將開打</h3><div class="game-list">${upcoming.slice(0, 8).map(scoreLink).join("")}</div>`,
          standings.length ? `<h3>${tennis ? "世界排名（官方週榜）" : "目前排名"}</h3><div class="chips">${standings.slice(0, 8).map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.record ? `　${r.record}` : ""}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>`
            : `<p class="note">${MISSING}</p>`,
        ].filter(Boolean).join("\n          ");
      }
    }
    root.innerHTML = `${nav(page)}
      <header class="hero">
        <div class="kicker"><span>${name}</span><span>台灣時間</span></div>
        <h1>${C.pageSeo(page).h1}</h1>
        <p class="note">預設先列還沒開打的比賽（今天未開賽、明天、後天）；昨日賽果、今日賽程、明日與後天賽程可在同一頁切換。</p>
        ${league.standingsHref ? `<p class="note"><a href="${league.standingsHref}">查看排名或積分榜</a></p>\n        ` : ""}${liveQuickLink(leagueLiveHref(key), `查看 ${name} 即時比分`)}
        <div class="switcher" role="tablist" aria-label="日期切換">
          <button type="button" role="tab" data-day="upcoming" aria-selected="${selected === "upcoming" ? "true" : "false"}">即將開打</button>
          <button type="button" role="tab" data-day="yesterday" aria-selected="${selected === "yesterday" ? "true" : "false"}">昨日賽果</button>
          <button type="button" role="tab" data-day="today" aria-selected="${selected === "today" ? "true" : "false"}">今日賽程</button>
          <button type="button" role="tab" data-day="tomorrow" aria-selected="${selected === "tomorrow" ? "true" : "false"}">明日賽程</button>
          <button type="button" role="tab" data-day="dayAfter" aria-selected="${selected === "dayAfter" ? "true" : "false"}">後天賽程</button>
        </div>
      </header>
      <section class="block">${body}</section>`;
    C.setHead({
      title: C.pageSeo(page).title,
      description: C.pageSeo(page).description,
      canonical: C.absUrl(page),
    });
    bindTheme();
    if (scores) C.paintGameLinks(root, scores);
    root.querySelectorAll("[data-day]").forEach(btn => btn.addEventListener("click", () => {
      renderLeague(data, root, key, btn.getAttribute("data-day"), scores);
    }));
  }

  function standingsTable(rows, view, showPoints) {
    const cells = (row) => {
      if (view === "home") return [row.homeRecord || MISSING, avgPair(row.homeAvgFor, row.homeAvgAgainst), row.atsHome || row.ats || MISSING];
      if (view === "away") return [row.awayRecord || MISSING, avgPair(row.awayAvgFor, row.awayAvgAgainst), row.atsAway || row.ats || MISSING];
      if (view === "ats") {
        const rate = (text, percent, labels, title) => text && text !== MISSING
          ? C.statGrid([...C.marketCounts(text, labels, title), ...(percent != null ? [["比例", `${percent}%`]] : [])])
          : MISSING;
        const ats = rate(row.ats, row.atsPercent, { 過: "過", 倒: "倒", 走: "走" }, "過盤");
        const ou = rate(row.ou, row.ouPercent, { 大: "開大", 小: "開小", 走: "走" }, "大小");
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
    return C.statGrid([["得", scored], ["失", conceded]]);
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

  function footballLeagueGames(games, leagueId) {
    return games.filter(game => game.sport === "football" &&
      (game.leagueId ? game.leagueId === leagueId : game.league === C.leagueLabel(leagueId)));
  }

  function scopeGames(data, scope) {
    const today = data.dates && data.dates.today;
    const games = (data.todayGames || []).filter(g => g.taiwanDate === today || !today);
    if (scope === "basketball") return games.filter(g => g.sport === "basketball");
    if (scope === "football") return games.filter(g => g.sport === "football");
    if (scope === "hockey") return games.filter(g => g.sport === "hockey");
    if (scope === "tennis") return games.filter(g => g.sport === "tennis");
    if (scope === "nba") return games.filter(g => g.league === "NBA 美國職籃" || g.leagueId === "nba");
    if (FOOTBALL_LEAGUE_PAGES[scope]) return footballLeagueGames(games, FOOTBALL_LEAGUE_PAGES[scope]);
    if (scope === "nhl") return games.filter(g => g.league === "NHL 北美冰球" || g.leagueId === "nhl");
    return games;
  }

  function upcomingFor(data, scope) {
    const leagues = data.leagues || {};
    if (scope === "nba") return leagues.nba && leagues.nba.tomorrow || [];
    if (FOOTBALL_LEAGUE_PAGES[scope]) {
      return footballLeagueGames(leagues[scope]?.tomorrow || [], FOOTBALL_LEAGUE_PAGES[scope]);
    }
    if (scope === "nhl") return leagues.nhl && leagues.nhl.tomorrow || [];
    if (scope === "tennis" || scope === "atp" || scope === "wta") {
      const upcoming = ((data.sportFallbacks || {}).tennis || {}).upcoming || [];
      return upcoming.map(g => ({
        ...g,
        sport: "tennis",
        leagueId: g.tourId,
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
      .concat(Object.keys(FOOTBALL_LEAGUE_PAGES).flatMap(key => leagues[key]?.tomorrow || []))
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
    const footballId = FOOTBALL_LEAGUE_PAGES[scope];
    if (footballId) {
      const block = leagues[scope];
      const results = block?.fallbackResults?.length ? block.fallbackResults : block?.yesterday;
      return (results || []).map(game => ({ ...game, sport: "football", leagueId: footballId, league: C.leagueLabel(footballId) }));
    }
    const groups = [
      ["basketball", "nba", "nba", "NBA 美國職籃"],
      ["football", "epl", "eng.1", "英超"],
      ["hockey", "nhl", "nhl", "NHL 北美冰球"],
    ];
    return groups.flatMap(([sport, page, leagueId, league]) => {
      if (scope !== "all" && scope !== sport && scope !== page) return [];
      const results = scope === page ? leagues[page]?.fallbackResults || leagues[page]?.yesterday : null;
      return (results || fallbacks[sport]?.results || []).map(game => ({ sport, leagueId, league, ...game }));
    });
  }

  const leagueEnglish = { euroleague: "EuroLeague", easl: "EASL" };

  function escapeHtml(value) {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, char => entities[char]);
  }

  function progressText(game) {
    const period = String(game.period || "");
    const sourceClock = String(game.clock || "");
    const clock = game.sport === "football" && /^\d+$/.test(sourceClock) ? `${sourceClock}′` : sourceClock;
    if (!/^\d+$/.test(period)) return [period, clock].filter(Boolean).join(" ");
    const unit = { basketball: "節", hockey: "局", tennis: "盤", football: "半場" }[game.sport] || "節";
    const games = game.sport === "tennis" && (game.periodScores || []).find(row => String(row.period) === period);
    const gameCount = games && games.away != null && games.home != null ? `${games.away}–${games.home} 局` : "";
    return [`第 ${period} ${unit}`, clock, gameCount].filter(Boolean).join(" ");
  }

  function scoreCard(game) {
    const sides = namedSides(game);
    const state = liveState(game);
    const scored = hasScore(game) && state !== "未開賽";
    const storedWinner = game.winner && ["away", "home"].find(side => sides[side] === game.winner);
    const winner = (game.winnerSide ?? storedWinner) || (scored && Number(game.awayScore) !== Number(game.homeScore)
      ? Number(game.awayScore) > Number(game.homeScore) ? "away" : "home" : "");
    const football = game.sport === "football";
    const league = (football && C.LEAGUE_LABELS[game.leagueId]) || game.league || game.leagueName || game.tour || "";
    const english = football ? "" : leagueEnglish[game.leagueId];
    const draw = football && scored && !winner;
    const detail = state === "進行中" ? progressText(game) : state === "已完賽" ? game.finish || (draw ? "和局" : "") : mdClock(game);
    const statusText = escapeHtml(state === "未開賽" && detail ? detail : [state, detail].filter(Boolean).join("・"));
    const odds = givingSpreadText(String(game.oddsLine || "").split(/[；;]|獨贏/)[0].replace(/[、，\s]+$/, ""), sides.away, sides.home);
    const row = (side, label) => {
      const wins = state === "已完賽" && winner === side;
      const breakdown = (game.periodScores || []).map(line => line[side] ?? "–").join(" · ");
      return `<span class="score-team${wins ? " is-winner" : ""}">
        <span class="score-name">${game.sport !== "tennis" && game.sport ? `<span class="score-side ${side}">${label}</span>` : ""}${escapeHtml(sides[side])}${wins ? '<span class="score-win">勝</span>' : ""}</span>
        ${breakdown ? `<span class="score-periods" aria-label="分段比分 ${escapeHtml(breakdown)}">${escapeHtml(breakdown)}</span>
        ` : ""}<strong class="score-number">${scored ? escapeHtml(game[side + "Score"]) : "–"}</strong>
      </span>`;
    };
    const content = `<span class="score-heading">
        <span class="score-league">${escapeHtml(league)}${english ? ` <span lang="en">${english}</span>` : ""}</span>
        <span class="status-pill ${state === "進行中" ? "live" : state === "已完賽" ? "final" : ""}">${state === "進行中" ? statusText.replace(/&#39;/g, "'") : statusText}</span>
      </span>
      ${row("away", "客")}
      ${row("home", "主")}
      ${odds ? `<span class="score-odds" title="${escapeHtml(odds)}">${escapeHtml(odds)}</span>` : ""}`;
    const linkTitle = state === "進行中" ? "查看即時數據" : state === "已完賽" ? "查看賽後數據" : "查看兩隊數據";
    const href = escapeHtml(game.href).replace(/&amp;game=/g, "&game=");
    return href ? `<a class="score-card" href="${href}" title="${linkTitle}">${content}</a>`
      : `<article class="score-card">${content}</article>`;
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
    const fallback = liveFallback(data, scope, "upcoming");
    const ongoing = fallback.filter(game => liveState(game) === "進行中");
    const upcoming = fallback.filter(game => liveState(game) === "未開賽");
    const recent = [...fallback.filter(game => liveState(game) === "已完賽"), ...liveFallback(data, scope, "recent")];
    if (selected === "進行中") {
      return ongoing.length
        ? `<div class="score-list" data-score-list>${ongoing.map(scoreCard).join("")}</div>`
        : `<div class="status-box" data-score-list>目前沒有進行中的賽事</div>`;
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
        ${recent.length ? `<h3>最近完賽</h3><div class="score-list">${recent.map(scoreCard).join("")}</div>` : `<p class="note">目前沒有完賽紀錄</p>`}
      </div>`;
    }
    const list = [
      `<div class="status-box">${NO_GAME}</div>`,
      ongoing.length && `<h3>進行中</h3><div class="score-list">${ongoing.map(scoreCard).join("")}</div>`,
      upcoming.length && `<h3>即將開打</h3><div class="score-list">${upcoming.map(scoreCard).join("")}</div>`,
      recent.length && `<h3>最近完賽</h3><div class="score-list">${recent.map(scoreCard).join("")}</div>`,
      !recent.length && !(FOOTBALL_LEAGUE_PAGES[scope] && (upcoming.length || ongoing.length)) && `<p class="note">${MISSING}</p>`,
    ].filter(Boolean).join("\n      ");
    return `<div data-score-list>
      ${list}
    </div>`;
  }

  function liveFallback(data, scope, key) {
    if (data.liveFallback) return data.liveFallback[key];
    const rows = key === "upcoming" ? upcomingFor(data, scope) : recentFor(data, scope);
    return rows.slice(0, 8).map(game => key === "recent" ? { ...game, status: "final" } : game);
  }

  function livePageSnapshot(data, scope) {
    return {
      dates: data.dates, updatedAt: data.updatedAt, updatedAtTaiwan: data.updatedAtTaiwan,
      todayGames: scopeGames(data, scope),
      liveFallback: {
        upcoming: liveFallback(data, scope, "upcoming"),
        recent: liveFallback(data, scope, "recent"),
      },
    };
  }

  function renderLiveScores(data, root, scope, filter) {
    const page = LIVE_PAGES[scope] || LIVE_PAGES.all;
    const selected = filter || "全部";
    const stamp = data.updatedAtTaiwan || "";
    root.setAttribute("data-live-page", "");
    root.innerHTML = `${nav(page)}
      <header class="hero">
        <div class="live-page-title">
          <h1>${C.pageSeo(page).h1}</h1>
          <p class="note" data-updated-at>資料更新時間：${escapeHtml(stamp || "來源未提供")}（台灣時間）</p>
        </div>
        ${liveScoreNav(page)}
        <div class="filters" role="group" aria-label="比賽狀態篩選">
          ${["全部", "進行中", "未開賽", "已完賽"].map(name => `<button type="button" data-status="${name}" aria-pressed="${name === selected ? "true" : "false"}">${name}</button>`).join("")}
        </div>
      </header>
      <section class="block" data-live-results aria-label="今日比分">
        ${liveListHtml(data, scope, selected)}
      </section>`;
    C.setHead({
      title: C.pageSeo(page).title,
      description: C.pageSeo(page).description,
      canonical: C.absUrl(page),
    });
    bindTheme();
  }

  function loadSite() {
    return fetch(`data/phase1-site.json?t=${Date.now()}`, { cache: "no-store", signal: AbortSignal.timeout(10000) }).then(r => {
      if (!r.ok) throw new Error("load");
      return r.json();
    });
  }

  function startLivePoll(scope, root, seed) {
    const engine = global.V2LiveEngine;
    let data = seed;
    let filter = "全部";
    let paintedHtml;
    const keyOf = game => `${game.sport}/${game.leagueId}/${game.id || game.fileId || game.href}`;
    const withSourceTime = (game, snapshot) => game.updatedAt || game.fetchedAt
      ? game : { ...game, updatedAt: snapshot.updatedAt };

    function paint() {
      const results = root.querySelector("[data-live-results]");
      if (!results) {
        renderLiveScores(data, root, scope, filter);
        return;
      }
      const html = liveListHtml(data, scope, filter);
      if (html !== paintedHtml) {
        const focused = document.activeElement?.closest(".score-card");
        const href = focused && results.contains(focused) ? focused.getAttribute("href") : null;
        results.innerHTML = html;
        if (href) [...results.querySelectorAll("a.score-card")].find(card => card.getAttribute("href") === href)?.focus({ preventScroll: true });
        paintedHtml = html;
      }
      const stamp = root.querySelector("[data-updated-at]");
      stamp.textContent = `資料更新時間：${data.updatedAtTaiwan || "來源未提供"}（台灣時間）`;
    }

    function mergeStatic(snapshot) {
      const previous = new Map([...data.liveFallback.upcoming, ...scopeGames(data, scope)]
        .map(game => [keyOf(game), withSourceTime(game, data)]));
      const next = livePageSnapshot(snapshot, scope);
      if ((Date.parse(next.updatedAt) || 0) < (Date.parse(data.updatedAt) || 0)) return;
      const merge = game => engine.mergeGameSnapshot(previous.get(keyOf(game)), withSourceTime(game, next));
      next.todayGames = next.todayGames.map(merge);
      next.liveFallback.upcoming = next.liveFallback.upcoming.map(merge);
      if (!next.updatedAtTaiwan || (data.updatedAtTaiwan && data.updatedAtTaiwan > next.updatedAtTaiwan)) {
        next.updatedAtTaiwan = data.updatedAtTaiwan;
      }
      data = next;
    }

    root.addEventListener("click", event => {
      const button = event.target.closest("[data-status]");
      if (!button) return;
      filter = button.getAttribute("data-status");
      root.querySelectorAll("[data-status]").forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      paint();
    });

    const candidates = () => {
      const today = scopeGames(data, scope);
      return today.length ? today : liveFallback(data, scope, "upcoming");
    };
    const refresh = async () => {
      const rows = candidates();
      const active = rows.filter(game => engine.shouldPoll([game]));
      const usingUpcoming = rows === data.liveFallback.upcoming;
      const { updates, needsStatic, failed } = await engine.fetchScoreboards(active);
      if (updates.size) {
        let newest = 0;
        const apply = game => {
          if (!updates.has(game)) return game;
          const current = withSourceTime(game, data);
          const merged = engine.mergeGameSnapshot(current, updates.get(game));
          if (merged !== current && liveState(merged) !== "未開賽") newest = Math.max(newest, merged.updatedAt);
          return merged;
        };
        data = {
          ...data,
          todayGames: data.todayGames.map(apply),
          liveFallback: { ...data.liveFallback, upcoming: data.liveFallback.upcoming.map(apply) },
        };
        if (newest) {
          data.updatedAtTaiwan = new Intl.DateTimeFormat("sv-SE", {
            timeZone: "Asia/Taipei", year: "numeric", month: "2-digit", day: "2-digit",
            hour: "2-digit", minute: "2-digit", second: "2-digit",
          }).format(newest).replace(/-/g, "/");
        }
        paint();
      }
      if (needsStatic || !active.length || usingUpcoming) {
        try {
          mergeStatic(await loadSite());
          paint();
        } catch {
          return false;
        }
      }
      return !failed;
    };

    loadSite().then(snapshot => {
      mergeStatic(snapshot);
      paint();
    }).catch(() => {}).finally(() => engine.startPolling({ games: candidates, refresh, document }));
  }

  function boot(kind, key) {
    const root = document.getElementById("app");
    bindTheme();
    if (kind === "methodology") {
      renderMethodology(root);
      return;
    }
    if (kind === "live") {
      const seed = document.getElementById("live-page-data");
      const scope = key || "all";
      if (seed) {
        startLivePoll(scope, root, JSON.parse(seed.textContent));
      } else {
        loadSite().then(data => {
          renderLiveScores(data, root, scope);
          startLivePoll(scope, root, livePageSnapshot(data, scope));
        }).catch(() => {
          root.innerHTML = `${nav("")}<p>暫無此項資料（資料載入失敗）</p>`;
          bindTheme();
        });
      }
      return;
    }
    loadSite().then(data => {
      if (kind === "index") renderIndex(data, root);
      else if (kind === "analysis") renderAnalysis(data, root);
      else if (kind === "league") {
        const leagueGames = snapshot => {
          const league = snapshot.leagues?.[key] || {};
          return [...(league.today || []), ...(league.tomorrow || []), ...(league.upcoming || [])]
            .map(row => C.liveGame(row, league.sport, snapshot.updatedAt));
        };
        const scores = global.V2LiveEngine && C.watchGames(leagueGames(data),
          async () => leagueGames(await loadSite()), games => C.paintGameLinks(root, games));
        renderLeague(data, root, key, "upcoming", scores);
      }
      else if (kind === "standings") renderStandings(data, root, key);
      else if (kind === "tennis-rankings") renderTennisRankings(data, root);
    }).catch(() => {
      root.innerHTML = `${nav("")}<p>暫無此項資料（資料載入失敗）</p>`;
      bindTheme();
    });
  }

  global.Phase1Site = {
    nav, renderIndex, renderAnalysis, renderLeague, renderStandings, renderTennisRankings, renderMethodology, renderLiveScores, livePageSnapshot, boot, applyTheme,
  };
})(typeof window !== "undefined" ? window : globalThis);
