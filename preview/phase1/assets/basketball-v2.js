(function (global) {
  const stats = (...args) => global.V2Common.statGrid(...args);
  const n = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v))) ? null : Number(v).toFixed(d).replace(/\.0$/, d === 0 ? "" : "");
  const withUnit = (value, unit) => value == null ? null : `${value} ${unit}`;
  const ni = (v) => (v === null || v === undefined) ? null : String(v);
  const has = (v) => v !== null && v !== undefined && v !== "";
  const pair = (obj) => obj && has(obj.scored) && has(obj.conceded) ? stats([["得分", n(obj.scored)], ["失分", n(obj.conceded)]]) : null;
  const displayName = (name) => {
    if (!name) return "";
    if (/[A-Za-z]/.test(String(name))) return String(name);
    const text = String(name).replace(/・/g, "·").replace(/．/g, "·");
    if (text.includes("·") || text.length < 6) return text;
    const cut = text.length <= 7 ? 3 : 4;
    return `${text.slice(0, cut)}·${text.slice(cut)}`;
  };

  function namedScore(leftName, leftScore, rightName, rightScore) {
    const leftWin = Number(leftScore) > Number(rightScore);
    const rightWin = Number(rightScore) > Number(leftScore);
    const left = leftWin ? `<b>${leftName}</b>` : leftName;
    const right = rightWin ? `<b>${rightName}</b>` : rightName;
    const mark = leftWin ? `（${leftName}勝）` : rightWin ? `（${rightName}勝）` : "（平手）";
    return `${left} ${leftScore} 比 ${rightScore} ${right}<span class="win-mark">${mark}</span>`;
  }

  function leagueName(data) {
    const C = global.V2Common;
    return (C && C.leagueLabel(data.game.leagueId || data.game.league)) || data.game.league;
  }

  function compareHead(data) {
    const away = data.compareHeader?.away || `${data.game.away.name}（客）`;
    const home = data.compareHeader?.home || `${data.game.home.name}（主）`;
    return `<div class="compare-head">
      <div class="away">${away}</div>
      <div class="mid" aria-hidden="true"></div>
      <div class="home">${home}</div>
    </div>`;
  }

  function metric(label, away, home, note) {
    if (!has(away) && !has(home)) return "";
    return `<div class="metric">
      <div class="val away">${has(away) ? away : ""}</div>
      <div class="lab">${label}${note ? `<small>${note}</small>` : ""}</div>
      <div class="val home">${has(home) ? home : ""}</div>
    </div>`;
  }

  function scoredCard(title, awayAvg, homeAvg, awayName, homeName) {
    if (!awayAvg && !homeAvg) return "";
    return `<h3>${title}</h3>
      <div class="pair">
        <div class="side away"><div class="who">${awayName}</div>
          <div class="nums"><div><small>得分</small><b>${n(awayAvg?.scored) || ""}</b></div><div><small>失分</small><b>${n(awayAvg?.conceded) || ""}</b></div></div>
        </div>
        <div class="mid">對照</div>
        <div class="side home"><div class="who">${homeName}</div>
          <div class="nums"><div><small>得分</small><b>${n(homeAvg?.scored) || ""}</b></div><div><small>失分</small><b>${n(homeAvg?.conceded) || ""}</b></div></div>
        </div>
      </div>`;
  }

  function h2hCard(g, names) {
    const away = names[g.awayKey], home = names[g.homeKey];
    const ot = g.overtime ? `延長賽，正規時間 ${namedScore(away, g.regAway, home, g.regHome)}` : "";
    const old = g.oldFormat ? "　舊賽制" : "";
    return `<article class="game">
      <div class="row"><span class="when">${g.taiwanDate}　${g.season}${old}</span><span class="when">${g.winner === g.awayKey ? away : home}勝</span></div>
      <div class="when">${away} 客場　${home} 主場</div>
      <div class="score">${namedScore(away, g.awayScore, home, g.homeScore)}</div>
      ${stats([["合計", `${g.total} 分`], ["分差", `${g.margin} 分`]])}${ot ? `<div class="when">${ot}</div>` : ""}
    </article>`;
  }

  function recentList(team) {
    if (!team.recentScores || !team.recentScores.length) return "";
    const table = `<div class="scroll recent-table"><table>
      <thead><tr><th>日期</th><th>場地</th><th>對手</th><th>比分</th></tr></thead>
      <tbody>${team.recentScores.map(r => `<tr>
        <td>${r.taiwanDate}</td><td>${r.side}</td><td>${r.opp || ""}</td>
        <td>${namedScore(team.name, r.scored, r.opp || "對手", r.conceded)}${r.overtime ? "，延長" : ""}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
    const cards = `<div class="recent-cards">${team.recentScores.map(r => `<article class="recent-card">
      <div class="recent-meta">${r.taiwanDate}　${r.side}　${r.opp || ""}</div>
      <div class="recent-score">${namedScore(team.name, r.scored, r.opp || "對手", r.conceded)}${r.overtime ? "，延長" : ""}</div>
    </article>`).join("")}</div>`;
    return `${table}${cards}`;
  }


  function qualityCell(pack) {
    if (!pack || !pack.games) return "";
    const avg = pack.avg || {};
    return stats([
      ["戰績", pack.record],
      ["平均得分", n(avg.scored)],
      ["平均失分", n(avg.conceded)],
      ["場數", `${pack.games} 場`],
    ]);
  }

  function starterText(team) {
    const st = team.starters;
    if (!st) return "";
    if (!st.changed) return st.text || "上一場先發與前一場相同";
    const bits = [];
    if (st.entered && st.entered.length) bits.push(`新進先發 ${st.entered.map(displayName).join("、")}`);
    if (st.left && st.left.length) bits.push(`退出先發 ${st.left.map(displayName).join("、")}`);
    return bits.join("；") || "先發有變動";
  }

  function storedBasketballBlock(data) {
    const away = data.away, home = data.home;
    const quality = (away.quality && (away.quality.above || away.quality.below)) || (home.quality && (home.quality.above || home.quality.below));
    const starters = away.starters || home.starters;
    const prev = away.prev5 || home.prev5;
    if (!quality && !starters && !prev) return "";
    return `<section class="block" id="stored-form">
      <h2>對強弱隊、先發變動與近況變化</h2>
      ${quality ? `<h3>對勝率五成以上球隊</h3>${compareHead(data)}
        ${metric("全季戰績", qualityCell(away.quality && away.quality.above), qualityCell(home.quality && home.quality.above))}
        <h3>對勝率五成以下球隊</h3>${compareHead(data)}
        ${metric("全季戰績", qualityCell(away.quality && away.quality.below), qualityCell(home.quality && home.quality.below))}` : ""}
      ${starters ? `<h3>先發變動</h3>${compareHead(data)}
        ${metric("上一場對前一場", starterText(away), starterText(home))}` : ""}
      ${prev ? `<h3>近五場與前五場</h3>${compareHead(data)}
        ${metric("近五場戰績", away.last5 ? away.last5.record : "", home.last5 ? home.last5.record : "")}
        ${metric("近五場淨勝分", away.last5 ? n(away.last5.net) : "", home.last5 ? n(home.last5.net) : "")}
        ${metric("前五場戰績", away.prev5 ? away.prev5.record : "", home.prev5 ? home.prev5.record : "")}
        ${metric("前五場淨勝分", away.prev5 ? n(away.prev5.net) : "", home.prev5 ? n(home.prev5.net) : "")}` : ""}
    </section>`;
  }

  function injuryBlock(team, leagueId) {
    if (team.injuries && team.injuries.length) {
      return `<div class="chips">${team.injuries.map(i =>
        `<span class="chip ${i.status === "缺陣" ? "out" : "dtd"}">${displayName(i.name)}　${i.status}</span>`
      ).join("")}</div>`;
    }
    if (team.recentMissed && team.recentMissed.length) {
      return `<p>近三場突然沒上場：${team.recentMissed.map(displayName).join("、")}</p>`;
    }
    if (["ncaam", "cba", "easl"].includes(leagueId)) return `<p class="empty">${team.name}：暫無傷兵資料來源</p>`;
    return `<p class="empty">${team.name}目前沒有列上傷兵名單的球員</p>`;
  }

  function restText(team) {
    const r = team.rest;
    if (!r || r.restDays === null || r.restDays === undefined) return "";
    const previous = r.lastTaiwanDate ? `${r.lastTaiwanDate} ${r.lastSide || ""} 對 ${r.lastOpp || ""}` : "";
    const city = r.lastCity && !/[A-Za-z]/.test(r.lastCity) ? r.lastCity : "";
    return stats([["完整休息", `${r.restDays} 天`], ["距上一場", withUnit(n(r.hoursSince), "小時")],
      ["連兩天出賽", r.backToBack ? "是" : "否"], ["近 7 天", `${r.gamesLast7} 場`], ["近 10 天", `${r.gamesLast10} 場`],
      ...(previous ? [["上一場", previous]] : []), ...(city ? [["上一場城市", city]] : [])], team.name);
  }

  function atsStats(team, data) {
    const a = team.ats;
    if (!a || !a.spreadCounted) return "";
    const s = a.spread, t = a.total;
    return stats([["讓分過", s.over], [`讓分${a.missLabel || data?.atsCopy?.miss || "倒"}`, s.under],
      ...(s.push ? [["讓分走", s.push]] : []),
      ...(a.totalCounted ? [["大分", t.over], ["小分", t.under], ...(t.push ? [["大小走", t.push]] : [])] : [])],
    `${team.name}近 ${a.sample} 場國際盤`);
  }

  function playerTable(team) {
    if (!team.players || !team.players.length) return "";
    return `<div class="scroll"><table>
      <thead><tr><th>球員</th><th class="num">場次</th><th class="num">先發</th><th class="num">分鐘</th><th class="num">得分</th><th class="num">籃板</th><th class="num">助攻</th><th class="num">三分命中</th><th class="num">近三場分鐘</th><th class="num">近三場出手</th><th class="num">前三場出手</th></tr></thead>
      <tbody>${team.players.map(p => `<tr>
        <td>${displayName(p.name)}</td><td class="num">${p.games}</td><td class="num">${p.starts}</td>
        <td class="num">${n(p.mpg) || ""}</td><td class="num">${n(p.ppg) || ""}</td><td class="num">${n(p.rpg) || ""}</td>
        <td class="num">${n(p.apg) || ""}</td><td class="num">${n(p.tpm) || ""}</td><td class="num">${n(p.last3Minutes) || ""}</td>
        <td class="num">${p.last3Fga ?? ""}</td><td class="num">${p.prev3Fga ?? ""}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  }

  function h2hDetail(g, names) {
    const away = names[g.awayKey], home = names[g.homeKey];
    const labels = ["一", "二", "三", "四", "五", "六"];
    const q = (arr, name) => stats(arr.map((v, i) => [`第${labels[i] || (i + 1)}節`, v]), name);
    const halfA = g.awayPeriods && g.awayPeriods.length >= 2 ? (g.awayPeriods.length >= 4 ? g.awayPeriods[0] + g.awayPeriods[1] : g.awayPeriods[0]) : null;
    const halfH = g.homePeriods && g.homePeriods.length >= 2 ? (g.homePeriods.length >= 4 ? g.homePeriods[0] + g.homePeriods[1] : g.homePeriods[0]) : null;
    return `<article class="game">
      <div class="when">${g.taiwanDate}　${g.season}${g.oldFormat ? "　舊賽制" : ""}</div>
      <div class="score">${namedScore(away, g.awayScore, home, g.homeScore)}<span class="score-tag">${g.overtime ? "含延長賽" : "正規時間結束"}</span></div>
      ${g.overtime ? `<div class="when">正規時間 ${namedScore(away, g.regAway, home, g.regHome)}</div>` : ""}
      ${g.awayPeriods && g.awayPeriods.length ? `${q(g.awayPeriods, away)}` : ""}
      ${g.homePeriods && g.homePeriods.length ? `${q(g.homePeriods, home)}` : ""}
      ${halfA !== null ? `<div class="when">上半場 ${namedScore(away, halfA, home, halfH)}</div>${stats([["合計", `${g.total} 分`], ["分差", `${g.margin} 分`]])}` : ""}
    </article>`;
  }

  function lineText(data) {
    const line = data.lines?.international || {};
    const spread = line.spreadHome;
    if (spread !== null && spread !== undefined && line.total) {
      const side = spread < 0 ? `${data.game.home.name} -${Math.abs(spread)}` : spread > 0 ? `${data.game.away.name} -${spread}` : "平手";
      return `<span>${stats([["讓分", side], ["大小", `${line.total} 分`]], "國際盤")}</span>`;
    }
    return "";
  }

  function missingNote(data, text) {
    return (data.missingNotes || []).some(x => x.includes(text)) ? `<p class="note">本聯賽未提供該項公開統計</p>` : "";
  }

  function estimatedNote(text) {
    if (!text) return "";
    return text
      .replace("進攻效率、防守效率、比賽節奏", "進攻節奏快慢")
      .replace("比賽節奏", "進攻節奏快慢")
      .replace("比賽快慢", "進攻節奏快慢");
  }

  function commonGameLine(g, teamName, oppName) {
    const left = g.team || teamName;
    const right = g.opp || oppName;
    return `${g.taiwanDate} ${g.side} ${namedScore(left, g.scored, right, g.conceded)}`;
  }

  function commonOpponentsBlock(data) {
    if (!data.commonOpponents || !data.commonOpponents.length) return "";
    const awayLabel = data.compareHeader?.away || `${data.away.name}（客）`;
    const homeLabel = data.compareHeader?.home || `${data.home.name}（主）`;
    const rows = data.commonOpponents.slice(0, 5);
    const table = `<div class="scroll common-table"><table>
      <thead><tr><th>對手</th><th>${awayLabel}</th><th>${homeLabel}</th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td>${r.oppName}</td>
        <td>${r.awayTeam.record}<div class="note">${(r.awayTeam.games || []).map(g => commonGameLine(g, data.away.name, r.oppName)).join("；")}</div></td>
        <td>${r.homeTeam.record}<div class="note">${(r.homeTeam.games || []).map(g => commonGameLine(g, data.home.name, r.oppName)).join("；")}</div></td>
      </tr>`).join("")}</tbody>
    </table></div>`;
    const cards = `<div class="common-cards">${rows.map(r => `<article class="common-card">
      <h4 class="common-opp">${r.oppName}</h4>
      <div class="common-sides">
        <div class="common-side away">
          <div class="who">${awayLabel}</div>
          <div class="record">${r.awayTeam.record}</div>
          <div class="games">${(r.awayTeam.games || []).map(g => `<div class="game-line"><span>${commonGameLine(g, data.away.name, r.oppName)}</span></div>`).join("")}</div>
        </div>
        <div class="common-side home">
          <div class="who">${homeLabel}</div>
          <div class="record">${r.homeTeam.record}</div>
          <div class="games">${(r.homeTeam.games || []).map(g => `<div class="game-line"><span>${commonGameLine(g, data.home.name, r.oppName)}</span></div>`).join("")}</div>
        </div>
      </div>
    </article>`).join("")}</div>`;
    return `<h3>共同對手（全季，最近五隊）</h3>${table}${cards}`;
  }

  function marginBlock(data) {
    const a = data.away.marginDist, h = data.home.marginDist;
    if (!a || !h) return "";
    return `<h3>全季勝分差分布</h3>
      ${compareHead(data)}
      ${metric("贏 1–5 分", ni(a.win1to5), ni(h.win1to5))}
      ${metric("贏 6–10 分", ni(a.win6to10), ni(h.win6to10))}
      ${metric("贏 11 分以上", ni(a.win11plus), ni(h.win11plus))}
      ${metric("輸 1–5 分", ni(a.loss1to5), ni(h.loss1to5))}
      ${metric("輸 6–10 分", ni(a.loss6to10), ni(h.loss6to10))}
      ${metric("輸 11 分以上", ni(a.loss11plus), ni(h.loss11plus))}`;
  }

  function withWithoutStats(teamName, lead, block) {
    const group = (pack, scope) => stats([["戰績", pack.record], ["場次", pack.games],
      ["場均得分", n(pack.avg?.scored)], ["場均失分", n(pack.avg?.conceded)]], scope);
    return `<h4>${teamName}・${displayName(lead)}</h4>${group(block.with, "有打")}
      ${block.without?.games ? group(block.without, "沒打") : '<p class="note">本季沒有缺陣場次</p>'}`;
  }

  function seasonStats(team) {
    if (!team.season?.record) return "";
    return `<h3>${team.name}全季戰績</h3>${stats([["戰績", team.season.record], ["已打", `${team.season.games} 場`],
      ...(team.sameVenue?.record ? [[`同為${team.sameVenueLabel}戰績`, team.sameVenue.record]] : [])])}`;
  }

  function venueStats(team) {
    if (!team.home?.record) return "";
    return stats([["主場戰績", team.home.record], ["主場場次", team.home.games],
      ["客場戰績", team.away?.record], ["客場場次", team.away?.games]], team.name);
  }

  function previousStats(team) {
    if (!team.rest) return "";
    return stats([[`連續${team.rest.thisSide}`, `第 ${team.rest.venueStreak} 場`],
      ["上一場延長", team.rest.lastOvertime ? "有" : "沒有"],
      ...(team.players || []).slice(0, 3).map(p => [`${displayName(p.name)}上場`, withUnit(n(p.lastGameMinutes), "分鐘")])], team.name);
  }

  function renderGame(data, root) {
    const names = { [data.game.away.key]: data.game.away.name, [data.game.home.key]: data.game.home.name };
    const avg = data.leagueAverage || {};
    const qLabels = (data.away.quarters?.slots === 2) ? ["上半場", "下半場"] : ["第一節", "第二節", "第三節", "第四節"];
    const line = lineText(data);
    const restAway = restText(data.away);
    const restHome = restText(data.home);
    const atsAway = atsStats(data.away, data);
    const atsHome = atsStats(data.home, data);
    const C = global.V2Common;
    const game = C.previewGame(data, "basketball");
    const badges = [data.game.away.badge, data.game.home.badge];
    const league = leagueName(data);
    const seo = C.basketballSeo(data);
    const heading = seo.heading;
    C.setHead({
      title: seo.title,
      description: seo.description,
      canonical: C.absUrl(`basketball-v2-preview.html?league=${encodeURIComponent(data.game.leagueId)}&game=${encodeURIComponent(data.game.id)}`),
    });
    root.innerHTML = `
      ${C.siteNav("basketball-v2-preview.html")}
      <div class="topbar"><a href="basketball-v2-hub.html">回聯賽總覽</a><span>${league}</span></div>
      <header class="hero">
        <div class="league"><span>${league}　${data.game.season}</span><span>${data.game.format}</span></div>
        <h1 class="match-heading">${C.matchHeading(heading, game, C.leagueLabel(data.game.leagueId || data.game.league))}</h1>
        ${C.matchBoard(game, badges)}
        <div class="meta">${data.game.venue && !/[A-Za-z]/.test(data.game.venue) ? `<span>場館　${data.game.venue}</span>` : ""}${data.game.city && !/[A-Za-z]/.test(data.game.city) ? `<span>城市　${data.game.city}</span>` : ""}</div>
        <div class="lines">${line}<span>運彩盤　${data.lines?.taiwan?.status || "待公布"}</span></div>
        <p class="note">${C.ODDS_NOTE}</p>
      </header>

      <section class="block" id="h2h">
        <h2>兩隊近三年交手</h2>
        <p class="note">含今年、去年、前年。比分以終場為準，有延長賽會另標正規時間比分。舊賽制會另外標註。</p>
        ${data.h2h && data.h2h.length ? `<div class="h2h">${data.h2h.map(g => h2hCard(g, names)).join("")}</div>
        ${data.h2hAverageTotal !== null && data.h2hAverageTotal !== undefined ? `${stats([["交手場次", `${data.h2h.length} 場`], ["平均合計分", `${n(data.h2hAverageTotal)} 分`]])}` : ""}` : `<p class="empty">這兩隊近三年沒有公開交手紀錄</p>`}
        <button class="more" type="button" data-more="h2h-detail" aria-expanded="false">看更多明細 ▼</button>
        <div class="detail-panel" id="h2h-detail" hidden>
          <h3>交手逐場各節</h3>
          ${data.h2h && data.h2h.length ? `<div class="h2h">${data.h2h.map(g => h2hDetail(g, names)).join("")}</div>` : `<p class="empty">沒有可展開的交手明細</p>`}
          <button class="more" type="button" data-less="h2h-detail" aria-expanded="true">收合 ▲</button>
        </div>
      </section>

      <section class="block" id="form">
        <h2>傷兵名單與近況</h2>
        <h3>${data.away.name}傷兵</h3>
        ${injuryBlock(data.away, data.game.leagueId)}
        <h3>${data.home.name}傷兵</h3>
        ${injuryBlock(data.home, data.game.leagueId)}
        ${data.injuryUpdated ? `<p class="note">傷兵更新時間　${data.injuryUpdated}</p>` : missingNote(data, "傷兵")}
        <div class="split">
          <div>
            ${seasonStats(data.away)}
            ${seasonStats(data.home)}
          </div>
          <div>
            ${compareHead(data)}
            ${scoredCard("全季平均得失分", data.away.season?.avg, data.home.season?.avg, data.away.name, data.home.name)}
          </div>
        </div>
        ${scoredCard(`本場對照：${data.away.name}客場、${data.home.name}主場（全季）`, data.away.away?.avg, data.home.home?.avg, `${data.away.name}客場`, `${data.home.name}主場`)}
        ${scoredCard(`${data.away.name}全季主場與客場`, data.away.home?.avg, data.away.away?.avg, "全季主場", "全季客場")}
        ${scoredCard(`${data.home.name}全季主場與客場`, data.home.home?.avg, data.home.away?.avg, "全季主場", "全季客場")}
        ${compareHead(data)}
        ${scoredCard("近五場平均得失分", data.away.last5?.avg, data.home.last5?.avg, data.away.name, data.home.name)}
        ${scoredCard("近十場平均得失分", data.away.last10?.avg, data.home.last10?.avg, data.away.name, data.home.name)}
        ${data.away.recentScores?.length ? `<h3>${data.away.name}近五場比分</h3>${recentList(data.away)}` : ""}
        ${data.home.recentScores?.length ? `<h3>${data.home.name}近五場比分</h3>${recentList(data.home)}` : ""}
        ${restAway || restHome ? `<h3>休息與賽程</h3>${restAway}${restHome}` : ""}
        <button class="more" type="button" data-more="form-detail" aria-expanded="false">看更多明細 ▼</button>
        <div class="detail-panel" id="form-detail" hidden>
          <h3>全季主客場戰績</h3>
          ${venueStats(data.away)}
          ${venueStats(data.home)}
          <button class="more" type="button" data-less="form-detail" aria-expanded="true">收合 ▲</button>
        </div>
      </section>

      ${storedBasketballBlock(data)}

      <section class="block" id="core">
        <h2>分差、節奏與共同對手</h2>
        ${compareHead(data)}
        ${metric("全季進攻節奏快慢", n(data.away.pace), n(data.home.pace), avg.pace ? `聯盟平均 ${n(avg.pace)}` : "")}
        ${metric("全季贏球平均贏幾分", n(data.away.winMargin), n(data.home.winMargin))}
        ${metric("全季輸球平均輸幾分", n(data.away.lossMargin), n(data.home.lossMargin))}
        ${marginBlock(data)}
        ${commonOpponentsBlock(data)}
        ${data.away.quarters && data.home.quarters ? `<h3>全季各節與上下半場得分</h3>
        ${compareHead(data)}
        ${data.away.quarters.quarters.map((q, i) => metric(`全季${qLabels[i] || `第${i + 1}節`}`,
          stats([["得分", n(q.scored)], ["失分", n(q.conceded)]]),
          stats([["得分", n(data.home.quarters.quarters[i].scored)], ["失分", n(data.home.quarters.quarters[i].conceded)]]))).join("")}
        ${metric("全季上半場", pair(data.away.quarters.firstHalf), pair(data.home.quarters.firstHalf))}
        ${metric("全季下半場", pair(data.away.quarters.secondHalf), pair(data.home.quarters.secondHalf))}` : missingNote(data, "逐節")}
        ${data.away.players?.length || data.home.players?.length ? `<h3>全季主力近況</h3>
          ${data.away.players?.length ? `<p class="note">${data.away.name}全季</p>${playerTable(data.away)}` : ""}
          ${data.home.players?.length ? `<p class="note">${data.home.name}全季</p>${playerTable(data.home)}` : ""}` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        ${atsAway || atsHome ? `<div class="footline">${atsAway}${atsHome}<p class="note">只用國際盤，不含走地盤。</p></div>` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        <button class="more" type="button" data-more="details" aria-expanded="false">看更多明細 ▼</button>
      </section>

      <section class="block detail-panel" id="details" hidden>
        ${data.away.quarters && data.home.quarters ? `<h3>全季勝負分差與延長賽</h3>
        ${compareHead(data)}
        ${metric("全季五分以內場次", ni(data.away.quarters.close5), ni(data.home.quarters.close5))}
        ${metric("全季十分以上場次", ni(data.away.quarters.blow10), ni(data.home.quarters.blow10))}
        ${metric("全季延長賽場次", ni(data.away.quarters.overtime), ni(data.home.quarters.overtime))}
        ${metric("全季正規時間場均", pair(data.away.quarters.regAvg), pair(data.home.quarters.regAvg))}
        ${metric("全季含延長場均", pair(data.away.quarters.fullAvg), pair(data.home.quarters.fullAvg))}
        <h3>全季第一節領先、平手、落後</h3>
        ${compareHead(data)}
        ${metric("全季第一節", stats([["領先", data.away.quarters.q1.lead], ["平手", data.away.quarters.q1.tie], ["落後", data.away.quarters.q1.trail]]), stats([["領先", data.home.quarters.q1.lead], ["平手", data.home.quarters.q1.tie], ["落後", data.home.quarters.q1.trail]]))}
        ${data.away.last10Quarters && data.home.last10Quarters ? `<h3>近十場各節贏分</h3>${compareHead(data)}${data.away.last10Quarters.quarters.map((q, i) => metric(`${qLabels[i] || `第${i + 1}節`}近十場`, `${q.wins} 勝 ${q.losses} 敗 ${q.ties} 平`, `${data.home.last10Quarters.quarters[i].wins} 勝 ${data.home.last10Quarters.quarters[i].losses} 敗 ${data.home.last10Quarters.quarters[i].ties} 平`)).join("")}` : ""}` : ""}
        ${data.away.factors && data.home.factors ? `<h3>全季投籃、籃板與失誤</h3>
        ${compareHead(data)}
        ${metric("全季投籃命中（三分加權）", data.away.factors.efg !== null ? `${n(data.away.factors.efg)}％` : null, data.home.factors.efg !== null ? `${n(data.home.factors.efg)}％` : null)}
        ${metric("全季對手投籃命中（三分加權）", data.away.factors.oppEfg !== null ? `${n(data.away.factors.oppEfg)}％` : null, data.home.factors.oppEfg !== null ? `${n(data.home.factors.oppEfg)}％` : null)}
        ${metric("全季兩分命中率", data.away.factors.twoPct !== null ? `${n(data.away.factors.twoPct)}％` : null, data.home.factors.twoPct !== null ? `${n(data.home.factors.twoPct)}％` : null)}
        ${metric("全季三分命中率", data.away.factors.threePct !== null ? `${n(data.away.factors.threePct)}％` : null, data.home.factors.threePct !== null ? `${n(data.home.factors.threePct)}％` : null)}
        ${metric("全季三分球出手比例", data.away.factors.threeShare !== null ? `${n(data.away.factors.threeShare)}％` : null, data.home.factors.threeShare !== null ? `${n(data.home.factors.threeShare)}％` : null)}
        ${metric("全季罰球命中率", data.away.factors.ftPct !== null ? `${n(data.away.factors.ftPct)}％` : null, data.home.factors.ftPct !== null ? `${n(data.home.factors.ftPct)}％` : null)}
        ${metric("全季平均罰球出手", n(data.away.factors.ftaPerGame), n(data.home.factors.ftaPerGame))}
        ${metric("全季搶回自己籃板比例", data.away.factors.orbRate !== null ? `${n(data.away.factors.orbRate)}％` : null, data.home.factors.orbRate !== null ? `${n(data.home.factors.orbRate)}％` : null)}
        ${metric("全季守住防守籃板比例", data.away.factors.drbRate !== null ? `${n(data.away.factors.drbRate)}％` : null, data.home.factors.drbRate !== null ? `${n(data.home.factors.drbRate)}％` : null)}
        ${metric("全季平均失誤", n(data.away.factors.tovPerGame), n(data.home.factors.tovPerGame))}
        ${metric("全季讓對手失誤", n(data.away.factors.oppTovPerGame), n(data.home.factors.oppTovPerGame))}
        ${metric("全季平均犯規", n(data.away.factors.foulsPerGame), n(data.home.factors.foulsPerGame))}
        ${metric("全季進球有人助攻比例", data.away.factors.astRate !== null ? `${n(data.away.factors.astRate)}％` : null, data.home.factors.astRate !== null ? `${n(data.home.factors.astRate)}％` : null)}
        ${data.away.factors.paint !== null || data.home.factors.paint !== null ? `<h3>全季禁區、快攻、失誤後得分</h3>${compareHead(data)}
          ${metric("全季禁區得分", data.away.factors.paint !== null ? stats([["得分", n(data.away.factors.paint)], ["失分", n(data.away.factors.oppPaint)]]) : null, data.home.factors.paint !== null ? stats([["得分", n(data.home.factors.paint)], ["失分", n(data.home.factors.oppPaint)]]) : null)}
          ${metric("全季快攻得分", data.away.factors.fast !== null ? stats([["得分", n(data.away.factors.fast)], ["失分", n(data.away.factors.oppFast)]]) : null, data.home.factors.fast !== null ? stats([["得分", n(data.home.factors.fast)], ["失分", n(data.home.factors.oppFast)]]) : null)}
          ${metric("全季失誤後得分", data.away.factors.ptsOffTov !== null ? stats([["得分", n(data.away.factors.ptsOffTov)], ["失分", n(data.away.factors.oppPtsOffTov)]]) : null, data.home.factors.ptsOffTov !== null ? stats([["得分", n(data.home.factors.ptsOffTov)], ["失分", n(data.home.factors.oppPtsOffTov)]]) : null)}` : ""}` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        ${data.away.scoreLeadWithWithout && data.home.scoreLeadWithWithout ? `<h3>全季得分主力有打與沒打</h3>
          ${withWithoutStats(data.away.name, data.away.scoreLead, data.away.scoreLeadWithWithout)}
          ${withWithoutStats(data.home.name, data.home.scoreLead, data.home.scoreLeadWithWithout)}` : ""}
        ${data.away.bench && data.home.bench ? `<h3>全季替補得分</h3>${compareHead(data)}
          ${metric("全季替補平均得分", n(data.away.bench.bench), n(data.home.bench.bench))}
          ${metric("全季替補得分比例", `${n(data.away.bench.share)}％`, `${n(data.home.bench.share)}％`)}` : ""}
        ${data.away.rest || data.home.rest ? `<h3>客場連戰與上一場</h3>
          ${previousStats(data.away)}
          ${previousStats(data.home)}` : ""}
        ${data.referee ? `<h3>裁判組</h3><p>本場裁判組${data.referee.status}${(data.referee.crew || []).length ? `：${data.referee.crew.join("、")}` : ""}。</p>` : ""}
        <button class="more" type="button" data-less="details" aria-expanded="true">收合 ▲</button>
      </section>

      <footer class="page">
        <p>${estimatedNote(data.notes?.estimated || "")}</p>
        <p>${data.notes?.noPrediction || ""}</p>
      </footer>
    `;

    C.bindMatchDetails(root);
    C.watchMatch(root, game, badges);
    if (new URLSearchParams(location.search).get("open") === "1") {
      root.querySelector('[data-more="details"]')?.click();
      root.querySelector('[data-more="h2h-detail"]')?.click();
      root.querySelector('[data-more="form-detail"]')?.click();
    }
  }

  function renderHub(hub, root) {
    const C = global.V2Common;
    const leagues = (hub.leagues || []).map(lg => ({ ...lg, name: C.leagueLabel(lg.name) }));
    const selected = new URLSearchParams(location.search).get("league") || "all";
    const allGames = C.sortByKickoff(leagues.flatMap(lg => (lg.games || []).map(g => ({ ...g, leagueName: C.leagueLabel(g.leagueId || lg.name) }))));
    const fallback = (lg) => {
      const table = lg.standings || [];
      const results = lg.recentResults || [];
      if (!results.length && !table.length) return `<div class="status-box">今日無賽事</div><p class="note">暫無此項資料（來源未提供）</p>`;
      return `<div class="status-box">今日無賽事。以下為最近完賽與目前排名。</div>
        ${results.length ? `<h3>${lg.name ? `${lg.name}　` : ""}最近完賽</h3>
          <div class="game-list">${results.map(row => `<article class="game-link">
            <span class="when">${row.taiwanDate}　${C.clockOf(row.taiwanTime)}　已完賽</span>
            <strong>${namedScore(row.away, row.awayScore, row.home, row.homeScore)}</strong>
          </article>`).join("")}</div>` : ""}
        ${table.length ? `<h3>${lg.name ? `${lg.name}　` : ""}目前排名</h3><div class="chips">${table.map(r => `<span class="chip">${r.name}${r.record ? `　${r.record}` : ""}</span>`).join("")}</div>` : `<p class="note">目前排名：來源未提供</p>`}`;
    };
    root.innerHTML = `
      ${C.siteNav("basketball-v2-hub.html")}
      <header class="hero">
        <div class="league"><span>籃球運彩分析數據</span><span>台灣時間</span></div>
        <h1>${C.pageSeo("basketball-v2-hub.html").h1}</h1>
        <p class="note">每個聯賽都用同一套賽前數據。沒有公開賽程或資料不足的聯賽會直接標明，不補假數字。</p>
        <p class="note"><a href="basketball-live-scores.html">籃球即時比分</a>　<a href="nba-live-scores.html">NBA 美國職籃即時比分</a></p>
        <div class="tabs" role="tablist" aria-label="聯賽切換">
          <a role="tab" href="basketball-v2-hub.html" aria-selected="${selected === "all" ? "true" : "false"}">全部</a>
          ${leagues.map(lg => `<a role="tab" href="basketball-v2-hub.html?league=${encodeURIComponent(lg.name)}" aria-selected="${selected === lg.name ? "true" : "false"}">${lg.name}</a>`).join("")}
        </div>
      </header>
      <section class="hub-card" role="tabpanel" data-panel="all" ${selected === "all" ? "" : "hidden"}>
        <h2>全部</h2>
        ${allGames.length ? `<div class="game-list">${allGames.map(g => C.liveGameLink(C.liveGame(g, "basketball", hub.builtAt), `basketball-v2-preview.html?league=${encodeURIComponent(g.leagueId)}&game=${encodeURIComponent(g.id)}`, g.leagueName || g.league || "")).join("")}</div>` : fallback({ standings: leagues.flatMap(lg => lg.standings || []), recentResults: leagues.flatMap(lg => lg.recentResults || []) })}
      </section>
      ${leagues.map(lg => `<section class="hub-card" role="tabpanel" data-panel="${lg.name}" ${selected === lg.name ? "" : "hidden"}>
        <h2>${lg.name}</h2>
        ${lg.games && lg.games.length ? `<div class="game-list">${C.sortByKickoff(lg.games).map(g => C.liveGameLink(C.liveGame(g, "basketball", hub.builtAt), `basketball-v2-preview.html?league=${encodeURIComponent(g.leagueId)}&game=${encodeURIComponent(g.id)}`, "")).join("")}</div>` : fallback(lg)}
      </section>`).join("")}
    `;
    C.bindHubTabs(root);
    C.watchHub(root, hub, "basketball");
    C.setHead({
      title: C.pageSeo("basketball-v2-hub.html").title,
      description: C.pageSeo("basketball-v2-hub.html").description,
      canonical: C.absUrl("basketball-v2-hub.html"),
    });
  }

  global.BasketballV2 = { renderGame, renderHub };
})(window);
