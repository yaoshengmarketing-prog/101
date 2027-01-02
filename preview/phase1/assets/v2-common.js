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
    nfl: "NFL 美式足球",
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
    "美式足球": "NFL 美式足球",
    "NFL": "NFL 美式足球",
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

  function isFinishedGame(game) {
    const st = String(game?.status || "").trim();
    const state = String(game?.state || "").trim().toLowerCase();
    return state === "post" || /^(已結束|已完賽|完賽|final|post|ft|aet|pen)/i.test(st);
  }

  function sortUpcomingFirst(games) {
    return [...(games || [])].sort((a, b) => {
      const fa = isFinishedGame(a) ? 1 : 0;
      const fb = isFinishedGame(b) ? 1 : 0;
      if (fa !== fb) return fa - fb;
      return kickoffStamp(a).localeCompare(kickoffStamp(b), "zh-Hant");
    });
  }

  function renderHubGameGroups(games, renderItem) {
    const sorted = sortUpcomingFirst(games);
    const upcoming = sorted.filter(g => !isFinishedGame(g));
    const finished = sorted.filter(g => isFinishedGame(g));
    let html = "";
    if (upcoming.length) {
      html += `<div class="game-list">${upcoming.map(renderItem).join("")}</div>`;
    }
    if (finished.length) {
      html += `<h3>已結束　${finished.length} 場</h3><div class="game-list">${finished.map(renderItem).join("")}</div>`;
    }
    return html;
  }

  const TITLE_WIDTH_LIMIT = 640;
  const FOOTBALL_LEAGUE_PAGES = {
    epl: "eng.1",
    laliga: "esp.1",
    seriea: "ita.1",
    bundesliga: "ger.1",
    ligue1: "fra.1",
    ucl: "uefa.champions",
  };
  const PAGE_SEO = {
    "index-v2.html": {
      title: "運財・運彩 101｜今日即時比分、賽程賽果與運彩分析數據",
      description: "運彩101 整理 NBA 美國職籃、英超、網球與 NHL 北美冰球的今日賽程、比分與每場運彩分析數據：三年交手、主客場平均得分失分與傷兵。",
      h1: "今日即時比分、賽程賽果與運彩分析數據",
    },
    "analysis-v2.html": {
      title: "運彩分析｜今日 NBA、英超、NHL、網球賽前數據｜運彩101",
      description: "運彩101 今日運彩分析總覽：彙整 NBA 美國職籃、英超、NHL 北美冰球與 ATP／WTA 網球焦點賽事之三年交手、主客場攻守與國際盤參考。",
      h1: "運彩分析｜今日 NBA、英超、NHL、網球賽前數據",
    },
    "methodology-v2.html": {
      title: "資料來源與統計方法｜真實數據與國際盤口徑說明｜運彩101",
      description: "運彩101 資料來源、統計口徑與更新機制說明：所有比分、傷兵與戰績皆取自公開官方與主流數據源，盤口統計一律採用國際盤。",
      h1: "資料來源與統計方法｜真實數據與國際盤口徑說明",
    },
    "basketball-v2-hub.html": {
      title: "籃球運彩分析數據｜NBA 美國職籃、NCAA、CBA｜運彩101",
      description: "籃球運彩分析數據：NBA 美國職籃、NCAA 美國大學籃球、CBA 中國職籃、歐洲籃球聯賽與東亞超級聯賽今日與明日賽程，每場附交手紀錄、主客場平均得分與失分、傷兵。",
      h1: "籃球運彩分析數據｜NBA 美國職籃、NCAA、CBA",
    },
    "football-v2-hub.html": {
      title: "足球運彩分析數據｜英超、西甲、義甲、德甲、法甲、歐冠｜運彩101",
      description: "足球運彩分析數據：英超、歐冠、西甲、義甲、德甲、法甲今日與明日賽程，每場附交手紀錄、主客場平均進球與失球、傷兵與角球數據。",
      h1: "足球運彩分析數據｜英超、西甲、義甲、德甲、法甲、歐冠",
    },
    "hockey-v2-hub.html": {
      title: "冰球運彩分析數據｜NHL 北美冰球今日賽程與門將｜運彩101",
      description: "冰球運彩分析數據：NHL 北美冰球今日與明日賽程，每場附三年交手紀錄、主客場平均進球與失球、先發門將與近況。",
      h1: "冰球運彩分析數據｜NHL 北美冰球今日賽程與門將",
    },
    "tennis-v2-hub.html": {
      title: "網球運彩分析數據｜ATP 男子職網、WTA 女子職網｜運彩101",
      description: "網球運彩分析數據：ATP 男子職網、WTA 女子職網與聯合盃單打賽程，每場附生涯交手紀錄、同場地戰績、發球與接發球統計。",
      h1: "網球運彩分析數據｜ATP 男子職網、WTA 女子職網",
    },
    "nba-v2.html": {
      title: "NBA 美國職籃 運彩分析數據｜今日賽程、交手、傷兵｜運彩101",
      description: "NBA 美國職籃今日與明日賽程，每場附三年交手、近況、主客場平均得分與失分、傷兵與國際盤。",
      h1: "NBA 美國職籃 運彩分析數據｜今日賽程、交手、傷兵",
    },
    "nhl-v2.html": {
      title: "NHL 北美冰球 運彩分析數據｜今日賽程、交手、門將｜運彩101",
      description: "NHL 北美冰球今日與明日賽程，每場附三年交手、近況、主客場平均進球與失球、門將撲救率與國際盤。",
      h1: "NHL 北美冰球 運彩分析數據｜今日賽程、交手、門將",
    },
    "atp-v2.html": {
      title: "ATP 男子職網 運彩分析數據｜賽程、交手、硬地戰績｜運彩101",
      description: "ATP 男子職網近期賽程與賽果，每場附生涯交手、同場地戰績、近十場近況、發球與破發數據。",
      h1: "ATP 男子職網 運彩分析數據｜賽程、交手、硬地戰績",
    },
    "wta-v2.html": {
      title: "WTA 女子職網 運彩分析數據｜賽程、交手、硬地戰績｜運彩101",
      description: "WTA 女子職網近期賽程與賽果，每場附生涯交手、同場地戰績、近十場近況、發球與破發數據。",
      h1: "WTA 女子職網 運彩分析數據｜賽程、交手、硬地戰績",
    },
    "nba-standings-v2.html": {
      title: "NBA 美國職籃戰績排名｜東西區主客場與過盤率｜運彩101",
      description: "NBA 美國職籃最新東西區戰績排名、主客場戰績、場均得分與失分、近十場近況與國際盤讓分過盤紀錄。",
      h1: "NBA 美國職籃戰績排名｜東西區主客場與過盤率",
    },
    "epl-standings-v2.html": {
      title: "英超積分榜｜最新排名、主客場進失球與近況｜運彩101",
      description: "英超最新積分榜與排名、勝和敗場次、主客場進球與失球數、淨勝球與近況整理。",
      h1: "英超積分榜｜最新排名、主客場進失球與近況",
    },
    "bundesliga-standings-v2.html": {
      title: "德甲積分榜｜最新排名、主客場進失球與近況｜運彩101",
      description: "德甲最新積分榜與排名、勝和敗場次、主客場進球與失球數、淨勝球與近況整理。",
      h1: "德甲積分榜｜最新排名、主客場進失球與近況",
    },
    "nhl-standings-v2.html": {
      title: "NHL 北美冰球戰績排名｜東西區積分與主客場｜運彩101",
      description: "NHL 北美冰球最新東西區戰績排名、積分、主客場戰績、場均進球與失球及近十場近況。",
      h1: "NHL 北美冰球戰績排名｜東西區積分與主客場",
    },
    "tennis-rankings-v2.html": {
      title: "ATP／WTA 世界排名｜男女單最新官方週榜｜運彩101",
      description: "ATP 男子職網與 WTA 女子職網最新官方世界單打前 50 排名與積分整理。",
      h1: "ATP／WTA 世界排名｜男女單最新官方週榜",
    },
    "live-scores.html": {
      title: "即時比分｜今日 NBA、英超、NHL、網球比分｜運彩101",
      description: "運彩101 今日即時比分總覽：彙整 NBA 美國職籃、英超、NHL 北美冰球與 ATP／WTA 網球今日進行中比分、已完賽賽果與即將開打賽程，點擊任一場直接查看兩隊完整數據。",
      h1: "今日即時比分",
    },
    "basketball-live-scores.html": {
      title: "籃球即時比分｜NBA 美國職籃、NCAA、CBA｜運彩101",
      description: "籃球今日即時比分與賽果：NBA 美國職籃、NCAA 美國大學籃球、CBA 中國職籃與歐洲籃球聯賽進行中比數、完賽結果與今日賽程，每場可直連兩隊數據頁。",
      h1: "籃球即時比分",
    },
    "football-live-scores.html": {
      title: "足球即時比分｜英超、西甲、義甲、德甲、法甲、歐冠｜運彩101",
      description: "足球今日即時比分與賽果：英超、歐冠、西甲、義甲、德甲與法甲進行中比數、完賽結果與今日賽程，每場可直連兩隊數據頁。",
      h1: "足球即時比分",
    },
    "hockey-live-scores.html": {
      title: "冰球即時比分｜NHL 北美冰球今日比分｜運彩101",
      description: "冰球今日即時比分與賽果：NHL 北美冰球進行中比數、完賽結果（含延長賽與射門決勝標註）與今日賽程，每場可直連兩隊數據頁。",
      h1: "冰球即時比分",
    },
    "tennis-live-scores.html": {
      title: "網球即時比分｜ATP 男子職網、WTA 女子職網｜運彩101",
      description: "網球今日即時比分與賽果：ATP 男子職網、WTA 女子職網與聯合盃單打比數、完賽結果與近期賽程，每場可直連雙方完整數據頁。",
      h1: "網球即時比分",
    },
    "nba-live-scores.html": {
      title: "NBA 美國職籃即時比分｜今日比分與賽果｜運彩101",
      description: "NBA 美國職籃今日即時比分、進行中節數與已完賽終場比數，點擊任一場次直接查看兩隊三年交手、傷兵與主客場數據。",
      h1: "NBA 美國職籃即時比分",
    },
    "nhl-live-scores.html": {
      title: "NHL 北美冰球即時比分｜今日比分與賽果｜運彩101",
      description: "NHL 北美冰球今日即時比分、完賽比數與即將開打賽程，點擊任一場次直接查看兩隊交手、主客場進失球與先發門將。",
      h1: "NHL 北美冰球即時比分",
    },
  };

  for (const [key, id] of Object.entries(FOOTBALL_LEAGUE_PAGES)) {
    const name = LEAGUE_LABELS[id];
    const heading = `${name} 運彩分析數據｜今日賽程、交手、傷兵、角球`;
    PAGE_SEO[`${key}-v2.html`] = {
      title: `${heading}｜${BRAND}`,
      description: `${name}今日與明日賽程，每場附三年交手、近況、主客場平均進球與失球、傷兵、角球與國際盤。`,
      h1: heading,
    };
    PAGE_SEO[`${key}-live-scores.html`] = {
      title: `${name}即時比分｜今日比分、賽果與積分｜${BRAND}`,
      description: `${name}今日即時比分、完賽比數與即將開打賽程，點擊任一場次直接查看兩隊交手、傷兵與角球數據。`,
      h1: `${name}即時比分`,
    };
  }

  function pageSeo(file) {
    return PAGE_SEO[file] || null;
  }

  function serpWidth(text) {
    let width = 0;
    for (const ch of String(text || "")) {
      if (ch === " ") width += 6;
      else if (ch === "｜") width += 20;
      else if (ch.charCodeAt(0) < 128) width += 10.5;
      else width += 20;
    }
    return width;
  }

  function fitTitle(candidates) {
    const list = (candidates || []).filter(Boolean);
    for (const title of list) {
      if (serpWidth(title) <= TITLE_WIDTH_LIMIT) return title;
    }
    return list[list.length - 1] || "";
  }

  function headingFromTitle(title) {
    return String(title || "").replace(new RegExp(`｜${BRAND}$`), "");
  }

  function clockOf(value) {
    let time = String(value || "");
    if (time.includes(" ")) time = time.split(" ").pop();
    if (/^\d:\d{2}$/.test(time)) time = `0${time}`;
    return /^\d{2}:\d{2}$/.test(time) ? time : "";
  }

  function taiwanStamp(dateValue, timeValue) {
    const iso = isoDate(dateValue);
    if (!iso) return "";
    const clock = clockOf(timeValue);
    return clock ? `${iso} ${clock}` : iso;
  }

  function numText(value, digits) {
    if (value === null || value === undefined || value === "") return "";
    const number = Number(value);
    if (!Number.isFinite(number)) return "";
    const places = digits == null ? 2 : digits;
    return number.toFixed(places).replace(/\.0+$/, "").replace(/(\.\d)0$/, "$1");
  }

  function tennisLeagueLabel(match) {
    const tour = leagueLabel((match && (match.tour || match.tourId)) || "");
    const event = String((match && match.event) || "").trim();
    if (event && tour && !tour.includes(event)) return `${event} ${tour}`;
    return tour || event;
  }

  function numericLotteryCode(data) {
    const bags = [
      data,
      data && data.game,
      data && data.match,
      data && data.lines && data.lines.taiwan,
      data && data.odds,
    ];
    const keys = ["lotteryCode", "taiwanLotteryCode", "officialCode", "gameCode", "eventCode", "code", "number"];
    for (const bag of bags) {
      if (!bag || typeof bag !== "object") continue;
      for (const key of keys) {
        const raw = bag[key];
        if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return String(raw);
        if (typeof raw === "string" && /^\d+$/.test(raw.trim())) return raw.trim();
      }
      const taiwan = bag.taiwan;
      if (typeof taiwan === "number" && Number.isInteger(taiwan) && taiwan > 0) return String(taiwan);
      if (typeof taiwan === "string" && /^\d+$/.test(taiwan.trim())) return taiwan.trim();
    }
    return "";
  }

  function withLottery(description, data) {
    const code = numericLotteryCode(data);
    const text = String(description || "").replace(/。?$/, "。");
    return code ? `${text}台灣運彩編號 ${code}。` : text;
  }

  function finishedScores(row) {
    if (!row) return null;
    const status = String(row.status || row.state || "");
    if (/未開賽|進行中|延期|腰斬|取消/.test(status)) return null;
    const away = row.awayScore ?? row.ftAway ?? (row.score && (row.score.away ?? row.score[0]));
    const home = row.homeScore ?? row.ftHome ?? (row.score && (row.score.home ?? row.score[1]));
    if (away === null || away === undefined || home === null || home === undefined || away === "" || home === "") {
      return null;
    }
    const awayScore = Number(away);
    const homeScore = Number(home);
    if (!Number.isFinite(awayScore) || !Number.isFinite(homeScore)) return null;
    if (status && !/完賽|結束|Final|final|已賽/.test(status) && awayScore === 0 && homeScore === 0) return null;
    return { awayScore, homeScore };
  }

  function winnerName(away, home, awayScore, homeScore) {
    if (awayScore > homeScore) return away;
    if (homeScore > awayScore) return home;
    return "";
  }

  function basketballTitle(opts) {
    const md = mdDate(opts.taiwanDate);
    const league = leagueLabel(opts.league);
    const away = opts.away;
    const home = opts.home;
    const scores = opts.scores || finishedScores(opts);
    if (scores) {
      const winner = winnerName(away, home, scores.awayScore, scores.homeScore);
      const result = winner ? `${winner}勝` : "和局";
      return fitTitle([
        `${md} ${away} ${scores.awayScore} 比 ${scores.homeScore} ${home}・${result}｜${league}｜${BRAND}`,
        `${md} ${away} ${scores.awayScore} 比 ${scores.homeScore} ${home}・${result}｜${league}`,
      ]);
    }
    return fitTitle([
      `${md} ${away}對${home} 運彩分析｜${league}｜${BRAND}`,
      `${md} ${away}對${home}｜${league} 運彩分析｜${BRAND}`,
      `${md} ${away}對${home}｜${league}｜${BRAND}`,
      `${md} ${away}對${home}｜${league}`,
    ]);
  }

  function footballTitle(opts) {
    const md = mdDate(opts.taiwanDate);
    const league = leagueLabel(opts.league);
    const away = opts.away;
    const home = opts.home;
    const scores = opts.scores || finishedScores(opts);
    if (scores) {
      const winner = winnerName(away, home, scores.awayScore, scores.homeScore);
      const result = winner ? `${winner}勝` : "和局";
      return fitTitle([
        `${md} ${away} ${scores.awayScore} 比 ${scores.homeScore} ${home}・${result}｜${league}｜${BRAND}`,
        `${md} ${away} ${scores.awayScore} 比 ${scores.homeScore} ${home}・${result}｜${league}`,
      ]);
    }
    return fitTitle([
      `${md} ${away}對${home} 運彩分析｜${league} 交手與傷兵｜${BRAND}`,
      `${md} ${away}對${home} 運彩分析｜${league}｜${BRAND}`,
      `${md} ${away}對${home}｜${league} 運彩分析｜${BRAND}`,
      `${md} ${away}對${home}｜${league}｜${BRAND}`,
      `${md} ${away}對${home}｜${league}`,
    ]);
  }

  function hockeyTitle(opts) {
    const md = mdDate(opts.taiwanDate);
    const league = leagueLabel(opts.league || "NHL 北美冰球");
    const away = opts.away;
    const home = opts.home;
    const scores = opts.scores || finishedScores(opts);
    if (scores) {
      const winner = winnerName(away, home, scores.awayScore, scores.homeScore);
      const result = winner ? `${winner}勝` : "和局";
      return fitTitle([
        `${md} ${away} ${scores.awayScore} 比 ${scores.homeScore} ${home}・${result}｜${league}｜${BRAND}`,
        `${md} ${away} ${scores.awayScore} 比 ${scores.homeScore} ${home}・${result}｜${league}`,
      ]);
    }
    return fitTitle([
      `${md} ${away}對${home}｜${league} 運彩分析｜${BRAND}`,
      `${md} ${away}對${home}｜${league}｜${BRAND}`,
      `${md} ${away}對${home}｜${league}`,
    ]);
  }

  function tennisTitle(opts) {
    const md = mdDate(opts.taiwanDate);
    const league = opts.league || tennisLeagueLabel(opts);
    const a = opts.jia || opts.away;
    const b = opts.yi || opts.home;
    return fitTitle([
      `${md} ${a}對${b} 運彩分析｜${league}｜${BRAND}`,
      `${md} ${a}對${b}｜${league} 運彩分析｜${BRAND}`,
      `${md} ${a}對${b}｜${league}｜${BRAND}`,
      `${md} ${a}對${b}｜${league}`,
    ]);
  }

  function basketballH2hText(data) {
    const rows = Array.isArray(data && data.h2h) ? data.h2h : [];
    if (!rows.length) return "";
    const awayKey = data.game.away.key;
    const homeKey = data.game.home.key;
    let awayWins = 0;
    let homeWins = 0;
    for (const row of rows) {
      if (row.winner === awayKey) awayWins += 1;
      else if (row.winner === homeKey) homeWins += 1;
    }
    return `三年交手 ${rows.length} 場，${data.game.away.name} ${awayWins} 勝、${data.game.home.name} ${homeWins} 勝。`;
  }

  function basketballVenueText(data) {
    const awayAvg = data.away && data.away.sameVenue && data.away.sameVenue.avg;
    const homeAvg = data.home && data.home.sameVenue && data.home.sameVenue.avg;
    const bits = [];
    if (awayAvg && awayAvg.scored != null && awayAvg.conceded != null) {
      bits.push(`${data.game.away.name}客場場均得 ${numText(awayAvg.scored, 1)}、失 ${numText(awayAvg.conceded, 1)}`);
    }
    if (homeAvg && homeAvg.scored != null && homeAvg.conceded != null) {
      bits.push(`${data.game.home.name}主場場均得 ${numText(homeAvg.scored, 1)}、失 ${numText(homeAvg.conceded, 1)}`);
    }
    return bits.length ? `${bits.join("；")}。` : "";
  }

  function footballH2hText(data) {
    const matches = (data && data.h2h && data.h2h.matches) || [];
    if (!matches.length) return "";
    const away = data.match.away.name;
    const home = data.match.home.name;
    let awayWins = 0;
    let homeWins = 0;
    let draws = 0;
    for (const row of matches) {
      const awayScore = row.away === away ? row.ftAway : row.ftHome;
      const homeScore = row.home === home ? row.ftHome : row.ftAway;
      if (awayScore > homeScore) awayWins += 1;
      else if (homeScore > awayScore) homeWins += 1;
      else draws += 1;
    }
    return `三年交手 ${matches.length} 場，${away} ${awayWins} 勝、${home} ${homeWins} 勝、${draws} 和。`;
  }

  function footballVenueText(data) {
    const awayForm = data.forms && data.forms.away && data.forms.away.away;
    const homeForm = data.forms && data.forms.home && data.forms.home.home;
    const bits = [];
    if (awayForm && awayForm.avgFor != null && awayForm.avgAgainst != null) {
      bits.push(`${data.match.away.name}客場場均進 ${numText(awayForm.avgFor)}、失 ${numText(awayForm.avgAgainst)}`);
    }
    if (homeForm && homeForm.avgFor != null && homeForm.avgAgainst != null) {
      bits.push(`${data.match.home.name}主場場均進 ${numText(homeForm.avgFor)}、失 ${numText(homeForm.avgAgainst)}`);
    }
    return bits.length ? `${bits.join("；")}。` : "";
  }

  function hockeyH2hText(data) {
    const h2h = (data && data.h2h) || {};
    const played = h2h.played ?? ((h2h.games || []).length);
    if (!played) return "";
    return `三年交手 ${played} 場，${data.match.away.name} ${h2h.awayWins ?? 0} 勝、${data.match.home.name} ${h2h.homeWins ?? 0} 勝。`;
  }

  function hockeyVenueText(data) {
    const awayForm = data.venueForm && data.venueForm.away;
    const homeForm = data.venueForm && data.venueForm.home;
    const bits = [];
    if (awayForm && awayForm.avgFor != null && awayForm.avgAgainst != null) {
      bits.push(`${data.match.away.name}客場場均進 ${numText(awayForm.avgFor)}、失 ${numText(awayForm.avgAgainst)}`);
    }
    if (homeForm && homeForm.avgFor != null && homeForm.avgAgainst != null) {
      bits.push(`${data.match.home.name}主場場均進 ${numText(homeForm.avgFor)}、失 ${numText(homeForm.avgAgainst)}`);
    }
    return bits.length ? `${bits.join("；")}。` : "";
  }

  function tennisH2hText(data) {
    const career = data && data.h2h && data.h2h.career;
    if (!career || !career.matches) return "";
    return `生涯交手 ${career.matches} 場，${data.jia.name} ${career.jia} 勝、${data.yi.name} ${career.yi} 勝。`;
  }

  function tennisSurfaceText(data) {
    const bits = [];
    for (const player of [data.jia, data.yi]) {
      const key = player && player.defaultSampleKey;
      const agg = key && player.ranges && player.ranges[key] && player.ranges[key].agg;
      if (agg && agg.wins != null && agg.losses != null) {
        bits.push(`${player.name}同場地 ${agg.wins} 勝 ${agg.losses} 敗`);
      }
    }
    return bits.length ? `${bits.join("；")}。` : "";
  }

  function basketballSeo(data) {
    const game = data.game;
    const title = basketballTitle({
      away: game.away.name,
      home: game.home.name,
      taiwanDate: game.taiwanDate,
      league: game.leagueId || game.league,
      status: game.status,
      awayScore: game.awayScore,
      homeScore: game.homeScore,
      score: game.score,
    });
    const stamp = taiwanStamp(game.taiwanDate, game.taiwanTime);
    const league = leagueLabel(game.leagueId || game.league);
    const description = withLottery(
      `${stamp}，${league}，${game.away.name}（客）對${game.home.name}（主）。${basketballH2hText(data)}${basketballVenueText(data)}`,
      data,
    );
    return { title, heading: headingFromTitle(title), description };
  }

  function footballSeo(data) {
    const match = data.match;
    const title = footballTitle({
      away: match.away.name,
      home: match.home.name,
      taiwanDate: match.taiwanDate,
      league: match.leagueId || match.league,
      status: match.status,
      awayScore: match.awayScore,
      homeScore: match.homeScore,
      score: match.score,
    });
    const stamp = taiwanStamp(match.taiwanDate, match.taiwanTime);
    const league = leagueLabel(match.leagueId || match.league);
    const description = withLottery(
      `${stamp}，${league}，${match.away.name}（客）對${match.home.name}（主）。${footballH2hText(data)}${footballVenueText(data)}`,
      data,
    );
    return { title, heading: headingFromTitle(title), description };
  }

  function hockeySeo(data) {
    const match = data.match;
    const title = hockeyTitle({
      away: match.away.name,
      home: match.home.name,
      taiwanDate: match.taiwanDate,
      league: match.league || "NHL 北美冰球",
      status: match.status,
      awayScore: match.awayScore,
      homeScore: match.homeScore,
      score: match.score,
    });
    const stamp = taiwanStamp(match.taiwanDate, match.taiwanTime);
    const league = leagueLabel(match.league || "NHL 北美冰球");
    const description = withLottery(
      `${stamp}，${league}，${match.away.name}（客）對${match.home.name}（主）。${hockeyH2hText(data)}${hockeyVenueText(data)}`,
      data,
    );
    return { title, heading: headingFromTitle(title), description };
  }

  function tennisSeo(data) {
    const match = data.match;
    const league = tennisLeagueLabel(match);
    const title = tennisTitle({
      jia: data.jia.name,
      yi: data.yi.name,
      taiwanDate: match.taiwanDate,
      league,
    });
    const stamp = taiwanStamp(match.taiwanDate, match.taiwanTime);
    const surface = match.surface ? `，${match.surface}` : "";
    const description = withLottery(
      `${stamp}，${league}，${data.jia.name}對${data.yi.name}${surface}。${tennisH2hText(data)}${tennisSurfaceText(data)}`,
      data,
    );
    return { title, heading: headingFromTitle(title), description };
  }

  function matchHeading(heading, game, league) {
    const leaguePhrases = league ? [
      `運彩分析｜${league} 交手與傷兵`, `運彩分析｜${league}`, `${league} 運彩分析`, league,
    ] : [];
    const words = [game.away, game.home, ...leaguePhrases, "運彩分析", "交手與傷兵"]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    const escaped = words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return heading.split(new RegExp(`(${escaped.join("|")})`, "g"))
      .map((part, index) => index % 2
        ? `<span class="heading-word">${escapeHtml(part)}</span>`
        : escapeHtml(part).replaceAll("對", "<wbr>對"))
      .join("");
  }

  function gameTitle(away, home, taiwanDate, league) {
    return basketballTitle({ away, home, taiwanDate, league });
  }

  function gameHeading(away, home, taiwanDate, league) {
    return headingFromTitle(gameTitle(away, home, taiwanDate, league));
  }

  function hubTitle(sportLabel) {
    const map = { 籃球: "basketball-v2-hub.html", 足球: "football-v2-hub.html", 冰球: "hockey-v2-hub.html", 網球: "tennis-v2-hub.html" };
    const seo = PAGE_SEO[map[sportLabel]];
    return seo ? seo.title : `${sportLabel}運彩分析數據｜${BRAND}`;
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

  // Older preview snapshots can still contain missing-value labels.
  const emptyValue = /^(?:[-–—]+|null|undefined|NaN|N\/A|(?:排名|姓名)?(?:尚)?未提供|(?:暫|尚)?無(?:此項|傷兵)?資料(?:來源)?(?:（來源未提供）)?|(?:資料)?來源未提供[。]?|待公布|尚未公布|尚未開盤)$/i;

  function hasValue(value) {
    return value != null && String(value).trim() !== "" && !emptyValue.test(String(value).trim());
  }

  function missingText(value, fallback = "") {
    return hasValue(value) ? String(value) : fallback;
  }

  function locationText(...parts) {
    return parts.filter(hasValue).map(escapeHtml).join("　");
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

  function escapeHtml(value) {
    const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, char => entities[char]);
  }

  function liveGame(row, sport, updatedAt) {
    const away = row.jia || row.away;
    const home = row.yi || row.home;
    const unitedCup = sport === "tennis" && /^uc\d{8}-([^-]+)-([^-]+)$/.exec(row.id);
    const status = row.completed || row.final === true || ["final", "finished", "post", "已結束", "已完賽", "完賽"].includes(row.status)
      ? "final" : ["live", "in", "進行中", "比賽中"].includes(row.status) ? "live" : "scheduled";
    return {
      ...row, sport, status,
      leagueId: row.leagueId || row.tourId || (sport === "hockey" ? "nhl" : ""),
      away: away?.name || away, home: home?.name || home,
      awayAliases: [...(row.awayAliases || []), away?.key, away?.id, away?.english, unitedCup?.[1]].filter(Boolean),
      homeAliases: [...(row.homeAliases || []), home?.key, home?.id, home?.english, unitedCup?.[2]].filter(Boolean),
      updatedAt: row.updatedAt || (status !== "scheduled" ? updatedAt : undefined),
    };
  }

  function gameKey(game) {
    return [game.sport, game.leagueId, game.id || game.fileId || game.href].join("/");
  }

  function previewGame(data, sport) {
    const match = data.game || data.match;
    return liveGame({
      ...match,
      ...match.scoreboard,
      ...(sport === "tennis" ? { away: data.jia, home: data.yi } : {}),
    }, sport, data.builtAt || taiwanUpdatedAt(data.updatedAt));
  }

  function taiwanUpdatedAt(value) {
    if (!value) return undefined;
    if (!/^\d{4}\/\d{2}\/\d{2} /.test(value)) return value;
    return value.replaceAll("/", "-").replace(" ", "T") + "+08:00";
  }

  function gameClock(game) {
    return clockOf(game.taiwanTime);
  }

  function hasLiveScore(game) {
    return [game.awayScore, game.homeScore].every(value => value != null && value !== "" && Number.isFinite(Number(value)));
  }

  function winningSide(game) {
    if (game.status !== "final") return "";
    if (["away", "home"].includes(game.winnerSide)) return game.winnerSide;
    if (game.winner && game.winner === game.away) return "away";
    if (game.winner && game.winner === game.home) return "home";
    if (!hasLiveScore(game) || Number(game.awayScore) === Number(game.homeScore)) return "";
    return Number(game.awayScore) > Number(game.homeScore) ? "away" : "home";
  }

  function resultLabel(game) {
    const side = winningSide(game);
    if (side) return game[side] + "勝";
    return game.status === "final" && hasLiveScore(game) && game.sport === "football" ? "和局" : "";
  }

  function periodLabel(game, period) {
    if (!/^\d+$/.test(period)) return "";
    const number = Number(period);
    const halves = game.sport === "football" || (game.sport === "basketball" && game.leagueId === "ncaam");
    if (halves && number <= 2) return number === 1 ? "上半場" : "下半場";
    if (game.sport === "football") return { 3: "延長上半場", 4: "延長下半場", 5: "射門決勝" }[number] || "";
    if (game.sport === "hockey" && number > 3) return number === 4 ? "延長賽" : "射門決勝";
    if (game.sport === "basketball" && number > (halves ? 2 : 4)) {
      return `延長第 ${number - (halves ? 2 : 4)} 節`;
    }
    return `第 ${number} ${game.sport === "tennis" ? "盤" : "節"}`;
  }

  function liveProgress(game) {
    if (game.status !== "live") return "";
    const period = periodLabel(game, game.period);
    const clock = String(game.clock || "");
    if (game.sport === "football" && /^\d+(?:\+\d+)?['′]?$/.test(clock)) {
      return `第 ${clock.replace(/['′]$/, "")} 分鐘`;
    }
    return [period, game.sport !== "tennis" ? clock : ""].filter(Boolean).join(" ");
  }

  function stateLabel(game) {
    return { scheduled: "未開賽", live: "進行中", final: "已完賽" }[game.status];
  }

  function listingContent(game, context = "") {
    const scored = game.status !== "scheduled" && hasLiveScore(game);
    const line = scored
      ? `${escapeHtml(game.away)} ${escapeHtml(game.awayScore)} 比 ${escapeHtml(game.homeScore)} ${escapeHtml(game.home)}`
      : game.sport === "tennis" ? `${escapeHtml(game.away)}對 ${escapeHtml(game.home)}`
        : `${escapeHtml(game.away)}（客）對 ${escapeHtml(game.home)}（主）`;
    const winner = resultLabel(game);
    const detail = liveProgress(game) || (game.status === "final" ? game.finish || (!scored ? "終場比數待更新" : "") : "");
    return `<span class="when">${[game.taiwanDate, gameClock(game), stateLabel(game), detail, context].filter(Boolean).map(escapeHtml).join("　")}</span>
      <strong>${line}${winner ? `<span class="winner">（${escapeHtml(winner)}）</span>` : ""}</strong>`;
  }

  function liveGameLink(game, href, context = "") {
    return `<a class="game-link" href="${escapeHtml(href)}" data-score-game="${escapeHtml(gameKey(game))}" data-score-context="${escapeHtml(context)}">${listingContent(game, context)}</a>`;
  }

  function boardContents(game, badges) {
    const scored = game.status !== "scheduled" && hasLiveScore(game);
    const winner = winningSide(game);
    const info = { scheduled: "賽前數據", live: "比賽進行中", final: "賽後數據" }[game.status];
    const detail = liveProgress(game) || (game.status === "final" ? game.finish : "");
    const badgeHtml = badge => escapeHtml(badge).replace(/（[^）]*）$/, '<span class="badge-detail">$&</span>');
    const side = (key, role, badge) => `<div class="duel-side ${key}">
      ${game.sport !== "tennis" ? `<span class="role">${role}</span>` : ""}
      <strong class="duel-name">${escapeHtml(game[key])}</strong>
      ${scored ? `<strong class="duel-score">${escapeHtml(game[key + "Score"])}</strong>` : ""}
      ${winner === key ? '<span class="duel-winner">勝隊</span>' : ""}
      ${badge ? `<span class="badge">${badgeHtml(badge)}</span>` : ""}
    </div>`;
    const periods = (game.periodScores || []).filter(row => row.away != null || row.home != null);
    return `<div class="duel-heading">${info}</div>
      <div class="duel-grid">
        ${side("away", "客隊", badges[0])}
        <div class="duel-status">
          ${game.status === "scheduled" ? `<strong>${escapeHtml(gameClock(game) || "時間待定")}</strong>` : ""}
          <span>${stateLabel(game)}</span>
          ${game.status === "final" && !scored ? "<span>終場比數待更新</span>" : ""}
          ${scored && !winner && resultLabel(game) ? "<span>和局</span>" : ""}
          ${detail ? `<span>${escapeHtml(detail)}</span>` : ""}
          <span>${["台灣時間", game.taiwanDate, game.status === "scheduled" ? "" : gameClock(game)].filter(Boolean).map(escapeHtml).join(" ")}</span>
        </div>
        ${side("home", "主隊", badges[1])}
      </div>
      ${game.status !== "scheduled" && periods.length ? `<div class="scroll duel-periods"><table aria-label="分段比數">
        <thead><tr><th scope="col">${game.sport === "tennis" ? "選手" : "隊伍"}</th>${periods.map(row => `<th scope="col">${periodLabel(game, row.period)}</th>`).join("")}</tr></thead>
        <tbody>${["away", "home"].map(key => `<tr><th scope="row">${escapeHtml(game[key])}</th>${periods.map(row => `<td>${escapeHtml(row[key] ?? "—")}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></div>` : ""}`;
  }

  function matchBoard(game, badges = []) {
    return `<div class="duel" data-match-board aria-label="本場記分板" aria-live="polite">${boardContents(game, badges).replace(/^[ \t]+$/gm, "")}</div>
      <div class="sticky-score" data-sticky-score aria-hidden="true"></div>`;
  }

  function hubGames(hub, sport) {
    const groups = hub.leagues || hub.tours || [];
    return [...groups.flatMap(group => group.games || []), ...(hub.upcoming || [])]
      .map(row => liveGame(row, sport, hub.builtAt));
  }

  async function loadLiveJson(url) {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("load");
    return response.json();
  }

  // Keep the latest game state independent of DOM updates and date/range tabs.
  function watchGames(seed, load, paint, loadInitial = false) {
    const engine = global.V2LiveEngine;
    const games = new Map(seed.map(game => [gameKey(game), game]));
    function merge(game, update) {
      const key = gameKey(game);
      const current = games.get(key);
      if (!current) return;
      const merged = engine.mergeGameSnapshot(current, update);
      games.set(key, {
        ...merged,
        awayAliases: [...new Set([...current.awayAliases, ...(update.awayAliases || [])])],
        homeAliases: [...new Set([...current.homeAliases, ...(update.homeAliases || [])])],
      });
    }
    const rows = () => [...games.values()];
    async function refresh(initial = false, firstTick = false) {
      if (document.hidden) return true;
      let staticFailed = false;
      if (initial) {
        try {
          for (const game of await load(true)) merge(game, game);
          paint(games);
        } catch {
          staticFailed = true;
        }
      }
      if (document.hidden) return !staticFailed;
      const active = rows().filter(game => engine.shouldPoll([game]) ||
        (firstTick && game.status === "final" && !hasLiveScore(game)));
      const { updates, needsStatic, failed } = await engine.fetchScoreboards(active);
      for (const [game, update] of updates) merge(game, update);
      if (!initial && (needsStatic || !active.length)) {
        try {
          for (const game of await load()) merge(game, game);
        } catch {
          staticFailed = true;
        }
      }
      paint(games);
      return !failed && !staticFailed;
    }
    refresh(loadInitial, true).finally(() => engine.startPolling({ games: rows, refresh, document }));
    return games;
  }

  function paintGameLinks(root, games) {
    root.querySelectorAll("[data-score-game]").forEach(card => {
      const game = games.get(card.getAttribute("data-score-game"));
      if (!game) return;
      const html = listingContent(game, card.getAttribute("data-score-context"));
      if (card.scoreHtml === html) return;
      card.innerHTML = html;
      card.scoreHtml = html;
    });
  }

  function watchHub(root, hub, sport) {
    if (!global.V2LiveEngine || global.__V2_PRERENDER__) return;
    watchGames(hubGames(hub, sport), initial => loadHubScores(sport, initial), games => paintGameLinks(root, games), true);
  }

  const matchWatches = new WeakMap();
  function watchMatch(root, game, badges = []) {
    if (!global.V2LiveEngine || global.__V2_PRERENDER__) return;
    const key = gameKey(game);
    const board = root.querySelector("[data-match-board]");
    const sticky = root.querySelector("[data-sticky-score]");
    if (!board || !sticky) return;

    const existing = matchWatches.get(root);
    let latest = existing?.key === key ? existing.latest : game;
    existing?.dispose();
    function updateVisibility() {
      const show = latest.status !== "scheduled" && board.getBoundingClientRect().bottom <= 0;
      sticky.setAttribute("aria-hidden", String(!show));
      root.classList.toggle("has-sticky-score", show);
    }
    global.addEventListener("scroll", updateVisibility, { passive: true });
    global.addEventListener("resize", updateVisibility);
    const view = {
      key, latest,
      dispose() {
        global.removeEventListener("scroll", updateVisibility);
        global.removeEventListener("resize", updateVisibility);
      },
      paint(snapshot) {
        latest = view.latest = snapshot;
        const html = boardContents(snapshot, badges);
        if (board.scoreHtml !== html) {
          board.innerHTML = html;
          board.scoreHtml = html;
        }
        const scored = hasLiveScore(snapshot);
        const side = (key, role) => `<span class="sticky-side"><span>${escapeHtml(snapshot[key])}${snapshot.sport !== "tennis" ? `<span class="sticky-role">（${role}）</span>` : ""}</span>${scored ? ` <b>${escapeHtml(snapshot[key + "Score"])}</b>` : ""}</span>`;
        sticky.innerHTML = `${side("away", "客")}${side("home", "主")}<span class="sticky-status">${[stateLabel(snapshot), liveProgress(snapshot) || resultLabel(snapshot)].filter(Boolean).map(escapeHtml).join("・")}</span>`;
        updateVisibility();
      },
    };
    matchWatches.set(root, view);
    view.paint(latest);
    if (existing?.key === key) return;

    watchGames([game], initial => loadHubScores(game.sport, initial), games => {
      const current = matchWatches.get(root);
      if (current?.key === key) current.paint(games.get(key));
    }, true);
  }

  async function loadHubScores(sport, initial) {
    const url = `data/${sport}-v2/hub.json`;
    if (!initial) {
      try {
        return hubGames(await loadLiveJson(url), sport);
      } catch {
        const site = await loadLiveJson("data/phase1-site.json");
        return siteGames(site, sport);
      }
    }
    const [hub, site] = await Promise.allSettled([
      loadLiveJson(url),
      loadLiveJson("data/phase1-site.json"),
    ]);
    if (hub.status === "rejected" && site.status === "rejected") throw new Error("load");
    const rows = hub.status === "fulfilled" ? hubGames(hub.value, sport) : [];
    if (site.status === "fulfilled") rows.push(...siteGames(site.value, sport));
    return rows;
  }

  function siteGames(data, sport) {
    const list = [
      ...(data.todayGames || []),
      ...Object.values(data.leagues || {}).flatMap(league =>
        [...(league.today || []), ...(league.tomorrow || []), ...(league.upcoming || [])]),
    ];
    return list.filter(row => row.sport === sport).map(row => liveGame(row, sport, data.updatedAt));
  }

  function bindMatchDetails(root) {
    root.querySelectorAll("[data-open], [data-more]").forEach(button => {
      const id = button.getAttribute("data-open") || button.getAttribute("data-more");
      button.setAttribute("aria-controls", id);
      button.addEventListener("click", () => {
        const panel = document.getElementById(id);
        if (!panel) return;
        panel.hidden = false;
        button.hidden = true;
        button.setAttribute("aria-expanded", "true");
      });
    });
    root.querySelectorAll("[data-close], [data-less]").forEach(button => {
      button.addEventListener("click", () => {
        const id = button.getAttribute("data-close") || button.getAttribute("data-less");
        const panel = document.getElementById(id);
        const open = root.querySelector(`[data-open="${id}"], [data-more="${id}"]`);
        if (!panel || !open) return;
        panel.hidden = true;
        open.hidden = false;
        open.setAttribute("aria-expanded", "false");
        open.focus({ preventScroll: true });
        const summary = open.closest("section") || open;
        summary.scrollIntoView({ block: "start" });
      });
    });
  }

  const THEME_KEY = "yc101-theme";

  function currentTheme() {
    const theme = typeof document === "undefined" ? null : document.documentElement?.getAttribute("data-theme");
    try {
      return (localStorage.getItem(THEME_KEY) || theme) === "dark" ? "dark" : "light";
    } catch (err) {
      return theme === "dark" ? "dark" : "light";
    }
  }

  function applyTheme(theme) {
    const next = theme === "dark" ? "dark" : "light";
    if (typeof document === "undefined" || !document.documentElement) return next;
    document.documentElement.setAttribute("data-theme", next);
    const meta = document.querySelector && document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute("content", next);
    const btn = document.querySelector && document.querySelector("[data-theme-toggle]");
    if (btn) btn.textContent = next === "dark" ? "淺色模式" : "深色模式";
    return next;
  }

  function bindTheme() {
    applyTheme(currentTheme());
    if (typeof document === "undefined" || !document.documentElement || !document.addEventListener) return;
    if (document.documentElement.getAttribute("data-theme-bound") === "1") return;
    document.documentElement.setAttribute("data-theme-bound", "1");
    document.addEventListener("click", (ev) => {
      const btn = ev.target && ev.target.closest ? ev.target.closest("[data-theme-toggle]") : null;
      if (!btn) return;
      const next = currentTheme() === "dark" ? "light" : "dark";
      try { localStorage.setItem(THEME_KEY, next); } catch (err) {}
      applyTheme(next);
    });
  }

  function bindNavFades() {
    if (!global.ResizeObserver || !global.MutationObserver) return;
    const root = document.getElementById("app");
    if (!root) return;
    const selector = ".site-nav .nav-tier, .live-score-nav";
    const mobile = global.matchMedia("(max-width: 759px)");
    const update = row => {
      const { clientWidth, scrollLeft, scrollWidth } = row;
      const moreStart = scrollLeft > 1;
      const moreEnd = scrollWidth - clientWidth - scrollLeft > 1;
      row.toggleAttribute("data-nav-more-start", moreStart);
      row.toggleAttribute("data-nav-more-end", moreEnd);
      if (!mobile.matches) return;

      const start = row.getBoundingClientRect().left + row.clientLeft;
      const end = start + clientWidth;
      row.querySelectorAll("a").forEach(link => {
        const { left, right } = link.getBoundingClientRect();
        link.toggleAttribute("data-nav-clipped", (moreStart && left < start - 1) || (moreEnd && right > end + 1));
      });
    };
    const resize = new global.ResizeObserver(entries => {
      entries.forEach(({ target }) => update(target));
    });
    const observeRows = () => {
      resize.disconnect();
      root.querySelectorAll(selector).forEach(row => {
        update(row);
        resize.observe(row);
      });
    };
    root.addEventListener("scroll", event => {
      if (event.target.matches(selector)) update(event.target);
    }, { capture: true, passive: true });
    // Hub tabs and single-game loading can replace the navigation inside #app.
    new global.MutationObserver(observeRows).observe(root, { childList: true });
    mobile.addEventListener("change", observeRows);
    observeRows();
  }

  function siteNav(current) {
    const item = (href, label) => `<a href="${href}"${current === href ? ' aria-current="page"' : ""}>${label}</a>`;
    const themeLabel = currentTheme() === "dark" ? "淺色模式" : "深色模式";
    return `<div class="top-bar">
      <a class="brand" href="index-v2.html">運彩101</a>
      <button type="button" class="theme-toggle" data-theme-toggle>${themeLabel}</button>
    </div>
    <nav class="site-nav" aria-label="全站導覽">
      <div class="nav-tier"><span class="nav-label">全站入口</span>
        ${item("index-v2.html", "首頁")}
        ${item("live-scores.html", "即時比分")}
        ${item("analysis-v2.html", "運彩分析")}
        ${item("methodology-v2.html", "資料來源與統計方法")}
      </div>
      <div class="nav-tier"><span class="nav-label">球種總覽</span>
        ${item("basketball-v2-hub.html", "籃球總覽")}
        ${item("football-v2-hub.html", "足球總覽")}
        ${item("tennis-v2-hub.html", "網球總覽")}
        ${item("nhl-v2.html", "NHL 北美冰球")}
        ${item("nfl-v2.html", "NFL 美式足球")}
      </div>
      <div class="nav-tier"><span class="nav-label">主力聯賽</span>
        ${item("nba-v2.html", "NBA 美國職籃")}
        ${Object.entries(FOOTBALL_LEAGUE_PAGES).map(([key, id]) => item(`${key}-v2.html`, LEAGUE_LABELS[id])).join("\n        ")}
        ${item("nhl-v2.html", "NHL 北美冰球")}
        ${item("atp-v2.html", "ATP 男子職網")}
        ${item("wta-v2.html", "WTA 女子職網")}
        ${item("bundesliga-standings-v2.html", "德甲積分榜")}
        ${item("tennis-rankings-v2.html", "ATP／WTA 世界排名")}
      </div>
    </nav>`;
  }

  if (typeof document !== "undefined" && document.addEventListener) {
    document.addEventListener("DOMContentLoaded", bindTheme);
    document.addEventListener("DOMContentLoaded", bindNavFades);
  }

  function statGrid(entries, scope) {
    const cells = entries.filter(([, value]) => hasValue(value)).map(([label, value]) => {
      const text = escapeHtml(value)
        .replace(/％(（\d+／\d+）)/g, '％<wbr><span class="stat-fraction">$1</span>');
      return `<span class="stat-cell"><span class="stat-label">${escapeHtml(label)}</span><strong class="stat-value">${text}</strong></span>`;
    }).join("");
    return cells ? `${scope ? `<span class="stat-scope">${escapeHtml(scope)}</span>` : ""}<span class="stat-grid">${cells}</span>` : "";
  }

  function oddsStats(text) {
    const [main, win] = missingText(text).split(/(?:^|；)獨贏 /);
    const [spread, total] = main.split(/(?:^|、|　)大小 /);
    const wins = win ? win.split("、").map(line => {
      const match = /^(.*) (\d+(?:\.\d+)?)$/.exec(line);
      return match ? [`獨贏・${match[1]}`, match[2]] : ["獨贏", line];
    }) : [];
    return statGrid([[total ? "讓分" : "盤口", spread], ["大小", total], ...wins], "國際盤");
  }

  function lotteryOdds(text) {
    if (!hasValue(text)) return "";
    const parts = String(text).split(/(?:^|；)獨贏 /);
    const cells = [];
    for (const part of parts[0].split("、").filter(Boolean)) {
      if (part.startsWith("大小 ")) cells.push(["大小", part.slice(3)]);
      else cells.push(["讓分", part]);
    }
    if (parts[1]) {
      for (const line of parts[1].split("、")) {
        const match = /^(.*) (\d+(?:\.\d+)?)$/.exec(line);
        cells.push(match ? ["不讓分・" + match[1], match[2]] : ["不讓分", line]);
      }
    }
    return statGrid(cells, "台灣運彩盤");
  }

  function marketCounts(text, labels, fallback) {
    const matches = [...String(text ?? "").matchAll(/(\d+) (開大|開小|過|倒|走|大|小)(?=\s|$)/g)];
    return matches.length && matches.map(match => match[1]).join("|") === (String(text).match(/\d+/g) || []).join("|")
      ? matches.map(([, value, label]) => [labels[label] || label, value])
      : [[fallback, text]];
  }

  function marketStats(spread, total, scope) {
    return statGrid([...marketCounts(spread, { 過: "讓分過", 倒: "讓分倒", 走: "讓分走" }, "讓分"),
      ...marketCounts(total, { 大: "開大", 小: "開小", 走: "大小走" }, "大小")], scope);
  }

  // 區塊標題已寫明統計範圍時，底下的細項不再重複同一個範圍。
  function dedupeScopeLabels(html) {
    const source = String(html ?? "");
    const tokens = source.match(/<!--[\s\S]*?-->|<[^>]*>|[^<]+/g) || [];
    const voids = new Set(["br","hr","img","input","meta","link","wbr","source"]);
    const stack = [];
    let levels = {};
    let local = null;
    let currentSection = null;
    const scopeRe = /本季全季|全季|本季|上季|前季|三季|近\s*\d+\s*場|近十場/g;
    const norm = s => s.replace(/\s+/g, "").replace("近十場","近10場");
    function scopes(text) {
      const t = String(text).replace(/（[主客]）/g, "");
      const out = new Set();
      for (const m of t.matchAll(scopeRe)) {
        const v = norm(m[0]);
        out.add(v === "本季全季" ? "全季" : v === "本季" ? "本季" : v);
        if (v === "本季全季") out.add("本季");
      }
      return [...out];
    }
    function single(title) {
      const ss = scopes(title);
      if (!ss.length) return null;
      if (/與全季|全季與|本季與|、上季、前季/.test(title)) {
        // Mixed headings still distinguish items; only a single uniform scope is inherited.
        if (!/^本季全季$/.test(title)) return {scope:"mixed", aliases:[]};
      }
      const distinct = new Set(ss);
      if (title.includes("本季全季")) { distinct.delete("本季"); distinct.add("全季"); }
      if (distinct.size > 1) return {scope:"mixed", aliases:[]};
      const scope = [...distinct][0];
      const aliases = scope === "全季" || scope === "本季" ? ["本季全季","全季","本季"] : [scope];
      return {scope, aliases};
    }
    function active() {
      if (local) return local;
      const keys = Object.keys(levels).map(Number).sort((a,b)=>b-a);
      for (const k of keys) if (levels[k]) return levels[k];
      return null;
    }
    function strip(text, ctx, isHeading=false) {
      if (!ctx || ctx.scope === "mixed") return text;
      const t = text.trim();
      if (!t) return text;
      let out = t;
      const aliases = ctx.aliases;
      for (const a of aliases) {
        const pat = a.replace("近", "近").replace(/(\d+)/, "$1");
        const rxPat = /^近(\d+)場$/.test(a) ? "近\\s*" + a.match(/\d+/)[0] + "\\s*場" + (a === "近10場" ? "|近十場" : "") : pat;
        const prefix = new RegExp("^(?:" + rxPat + ")[　\\s]*");
        if (out === a || new RegExp("^(?:" + rxPat + ")$").test(out)) { out = ""; break; }
        if (prefix.test(out)) {
          const rest = out.replace(prefix, "");
          // Keep labels such as 全季與... or 近 5 場... when they introduce another scope.
          if (!rest || /^(與|和|、|及)/.test(rest)) return text;
          out = rest;
          break;
        }
        const paren = new RegExp("（(?:" + rxPat + ")）");
        if (paren.test(out)) { out = out.replace(paren, ""); break; }
        const parenPrefix = new RegExp("（(?:" + rxPat + ")[　\\s]*(?=\\d+\\s*場）)");
        if (parenPrefix.test(out)) { out = out.replace(parenPrefix, "（"); break; }
        const parenNumber = new RegExp("（(?:" + rxPat + ")[　\\s]*(?=\\d+\\s*場)");
        if (parenNumber.test(out) && isHeading) { out = out.replace(parenNumber, "（"); break; }
        const suffix = new RegExp("[　\\s]+(?:" + rxPat + ")$");
        if (suffix.test(out)) { out = out.replace(suffix, ""); break; }
        if (/聯盟平均基準|樣本$/.test(out)) {
          const mid = new RegExp("(?:" + rxPat + ")");
          if (/^(英超|西甲|義甲|意甲|德甲|法甲|歐冠|NBA)?/.test(out) && /^(?:英超|西甲|義甲|意甲|德甲|法甲|歐冠|NBA\s*)?(?:全季|本季)(?:樣本|聯盟平均基準)$/.test(out) && mid.test(out)) {
            out = out.replace(mid, "");
            break;
          }
        }
      }
      if (out === t) return text;
      const start = text.indexOf(t);
      return text.slice(0,start) + out + text.slice(start+t.length);
    }

    // Find complete heading elements first so nested text (e.g. player role) is included.
    const headingMap = new Map();
    for (let i=0;i<tokens.length;i++) {
      const m = tokens[i].match(/^<(h[2-5]|div|article)\b([^>]*)>/i);
      if (!m) continue;
      const tag=m[1].toLowerCase();
      const cls=(m[2].match(/\bclass="([^"]*)"/)||[])[1]||"";
      const classes=cls.split(/\s+/);
      let level=0;
      if (/^h[2-5]$/.test(tag)) level=Number(tag[1]);
      else if (classes.includes("sub-head")) level=3;
      else if (classes.includes("dual-who")) level=5;
      else if (classes.includes("compare-head")) level=4;
      if (!level) continue;
      let depth=1,j=i+1,inner="";
      for (;j<tokens.length;j++) {
        const o=tokens[j].match(/^<([a-z][\w-]*)\b/i);
        const c=tokens[j].match(/^<\/([a-z][\w-]*)\b/i);
        if (o && o[1].toLowerCase()===tag) depth++;
        if (c && c[1].toLowerCase()===tag && --depth===0) break;
        inner += tokens[j].startsWith("<") ? " " : tokens[j];
      }
      headingMap.set(i,{tag,level,end:j,title:inner.trim().replace(/\s+/g," "),compare:classes.includes("compare-head")});
    }

    for (let i=0;i<tokens.length;i++) {
      const tok=tokens[i];
      if (tok.startsWith("<!--")) continue;
      const close=tok.match(/^<\/([a-z][\w-]*)/i);
      if (close) {
        const tag=close[1].toLowerCase();
        for(let k=stack.length-1;k>=0;k--) if(stack[k].tag===tag){stack.length=k;break;}
        if(tag==="section"){levels={};local=null;currentSection=null;}
        continue;
      }
      const open=tok.match(/^<([a-z][\w-]*)\b([^>]*)>/i);
      if(open){
        const tag=open[1].toLowerCase();
        const cls=(open[2].match(/\bclass="([^"]*)"/)||[])[1]||"";
        if(tag==="section"){levels={};local=null;currentSection=i;}
        const h=headingMap.get(i);
        if(h){
          const parent=(()=>{
            const keys=Object.keys(levels).map(Number).filter(k=>k<h.level).sort((a,b)=>b-a);
            for(const k of keys)if(levels[k])return levels[k];
            return null;
          })();
          const own=single(h.title);
          if(parent && parent.scope!=="mixed"){
            for(let j=i+1;j<h.end;j++){
              if(tokens[j].startsWith("<") || !tokens[j].trim())continue;
              if(h.compare){
                tokens[j]=strip(tokens[j],parent,true);
              } else {
                tokens[j]=strip(tokens[j],parent,true);
              }
            }
          }
          if(!h.compare){
            for(const k of Object.keys(levels))if(Number(k)>=h.level)delete levels[k];
            if(own)levels[h.level]=own;
            local=null;
          } else if(own && !parent){
            for(const k of Object.keys(levels))if(Number(k)>=4)delete levels[k];
            levels[4]=own;
          }
        }
        if(!voids.has(tag) && !/\/\s*>$/.test(tok))stack.push({tag,cls,index:i});
        continue;
      }
      if(tok.startsWith("<") || !tok.trim())continue;
      const el=stack[stack.length-1];
      if(!el)continue;
      if(stack.some(x=>/^h[2-5]$/.test(x.tag)||headingMap.has(x.index)))continue;
      const classes=el.cls.split(/\s+/);
      const t=tok.trim();
      const isScope=classes.includes("stat-scope");
      if(isScope){
        const ctx=active();
        const own=single(t);
        const trimmed=strip(tok,ctx);
        tokens[i]=trimmed;
        // A standalone repeated scope badge is removed entirely.
        if(!trimmed.trim()){
          const idx=el.index;
          tokens[idx]="";tokens[i]="";
          if(tokens[i+1] && /^<\//.test(tokens[i+1]))tokens[i+1]="";
        }
        if(own && own.scope!=="mixed" && ctx && ctx.scope!=="mixed" && !ctx.aliases.includes(own.scope)) local=own;
        else if(!ctx && own && own.scope!=="mixed") {
          // Keep the badge itself as the scope declaration for its own grid.
          local=null;
        } else local=null;
        continue;
      }
      const ctx=active();
      if(!ctx || ctx.scope==="mixed")continue;
      const isValue=classes.includes("val")||classes.includes("stat-value");
      if(ctx.aliases.includes("全季")){
        let changed=tok;
        if(isScope && /全季樣本$/.test(t))changed=tok.replace(/全季樣本$/,"樣本");
const earlyIsNote=el.tag==="p"&&classes.includes("note");
        if(earlyIsNote){
          changed=changed.replace(/^(\s*)全季有時間資料的進球/,"$1有時間資料的進球");
          changed=changed.replace(/樣本都是本季(.+?)全季場次。/,"樣本都是$1場次。");
        }
        if(!isValue && classes.includes("lab") && ["全季已踢","全季剩餘"].includes(t))changed=tok.replace("全季","");
        if(changed!==tok){tokens[i]=changed;continue;}
      }
      const isLabel=el.tag==="small"||el.tag==="th"||classes.some(c=>["lab","stat-label","who","dual-who"].includes(c)) || stack.some(x=>x.cls.split(/\s+/).includes("lab"));
      const isWhen=classes.includes("when");
      const isNote=el.tag==="p"&&classes.includes("note");
      if(isValue){
        // Preserve numeric values; only remove a repeated scope from sample counts.
        if(/（[^）]*\d+\s*場）/.test(t)){
          let changed=tok;
          for(const a of ctx.aliases){
            if(["全季","本季","上季","前季"].includes(a)) changed=changed.replace(new RegExp("（"+a+"[ 　]*(?=\\d+\\s*場）)","g"),"（");
          }
          tokens[i]=changed;
        }
      } else if(isLabel){
        const changed=strip(tok,ctx);
        if(changed.trim())tokens[i]=changed;
      } else if(isWhen){
        if(/（(?:全季|本季)）$/.test(t))tokens[i]=strip(tok,ctx);
      } else if(isNote){
        if(ctx.aliases.includes(t)){
          tokens[el.index]="";tokens[i]="";
          if(tokens[i+1]&&/^<\//.test(tokens[i+1]))tokens[i+1]="";
        } else if(t.length<30){
          let changed=tok;
          for(const a of ctx.aliases){
            if(["全季","本季"].includes(a)){
              // Team-only labels such as 「塞爾提克全季」.
              const re=new RegExp("^(\\s*[^\\s，。：；]{2,15})"+a+"(\\s*)$");
              if(re.test(changed) && !/[0-9]/.test(t))changed=changed.replace(re,"$1$2");
            }
          }
          tokens[i]=changed;
        }
      } else if(classes.includes("tag-pill")){
        // Leave descriptive pills unchanged here.
      }
    }
    return tokens.join("");
  }

  global.V2Common = {
    dedupeScopeLabels,
    statGrid, oddsStats, lotteryOdds, marketCounts, marketStats,
    bindHubTabs, siteNav, bindTheme, applyTheme,
    liveGame, previewGame, matchBoard, liveGameLink, watchHub, watchMatch, watchGames, paintGameLinks, bindMatchDetails,
    SITE, BRAND, ODDS_NOTE, LEAGUE_LABELS, FOOTBALL_LEAGUE_PAGES, PAGE_SEO, TITLE_WIDTH_LIMIT,
    leagueLabel, mdDate, isoDate, kickoffStamp, sortByKickoff, isFinishedGame, sortUpcomingFirst, renderHubGameGroups,
    pageSeo, serpWidth, fitTitle, headingFromTitle, clockOf, taiwanStamp, tennisLeagueLabel,
    numericLotteryCode, basketballTitle, footballTitle, hockeyTitle, tennisTitle,
    basketballSeo, footballSeo, hockeySeo, tennisSeo, matchHeading,
    gameTitle, gameHeading, hubTitle, absUrl, setHead, hasValue, missingText, locationText, scoreLineNamed,
  };
})(typeof window !== "undefined" ? window : globalThis);
