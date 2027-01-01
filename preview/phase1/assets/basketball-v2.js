(function (global) {
  const stats = (...args) => global.V2Common.statGrid(...args);
  const n = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v))) ? null : Number(v).toFixed(d).replace(/\.0$/, d === 0 ? "" : "");
  const signed = (v, d = 1) => {
    const s = n(v, d);
    if (s === null) return null;
    return Number(v) > 0 ? `+${s}` : s;
  };
  const withUnit = (value, unit) => value == null ? null : `${value} ${unit}`;
  const ni = (v) => (v === null || v === undefined) ? null : String(v);
  const has = (v) => v !== null && v !== undefined && v !== "";
  const pair = (obj) => obj && has(obj.scored) && has(obj.conceded) ? stats([["得分", n(obj.scored)], ["失分", n(obj.conceded)]]) : null;
  const dualStat = (own, opp, suffix = "") => {
    if (!has(own) && !has(opp)) return null;
    const rows = [];
    if (has(own)) rows.push(["本隊", `${own}${suffix}`]);
    if (has(opp)) rows.push(["讓對手", `${opp}${suffix}`]);
    return stats(rows);
  };
  const nowrap = (text) => has(text) ? `<span class="rec-nowrap">${text}</span>` : "";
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
    return `${left} ${leftScore} : ${rightScore} ${right}<span class="win-mark">${mark}</span>`;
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

  function scoredCard(title, awayAvg, homeAvg, awayName, homeName, awayNet, homeNet) {
    if (!awayAvg && !homeAvg) return "";
    const netCell = (v) => has(v) ? `<div><small>淨勝</small><b>${signed(v)}</b></div>` : "";
    return `<h3>${title}</h3>
      <div class="pair">
        <div class="side away"><div class="who">${awayName}</div>
          <div class="nums"><div><small>得分</small><b>${n(awayAvg?.scored) || ""}</b></div><div><small>失分</small><b>${n(awayAvg?.conceded) || ""}</b></div>${netCell(awayNet)}</div>
        </div>
        <div class="mid">對照</div>
        <div class="side home"><div class="who">${homeName}</div>
          <div class="nums"><div><small>得分</small><b>${n(homeAvg?.scored) || ""}</b></div><div><small>失分</small><b>${n(homeAvg?.conceded) || ""}</b></div>${netCell(homeNet)}</div>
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
      <thead><tr><th>日期</th><th>場地</th><th>對手（當時戰績）</th><th>比分</th></tr></thead>
      <tbody>${team.recentScores.map(r => `<tr>
        <td>${r.taiwanDate}</td><td>${r.side}</td><td>${r.opp || ""}${r.oppRecordBefore ? ` <span class="when">(${r.oppRecordBefore})</span>` : ""}</td>
        <td>${namedScore(team.name, r.scored, r.opp || "對手", r.conceded)}${r.overtime ? "，延長" : ""}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
    const cards = `<div class="recent-cards">${team.recentScores.map(r => `<article class="recent-card">
      <div class="recent-meta">${r.taiwanDate}　${r.side}　對 ${r.opp || ""}${r.oppRecordBefore ? `（當時 ${r.oppRecordBefore}）` : ""}</div>
      <div class="recent-score">${namedScore(team.name, r.scored, r.opp || "對手", r.conceded)}${r.overtime ? "，延長" : ""}</div>
    </article>`).join("")}</div>`;
    return `${table}${cards}`;
  }

  function atsCompactText(ats) {
    if (!ats || !ats.spreadCounted) return null;
    const push = ats.spreadPush ? ` ${ats.spreadPush} 走` : "";
    return `${ats.spreadOver} 過 ${ats.spreadUnder} 倒${push}`;
  }

  function totalCompactText(ats) {
    if (!ats || !ats.totalCounted) return null;
    const push = ats.totalPush ? ` ${ats.totalPush} 走` : "";
    return `${ats.totalOver} 大 ${ats.totalUnder} 小${push}`;
  }

  function summaryCells(pack, emptyLabel = "本季尚無符合場次") {
    if (!pack || !pack.games) return `<p class="empty small-empty">${emptyLabel}</p>`;
    const rows = [
      ["場數", `${pack.games} 場`],
      ["戰績", pack.record],
      ["平均淨勝", signed(pack.net)],
    ];
    if (pack.avg && has(pack.avg.scored)) rows.push(["場均得失", `${n(pack.avg.scored)} / ${n(pack.avg.conceded)}`]);
    const sp = atsCompactText(pack.ats);
    if (sp) rows.push(["國際讓分", sp]);
    const tot = totalCompactText(pack.ats);
    if (tot) rows.push(["國際大小", tot]);
    return stats(rows);
  }

  function qualityCell(pack) {
    if (!pack || !pack.games) return "";
    const avg = pack.avg || {};
    return stats([
      ["戰績", pack.record],
      ["場數", `${pack.games} 場`],
      ["平均得分", n(avg.scored)],
      ["平均失分", n(avg.conceded)],
      ...(has(pack.net) ? [["平均淨勝", signed(pack.net)]] : []),
    ]);
  }

  function starterCard(team, sideClass, label) {
    const st = team.starters;
    if (!st) return "";
    const lastNames = (st.lastStarters || []).map(displayName);
    const entered = (st.entered || []).map(displayName);
    const left = (st.left || []).map(displayName);
    return `<article class="dual-card ${sideClass}">
      <div class="dual-who">${label}${st.lastTaiwanDate ? ` <span class="when">（${st.lastTaiwanDate}）</span>` : ""}</div>
      ${lastNames.length ? `<div class="starter-row"><span class="starter-lab">上一場先發</span><div class="chips mini-chips">${lastNames.map(p => `<span class="chip">${p}</span>`).join("")}</div></div>` : ""}
      ${st.changed ? `
        <div class="starter-row"><span class="starter-lab">新進先發</span><div class="chips mini-chips">${entered.length ? entered.map(p => `<span class="chip in-chip">${p}</span>`).join("") : `<span class="when">無</span>`}</div></div>
        <div class="starter-row"><span class="starter-lab">退出先發</span><div class="chips mini-chips">${left.length ? left.map(p => `<span class="chip out">${p}</span>`).join("") : `<span class="when">無</span>`}</div></div>
      ` : `<div class="starter-row"><span class="starter-lab">變動狀態</span><span class="starter-same">與前一場相同</span></div>`}
    </article>`;
  }

  function replacementCard(team, sideClass, label) {
    const list = team.starterReplacements || [];
    if (!list.length) return "";
    return `<article class="dual-card ${sideClass}">
      <div class="dual-who">${label}</div>
      ${list.map(item => `<div class="rep-item">
        <div class="rep-absent"><b>${displayName(item.absent)}</b> 缺陣 ${item.missedGames} 場時接手：</div>
        ${stats(item.replacements.map(r => [`${displayName(r.name)}（${r.games} 場）`, `${n(r.mpg)} 分鐘 / ${n(r.ppg)} 分`]))}
      </div>`).join("")}
    </article>`;
  }

  function storedBasketballBlock(data) {
    const away = data.away, home = data.home;
    const awayLabel = data.compareHeader?.away || `${away.name}（客）`;
    const homeLabel = data.compareHeader?.home || `${home.name}（主）`;
    const quality = (away.quality && (away.quality.above || away.quality.below)) || (home.quality && (home.quality.above || home.quality.below));
    const starters = away.starters || home.starters;
    const reps = (away.starterReplacements && away.starterReplacements.length) || (home.starterReplacements && home.starterReplacements.length);
    const prev = away.prev5 || home.prev5;
    if (!quality && !starters && !prev && !reps) return "";
    const delta = (team) => (team.last5 && team.prev5 && has(team.last5.net) && has(team.prev5.net))
      ? signed(Number(team.last5.net) - Number(team.prev5.net)) : null;
    return `<section class="block" id="stored-form">
      <h2>對強弱隊、先發變動與近況變化</h2>
      ${quality ? `<h3>全季對勝率五成以上球隊</h3>${compareHead(data)}
        ${metric("戰績與得失", qualityCell(away.quality && away.quality.above), qualityCell(home.quality && home.quality.above))}
        <h3>全季對勝率五成以下球隊</h3>${compareHead(data)}
        ${metric("戰績與得失", qualityCell(away.quality && away.quality.below), qualityCell(home.quality && home.quality.below))}` : ""}
      ${starters ? `<h3>先發變動（上一場對前一場）</h3>
        <div class="dual-cards">
          ${starterCard(away, "away", awayLabel)}
          ${starterCard(home, "home", homeLabel)}
        </div>` : ""}
      ${reps ? `<h3>本季主力缺陣接手先發</h3>
        <div class="dual-cards">
          ${replacementCard(away, "away", awayLabel)}
          ${replacementCard(home, "home", homeLabel)}
        </div>` : ""}
      ${prev ? `<h3>近五場對比前五場</h3>${compareHead(data)}
        ${metric("近五場戰績", nowrap(away.last5?.record), nowrap(home.last5?.record))}
        ${metric("近五場淨勝分", signed(away.last5?.net), signed(home.last5?.net))}
        ${metric("前五場戰績", nowrap(away.prev5?.record), nowrap(home.prev5?.record))}
        ${metric("前五場淨勝分", signed(away.prev5?.net), signed(home.prev5?.net))}
        ${metric("淨勝分變化", delta(away), delta(home))}` : ""}
    </section>`;
  }

  function injuryBlock(team, leagueId) {
    const chunks = [];
    if (team.injuries && team.injuries.length) {
      chunks.push(`<div class="chips">${team.injuries.map(i =>
        `<span class="chip ${i.status === "缺陣" ? "out" : "dtd"}">${displayName(i.name)}　${i.status}</span>`
      ).join("")}</div>`);
    }
    const injNames = new Set((team.injuries || []).map(i => displayName(i.name)));
    const extraMissed = (team.recentMissed || []).map(displayName).filter(nm => nm && !injNames.has(nm));
    if (extraMissed.length) {
      chunks.push(`<p class="note">近三場突然沒上場（未列傷兵名單）：${extraMissed.join("、")}</p>`);
    }
    if (chunks.length) return chunks.join("");
    if (["ncaam", "cba", "easl"].includes(leagueId)) return `<p class="empty">${team.name}：暫無傷兵資料來源</p>`;
    return `<p class="empty">${team.name}目前沒有列上傷兵名單的球員</p>`;
  }

  function restText(team, leagueId) {
    const r = team.rest;
    if (!r || r.restDays === null || r.restDays === undefined) return "";
    const previous = r.lastTaiwanDate ? `${r.lastTaiwanDate} ${r.lastSide || ""} 對 ${r.lastOpp || ""}` : "";
    const city = r.lastCity && !/[A-Za-z]/.test(r.lastCity) ? r.lastCity : "";
    const items = [
      ["完整休息", `${r.restDays} 天`],
      ["距上一場", withUnit(n(r.hoursSince), "小時")],
      ["連兩天出賽", r.backToBack ? "是（背靠背）" : "否"],
      ["近 7 天", `${r.gamesLast7} 場`],
      ["近 10 天", `${r.gamesLast10} 場`],
      ...(r.threeInFive ? [["賽程密度", "五天三戰"]] : []),
      ...(r.fourInSeven ? [["高密度賽程", "七天四戰"]] : []),
      ...(has(r.travelKm) ? [["移動距離", `${r.travelKm} 公里`]] : []),
      ...(has(r.tzShiftHours) ? [["時差變化", r.tzShiftHours === 0 ? "同時區" : `${r.tzShiftHours > 0 ? "向東 +" : "向西 "}${r.tzShiftHours} 小時`]] : []),
      ...(has(r.venueElevationM) ? [["本場海拔", `${r.venueElevationM} 公尺${r.highAltitude ? "（高海拔）" : ""}`]] : []),
      ...(previous ? [["上一場", previous]] : []),
      ...(city ? [["上一場城市", city]] : []),
    ];
    items.push(["賽程計入範圍", leagueId === "nba" ? "本季 NBA 賽程；未含國家隊比賽" : "本聯賽已取得的賽程；未含其他賽事"]);
    return stats(items, team.name);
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

  function commonGameRowHtml(g, teamName, oppName) {
    const left = g.team || teamName;
    const right = g.opp || oppName;
    const tags = [];
    if (has(g.margin)) tags.push(`<span class="mini-tag">${signed(g.margin, 0)} 分</span>`);
    if (g.spreadResult) tags.push(`<span class="mini-tag ${g.spreadResult === "過" ? "tag-pos" : g.spreadResult === "倒" ? "tag-neg" : ""}">讓分${g.spreadResult}</span>`);
    if (g.totalResult) tags.push(`<span class="mini-tag">${g.totalResult}分</span>`);
    return `<div class="co-game">
      <div class="co-meta">${g.taiwanDate}　${g.side}${g.oppRecordBefore ? `　當時 ${g.oppRecordBefore}` : ""}</div>
      <div class="co-score">${namedScore(left, g.scored, right, g.conceded)}</div>
      ${tags.length ? `<div class="co-tags">${tags.join("")}</div>` : ""}
    </div>`;
  }

  function commonOpponentsBlock(data) {
    const rows = (data.commonOpponents || []).slice(0, 5);
    const awayLabel = data.compareHeader?.away || `${data.away.name}（客）`;
    const homeLabel = data.compareHeader?.home || `${data.home.name}（主）`;
    if (!rows.length) {
      return `<div id="common-opponents"><h3>共同對手對照（本季）</h3><p class="empty">本季暫無共同對手</p></div>`;
    }
    const sum = data.commonOpponentsSummary;
    const summaryHtml = sum ? `<div class="dual-cards co-summary">
      <article class="dual-card away">
        <div class="dual-who">${awayLabel} 對 ${sum.opponentCount} 支共同對手</div>
        ${summaryCells(sum.away)}
      </article>
      <article class="dual-card home">
        <div class="dual-who">${homeLabel} 對 ${sum.opponentCount} 支共同對手</div>
        ${summaryCells(sum.home)}
      </article>
    </div>` : "";
    const cards = `<div class="common-cards-always">${rows.map(r => `<article class="common-card">
      <h4 class="common-opp">共同對手：${r.oppName}</h4>
      <div class="common-sides">
        <div class="common-side away">
          <div class="who">${awayLabel}</div>
          <div class="record">${nowrap(r.awayTeam.record)}（${(r.awayTeam.games || []).length} 場）</div>
          <div class="games">${(r.awayTeam.games || []).map(g => commonGameRowHtml(g, data.away.name, r.oppName)).join("")}</div>
        </div>
        <div class="common-side home">
          <div class="who">${homeLabel}</div>
          <div class="record">${nowrap(r.homeTeam.record)}（${(r.homeTeam.games || []).length} 場）</div>
          <div class="games">${(r.homeTeam.games || []).map(g => commonGameRowHtml(g, data.home.name, r.oppName)).join("")}</div>
        </div>
      </div>
    </article>`).join("")}</div>`;
    return `<div id="common-opponents">
      <h3>共同對手對照（本季，最近 ${rows.length} 支）</h3>
      <p class="note">只算同一賽季，不跨季混算；讓分與大小均採國際盤。</p>
      ${summaryHtml}
      ${cards}
    </div>`;
  }

  function comparisonsBlock(data) {
    const away = data.away, home = data.home;
    const awayLabel = data.compareHeader?.away || `${away.name}（客）`;
    const homeLabel = data.compareHeader?.home || `${home.name}（主）`;
    const hasTier = away.sameTier?.vsTodayTier || home.sameTier?.vsTodayTier;
    const hasCross = away.venueTierCross?.vsTodayTier || home.venueTierCross?.vsTodayTier;
    const hasRest = away.sameRest?.inTodayBucket || home.sameRest?.inTodayBucket;
    if (!hasTier && !hasCross && !hasRest) return "";
    const tierRows = [
      ["top", "前段強隊（前 1/3）"],
      ["mid", "中段球隊（中 1/3）"],
      ["bot", "後段球隊（後 1/3）"],
    ];
    const restRows = [
      ["b2b", "背靠背（休 0 天）"],
      ["rest1", "休 1 天"],
      ["rest2", "休 2 天"],
      ["rest3plus", "休 3 天以上"],
    ];
    return `<section class="block" id="comparisons">
      <h2>同等級、主客場與同休息條件對照</h2>
      <p class="note">對手分級均以每場「開打前」聯盟勝率排名前 1/3、中 1/3、後 1/3 計算，不拿今天排名回填；過盤一律採國際盤。</p>
      ${hasTier ? `<h3>同等級對手對照（本季全場）</h3>
        <div class="dual-cards">
          <article class="dual-card away">
            <div class="dual-who">${awayLabel} 對${away.sameTier?.todayOppTierLabel || "同級對手"}（${home.name}所屬）</div>
            ${summaryCells(away.sameTier?.vsTodayTier)}
          </article>
          <article class="dual-card home">
            <div class="dual-who">${homeLabel} 對${home.sameTier?.todayOppTierLabel || "同級對手"}（${away.name}所屬）</div>
            ${summaryCells(home.sameTier?.vsTodayTier)}
          </article>
        </div>` : ""}
      ${hasCross ? `<h3>主客場＋同等級交叉（本季）</h3>
        <div class="dual-cards">
          <article class="dual-card away">
            <div class="dual-who">${away.name} 客場對${away.venueTierCross?.todayOppTierLabel || "同級對手"}</div>
            ${summaryCells(away.venueTierCross?.vsTodayTier)}
          </article>
          <article class="dual-card home">
            <div class="dual-who">${home.name} 主場對${home.venueTierCross?.todayOppTierLabel || "同級對手"}</div>
            ${summaryCells(home.venueTierCross?.vsTodayTier)}
          </article>
        </div>` : ""}
      ${hasRest ? `<h3>同休息條件對照（本季）</h3>
        <div class="dual-cards">
          <article class="dual-card away">
            <div class="dual-who">${awayLabel}　今日條件：${away.sameRest?.todayBucketLabel || "—"}</div>
            ${summaryCells(away.sameRest?.inTodayBucket)}
            ${away.sameRest?.todayRoadStreak ? `<div class="sub-split"><div class="when">今日為連續客場第 ${away.sameRest.todayRoadStreak} 戰（本季連客第 2 戰起）：</div>${summaryCells(away.sameRest.roadStreakStats)}</div>` : ""}
          </article>
          <article class="dual-card home">
            <div class="dual-who">${homeLabel}　今日條件：${home.sameRest?.todayBucketLabel || "—"}</div>
            ${summaryCells(home.sameRest?.inTodayBucket)}
          </article>
        </div>` : ""}
      <button class="more" type="button" data-more="comparisons-detail" aria-expanded="false">看更多明細 ▼</button>
      <div class="detail-panel" id="comparisons-detail" hidden>
        ${hasTier ? `<h3>本季對各等級對手完整對照</h3>
          ${tierRows.map(([k, lbl]) => `<h4>${lbl}</h4><div class="dual-cards"><article class="dual-card away"><div class="dual-who">${awayLabel}</div>${summaryCells(away.sameTier?.byTier?.[k])}</article><article class="dual-card home"><div class="dual-who">${homeLabel}</div>${summaryCells(home.sameTier?.byTier?.[k])}</article></div>`).join("")}` : ""}
        ${hasRest ? `<h3>本季各休息天數完整對照</h3>
          ${restRows.map(([k, lbl]) => `<h4>${lbl}</h4><div class="dual-cards"><article class="dual-card away"><div class="dual-who">${awayLabel}</div>${summaryCells(away.sameRest?.byBucket?.[k])}</article><article class="dual-card home"><div class="dual-who">${homeLabel}</div>${summaryCells(home.sameRest?.byBucket?.[k])}</article></div>`).join("")}` : ""}
        <button class="more" type="button" data-less="comparisons-detail" aria-expanded="true">收合 ▲</button>
      </div>
    </section>`;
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

  function seasonStats(team) {
    if (!team.season?.record) return "";
    const same = team.sameVenue;
    return "<h3>" + team.name + "全季戰績</h3>" + stats([
      ["戰績", team.season.record],
      ["已打", team.season.games + " 場"],
      ...(has(team.season.net) ? [["全季淨勝", signed(team.season.net)]] : []),
      ...(same?.record ? [["同為" + team.sameVenueLabel + "戰績", same.record]] : []),
      ...(same?.record && has(same.net) ? [[team.sameVenueLabel + "淨勝", signed(same.net)]] : []),
    ]);
  }

  function venueStats(team) {
    if (!team.home?.record) return "";
    return stats([
      ["主場戰績", team.home.record], ["主場場次", team.home.games],
      ...(has(team.home.net) ? [["主場淨勝", signed(team.home.net)]] : []),
      ["客場戰績", team.away?.record], ["客場場次", team.away?.games],
      ...(has(team.away?.net) ? [["客場淨勝", signed(team.away.net)]] : []),
    ], team.name);
  }

  function withWithoutStats(teamName, lead, block) {
    if (!block) return "";
    const group = (pack, scope) => stats([["戰績", pack.record], ["場次", pack.games],
      ["場均得分", n(pack.avg?.scored)], ["場均失分", n(pack.avg?.conceded)],
      ...(has(pack.net) ? [["平均淨勝", signed(pack.net)]] : [])], scope);
    return "<h4>" + teamName + "・" + displayName(lead) + "</h4>" + (block.with ? group(block.with, "有打") : "")
      + (block.without?.games ? group(block.without, "沒打") : '<p class="note">本季沒有缺陣場次</p>');
  }

  function previousStats(team) {
    const r = team.rest;
    if (!r) return "";
    const rows = [];
    if (r.thisSide && r.venueStreak) rows.push([`連續${r.thisSide}`, `第 ${r.venueStreak} 場`]);
    rows.push(["上一場延長", r.lastOvertime ? "有" : "沒有"]);
    for (const p of (team.players || []).slice(0, 3)) rows.push([displayName(p.name) + "上場", withUnit(n(p.lastGameMinutes), "分鐘")]);
    if (r.lastTaiwanDate) rows.push(["上一場", `${r.lastTaiwanDate} ${r.lastSide || ""} 對 ${r.lastOpp || ""}${r.lastOvertime ? "（延長）" : ""}`]);
    if (r.lastCity && !/[A-Za-z]/.test(r.lastCity)) rows.push(["上一場城市", r.lastCity]);
    if (has(r.travelKm)) rows.push(["移動距離", `${r.travelKm} 公里`]);
    if (has(r.tzShiftHours)) rows.push(["跨時區時差", r.tzShiftHours === 0 ? "同時區" : `${r.tzShiftHours > 0 ? "向東 +" : "向西 "}${r.tzShiftHours} 小時`]);
    if (has(r.venueElevationM)) rows.push(["本場海拔", `${r.venueElevationM} 公尺${r.highAltitude ? "（高海拔）" : ""}`]);
    if (r.threeInFive) rows.push(["五天三戰", "是"]);
    if (r.fourInSeven) rows.push(["七天四戰", "是"]);
    return rows.length ? stats(rows, team.name) : "";
  }

  function refereeBlock(ref) {
    if (!ref) return "";
    const crew = [...new Set(ref.crew || [])];
    const crewStats = (ref.crewStats || []).filter((c, i, all) => all.findIndex(x => x.name === c.name) === i);
    const leagueItems = [];
    if (has(ref.leagueAvgFouls)) leagueItems.push(["聯盟場均合計犯規", `${n(ref.leagueAvgFouls)} 次`]);
    if (has(ref.leagueAvgFta)) leagueItems.push(["聯盟場均合計罰球", `${n(ref.leagueAvgFta)} 次`]);
    if (ref.leagueGames) leagueItems.push(["本季樣本場數", `${ref.leagueGames} 場`]);
    const crewHtml = crewStats.length ? `<div class="scroll"><table class="referee-table">
      <thead><tr><th>裁判</th><th class="num">本季場數</th><th class="num">場均合計犯規</th><th class="num">場均合計罰球</th></tr></thead>
      <tbody>${crewStats.map(c => `<tr>
        <td>${c.name}</td><td class="num">${c.games}</td><td class="num">${n(c.avgTotalFouls)}</td><td class="num">${n(c.avgTotalFta)}</td>
      </tr>`).join("")}</tbody>
    </table></div>` : "";
    return `<h3>裁判組（本季執法統計）</h3>
      <p>本場裁判組：${ref.status}${crew.length ? `（${crew.join("、")}）` : "（通常開賽前約 1–2 小時公布）"}。</p>
      ${crewHtml}
      ${leagueItems.length ? stats(leagueItems, "NBA 本季聯盟平均基準") : ""}`;
  }

  function renderGame(data, root) {
    const names = { [data.game.away.key]: data.game.away.name, [data.game.home.key]: data.game.home.name };
    const avg = data.leagueAverage || {};
    const qLabels = (data.away.quarters?.slots === 2) ? ["上半場", "下半場"] : ["第一節", "第二節", "第三節", "第四節"];
    const line = lineText(data);
    const restAway = restText(data.away, data.game.leagueId);
    const restHome = restText(data.home, data.game.leagueId);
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
    const fA = data.away.factors, fH = data.home.factors;
    const qA = data.away.quarters, qH = data.home.quarters;
    const l10A = data.away.last10Quarters, l10H = data.home.last10Quarters;
    root.innerHTML = `
      ${C.siteNav("basketball-v2-preview.html")}
      <div class="topbar"><a href="basketball-v2-hub.html">回聯賽總覽</a><span>${league}</span></div>
      <header class="hero">
        <div class="league"><span>${league}　${data.game.season}</span><span>${data.game.format}</span></div>
        <h1 class="match-heading">${C.matchHeading(heading, game, C.leagueLabel(data.game.leagueId || data.game.league))}</h1>
        ${C.matchBoard(game, badges)}
        <div class="meta">${data.game.venue && !/[A-Za-z]/.test(data.game.venue) ? `<span>場館　${data.game.venue}</span>` : ""}${data.game.city && !/[A-Za-z]/.test(data.game.city) ? `<span>城市　${data.game.city}</span>` : ""}${data.away.rest?.highAltitude ? `<span class="chip dtd">高海拔主場 ${data.away.rest.venueElevationM} 公尺</span>` : ""}</div>
        <div class="lines">${line}<span>運彩盤　${data.lines?.taiwan?.status || "待公布"}</span></div>
        <p class="note">${C.ODDS_NOTE}</p>
      </header>

      <section class="block" id="h2h">
        <h2>兩隊近三年交手</h2>
        <p class="note">含今年、去年、前年。比分以終場為準，有延長賽會另標正規時間比分。舊賽制會另外標註，平均合計分只算同一種賽制。</p>
        ${data.h2h && data.h2h.length ? `<div class="h2h">${data.h2h.map(g => h2hCard(g, names)).join("")}</div>
        ${data.h2hAverageTotal !== null && data.h2hAverageTotal !== undefined ? `${stats([["同賽制場次", `${data.h2hAverageCount || data.h2h.length} 場`], ["同賽制平均合計分", `${n(data.h2hAverageTotal)} 分`]])}` : ""}` : `<p class="empty">這兩隊近三年沒有公開交手紀錄</p>`}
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
            ${scoredCard("全季平均得失分與淨勝", data.away.season?.avg, data.home.season?.avg, data.away.name, data.home.name, data.away.season?.net, data.home.season?.net)}
          </div>
        </div>
        ${scoredCard(`本場對照：${data.away.name}客場、${data.home.name}主場（全季）`, data.away.away?.avg, data.home.home?.avg, `${data.away.name}客場`, `${data.home.name}主場`, data.away.away?.net, data.home.home?.net)}
        ${scoredCard(`${data.away.name}全季主場與客場`, data.away.home?.avg, data.away.away?.avg, "全季主場", "全季客場", data.away.home?.net, data.away.away?.net)}
        ${scoredCard(`${data.home.name}全季主場與客場`, data.home.home?.avg, data.home.away?.avg, "全季主場", "全季客場", data.home.home?.net, data.home.away?.net)}
        ${compareHead(data)}
        ${scoredCard("近五場平均得失分與淨勝", data.away.last5?.avg, data.home.last5?.avg, data.away.name, data.home.name, data.away.last5?.net, data.home.last5?.net)}
        ${scoredCard("近十場平均得失分與淨勝", data.away.last10?.avg, data.home.last10?.avg, data.away.name, data.home.name, data.away.last10?.net, data.home.last10?.net)}
        ${data.away.recentScores?.length ? `<h3>${data.away.name}近五場比分</h3>${recentList(data.away)}` : ""}
        ${data.home.recentScores?.length ? `<h3>${data.home.name}近五場比分</h3>${recentList(data.home)}` : ""}
        ${restAway || restHome ? `<h3>休息、移動與賽程密度</h3>${restAway}${restHome}` : ""}
        <button class="more" type="button" data-more="form-detail" aria-expanded="false">看更多明細 ▼</button>
        <div class="detail-panel" id="form-detail" hidden>
          <h3>全季主客場戰績</h3>
          ${venueStats(data.away)}
          ${venueStats(data.home)}
          <button class="more" type="button" data-less="form-detail" aria-expanded="true">收合 ▲</button>
        </div>
      </section>

      ${storedBasketballBlock(data)}

      ${comparisonsBlock(data)}

      <section class="block" id="core">
        <h2>分差、節奏與共同對手</h2>
        ${compareHead(data)}
        ${metric("全季進攻節奏快慢", n(data.away.pace), n(data.home.pace), avg.pace ? `聯盟平均 ${n(avg.pace)}` : "")}
        ${metric("全季百回合得分", n(data.away.ortg), n(data.home.ortg))}
        ${metric("全季百回合失分", n(data.away.drtg), n(data.home.drtg))}
        ${metric("全季百回合淨勝", signed(data.away.netRtg), signed(data.home.netRtg))}
        ${metric("全季贏球平均贏分", n(data.away.winMargin), n(data.home.winMargin))}
        ${metric("全季輸球平均輸分", n(data.away.lossMargin), n(data.home.lossMargin))}
        ${metric("近五場不同對手", has(data.away.distinctLast5) ? `${data.away.distinctLast5} 支` : null, has(data.home.distinctLast5) ? `${data.home.distinctLast5} 支` : null)}
        ${marginBlock(data)}
        ${commonOpponentsBlock(data)}
        ${qA && qH ? `<h3>全季各節與上下半場平均得失分</h3>${compareHead(data)}
          ${qA.quarters.map((q, i) => metric(qLabels[i] || `第${i + 1}節`, pair(q), pair(qH.quarters[i]))).join("")}
          ${metric("上半場", pair(qA.firstHalf), pair(qH.firstHalf))}
          ${metric("下半場", pair(qA.secondHalf), pair(qH.secondHalf))}` : missingNote(data, "逐節")}
        ${data.away.players?.length || data.home.players?.length ? `<h3>全季主力近況與出手量</h3>
          ${data.away.players?.length ? `<p class="note">${data.away.name}全季</p>${playerTable(data.away)}` : ""}
          ${data.home.players?.length ? `<p class="note">${data.home.name}全季</p>${playerTable(data.home)}` : ""}` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        ${atsAway || atsHome ? `<div class="footline">${atsAway}${atsHome}<p class="note">只用國際盤，不含走地盤。</p></div>` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        <button class="more" type="button" data-more="details" aria-expanded="false">看更多明細 ▼</button>
      </section>

      <section class="block detail-panel" id="details" hidden>
        ${qA && qH ? `<h3>全季勝負分差、延長賽與半場翻盤</h3>
        ${compareHead(data)}
        ${metric("五分以內場次", ni(qA.close5), ni(qH.close5))}
        ${metric("十分以上場次", ni(qA.blow10), ni(qH.blow10))}
        ${metric("延長賽場次", ni(qA.overtime), ni(qH.overtime))}
        ${metric("正規時間場均", pair(qA.regAvg), pair(qH.regAvg))}
        ${metric("含延長場均", pair(qA.fullAvg), pair(qH.fullAvg))}
        ${metric("第一節領先／落後", stats([["領先", qA.q1.lead], ["平手", qA.q1.tie], ["落後", qA.q1.trail]]), stats([["領先", qH.q1.lead], ["平手", qH.q1.tie], ["落後", qH.q1.trail]]))}
        ${qA.halftime && qH.halftime ? metric("半場領先守住", stats([["領先", `${qA.halftime.lead} 場`], ["守住", `${qA.halftime.hold} 場`]]), stats([["領先", `${qH.halftime.lead} 場`], ["守住", `${qH.halftime.hold} 場`]])) : ""}
        ${qA.halftime && qH.halftime ? metric("半場落後逆轉", stats([["落後", `${qA.halftime.trail} 場`], ["逆轉", `${qA.halftime.comeback} 場`]]), stats([["落後", `${qH.halftime.trail} 場`], ["逆轉", `${qH.halftime.comeback} 場`]])) : ""}
        ${qA.q3End && qH.q3End ? metric("三節結束分差", stats([["平均分差", signed(qA.q3End.avgMargin)], ["領先守住", `${qA.q3End.hold}/${qA.q3End.lead}`], ["落後逆轉", `${qA.q3End.comeback}/${qA.q3End.trail}`]]), stats([["平均分差", signed(qH.q3End.avgMargin)], ["領先守住", `${qH.q3End.hold}/${qH.q3End.lead}`], ["落後逆轉", `${qH.q3End.comeback}/${qH.q3End.trail}`]])) : ""}
        ${qA.last2Min && qH.last2Min ? metric("第四節最後兩分鐘", stats([["得分", n(qA.last2Min.scored)], ["失分", n(qA.last2Min.conceded)], ["淨勝", signed(qA.last2Min.net)]]), stats([["得分", n(qH.last2Min.scored)], ["失分", n(qH.last2Min.conceded)], ["淨勝", signed(qH.last2Min.net)]]), `樣本 ${qA.last2Min.games} / ${qH.last2Min.games} 場`) : ""}
        ${l10A && l10H ? `<h3>近十場各節與上半場贏分</h3>${compareHead(data)}
          ${l10A.firstHalfRecord && l10H.firstHalfRecord ? metric("上半場", nowrap(`${l10A.firstHalfRecord.wins} 勝 ${l10A.firstHalfRecord.losses} 敗${l10A.firstHalfRecord.ties ? ` ${l10A.firstHalfRecord.ties} 平` : ""}`), nowrap(`${l10H.firstHalfRecord.wins} 勝 ${l10H.firstHalfRecord.losses} 敗${l10H.firstHalfRecord.ties ? ` ${l10H.firstHalfRecord.ties} 平` : ""}`)) : ""}
          ${l10A.quarters.map((q, i) => metric(qLabels[i] || `第${i + 1}節`, nowrap(`${q.wins} 勝 ${q.losses} 敗${q.ties ? ` ${q.ties} 平` : ""}`), nowrap(`${l10H.quarters[i].wins} 勝 ${l10H.quarters[i].losses} 敗${l10H.quarters[i].ties ? ` ${l10H.quarters[i].ties} 平` : ""}`))).join("")}` : ""}` : ""}
        ${fA && fH ? `<h3>全季投籃、罰球、籃板與失誤（攻守對照）</h3>
        ${compareHead(data)}
        ${metric("投籃命中", dualStat(n(fA.efg), n(fA.oppEfg), "％"), dualStat(n(fH.efg), n(fH.oppEfg), "％"), "三分加權")}
        ${metric("兩分命中率", dualStat(n(fA.twoPct), n(fA.oppTwoPct), "％"), dualStat(n(fH.twoPct), n(fH.oppTwoPct), "％"))}
        ${metric("三分命中率", dualStat(n(fA.threePct), n(fA.oppThreePct), "％"), dualStat(n(fH.threePct), n(fH.oppThreePct), "％"))}
        ${metric("三分出手比例", dualStat(n(fA.threeShare), n(fA.oppThreeShare), "％"), dualStat(n(fH.threeShare), n(fH.oppThreeShare), "％"))}
        ${metric("罰球命中率", dualStat(n(fA.ftPct), n(fA.oppFtPct), "％"), dualStat(n(fH.ftPct), n(fH.oppFtPct), "％"))}
        ${metric("場均罰球出手", dualStat(n(fA.ftaPerGame), n(fA.oppFtaPerGame)), dualStat(n(fH.ftaPerGame), n(fH.oppFtaPerGame)))}
        ${metric("每百次投籃換罰球", dualStat(n(fA.ftRate), n(fA.oppFtRate)), dualStat(n(fH.ftRate), n(fH.oppFtRate)))}
        ${metric("搶進攻籃板比例", has(fA.orbRate) ? `${n(fA.orbRate)}％` : null, has(fH.orbRate) ? `${n(fH.orbRate)}％` : null)}
        ${metric("守防守籃板比例", has(fA.drbRate) ? `${n(fA.drbRate)}％` : null, has(fH.drbRate) ? `${n(fH.drbRate)}％` : null)}
        ${metric("場均失誤", dualStat(n(fA.tovPerGame), n(fA.oppTovPerGame)), dualStat(n(fH.tovPerGame), n(fH.oppTovPerGame)))}
        ${metric("場均犯規", dualStat(n(fA.foulsPerGame), n(fA.oppFoulsPerGame)), dualStat(n(fH.foulsPerGame), n(fH.oppFoulsPerGame)))}
        ${metric("進球助攻比例", dualStat(n(fA.astRate), n(fA.oppAstRate), "％"), dualStat(n(fH.astRate), n(fH.oppAstRate), "％"))}
        ${fA.paint !== null || fH.paint !== null ? `<h3>全季禁區、快攻、失誤後得分</h3>${compareHead(data)}
          ${metric("禁區得分", fA.paint !== null ? stats([["得分", n(fA.paint)], ["失分", n(fA.oppPaint)]]) : null, fH.paint !== null ? stats([["得分", n(fH.paint)], ["失分", n(fH.oppPaint)]]) : null)}
          ${metric("快攻得分", fA.fast !== null ? stats([["得分", n(fA.fast)], ["失分", n(fA.oppFast)]]) : null, fH.fast !== null ? stats([["得分", n(fH.fast)], ["失分", n(fH.oppFast)]]) : null)}
          ${metric("失誤後得分", fA.ptsOffTov !== null ? stats([["得分", n(fA.ptsOffTov)], ["失分", n(fA.oppPtsOffTov)]]) : null, fH.ptsOffTov !== null ? stats([["得分", n(fH.ptsOffTov)], ["失分", n(fH.oppPtsOffTov)]]) : null)}
          <p class="note">二次進攻得分目前公開技術統計未提供，暫不列出。</p>` : ""}` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        ${data.away.scoreLeadWithWithout && data.home.scoreLeadWithWithout ? `<h3>全季得分主力有打與沒打</h3>
          ${withWithoutStats(data.away.name, data.away.scoreLead, data.away.scoreLeadWithWithout)}
          ${withWithoutStats(data.home.name, data.home.scoreLead, data.home.scoreLeadWithWithout)}` : ""}
        ${data.away.bench && data.home.bench ? `<h3>全季替補得分</h3>${compareHead(data)}
          ${metric("替補平均得分", n(data.away.bench.bench), n(data.home.bench.bench))}
          ${metric("替補得分比例", `${n(data.away.bench.share)}％`, `${n(data.home.bench.share)}％` )}` : ""}
        ${data.away.rest || data.home.rest ? `<h3>客場連戰、移動距離與上一場</h3>
          ${previousStats(data.away)}
          ${previousStats(data.home)}` : ""}
        ${refereeBlock(data.referee)}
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
      root.querySelector('[data-more="comparisons-detail"]')?.click();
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
