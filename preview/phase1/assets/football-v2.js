(function (global) {
  const C = global.V2Common;
const FALLBACK_URL = "data/football-v2-preview.json";
    function currentParams() {
      return new URLSearchParams((global.location && global.location.search) || "");
    }
    function gameParam() {
      return currentParams().get("game");
    }
    async function loadJson(url) {
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) throw new Error("load");
      return resp.json();
    }
    async function resolveData() {
      const featured = await loadJson(FALLBACK_URL);
      const gameId = gameParam();
      if (!gameId) return featured;
      const featuredId = fileIdOf(featured);
      if (String(gameId) === String(featuredId) || String(gameId) === String(featured.match.id)) {
        return featured;
      }
      try { return await loadJson(`data/football-v2/games/${gameId}.json`); } catch {}
      try {
        const hub = await loadJson("data/football-v2/hub.json");
        for (const lg of hub.leagues || []) {
          for (const g of lg.games || []) {
            if (String(g.id) === String(gameId) || String(g.fileId) === String(gameId)) {
              return await loadJson(g.file);
            }
          }
        }
      } catch {}
      featured.__missingGame = true;
      return featured;
    }
    function fileIdOf(data) {
      const leagueId = data.match.leagueId || "eng.1";
      return `${leagueId}-${data.match.id}`;
    }
    function applyGameHead(data) {
      const seo = C.footballSeo(data);
      C.setHead({
        title: seo.title,
        description: seo.description,
        canonical: C.absUrl(`football-v2-preview.html?game=${encodeURIComponent(fileIdOf(data))}`),
      });
      return seo.heading;
    }
    const firstRecord = (row) => {
      if (!row || !row.played) return "";
      return `${row.record}<small>　${row.played} 場</small>`;
    };
    function weatherBlock(weather) {
      if (!weather) return '<section class="block" id="weather" hidden></section>';
      if (weather.indoor) return `<section class="block" id="weather"><h2>開賽天氣</h2><p>室內</p></section>`;
      const cells = [];
      if (weather.tempC !== null && weather.tempC !== undefined) cells.push(["氣溫", `${weather.tempC} 度`]);
      if (weather.rainMm !== null && weather.rainMm !== undefined) cells.push(["降雨", `${weather.rainMm} 毫米`]);
      if (weather.windKmh !== null && weather.windKmh !== undefined) cells.push(["風速", `${weather.windKmh} 公里／小時`]);
      if (!cells.length && weather.humidityPct == null && weather.windDirDeg == null) return "";
      cells.push(["濕度", weather.humidityPct == null ? missing : `${weather.humidityPct}%`]);
      cells.push(["風向", weather.windDirDeg == null ? missing : `${weather.windDirDeg}°`]);
      return `<section class="block" id="weather"><h2>開賽天氣</h2>${C.statGrid(cells, "開賽時")}</section>`;
    }
    function injuryChips(list, status) {
      const rows = (list || []).filter(i => status ? i.status === status : i.status !== "停賽");
      if (!rows.length) return "";
      return rows.map(i => `<span class="chip ${i.status === "出賽未定" ? "dtd" : "out"}">${i.name}　${i.status}</span>`).join("");
    }
    const rankText = (team) => [team.rank == null ? "" : `第 ${team.rank} 名`, team.points == null ? "" : `${team.points} 分`].filter(Boolean).join("　");
    const n = (v) => (v === null || v === undefined || Number.isNaN(Number(v))) ? "" : String(v);
    const avg = (v, sample) => v === null || v === undefined ? "" : `${n(v)}（${sample}）`;
    const lineText = (line, team, opp) => {
      if (!C.hasValue(line)) return "";
      const v = Number(line);
      if (!Number.isFinite(v) || Math.abs(v) < 1e-9) return "平手";
      const shown = String(Math.abs(v)).replace(/\.0$/, "");
      const giver = v < 0 ? team : opp;
      return giver ? `${giver} -${shown}` : (v < 0 ? `讓 ${shown} 球` : `${opp || "對手"} -${shown}`);
    };
    const totalLineText = (line) => {
      if (!C.hasValue(line)) return "";
      const v = Number(line);
      if (!Number.isFinite(v)) return "";
      return `大小 ${String(v).replace(/\.0$/, "")} 球`;
    };
    const bareName = (name) => String(name).replace(/（主）|（客）|（全季）/g, "");
    const winnerMark = (left, lg, rg, right) => {
      if (lg > rg) return `（${bareName(left)}勝）`;
      if (rg > lg) return `（${bareName(right)}勝）`;
      return "（和）";
    };
    const scoreLine = (left, lg, rg, right, withWinner = true) => {
      const leftHtml = lg > rg ? `<b>${left}</b>` : left;
      const rightHtml = rg > lg ? `<b>${right}</b>` : right;
      return `${leftHtml} ${lg} : ${rg} ${rightHtml}${withWinner ? `<span class="winner">${winnerMark(left, lg, rg, right)}</span>` : ""}`;
    };
    const teamScore = (team, gf, ga, opp) => scoreLine(team, gf, ga, opp);

    function compareHead(data, left, right) {
      return `<div class="compare-head">
        <div class="away">${left || data.compareHeader.away}</div>
        <div class="mid" aria-hidden="true"></div>
        <div class="home">${right || data.compareHeader.home}</div>
      </div>`;
    }
    function seasonHead(data) {
      return compareHead(data, `${data.compareHeader.away} 全季`, `${data.compareHeader.home} 全季`);
    }
    function formTitle(range) {
      if (range === "noRed") return "全季近況（排除己方紅牌）";
      if (range === "all") return "全季近況";
      if (range === "last5") return "近 5 場近況";
      if (range === "last10") return "近 10 場近況";
      return "主客場近況";
    }
    function metric(label, left, right, note) {
      left = C.missingText(left);
      right = C.missingText(right);
      if (!left && !right) return "";
      return `<div class="metric">
        <div class="val away">${left}</div>
        <div class="lab">${label}${note ? `<small>${note}</small>` : ""}</div>
        <div class="val home">${right}</div>
      </div>`;
    }
    function pairCard(title, leftName, rightName, leftA, leftB, rightA, rightB, labA, labB) {
      return `<h3>${title}</h3>
        <div class="pair">
          <div class="side away"><div class="who">${leftName}</div>
            <div class="nums"><div><small>${labA}</small><b>${n(leftA)}</b></div><div><small>${labB}</small><b>${n(leftB)}</b></div></div>
          </div>
          <div class="midlabel">對照</div>
          <div class="side home"><div class="who">${rightName}</div>
            <div class="nums"><div><small>${labA}</small><b>${n(rightA)}</b></div><div><small>${labB}</small><b>${n(rightB)}</b></div></div>
          </div>
        </div>`;
    }
    function moreButtons(id) {
      return `<button class="more" type="button" data-open="${id}" aria-expanded="false" aria-controls="${id}">看更多明細 ▼</button>
        <div class="detail" id="${id}" hidden></div>`;
    }
    function formPack(data, state) {
      if (state.range === "noRed" && data.forms.away.noRed && data.forms.home.noRed) {
        return {
          away: data.forms.away.noRed, home: data.forms.home.noRed,
          left: `${data.compareHeader.away} 全季排除己方紅牌`, right: `${data.compareHeader.home} 全季排除己方紅牌`,
          sampleA: `全季 ${data.forms.away.noRed.played} 場`, sampleH: `全季 ${data.forms.home.noRed.played} 場`,
        };
      }
      if (state.range === "all") {
        return {
          away: data.forms.away.all, home: data.forms.home.all,
          left: `${data.compareHeader.away} 全季`, right: `${data.compareHeader.home} 全季`,
          sampleA: `全季 ${data.forms.away.all.played} 場`, sampleH: `全季 ${data.forms.home.all.played} 場`,
        };
      }
      if (state.range === "last5") {
        return {
          away: data.forms.away.last5, home: data.forms.home.last5,
          left: `${data.compareHeader.away} 近 5 場`, right: `${data.compareHeader.home} 近 5 場`,
          sampleA: "近 5 場", sampleH: "近 5 場",
        };
      }
      if (state.range === "last10") {
        return {
          away: data.forms.away.last10, home: data.forms.home.last10,
          left: `${data.compareHeader.away} 近 10 場`, right: `${data.compareHeader.home} 近 10 場`,
          sampleA: "近 10 場", sampleH: "近 10 場",
        };
      }
      return {
        away: data.forms.away.away, home: data.forms.home.home,
        left: `${data.compareHeader.away} 客場`, right: `${data.compareHeader.home} 主場`,
        sampleA: `客場 ${data.forms.away.away.played} 場`, sampleH: `主場 ${data.forms.home.home.played} 場`,
      };
    }
    function recentTable(rows, name) {
      return `<h3>${name}最近比賽</h3>
        <div class="stack recent-grid">${rows.map(r => `<article class="mini match-row">
          <div class="match-main">
            <div class="when">${r.date}　${r.league}　${r.side}場</div>
            <div class="score-line">${teamScore(name, r.gf, r.ga, r.opp)}</div>
            ${r.extra ? `<div class="when">${r.extra}</div>` : ""}
          </div>
        </article>`).join("")}</div>`;
    }
    function formRows(rows, name) {
      return `<div class="stack">${rows.map(r => `<article class="mini match-row">
        <div class="match-main">
          <div class="when">${r.date}　${r.side}場</div>
          <div class="score-line">${teamScore(name, r.gf, r.ga, r.opp)}</div>
        </div>
      </article>`).join("")}</div>`;
    }
    function topEntries(obj, limit) {
      return Object.entries(obj).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "zh-Hant")).slice(0, limit);
    }
    function scoreChips(entries, team, emptyText, sample) {
      if (!entries.length) return `<p class="note">${emptyText}</p>`;
      return `<div class="chips">${entries.map(([label, count]) => {
        const [gf, ga] = label.split(" 比 ").map(Number);
        return `<details class="score-chip"><summary class="chip">${scoreLine(team, gf, ga, "對手")}　${count} 場</summary><span>踢出 ${count} 場／未踢出 ${sample - count} 場</span></details>`;
      }).join("")}</div>`;
    }
    function chipRow(entries, emptyText) {
      if (!entries.length) return `<p class="note">${emptyText}</p>`;
      return `<div class="chips">${entries.map(([label, count]) => `<span class="chip">${label}　${count} 場</span>`).join("")}</div>`;
    }
    function playerRows(list) {
      return list.map(p => `<tr>
        <td>${p.name}</td><td class="num">${p.apps}</td><td class="num">${p.starts}</td>
        <td class="num">${p.goals}</td><td class="num">${p.assists}</td>
        <td class="num">${p.shots}</td><td class="num">${p.sot}</td>
        <td class="num">${p.yellow}</td><td class="num">${p.red}</td>
      </tr>`).join("");
    }
    function playerCards(players) {
      return `<div class="player-cards">${players.map(p => `<article class="player-card">
        <div class="player-name">${p.name}</div>
        <div class="player-stats">
          <span>出場 ${p.apps}</span><span>先發 ${p.starts}</span>
          <span>進球 ${p.goals}</span><span>助攻 ${p.assists}</span>
          <span>射門 ${p.shots}</span><span>射正 ${p.sot}</span>
          <span>黃牌 ${p.yellow}</span><span>紅牌 ${p.red}</span>
        </div>
      </article>`).join("")}</div>`;
    }
    function playerBlock(players) {
      return `<div class="player-table"><div class="scroll"><table>
          <thead><tr><th>球員</th><th class="num">出場</th><th class="num">先發</th><th class="num">進球</th><th class="num">助攻</th><th class="num">射門</th><th class="num">射正</th><th class="num">黃牌</th><th class="num">紅牌</th></tr></thead>
          <tbody>${playerRows(players)}</tbody>
        </table></div></div>
        ${playerCards(players)}`;
    }
    function playerTable(pack, name, players) {
      return `<h3>${name}</h3>
        ${playerBlock(players)}
        ${(pack.top2 || []).length ? C.statGrid([
          ...pack.top2.map(p => [p.name, `${p.goals} 球`]), ["合計", `${pack.top2Goals} 球`],
          ["全隊", `${pack.teamGoals} 球`], ["佔全隊", `${pack.top2Share}％`]], "前兩名射手") : ""}
        ${pack.ownGoalNote ? `<p class="note">${pack.ownGoalNote}。</p>` : ""}`;
    }
    function distBlock(dist, name, team) {
      const who = team || name;
      const wins = Object.entries(dist.winMargins).map(([k,v]) => [`贏 ${k} 球`, v]);
      const losses = Object.entries(dist.lossMargins).map(([k,v]) => [`輸 ${k} 球`, v]);
      return `<div class="dist-card">
        <h3>${name}</h3>
        <h4>常見比分</h4>
        ${scoreChips(topEntries(dist.scores, 5), who, missing, Object.values(dist.scores).reduce((sum, n) => sum + n, 0))}
        <h4>上半場常見比分</h4>
        ${scoreChips(topEntries(dist.htScores, 3), who, missing, Object.values(dist.htScores).reduce((sum, n) => sum + n, 0))}
        <h4>贏幾球／輸幾球分布</h4>
        ${chipRow([...wins, ...losses], missing)}
        <h4>半全場分布</h4>
        ${chipRow(Object.entries(dist.htft), missing)}
      </div>`;
    }
    function atsRows(rows, name) {
      return `<div class="stack">${rows.map(r => {
        const gf = Number(String(r.score).split(" 比 ")[0]);
        const ga = Number(String(r.score).split(" 比 ")[1]);
        return `<article class="mini match-row">
          <div class="match-main">
            <div class="when">${r.date}　${r.side}場</div>
            <div class="score-line">${scoreLine(name, gf, ga, r.opp)}</div>
          </div>
          <div class="match-score"><span class="score-text">${lineText(r.line, name, r.opp)}</span><span class="pill">${r.result}</span></div>
        </article>`;
      }).join("")}</div>`;
    }
    function ouRows(rows) {
      return `<div class="stack">${rows.map(r => `<article class="mini match-row">
        <div class="match-main">
          <div class="when">${r.date}　${r.side}場</div>
          <div class="score-line">${scoreLine(r.scoreText.split(" ")[0], r.gf, r.ga, r.opp)}</div>
        </div>
        <div class="match-score"><span class="score-text">${totalLineText(r.line)}</span><span class="pill">${r.result}</span></div>
      </article>`).join("")}</div>`;
    }
    function h2hScore(m) {
      return scoreLine(m.away, m.ftAway, m.ftHome, m.home, false);
    }
    function h2hHalf(m) {
      if (m.htHome == null || m.htAway == null) return `上半場 ${missing}`;
      const lead = m.htHome > m.htAway ? `${m.home}領先` : m.htAway > m.htHome ? `${m.away}領先` : "平手";
      return `上半場 ${m.home}（主） ${m.htHome} 比 ${m.htAway} ${m.away}（客）・<span class="winner">${lead}</span>`;
    }

    function seasonSamples(data, away, home) {
      return C.statGrid([[data.match.away.name, `${away.played} 場`],
        [data.match.home.name, `${home.played} 場`]], `${data.match.league}全季樣本`);
    }
    function nextGames(name, rows) {
      return `<div><h4>${name}</h4>${rows?.length ? `<ul>${rows.map(g =>
        `<li>${g.date} ${g.time}　${g.league}　${g.side}場對 ${g.opp}</li>`).join("")}</ul>` : ""}</div>`;
    }
    function injuryDetail(i) {
      return `<article class="stat-person">
        <h4 class="stat-name">${escapeCell(i.name)} <small>${escapeCell(i.status)}${i.note ? `・${escapeCell(i.note)}` : ""}</small></h4>
        ${C.statGrid([["出場", i.apps], ["先發", i.starts], ["進球", i.goals], ["助攻", shown(i.assists)], ["分鐘", shown(i.minutes)]], "全季")}
      </article>`;
    }
    function h2hSample(detail, played) {
      const match = /^這 (\d+) 場都在 (\d+) 分鐘含補時內結束，沒有延長賽或十二碼。$/.exec(detail);
      if (detail && !match) return `<p>${detail}</p>`;
      const [, count, minutes] = match || [null, played, 90];
      return `${C.statGrid([["交手場次", `${count} 場`], ["正規時間", `${minutes} 分鐘含補時`]])}
            <p>沒有延長賽或十二碼。</p>`;
    }

    function h2hCompetitionNote(text) {
      if (!text) return "<p>每場上半場比分與紅牌已列在上方。</p>";
      const match = /^其中([^。]+)。(.+)$/.exec(text);
      if (!match) return `<p>${text}</p>`;

      const entries = match[1].split("、").map(part => /^(.+?) (\d+ 場)$/.exec(part));
      if (entries.some(entry => !entry)) return `<p>${text}</p>`;
      return `${C.statGrid(entries.map(([, league, count]) => [league, count]), "交手賽事")}
            <p>${match[2]}</p>`;
    }

    const missing = "";
    const shown = (value) => C.hasValue(value) ? value : missing;
    const escapeCell = (value) => String(shown(value)).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[c]);
    const sides = ["away", "home"];

    function compactTable(headers, rows) {
      if (!rows.length) return `<p class="note">${missing}</p>`;
      return `<div class="scroll" tabindex="0"><table class="complete-table"><thead><tr>${headers.map(h => `<th scope="col">${escapeCell(h)}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${escapeCell(cell)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
    }

    function detailBlock(id, content) {
      return `<button class="more" type="button" data-open="${id}" aria-expanded="false" aria-controls="${id}">看更多明細 ▼</button>
        <div class="detail" id="${id}" hidden>${content}<button class="more" type="button" data-close="${id}">收合 ▲</button></div>`;
    }

    function teamCards(data, build) {
      return `<div class="split complete-split">${sides.map(side => `<div class="complete-card"><h3>${escapeCell(data.compareHeader[side])}</h3>${build(side)}</div>`).join("")}</div>`;
    }

    function diffRows(fields, away, home) {
      return fields.map(([label, key, suffix = ""]) => metric(label,
        !C.hasValue(away?.[key]) ? missing : `${escapeCell(away[key])}${suffix}`,
        !C.hasValue(home?.[key]) ? missing : `${escapeCell(home[key])}${suffix}`)).join("");
    }

    function distributions(away, home, labels = {}) {
      const keys = new Set([...Object.keys(away || {}), ...Object.keys(home || {})]);
      return keys.size ? diffRows([...keys].map(key => [labels[key] || key, key, " 場"]), away, home) : `<p class="note">${missing}</p>`;
    }

    function breakdown(data, id, heading, fields) {
      return detailBlock(id, `<h3>${heading}（全季）</h3>` + teamCards(data, side =>
        compactTable(["日期", "主客", "對手", ...fields.map(([label]) => label)],
          (data.forms[side].all.matchBreakdown || []).slice().reverse().map(row =>
            [row.date, row.side, row.opp, ...fields.map(([, key]) => row[key])]))));
    }

    function lineupCards(data) {
      return teamCards(data, side => {
        const lineup = data.lineups[side], changes = lineup.changes;
        const list = values => values?.filter(C.hasValue).map(escapeCell).join("、") || missing;
        return `<dl class="lineup-list">
          <dt>上一場先發 ${escapeCell(changes?.lastDate || lineup.date)}</dt><dd>${list(lineup.lastStarters?.length ? lineup.lastStarters : lineup.starters)}</dd>
          <dt>新進先發</dt><dd>${changes?.changed === false ? "與前一場相同" : list(changes?.entered)}</dd>
          <dt>退出先發</dt><dd>${changes?.changed === false ? "與前一場相同" : list(changes?.left)}</dd>
          <dt>替補名單</dt><dd>${list(lineup.bench)}</dd>
          <dt>復出球員</dt><dd>${list(data.injuries.returning?.[side])}</dd>
          <dt>黃牌停賽邊緣</dt><dd>${list(data.yellowSuspensionRisk?.[side])}</dd>
        </dl>`;
      });
    }

    function comparisonStats(entries) {
      if (!entries.length) return compactTable([], []);
      const cell = (label, value, cls = "") => "<div class='" + cls + "'><small>" + label + "</small><b>" + escapeCell(value) + "</b></div>";
      return '<div class="fc-list">' + entries.map(([label, stats]) => {
        const head = '<div class="fc-head"><b>' + escapeCell(label) + '</b><span>' + (stats?.games == null ? missing : escapeCell(stats.games) + " 場") + '</span></div>';
        if (stats?.games === 0) return '<div class="fc-row">' + head + '</div>';
        return '<div class="fc-row">' + head + '<div class="fc-grid">' +
          cell("勝和敗", stats?.record, "fc-three") +
          cell("場均進球", stats?.avgFor) +
          cell("場均失球", stats?.avgAgainst) +
          cell("場均淨勝球", stats?.net, "fc-two") +
          cell("國際讓球", stats?.ats?.text, "fc-two") +
          cell("國際大小", stats?.ou?.text, "fc-two") +
          '</div></div>';
      }).join("") + '</div>';
    }

    function commonMatchList(opp, side) {
      return '<div class="fc-list">' + opp[side].matches.map(m => {
        const where = m.side === "主" ? "主場" : m.side === "客" ? "客場" : m.side;
        const draw = ["和", "和局", "平手"].includes(m.winner);
        const winner = m.winner ? (draw ? "和" : m.winner + "勝") : null;
        const net = typeof m.net === "number" && m.net > 0 ? "+" + m.net : m.net;
        return '<div class="fc-row"><div class="fc-meta"><span>' + escapeCell(m.date) + '</span><span>' + escapeCell(where) + '</span></div>' +
          '<div class="fc-meta"><span>對手賽前名次：' + escapeCell(m.oppRankBefore) + '</span><span>對手賽前勝和敗：' + escapeCell(m.oppRecordBefore) + '</span></div>' +
          '<div class="fc-score">' + escapeCell(m.scoreText) + '<small>' + escapeCell(winner) + '</small></div>' +
          '<div class="fc-grid fc-grid3"><div><small>淨勝球</small><b>' + escapeCell(net) + '</b></div>' +
          '<div><small>國際讓球</small><b>' + escapeCell(m.spreadResult) + '</b></div>' +
          '<div><small>國際大小</small><b>' + escapeCell(m.totalResult) + '</b></div></div></div>';
      }).join("") + '</div>';
    }

    function comparisons(data) {
      return `<section class="block" id="comparisons"><h2>本季對手與休息條件對照</h2>
        <h3>同等級對手對照</h3>${teamCards(data, side => {
          const tier = data.sameTier?.[side];
          return comparisonStats([
            [`本場對手等級　${shown(tier?.todayOppTierLabel)}`, tier?.vsTodayTier],
            ["前段強隊", tier?.byTier?.top], ["中段球隊", tier?.byTier?.mid], ["後段球隊", tier?.byTier?.bot],
          ]);
        })}
        <h3>主客場＋同等級交叉</h3>${teamCards(data, side => comparisonStats([
          [side === "away" ? "客場同等級" : "主場同等級", data.venueSameTier?.[side]],
        ]))}
        <h3>同休息條件對照</h3>${teamCards(data, side => {
          const rest = data.sameRest?.[side];
          return comparisonStats([
            [`本場　${shown(rest?.todayBucketLabel)}`, rest?.inTodayBucket],
            ["短休 0–3 天", rest?.byBucket?.short], ["正常休 4–5 天", rest?.byBucket?.normal], ["充裕休 6 天以上", rest?.byBucket?.long],
            [`週中踢過歐戰${rest?.todayAfterEuro ? "（本場符合）" : ""}`, rest?.afterEuroStats],
          ]);
        })}
      </section>`;
    }

    function commonOpponents(data) {
      const opponents = data.commonOpponents || [];
      return `<section class="block" id="common-opponents"><h2>共同對手對照（本季最近 5 支）</h2>
        ${opponents.length ? teamCards(data, side => comparisonStats([
          [`共同對手 ${data.commonOpponentsSummary?.opponentCount} 支`, data.commonOpponentsSummary?.[side]],
        ])) : "<p>本季共同對手 0 支</p>"}
        ${opponents.length ? detailBlock("common-opponents-detail", opponents.map(opp => `<h3>${escapeCell(opp.oppName)}</h3>` +
          teamCards(data, side => `<p class="note">${escapeCell(opp[side].record)}・${opp[side].games} 場</p>` +
            commonMatchList(opp, side))).join("")) : ""}
      </section>`;
    }

    function refereeTable(referee) {
      const stats = referee.stats;
      const fields = ["games", "avgYellow", "avgRed", "redGames", "homeYellow", "awayYellow", "avgFouls"];
      const headers = ["場數", "場均黃牌", "場均紅牌", "有紅牌場數", "主隊場均黃牌", "客隊場均黃牌", "場均犯規"];
      const row = (type, source) => [type, ...fields.map(key => source?.[key])];
      const matches = records => compactTable(["日期", "聯賽", "客隊／主隊", "黃牌（客／主）", "紅牌（客／主）", "犯規（客／主）"],
        (records || []).map(m => [m.date, m.league, ...[m.teams, m.yellow, m.red, m.fouls].map(pair => pair?.slice().reverse().map(shown).join("／"))]));
      return `<h3>聯賽本季主裁判平均基準</h3>
        ${compactTable(headers, [fields.map(key => stats?.leagueAvg?.[key])])}
        <h3>近兩季執法</h3>
        ${compactTable(["賽事", ...headers], [row("國內聯賽", stats?.domestic), row("國際賽事", stats?.international), row("國內盃賽", stats?.cup)])}
        ${C.statGrid([["有十二碼場數", shown(stats?.penGames)], ["場均十二碼", shown(stats?.avgPen)]], "近兩季")}
        ${detailBlock("referee-matches", `<h3>最近執法（近 5 場）</h3>${matches(stats?.recentMatches)}<h3>吹過兩隊紀錄（近兩季）</h3>${matches(stats?.teamMatches)}`)}`;
    }

    function playerComplete(data, state) {
      const mode = state.players || "all";
      return `<div class="toolbar">${[["all", "全部出場"], ["asStarter", "只看先發"], ["asSub", "只看替補"]].map(([key, label]) =>
        `<button type="button" data-player-mode="${key}" aria-pressed="${mode === key}">${label}</button>`).join("")}</div>
        ${teamCards(data, side => {
          const pack = data.players[side], players = pack.players || [...(pack.keyPlayers || []), ...(pack.otherPlayers || [])];
          const full = mode === "all";
          const rows = players.filter(p => full || p[mode]?.apps).map(p => {
            const stats = full ? p : p[mode];
            return [p.name, stats.apps, ...(full ? [p.starts, p.subIns, p.unused,
              p.minutes == null ? null : `${p.minutes}${p.minutesEstimated ? "（估計）" : ""}`] : []),
              stats.goals, stats.assists, stats.shots, stats.sot,
              ...(full ? [p.penGoals, p.nonPenGoals, p.goalShare == null ? null : `${p.goalShare}%`, p.per90Goals, p.per90Shots,
                p.per90Sot, p.goalGames, p.braceGames, p.cardGames, p.avgFouls, p.avgSubOffMin] : [])];
          });
          return `<p class="note">全季</p>${compactTable(["球員", "出場", ...(full ? ["先發", "替補", "坐板凳", "分鐘"] : []),
            "進球", "助攻", "射門", "射正", ...(full ? ["十二碼", "非十二碼", "佔全隊進球", "每 90 分鐘進球", "每 90 分鐘射門",
              "每 90 分鐘射正", "進球場數", "至少兩球場數", "吃牌場數", "場均犯規", "平均換下分鐘"] : [])], rows)}
            ${C.statGrid([[pack.penaltyTakerSource === "本季十二碼進球最多" ? pack.penaltyTakerSource : "第一順位十二碼主罰", escapeCell(pack.penaltyTaker)],
              ["平均首次換人分鐘", shown(pack.subTiming?.avgFirstMin)]], "全季")}
            <h4>近期換人時間（近 5 場）</h4>
            ${compactTable(["日期", "分鐘"], (pack.subTiming?.recent || []).map(row => [row.date, row.minutes.join("、") || "本場未換人"]))}`;
        })}
        ${detailBlock("player-recent-games", `<h3>球員近五場明細</h3>` + teamCards(data, side =>
          (data.players[side].players || []).filter(p => p.recentGames?.length && (mode === "all" || p[mode]?.apps)).map(p =>
            `<h4>${escapeCell(p.name)}</h4>` + compactTable(["日期", "主客", "對手", "身份", "分鐘", "進球", "助攻", "射門", "射正", "黃牌", "紅牌"],
              p.recentGames.filter(r => mode === "all" || r.starter === (mode === "asStarter")).map(r =>
                [r.date, r.side, r.opp, r.starter ? "先發" : "替補", r.minutes, r.goals, r.assists, r.shots, r.sot, r.yellow, r.red]))).join("") || `<p>${missing}</p>`))}`;
    }

    function render(data, state) {
      const game = C.previewGame(data, "football");
      const badges = [rankText(data.match.away), rankText(data.match.home)];
      const app = document.getElementById("app");
      const form = formPack(data, state);
      const a = form.away, h = form.home;
      const seasonA = data.forms.away.all, seasonH = data.forms.home.all;
      const pressed = (key) => state.range === key ? "true" : "false";
      app.innerHTML = C.dedupeScopeLabels(`
        ${C.siteNav("football-v2-preview.html")}
        <header class="hero">
          <p class="note"><a href="football-v2-hub.html">回聯賽總覽</a></p>
          <div class="league"><span>${data.match.league}　${data.match.season}${C.hasValue(data.match.round) ? `　${escapeCell(data.match.round)}` : ""}</span><span>${data.match.homeAway === "中立場" ? "中立場" : `${data.match.home.name}主場`}</span></div>
          <h1 class="match-heading">${C.matchHeading(applyGameHead(data), game, C.leagueLabel(data.match.leagueId || data.match.league))}</h1>
          ${C.matchBoard(game, badges)}
          <div class="meta">
            ${C.locationText(data.match.venue, data.match.city) ? `<span>${C.locationText(data.match.venue, data.match.city)}</span>` : ""}
            <span>${escapeCell(data.match.drawRule || "本場 90 分鐘含補時")}</span>${data.match.firstLeg ? `<span>首回合 ${escapeCell(data.match.firstLeg)}</span>` : ""}${data.match.dataCompleteness?.length ? `<span>已收錄 ${escapeCell(data.match.dataCompleteness.join("、"))}</span>` : ""}
          </div>
        </header>
        ${weatherBlock(data.weather)}

        <section class="block" id="coach">
          <h2>傷停與先發變動摘要</h2>
          ${compareHead(data)}
          ${lineupCards(data)}
          ${data.lineups.announced ? '<p class="note">本場先發已公布。</p>' : ""}
          <h3>${data.match.away.name}傷停</h3>
          <div class="chips">${injuryChips(data.injuries.away)}</div>
          <h3>${data.match.home.name}傷停</h3>
          <div class="chips">${injuryChips(data.injuries.home)}</div>
          <h3>${data.match.away.name}停賽</h3>
          <div class="chips">${injuryChips(data.injuries.away, "停賽")}</div>
          <h3>${data.match.home.name}停賽</h3>
          <div class="chips">${injuryChips(data.injuries.home, "停賽")}</div>
          ${sides.some(side => C.hasValue(data.coaches?.[side]?.name)) ? `<h3>賽前主帥</h3>
            ${teamCards(data, side => {
              const coach = data.coaches?.[side];
              if (!C.hasValue(coach?.name)) return "";
              return C.statGrid([["主帥", coach.name], ["上任日期", coach.startDate], ["前任主帥", coach.previous]]) +
                C.statGrid([
                  [side === "away" ? "客場場次" : "主場場次", coach.venueGames == null ? "" : `${coach.venueGames} 場`],
                  [side === "away" ? "客場勝和敗" : "主場勝和敗", coach.venueRecord],
                  ["全部場次", coach.games == null ? "" : `${coach.games} 場`], ["全部勝和敗", coach.record],
                ], coach.scope ? coach.scope + "・現任主帥任內" : "");
            })}` : ""}

        </section>

        <section class="block" id="form">
          <h2>${formTitle(state.range)}</h2>
          <div class="toolbar" id="venue-bar">
            <button type="button" data-range="split" aria-pressed="${pressed("split")}">主客場</button>
            <button type="button" data-range="all" aria-pressed="${pressed("all")}">全季</button>
            <button type="button" data-range="last5" aria-pressed="${pressed("last5")}">近 5 場</button>
            <button type="button" data-range="last10" aria-pressed="${pressed("last10")}">近 10 場</button>
          </div>
          <div class="toolbar">
            <button type="button" data-range="all" aria-pressed="${pressed("all")}">全部場次</button>
            <button type="button" data-range="noRed" aria-pressed="${pressed("noRed")}">排除己方紅牌場次</button>
          </div>
          ${compareHead(data, form.left, form.right)}
          ${metric("勝和敗", a.record, h.record)}
          ${metric("平均進球", avg(a.avgFor, form.sampleA), avg(h.avgFor, form.sampleH))}
          ${metric("平均失球", avg(a.avgAgainst, form.sampleA), avg(h.avgAgainst, form.sampleH))}
          ${metric("沒進球場數", `${a.failToScore}／${a.played} 場`, `${h.failToScore}／${h.played} 場`)}
          ${metric("沒失球場數", `${a.cleanSheet}／${a.played} 場`, `${h.cleanSheet}／${h.played} 場`)}
          ${metric("兩隊都有進球", `${a.btts}／${a.played} 場`, `${h.btts}／${h.played} 場`)}
          <h3>全場合計進球分布</h3>${distributions(a.totalGoalsDist, h.totalGoalsDist)}
          <h3>本隊進球分布</h3>${distributions(a.scoredDist, h.scoredDist)}
          <h3>本隊失球分布</h3>${distributions(a.concededDist, h.concededDist)}
          <h3>本場球場戰績</h3>
          ${metric("相同球場戰績", ...sides.map(side => {
            const row = data.match.venueRecord?.[side];
            return row ? `${escapeCell(row.record)}（${row.games} 場）` : missing;
          }))}
          <h3>全季積分</h3>
          ${diffRows([["全季已踢", "played", " 場"], ["全季剩餘", "remaining", " 場"]], data.match.away, data.match.home)}
          ${diffRows([[data.match.leagueId === "uefa.champions" ? "歐冠聯賽階段區域" : "目前積分榜區域", "tableZone"],
            [{ "uefa.champions": "歐冠直接晉級線", "aus.1": "直接進四強線" }[data.match.leagueId] || "歐冠區／前四線", "top4Gap"],
            ["歐戰區末席線", "europeGap"], [data.match.leagueId === "aus.1" ? "季後賽線" : "附加賽線", "playoffGap"],
            ["降級線", "relegationGap"]], data.match.away.zoneGaps, data.match.home.zoneGaps)}
          ${metric("本季國內聯賽排名", ...sides.map(side => {
            const domestic = data.match[side].domesticTable;
            return domestic ? escapeCell(domestic.league + (domestic.rank == null ? "" : ` 第 ${domestic.rank} 名`)) : "";
          }))}
          ${sides.some(side => data.match[side].zoneGaps?.tableZone?.startsWith("歐")) ? '<p class="note">區域依目前積分榜標記，席次仍視盃賽與歐戰資格而定。</p>' : ""}
          <button class="more" type="button" data-open="form-detail" aria-expanded="false" aria-controls="form-detail">看更多明細 ▼</button>
          <div class="detail" id="form-detail" hidden>
            <h3>逐場比分</h3>
            <div class="split">
              <div><p class="note">${form.left}</p>${formRows(a.rows, data.match.away.name)}</div>
              <div><p class="note">${form.right}</p>${formRows(h.rows, data.match.home.name)}</div>
            </div>
            <button class="more" type="button" data-close="form-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        ${comparisons(data)}
        ${commonOpponents(data)}

        <section class="block" id="h2h">
          <h2>兩隊近三年交手</h2>
          ${C.statGrid([["交手", `${data.h2h.matches.length} 場`], [data.match.away.name, `${data.h2h.awayWins ?? data.h2h.cityWins} 勝`],
            ["和", data.h2h.draws], [data.match.home.name, `${data.h2h.homeWins ?? data.h2h.newcastleWins} 勝`]])}
          <p class="note">各場比分與延長賽狀況見下方。</p>
          <div class="h2h h2h-grid">${data.h2h.matches.map(m => `<article class="game">
            <div class="when">${m.year}　${m.date}　${m.league}</div>
            <div class="score">${h2hScore(m)}</div>
            <div class="when">${h2hHalf(m)}</div>
            ${C.statGrid([["客隊紅牌", shown(m.redAway)], ["主隊紅牌", shown(m.redHome)]])}${m.extra ? `<div class="when">${m.extra}</div>` : ""}
          </article>`).join("")}</div>
          <button class="more" type="button" data-open="h2h-detail" aria-expanded="false" aria-controls="h2h-detail">看更多明細 ▼</button>
          <div class="detail" id="h2h-detail" hidden>
            ${h2hSample(data.h2h.detail, data.h2h.matches.length)}
            ${h2hCompetitionNote(data.h2h.compNote)}
            ${compactTable(["日期", "比分（客／主）", "射門（客／主）", "射正（客／主）", "角球（客／主）", "黃牌（客／主）", "紅牌當下"],
              data.h2h.matches.map(m => [m.date, `${m.away} ${m.ftAway} : ${m.ftHome} ${m.home}`,
                ...[m.shots, m.sot, m.corners, m.yellow].map(pair => pair?.map(shown).join("／")),
                m.redEvents?.map(e => `${e.side === "away" ? "客" : "主"} ${e.minute || ""} ${e.player || ""} ${e.scoreAtRed || ""}`).join("、")]))}
            <button class="more" type="button" data-close="h2h-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="half">
          <h2>全季上下半場與先進球</h2>
          ${seasonHead(data)}
          ${metric("上半場平均進球", avg(seasonA.htAvgFor, `全季 ${seasonA.played} 場`), avg(seasonH.htAvgFor, `全季 ${seasonH.played} 場`))}
          ${metric("上半場平均失球", avg(seasonA.htAvgAgainst, `全季 ${seasonA.played} 場`), avg(seasonH.htAvgAgainst, `全季 ${seasonH.played} 場`))}
          ${metric("下半場平均進球", avg(seasonA.shAvgFor, `全季 ${seasonA.played} 場`), avg(seasonH.shAvgFor, `全季 ${seasonH.played} 場`))}
          ${metric("下半場平均失球", avg(seasonA.shAvgAgainst, `全季 ${seasonA.played} 場`), avg(seasonH.shAvgAgainst, `全季 ${seasonH.played} 場`))}
          ${metric("先進球場數", `${seasonA.firstFor}／${seasonA.played} 場`, `${seasonH.firstFor}／${seasonH.played} 場`)}
          ${metric("先失球場數", `${seasonA.firstAgainst}／${seasonA.played} 場`, `${seasonH.firstAgainst}／${seasonH.played} 場`)}
          ${metric("先進球後戰績", firstRecord(seasonA.afterFirstFor), firstRecord(seasonH.afterFirstFor))}
          ${metric("先失球後戰績", firstRecord(seasonA.afterFirstAgainst), firstRecord(seasonH.afterFirstAgainst))}
          <h3>上半場總進球分布</h3>${distributions(seasonA.htTotalDist, seasonH.htTotalDist)}
          <h3>哪半場進球較多</h3>${distributions(seasonA.moreGoalsHalf, seasonH.moreGoalsHalf, {first: "上半場較多", second: "下半場較多", equal: "一樣多"})}
          ${diffRows([["上半場雙方都有進球", "htBtts", " 場"], ["上下半場都有進球", "scoredBothHalves", " 場"],
            ["上下半場都有失球", "concededBothHalves", " 場"]], seasonA, seasonH)}
        </section>

        <section class="block" id="schedule">
          <h2>最近比賽與休息天數</h2>
          ${compareHead(data)}
          ${metric("上一場", `${data.rest.away.lastDate}<br>${data.rest.away.lastScoreText.replace(" 比 ", " : ").replace(/（([^）]+)勝）/, '<span class="winner">（$1勝）</span>')}`, `${data.rest.home.lastDate}<br>${data.rest.home.lastScoreText.replace(" 比 ", " : ").replace(/（([^）]+)勝）/, '<span class="winner">（$1勝）</span>')}`)}
          ${diffRows([["距本場相隔", "restDays", " 天"]], data.rest.away, data.rest.home)}
          ${diffRows([["最近 14 天踢幾場", "matchesLast14", " 場"]], data.rest.away, data.rest.home)}
          <div class="split">
            <div>${recentTable(data.recent.away, data.match.away.name)}</div>
            <div>${recentTable(data.recent.home, data.match.home.name)}</div>
          </div>
          ${metric("上一場延長賽", ...sides.map(side => data.rest[side].lastExtraTime == null ? missing : data.rest[side].lastExtraTime ? "有" : "90 分鐘結束"))}
          ${C.statGrid([["客隊上一場城市", data.match.travel?.awayOriginCity], ["客隊移動直線距離", data.match.travel?.awayDistanceKm == null ? missing : `${data.match.travel.awayDistanceKm} 公里`],
            ["本場海拔", data.match.travel?.elevationM != null ? `${data.match.travel.elevationM} 公尺` : typeof data.weather?.elevationM === "number" ? `${Math.round(data.weather.elevationM)} 公尺` : missing], ["草皮種類", shown(data.match.travel?.pitchType)]], "本場")}
          <h3>接下來賽程</h3>
          <div class="split">
            ${nextGames(data.match.away.name, data.next.away)}
            ${nextGames(data.match.home.name, data.next.home)}
          </div>
          <p class="note">${data.notes.cup}</p>
        </section>

        <section class="block" id="lineup">
          <h2>先發名單與傷停明細</h2>
          ${lineupCards(data)}
          <h3>${data.match.away.name}缺席與未定</h3>
          ${(data.injuries.away || []).length ? data.injuries.away.map(injuryDetail).join("") : ""}
          <h3>${data.match.home.name}缺席與未定</h3>
          ${(data.injuries.home || []).length ? data.injuries.home.map(injuryDetail).join("") : ""}
        </section>

        <section class="block" id="shots">
          <h2>全季射門與射正</h2>
          ${pairCard("場均射門與被射門", `${data.compareHeader.away} 全季`, `${data.compareHeader.home} 全季`, seasonA.shots, seasonA.shotsAgainst, seasonH.shots, seasonH.shotsAgainst, "場均射門", "場均被射門")}
          ${pairCard("場均射正與被射正", `${data.compareHeader.away} 全季`, `${data.compareHeader.home} 全季`, seasonA.sot, seasonA.sotAgainst, seasonH.sot, seasonH.sotAgainst, "場均射正", "場均被射正")}
          ${seasonSamples(data, seasonA, seasonH)}
          ${seasonHead(data)}
          ${diffRows([["本隊射正率", "sotPct", "%"], ["對手射正率", "oppSotPct", "%"], ["場均射門被擋", "blockedFor"],
            ["場均擋下對手射門", "blockedAgainst"], ["場均門將撲救", "savesFor"], ["對手門將場均撲救", "savesAgainst"]], seasonA, seasonH)}
          ${breakdown(data, "shots-matches", "逐場射門明細", [["射門", "shots"], ["射正", "sot"]])}
        </section>

        <section class="block" id="minutes">
          <h2>全季進球時段</h2>
          ${seasonHead(data)}
          ${data.periods.labels.map((lab, i) => metric(lab, C.statGrid([["進球", data.periods.away.for[i]], ["失球", data.periods.away.against[i]]]), C.statGrid([["進球", data.periods.home.for[i]], ["失球", data.periods.home.against[i]]]))).join("")}
          ${seasonSamples(data, seasonA, seasonH)}
          <p class="note">進球分鐘含十二碼與烏龍球。</p>
          ${teamCards(data, side => {
            const period = data.periods[side];
            return compactTable(["全季時段", "有進球場數", "有失球場數", "首球場數"], data.periods.labels.map((label, index) =>
              [label, period.matches ? period.forGames?.[index] : null, period.matches ? period.againstGames?.[index] : null,
                period.matches ? period.firstGoalPeriodDist?.[index] : null])) +
              compactTable(["全季補時", "進球", "失球"], ["上半場", "下半場"].map((label, index) =>
                [label, period.matches ? period.stoppageFor?.[index] : null, period.matches ? period.stoppageAgainst?.[index] : null])) +
              (period.concentrationNote ? `<p class="note">${escapeCell(period.concentrationNote)}</p>` : "");
          })}
        </section>

        <section class="block" id="corners">
          <h2>全季角球統計</h2>
          ${seasonHead(data)}
          ${pairCard("場均角球與被對手拿到的角球", `${data.compareHeader.away} 全季`, `${data.compareHeader.home} 全季`, seasonA.corners, seasonA.cornersAgainst, seasonH.corners, seasonH.cornersAgainst, "場均角球", "被對手拿到的角球")}
          ${metric("平均總角球", avg(data.corners.away.avgTotal, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgTotal, `全季 ${seasonH.played} 場`))}
          ${metric("上半場平均總角球", avg(data.corners.away.avgHtTotal, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgHtTotal, `全季 ${seasonH.played} 場`))}
          ${metric("下半場平均總角球", avg(data.corners.away.avgShTotal, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgShTotal, `全季 ${seasonH.played} 場`))}
          ${metric("上半場平均角球", avg(data.corners.away.avgHtFor, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgHtFor, `全季 ${seasonH.played} 場`))}
          ${metric("下半場平均角球", avg(data.corners.away.avgShFor, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgShFor, `全季 ${seasonH.played} 場`))}
          ${diffRows([["上半場平均失角", "avgHtAgainst"], ["下半場平均失角", "avgShAgainst"]], data.corners.away, data.corners.home)}
          <h3>總角球分布</h3>${distributions(data.corners.away.totalDist, data.corners.home.totalDist)}
          <h3>角球多寡</h3>${distributions(data.corners.away.moreTieLess, data.corners.home.moreTieLess, {more: "本隊較多", tie: "一樣多", less: "對手較多"})}
          ${breakdown(data, "corners-matches", "逐場角球明細", [["角球", "corners"], ["失角", "cornersAgainst"]])}
          <p class="note">樣本都是本季${data.match.league}全季場次。</p>
        </section>

        <section class="block" id="cards">
          <h2>全季黃紅牌與十二碼</h2>
          ${seasonHead(data)}
          ${metric("平均黃牌", avg(seasonA.yellow, `全季 ${seasonA.played} 場`), avg(seasonH.yellow, `全季 ${seasonH.played} 場`))}
          ${metric("對手黃牌", avg(seasonA.yellowAgainst, `全季 ${seasonA.played} 場`), avg(seasonH.yellowAgainst, `全季 ${seasonH.played} 場`))}
          ${metric("紅牌", seasonA.red == null ? missing : `${seasonA.red} 張`, seasonH.red == null ? missing : `${seasonH.red} 張`)}
          ${metric("被罰紅牌", seasonA.redAgainst == null ? missing : `${seasonA.redAgainst} 張`, seasonH.redAgainst == null ? missing : `${seasonH.redAgainst} 張`)}
          ${metric("十二碼罰進", seasonA.penFor == null ? missing : `${seasonA.penFor} 球`, seasonH.penFor == null ? missing : `${seasonH.penFor} 球`)}
          ${metric("被罰進十二碼", seasonA.penAgainst == null ? missing : `${seasonA.penAgainst} 球`, seasonH.penAgainst == null ? missing : `${seasonH.penAgainst} 球`)}
          ${diffRows([["己方有紅牌", "redGames", " 場"], ["對手有紅牌", "redAgainstGames", " 場"],
            ["己方上半場場均黃牌", "htYellowFor"], ["對手上半場場均黃牌", "htYellowAgainst"], ["直接紅牌", "directRed", " 張"],
            ["兩黃退場", "secondYellow", " 次"], ["場均犯規", "foulsFor"], ["場均被犯規", "foulsAgainst"],
            ["獲判十二碼", "penWon", " 次"], ["被判十二碼", "penConceded", " 次"], ["有十二碼", "penGames", " 場"],
            ["烏龍球得分", "ownFor", " 球"], ["烏龍球送分", "ownAgainst", " 球"]], seasonA, seasonH)}
          ${breakdown(data, "cards-matches", "逐場牌數明細", [["黃牌", "yellow"], ["紅牌", "red"], ["犯規", "fouls"]])}
          <p class="note">黃牌與紅牌分開列，不合成總牌數。</p>
        </section>

        <section class="block" id="referee">
          <h2>主裁判紀錄</h2>
          ${C.hasValue(data.referee.status) && data.referee.status !== "本場主裁判尚未公布" ? `<p>${data.referee.status}。</p>` : ""}
          ${C.statGrid([["國際賽事", data.referee.international], ["國內聯賽", data.referee.domestic],
            ["國內盃賽", data.referee.cup]])}
          ${refereeTable(data.referee)}
        </section>

        <section class="block" id="players">
          <h2>全季主力球員數據</h2>
          ${playerComplete(data, state)}
          <div ${state.players && state.players !== "all" ? "hidden" : ""}>
          ${playerTable(data.players.away, data.match.away.name, data.players.away.keyPlayers)}
          ${playerTable(data.players.home, data.match.home.name, data.players.home.keyPlayers)}
          <button class="more" type="button" data-open="players-detail" aria-expanded="false" aria-controls="players-detail">看更多明細 ▼</button>
          <div class="detail" id="players-detail" hidden>
            <h3>${data.match.away.name}其餘上場球員</h3>
            ${playerBlock(data.players.away.otherPlayers)}
            <h3>${data.match.home.name}其餘上場球員</h3>
            ${playerBlock(data.players.home.otherPlayers)}
            <p class="note">出場、先發、進球、助攻、射門、射正與吃牌都只計本季${data.match.league}。沒有上場的球員不列入。</p>
            <button class="more" type="button" data-close="players-detail" aria-expanded="true">收合 ▲</button>
          </div>
          </div>
        </section>

        <section class="block" id="dist">
          <h2>全季比分分布與半全場</h2>
          <div class="split dist-split">
            ${distBlock(data.dist.away, `${data.match.away.name}（全季）`, data.match.away.name)}
            ${distBlock(data.dist.home, `${data.match.home.name}（全季）`, data.match.home.name)}
          </div>
        </section>

        <section class="block" id="odds">
          <h2>本場盤口與近十場過盤</h2>
          ${C.oddsStats(data.odds.international)}
          ${data.odds.internationalMove ? compactTable(["本場國際盤", "開盤", "目前"],
            [["讓球", data.odds.internationalMove.spread?.open, data.odds.internationalMove.spread?.current],
             ["大小", data.odds.internationalMove.total?.open, data.odds.internationalMove.total?.current]]) : ""}
          ${C.statGrid([["台灣運彩盤", data.odds.taiwan]])}
          <p class="note">運彩盤不參與任何計算。${C.ODDS_NOTE}</p>
          ${C.marketStats(data.ats.away.text, data.ou.away.text, `${data.match.away.name}近 10 場國際盤`)}
          ${C.marketStats(data.ats.home.text, data.ou.home.text, `${data.match.home.name}近 10 場國際盤`)}
          <button class="more" type="button" data-open="odds-detail" aria-expanded="false" aria-controls="odds-detail">看更多明細 ▼</button>
          <div class="detail" id="odds-detail" hidden>
            <h3>${data.match.away.name}近十場讓球</h3>
            ${atsRows(data.ats.away.rows, data.match.away.name)}
            <h3>${data.match.home.name}近十場讓球</h3>
            ${atsRows(data.ats.home.rows, data.match.home.name)}
            <h3>${data.match.away.name}近十場大小</h3>
            ${ouRows(data.ou.away.rows)}
            <h3>${data.match.home.name}近十場大小</h3>
            ${ouRows(data.ou.home.rows)}
            <p class="note">過盤與大小只用賽前國際盤收盤，不含走地盤。</p>
            <button class="more" type="button" data-close="odds-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <footer class="page">
          <p>${data.notes.sample}</p>
          <p>${data.notes.noPrediction}</p>
          <p>資料來源：公開賽事紀錄、公開歷史盤口、公開傷停名單與公開球季頁。更新時間：台灣時間 ${data.updatedAt}</p>
        </footer>
      `);

      document.querySelectorAll("[data-range]").forEach(btn => {
        btn.addEventListener("click", () => {
          state.range = btn.getAttribute("data-range");
          render(data, state);
          app.querySelector(`[data-range="${state.range}"]`)?.focus();
        });
      });
      app.querySelectorAll("[data-player-mode]").forEach(button => button.addEventListener("click", () => {
        state.players = button.dataset.playerMode;
        render(data, state);
        app.querySelector(`[data-player-mode="${state.players}"]`)?.focus();
      }));
      C.bindMatchDetails(app);
      C.watchMatch(app, game, badges);
    }

    function resultLine(row) {
      const winner = row.winner ? `（${row.winner}勝）` : "（和局）";
      const away = row.awayScore > row.homeScore ? `<b>${row.away}</b>` : row.away;
      const home = row.homeScore > row.awayScore ? `<b>${row.home}</b>` : row.home;
      return `${away} ${row.awayScore} 比 ${row.homeScore} ${home}<span class="winner">${winner}</span>`;
    }
    function fallbackBlock(lg, withIntro) {
      const results = lg.recentResults || [];
      const table = lg.standings || [];
      const league = lg.name || lg.leagueName || "";
      if (!results.length && !table.length) {
        return `<div class="status-box">今日無賽事</div>`;
      }
      return `${withIntro === false ? "" : `<div class="status-box">今日無賽事。以下為最近完賽與目前排名。</div>`}
        ${results.length ? `<h3>${league ? `${league}　` : ""}最近完賽</h3><div class="game-list">${results.map(r => `<article class="game-link"><span class="when">${r.taiwanDate}　${r.taiwanTime}</span><strong>${resultLine(r)}</strong></article>`).join("")}</div>` : ""}
        ${table.length ? `<h3>${league ? `${league}　` : ""}目前排名</h3><div class="chips">${table.map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.points != null ? `　${r.points} 分` : ""}${r.record ? `　${r.record}` : ""}</span>`).join("")}</div>` : ""}`;
    }
    function allFallback(leagues) {
      const blocks = (leagues || []).filter(lg => (lg.recentResults || []).length || (lg.standings || []).length);
      if (!blocks.length) return `<div class="status-box">今日無賽事</div>`;
      return `<div class="status-box">今日無賽事。以下為各聯賽最近完賽與目前排名。</div>${blocks.map(lg => fallbackBlock(lg, false)).join("")}`;
    }
    function renderHub(hub, root) {
      const leagues = hub.leagues || [];
      const selected = currentParams().get("league") || "all";
      const allGames = C.sortUpcomingFirst(leagues.flatMap(lg => (lg.games || []).map(g => ({ ...g, leagueName: lg.name }))));
      const tabs = [{ id: "all", name: "全部" }, ...leagues.map((lg, i) => ({ id: lg.leagueId || lg.name, name: lg.name, index: i }))];
      root.innerHTML = `
        ${C.siteNav("football-v2-hub.html")}
        <header class="hero">
          <div class="league"><span>足球運彩分析數據</span><span>台灣時間</span></div>
          <h1>${C.pageSeo("football-v2-hub.html").h1}</h1>
          <p class="note">每個聯賽都用同一套賽前數據。沒有公開賽程的聯賽會直接標明，不補假數字。</p>
          <p class="note league-score-links">
            <a href="football-live-scores.html">足球即時比分</a>
            ${Object.entries(C.FOOTBALL_LEAGUE_PAGES).map(([key, id]) => `<a href="${key}-live-scores.html">${C.leagueLabel(id)}即時比分</a>`).join("\n            ")}
          </p>
          <div class="tabs" role="tablist" aria-label="聯賽切換">
            ${tabs.map(tab => `<a role="tab" href="football-v2-hub.html${tab.id === "all" ? "" : `?league=${encodeURIComponent(tab.id)}`}" aria-selected="${(tab.id === "all" && selected === "all") || tab.id === selected || tab.name === selected ? "true" : "false"}">${tab.name}</a>`).join("")}
          </div>
        </header>
        <section class="hub-card" data-panel="all" ${selected === "all" ? "" : "hidden"}>
          <h2>全部</h2>
          ${allGames.length ? C.renderHubGameGroups(allGames, g => C.liveGameLink(C.liveGame(g, "football", hub.builtAt), `football-v2-preview.html?game=${encodeURIComponent(g.fileId || g.id)}`, g.leagueName || g.league || "")) : allFallback(leagues)}
        </section>
        ${leagues.map(lg => `<section class="hub-card" data-panel="${lg.leagueId || lg.name}" ${selected === (lg.leagueId || lg.name) || selected === lg.name ? "" : "hidden"}>
          <h2>${lg.name}</h2>
          ${lg.games && lg.games.length ? C.renderHubGameGroups(lg.games, g => C.liveGameLink(C.liveGame(g, "football", hub.builtAt), `football-v2-preview.html?game=${encodeURIComponent(g.fileId || g.id)}`, "")) : fallbackBlock(lg)}
        </section>`).join("")}
      `;
      C.bindHubTabs(root);
      C.watchHub(root, hub, "football");
      C.setHead({
        title: C.pageSeo("football-v2-hub.html").title,
        description: C.pageSeo("football-v2-hub.html").description,
        canonical: C.absUrl("football-v2-hub.html"),
      });
    }
    function bootPreview() {
      resolveData().then(data => {
        render(data, { range: "split" });
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
      });
    }
    function bootHub() {
      loadJson("data/football-v2/hub.json").then(data => {
        renderHub(data, document.getElementById("app"));
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
      });
    }
  global.FootballV2 = { render, renderHub, bootPreview, bootHub, resolveData, applyGameHead };
})(typeof window !== 'undefined' ? window : globalThis);
