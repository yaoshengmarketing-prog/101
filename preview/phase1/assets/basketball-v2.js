(function (global) {
  const n = (v, d = 1) => (v === null || v === undefined || Number.isNaN(Number(v))) ? null : Number(v).toFixed(d).replace(/\.0$/, d === 0 ? "" : "");
  const ni = (v) => (v === null || v === undefined) ? null : String(v);
  const has = (v) => v !== null && v !== undefined && v !== "";
  const pair = (obj) => obj && has(obj.scored) && has(obj.conceded) ? `得 ${n(obj.scored)}、失 ${n(obj.conceded)}` : null;
  const displayName = (name) => {
    if (!name) return "";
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

  function teamHead(team, side) {
    return `<div class="team ${side}">
      <div class="role">${side === "away" ? "客隊" : "主隊"}</div>
      <p class="team-name">${team.name}</p>
      ${team.badge ? `<span class="badge">${team.badge}</span>` : ""}
    </div>`;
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
    const ot = g.overtime ? `　延長賽，正規時間 ${namedScore(away, g.regAway, home, g.regHome)}` : "";
    const old = g.oldFormat ? "　舊賽制" : "";
    return `<article class="game">
      <div class="row"><span class="when">${g.taiwanDate}　${g.season}${old}</span><span class="when">${g.winner === g.awayKey ? away : home}勝</span></div>
      <div class="when">${away} 客場　${home} 主場</div>
      <div class="score">${namedScore(away, g.awayScore, home, g.homeScore)}</div>
      <div class="when">合計 ${g.total} 分，分差 ${g.margin} 分${ot}</div>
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

  function injuryBlock(team) {
    if (team.injuries && team.injuries.length) {
      return `<div class="chips">${team.injuries.map(i =>
        `<span class="chip ${i.status === "缺陣" ? "out" : "dtd"}">${displayName(i.name)}　${i.status}</span>`
      ).join("")}</div>`;
    }
    if (team.recentMissed && team.recentMissed.length) {
      return `<p>近三場突然沒上場：${team.recentMissed.map(displayName).join("、")}</p>`;
    }
    return `<p class="empty">${team.name}目前沒有列上傷兵名單的球員</p>`;
  }

  function restText(team) {
    const r = team.rest;
    if (!r || r.restDays === null || r.restDays === undefined) return "";
    const b2b = r.backToBack ? "是連兩天出賽" : "不是連兩天出賽";
    const last = r.lastTaiwanDate ? `上一場 ${r.lastTaiwanDate} ${r.lastSide || ""} 對 ${r.lastOpp || ""}` : "";
    const city = r.lastCity && !/[A-Za-z]/.test(r.lastCity) ? `，在${r.lastCity}` : "";
    return `休息完整 ${r.restDays} 天，距上一場 ${n(r.hoursSince)} 小時，${b2b}，近 7 天 ${r.gamesLast7} 場，近 10 天 ${r.gamesLast10} 場。${last}${city}${last || city ? "。" : ""}`;
  }

  function atsText(team, data) {
    const a = team.ats;
    if (!a || !a.spreadCounted) return "";
    const s = a.spread, t = a.total;
    const pushS = s.push ? `、讓分走 ${s.push}` : "";
    const pushT = t.push ? `、大小走 ${t.push}` : "";
    const miss = a.missLabel || data?.atsCopy?.miss || "倒";
    const totalBit = a.totalCounted ? `、大小分 ${t.over} 大 ${t.under} 小${pushT}` : "";
    return `${team.name}近 ${a.sample} 場國際盤讓分 ${s.over} 過 ${s.under} ${miss}${pushS}${totalBit}`;
  }

  function playerTable(team) {
    if (!team.players || !team.players.length) return "";
    return `<div class="scroll"><table>
      <thead><tr><th>球員</th><th class="num">場次</th><th class="num">先發</th><th class="num">分鐘</th><th class="num">得分</th><th class="num">籃板</th><th class="num">助攻</th><th class="num">三分命中</th><th class="num">近三場分鐘</th></tr></thead>
      <tbody>${team.players.map(p => `<tr>
        <td>${displayName(p.name)}</td><td class="num">${p.games}</td><td class="num">${p.starts}</td>
        <td class="num">${n(p.mpg) || ""}</td><td class="num">${n(p.ppg) || ""}</td><td class="num">${n(p.rpg) || ""}</td>
        <td class="num">${n(p.apg) || ""}</td><td class="num">${n(p.tpm) || ""}</td><td class="num">${n(p.last3Minutes) || ""}</td>
      </tr>`).join("")}</tbody>
    </table></div>`;
  }

  function h2hDetail(g, names) {
    const away = names[g.awayKey], home = names[g.homeKey];
    const labels = ["一", "二", "三", "四", "五", "六"];
    const q = (arr) => (arr || []).map((v, i) => `第${labels[i] || (i + 1)}節 ${v}`).join("、");
    const halfA = g.awayPeriods && g.awayPeriods.length >= 2 ? (g.awayPeriods.length >= 4 ? g.awayPeriods[0] + g.awayPeriods[1] : g.awayPeriods[0]) : null;
    const halfH = g.homePeriods && g.homePeriods.length >= 2 ? (g.homePeriods.length >= 4 ? g.homePeriods[0] + g.homePeriods[1] : g.homePeriods[0]) : null;
    return `<article class="game">
      <div class="when">${g.taiwanDate}　${g.season}${g.oldFormat ? "　舊賽制" : ""}</div>
      <div class="score">${namedScore(away, g.awayScore, home, g.homeScore)}<span class="score-tag">${g.overtime ? "含延長賽" : "正規時間結束"}</span></div>
      ${g.overtime ? `<div class="when">正規時間 ${namedScore(away, g.regAway, home, g.regHome)}</div>` : ""}
      ${g.awayPeriods && g.awayPeriods.length ? `<div class="when">${away}：${q(g.awayPeriods)}</div>` : ""}
      ${g.homePeriods && g.homePeriods.length ? `<div class="when">${home}：${q(g.homePeriods)}</div>` : ""}
      ${halfA !== null ? `<div class="when">上半場 ${namedScore(away, halfA, home, halfH)}　合計 ${g.total} 分　分差 ${g.margin} 分</div>` : ""}
    </article>`;
  }

  function lineText(data) {
    const line = data.lines?.international || {};
    const spread = line.spreadHome;
    if (spread !== null && spread !== undefined && line.total) {
      const side = spread < 0 ? `${data.game.home.name}讓 ${Math.abs(spread)} 分` : spread > 0 ? `${data.game.away.name}讓 ${spread} 分` : "讓分平手";
      return `國際盤 ${side}、大小 ${line.total} 分`;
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

  function withWithoutLine(teamName, lead, block) {
    const withBit = `${teamName}${displayName(lead)}有打 ${block.with.record}，場均${pair(block.with.avg) || "暫無"}，共 ${block.with.games} 場`;
    const withoutBit = block.without?.games
      ? `沒打 ${block.without.record}，場均${pair(block.without.avg) || "暫無"}，共 ${block.without.games} 場`
      : "本季沒有缺陣場次";
    return `${withBit}；${withoutBit}。`;
  }

  function renderGame(data, root) {
    const names = { [data.game.away.key]: data.game.away.name, [data.game.home.key]: data.game.home.name };
    const avg = data.leagueAverage || {};
    const qLabels = (data.away.quarters?.slots === 2) ? ["上半場", "下半場"] : ["第一節", "第二節", "第三節", "第四節"];
    const line = lineText(data);
    const restAway = restText(data.away);
    const restHome = restText(data.home);
    const atsAway = atsText(data.away, data);
    const atsHome = atsText(data.home, data);
    const C = global.V2Common;
    const league = leagueName(data);
    const heading = C.gameHeading(data.game.away.name, data.game.home.name, data.game.taiwanDate, data.game.leagueId || league);
    C.setHead({
      title: `${heading}｜${C.BRAND}`,
      description: `${data.game.away.name}對${data.game.home.name}，台灣時間 ${C.isoDate(data.game.taiwanDate)} ${String(data.game.taiwanTime).slice(11)}，${league}賽前數據。`,
      canonical: C.absUrl(`basketball-v2-preview.html?league=${encodeURIComponent(data.game.leagueId)}&game=${encodeURIComponent(data.game.id)}`),
    });
    root.innerHTML = `
      ${C.siteNav("basketball-v2-preview.html")}
      <div class="topbar"><a href="basketball-v2-hub.html">回聯賽總覽</a><span>${league}</span></div>
      <header class="hero">
        <div class="league"><span>${league}　${data.game.season}</span><span>${data.game.format}</span></div>
        <h1>${heading}</h1>
        <div class="match">
          ${teamHead(data.game.away, "away")}
          <div class="tip"><strong>${data.game.taiwanTime.slice(11)}</strong><span>台灣時間<br>${data.game.taiwanDate}</span></div>
          ${teamHead(data.game.home, "home")}
        </div>
        <div class="meta">${data.game.venue && !/[A-Za-z]/.test(data.game.venue) ? `<span>場館　${data.game.venue}</span>` : ""}${data.game.city && !/[A-Za-z]/.test(data.game.city) ? `<span>城市　${data.game.city}</span>` : ""}</div>
        <div class="lines">${line ? `<span><b>${line}</b></span>` : ""}<span>運彩盤　${data.lines?.taiwan?.status || "待公布"}</span></div>
        <p class="note">${C.ODDS_NOTE}</p>
      </header>

      <section class="block" id="h2h">
        <h2>兩隊近三年交手</h2>
        <p class="note">含今年、去年、前年。比分以終場為準，有延長賽會另標正規時間比分。舊賽制會另外標註。</p>
        ${data.h2h && data.h2h.length ? `<div class="h2h">${data.h2h.map(g => h2hCard(g, names)).join("")}</div>
        ${data.h2hAverageTotal !== null && data.h2hAverageTotal !== undefined ? `<p class="note">這 ${data.h2h.length} 場合計分平均 ${n(data.h2hAverageTotal)} 分。</p>` : ""}` : `<p class="empty">這兩隊近三年沒有公開交手紀錄</p>`}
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
        ${injuryBlock(data.away)}
        <h3>${data.home.name}傷兵</h3>
        ${injuryBlock(data.home)}
        ${data.injuryUpdated ? `<p class="note">傷兵更新時間　${data.injuryUpdated}</p>` : missingNote(data, "傷兵")}
        <div class="split">
          <div>
            ${data.away.season?.record ? `<h3>${data.away.name}全季戰績</h3><p>全季 ${data.away.season.record}，已打 ${data.away.season.games} 場。${data.away.sameVenue?.record ? `本場同為${data.away.sameVenueLabel}，全季${data.away.sameVenueLabel} ${data.away.sameVenue.record}。` : ""}</p>` : ""}
            ${data.home.season?.record ? `<h3>${data.home.name}全季戰績</h3><p>全季 ${data.home.season.record}，已打 ${data.home.season.games} 場。${data.home.sameVenue?.record ? `本場同為${data.home.sameVenueLabel}，全季${data.home.sameVenueLabel} ${data.home.sameVenue.record}。` : ""}</p>` : ""}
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
        ${restAway || restHome ? `<h3>休息與賽程</h3>${restAway ? `<p>${data.away.name}：${restAway}</p>` : ""}${restHome ? `<p>${data.home.name}：${restHome}</p>` : ""}` : ""}
        <button class="more" type="button" data-more="form-detail" aria-expanded="false">看更多明細 ▼</button>
        <div class="detail-panel" id="form-detail" hidden>
          <h3>全季主客場戰績</h3>
          ${data.away.home?.record ? `<p>${data.away.name}全季主場 ${data.away.home.record}，共 ${data.away.home.games} 場；全季客場 ${data.away.away?.record || ""}，共 ${data.away.away?.games || 0} 場。</p>` : ""}
          ${data.home.home?.record ? `<p>${data.home.name}全季主場 ${data.home.home.record}，共 ${data.home.home.games} 場；全季客場 ${data.home.away?.record || ""}，共 ${data.home.away?.games || 0} 場。</p>` : ""}
          <button class="more" type="button" data-less="form-detail" aria-expanded="true">收合 ▲</button>
        </div>
      </section>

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
          `得 ${n(q.scored)}、失 ${n(q.conceded)}`,
          `得 ${n(data.home.quarters.quarters[i].scored)}、失 ${n(data.home.quarters.quarters[i].conceded)}`)).join("")}
        ${metric("全季上半場", pair(data.away.quarters.firstHalf), pair(data.home.quarters.firstHalf))}
        ${metric("全季下半場", pair(data.away.quarters.secondHalf), pair(data.home.quarters.secondHalf))}` : missingNote(data, "逐節")}
        ${data.away.players?.length || data.home.players?.length ? `<h3>全季主力近況</h3>
          ${data.away.players?.length ? `<p class="note">${data.away.name}全季</p>${playerTable(data.away)}` : ""}
          ${data.home.players?.length ? `<p class="note">${data.home.name}全季</p>${playerTable(data.home)}` : ""}` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        ${atsAway || atsHome ? `<div class="footline">${[atsAway, atsHome].filter(Boolean).join("。<br>")}。<br>只用國際盤，不含走地盤。</div>` : `<p class="note">本聯賽未提供該項公開統計</p>`}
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
        ${metric("全季第一節", `領先 ${data.away.quarters.q1.lead}、平手 ${data.away.quarters.q1.tie}、落後 ${data.away.quarters.q1.trail}`, `領先 ${data.home.quarters.q1.lead}、平手 ${data.home.quarters.q1.tie}、落後 ${data.home.quarters.q1.trail}`)}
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
          ${metric("全季禁區得分", data.away.factors.paint !== null ? `得 ${n(data.away.factors.paint)}、失 ${n(data.away.factors.oppPaint)}` : null, data.home.factors.paint !== null ? `得 ${n(data.home.factors.paint)}、失 ${n(data.home.factors.oppPaint)}` : null)}
          ${metric("全季快攻得分", data.away.factors.fast !== null ? `得 ${n(data.away.factors.fast)}、失 ${n(data.away.factors.oppFast)}` : null, data.home.factors.fast !== null ? `得 ${n(data.home.factors.fast)}、失 ${n(data.home.factors.oppFast)}` : null)}
          ${metric("全季失誤後得分", data.away.factors.ptsOffTov !== null ? `得 ${n(data.away.factors.ptsOffTov)}、失 ${n(data.away.factors.oppPtsOffTov)}` : null, data.home.factors.ptsOffTov !== null ? `得 ${n(data.home.factors.ptsOffTov)}、失 ${n(data.home.factors.oppPtsOffTov)}` : null)}` : ""}` : `<p class="note">本聯賽未提供該項公開統計</p>`}
        ${data.away.scoreLeadWithWithout && data.home.scoreLeadWithWithout ? `<h3>全季得分主力有打與沒打</h3>
          <p>${withWithoutLine(data.away.name, data.away.scoreLead, data.away.scoreLeadWithWithout)}</p>
          <p>${withWithoutLine(data.home.name, data.home.scoreLead, data.home.scoreLeadWithWithout)}</p>` : ""}
        ${data.away.bench && data.home.bench ? `<h3>全季替補得分</h3>${compareHead(data)}
          ${metric("全季替補平均得分", n(data.away.bench.bench), n(data.home.bench.bench))}
          ${metric("全季替補得分比例", `${n(data.away.bench.share)}％`, `${n(data.home.bench.share)}％`)}` : ""}
        ${data.away.rest || data.home.rest ? `<h3>客場連戰與上一場</h3>
          ${data.away.rest ? `<p>${data.away.name}本場是連續第 ${data.away.rest.venueStreak} 個${data.away.rest.thisSide}。上一場${data.away.rest.lastOvertime ? "有" : "沒有"}延長。${data.away.players?.length ? `主力上一場上場時間：${data.away.players.slice(0, 3).map(p => `${displayName(p.name)} ${n(p.lastGameMinutes)} 分鐘`).join("、")}。` : ""}</p>` : ""}
          ${data.home.rest ? `<p>${data.home.name}本場是連續第 ${data.home.rest.venueStreak} 個${data.home.rest.thisSide}。上一場${data.home.rest.lastOvertime ? "有" : "沒有"}延長。${data.home.players?.length ? `主力上一場上場時間：${data.home.players.slice(0, 3).map(p => `${displayName(p.name)} ${n(p.lastGameMinutes)} 分鐘`).join("、")}。` : ""}</p>` : ""}` : ""}
        ${data.referee ? `<h3>裁判組</h3><p>本場裁判組${data.referee.status}。</p>` : ""}
        <button class="more" type="button" data-less="details" aria-expanded="true">收合 ▲</button>
      </section>

      <footer class="page">
        <p>${estimatedNote(data.notes?.estimated || "")}</p>
        <p>${data.notes?.noPrediction || ""}</p>
      </footer>
    `;

    root.querySelectorAll("[data-more]").forEach(btn => {
      btn.addEventListener("click", () => {
        const panel = document.getElementById(btn.getAttribute("data-more"));
        if (!panel) return;
        panel.hidden = false;
        btn.hidden = true;
        btn.setAttribute("aria-expanded", "true");
        panel.scrollIntoView({ block: "start" });
      });
    });
    root.querySelectorAll("[data-less]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-less");
        const panel = document.getElementById(id);
        const more = root.querySelector(`[data-more="${id}"]`);
        const y = window.scrollY;
        if (panel) panel.hidden = true;
        if (more) {
          more.hidden = false;
          more.setAttribute("aria-expanded", "false");
        }
        window.scrollTo(0, y);
      });
    });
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
        ${results.length ? `<h3>${lg.name ? `${lg.name}　` : ""}最近完賽</h3>` : ""}
        ${table.length ? `<h3>${lg.name ? `${lg.name}　` : ""}目前排名</h3><div class="chips">${table.map(r => `<span class="chip">${r.name}${r.record ? `　${r.record}` : ""}</span>`).join("")}</div>` : `<p class="note">目前排名：來源未提供</p>`}`;
    };
    root.innerHTML = `
      ${C.siteNav("basketball-v2-hub.html")}
      <header class="hero">
        <div class="league"><span>籃球賽前數據</span><span>台灣時間</span></div>
        <h1 style="margin:10px 0 6px;font-family:'Noto Serif TC',serif;">今日與明日主力籃球</h1>
        <p class="note">每個聯賽都用同一套賽前數據。沒有公開賽程或資料不足的聯賽會直接標明，不補假數字。</p>
        <div class="tabs" role="tablist" aria-label="聯賽切換">
          <a role="tab" href="basketball-v2-hub.html" aria-selected="${selected === "all" ? "true" : "false"}">全部</a>
          ${leagues.map(lg => `<a role="tab" href="basketball-v2-hub.html?league=${encodeURIComponent(lg.name)}" aria-selected="${selected === lg.name ? "true" : "false"}">${lg.name}</a>`).join("")}
        </div>
      </header>
      <section class="hub-card" role="tabpanel" data-panel="all" ${selected === "all" ? "" : "hidden"}>
        <h2>全部</h2>
        ${allGames.length ? `<div class="game-list">${allGames.map(g => `
          <a class="game-link" href="basketball-v2-preview.html?league=${encodeURIComponent(g.leagueId)}&game=${encodeURIComponent(g.id)}">
            <span class="when">${g.taiwanDate}　${String(g.taiwanTime).slice(11)}　${g.status || ""}　${g.leagueName}</span>
            <strong>${g.away}（客）對 ${g.home}（主）</strong>
          </a>`).join("")}</div>` : fallback({ standings: leagues.flatMap(lg => lg.standings || []) })}
      </section>
      ${leagues.map(lg => `<section class="hub-card" role="tabpanel" data-panel="${lg.name}" ${selected === lg.name ? "" : "hidden"}>
        <h2>${lg.name}</h2>
        ${lg.games && lg.games.length ? `<div class="game-list">${C.sortByKickoff(lg.games).map(g => `
          <a class="game-link" href="basketball-v2-preview.html?league=${encodeURIComponent(g.leagueId)}&game=${encodeURIComponent(g.id)}">
            <span class="when">${g.taiwanDate}　${g.taiwanTime.slice(11)}　${g.status || ""}</span>
            <strong>${g.away}（客）對 ${g.home}（主）</strong>
          </a>`).join("")}</div>` : fallback(lg)}
      </section>`).join("")}
    `;
    C.bindHubTabs(root);
    C.setHead({
      title: C.hubTitle("籃球"),
      description: "籃球今日與明日賽前數據，含 NBA 美國職籃、NCAA 美國大學籃球與 CBA 中國職籃台灣時間賽程。",
      canonical: C.absUrl("basketball-v2-hub.html"),
    });
  }

  global.BasketballV2 = { renderGame, renderHub };
})(window);
