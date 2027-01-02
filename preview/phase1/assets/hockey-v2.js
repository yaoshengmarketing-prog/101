(function (global) {
  const C = global.V2Common;
function currentParams() {
      return new URLSearchParams((global.location && global.location.search) || "");
    }
    function gameParam() {
      return currentParams().get("game");
    }
    function dataUrl() {
      const game = gameParam();
      return game
        ? `data/hockey-v2/games/${game.includes("-") ? game : `nhl-${game}`}.json`
        : "data/hockey-v2-preview.json";
    }
    const FALLBACK_URL = "data/hockey-v2-preview.json";
    const n = (v, d = 2) => {
      if (v === null || v === undefined || v === "" || Number.isNaN(Number(v))) return "";
      const num = Number(v);
      if (Number.isInteger(num) && d === 0) return String(num);
      return num.toFixed(d).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
    };
    const pct = (v) => !C.hasValue(v) ? "" : `${Number(v).toFixed(1)}％`;
    function taiwanOdds(source, names) {
      if (!/^\d{4}$/.test(source?.code) || source.availability === "recorded") {
        return C.statGrid([["台灣運彩盤", typeof source === "string" ? source : ""]]);
      }
      return `<h3 class="hockey-market-heading">台灣運彩盤（正規 60 分鐘）</h3>
        ${global.HockeyMarkets.render(source, names, "台灣運彩盤", {lottery:true})}`;
    }
    const sample = (played) => `${played} 場`;
    function sampleNote(text) {
      const match = /^本季例行賽：([^、。]+?) (\d+) 場、([^、。]+?) (\d+) 場。同場地近況是([^、。]+?)客場 (\d+) 場、([^、。]+?)主場 (\d+) 場。$/.exec(text);
      if (!match) return `<p>${text}</p>`;

      const [, seasonAway, seasonAwayCount, seasonHome, seasonHomeCount,
        venueAway, venueAwayCount, venueHome, venueHomeCount] = match;
      return `<p>${C.statGrid([
        [seasonAway, sample(seasonAwayCount)], [seasonHome, sample(seasonHomeCount)],
      ], "本季例行賽")}</p>
      <p>${C.statGrid([
        [`${venueAway} 客場`, sample(venueAwayCount)], [`${venueHome} 主場`, sample(venueHomeCount)],
      ], "同場地近況")}</p>`;
    }
    const bold = (text) => `<strong>${text}</strong>`;

    function compareHead(data, left, right) {
      return `<div class="compare-head">
        <div class="away">${left || data.compareHeader.away}</div>
        <div class="mid" aria-hidden="true"></div>
        <div class="home">${right || data.compareHeader.home}</div>
      </div>`;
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
            <div class="nums"><div><small>${labA}</small><b>${leftA}</b></div><div><small>${labB}</small><b>${leftB}</b></div></div>
          </div>
          <div class="midlabel">對照</div>
          <div class="side home"><div class="who">${rightName}</div>
            <div class="nums"><div><small>${labA}</small><b>${rightA}</b></div><div><small>${labB}</small><b>${rightB}</b></div></div>
          </div>
        </div>`;
    }
    function scoreLine(leftName, leftScore, rightName, rightScore, tail) {
      const leftWin = Number(leftScore) > Number(rightScore);
      const rightWin = Number(rightScore) > Number(leftScore);
      const left = leftWin ? bold(leftName) : leftName;
      const right = rightWin ? bold(rightName) : rightName;
      const ls = leftWin ? bold(leftScore) : leftScore;
      const rs = rightWin ? bold(rightScore) : rightScore;
      const end = tail ? `・${(leftWin || rightWin) ? bold(tail) : tail}` : "";
      return `<span class="score-line">${left} ${ls} 比 ${rs} ${right}${end}</span>`;
    }
    function finishLabel(finish) {
      if (finish === "延長賽") return "延長賽";
      if (finish === "射門決勝") return "射門決勝";
      return "";
    }
    function teamGameLines(team, row) {
      const lines = [scoreLine(team, row.gf, row.opp, row.ga, row.result)];
      if (row.finish && row.finish !== "正規時間結束") {
        const finalResult = row.finalGf > row.finalGa ? "勝" : row.finalGf < row.finalGa ? "敗" : "和";
        lines.push(`${finishLabel(row.finish)}後：${scoreLine(team, row.finalGf, row.opp, row.finalGa, finalResult)}`);
      }
      return lines.join("<br>");
    }
    function formRows(rows, team) {
      return `<div class="stack recent-grid">${rows.map(r => `<article class="mini match-row">
        <div class="match-main">
          <div class="when">${r.date}　${r.side}場</div>
          <div class="score-block">${teamGameLines(team, r)}</div>
        </div>
      </article>`).join("")}</div>`;
    }
    function goalieCard(g, sideName) {
      return `<article class="goalie-card stat-person">
        <h3 class="stat-name">${g.name} <small>${g.role}・${sideName}</small></h3>
        ${C.statGrid([["先發", `${g.gs} 場`], ["擋下射門", pct(g.sv)], ["場均失球", n(g.gaa)], ["完封", `${g.shutouts} 場`]], "全季")}
        ${C.statGrid([["擋下射門", pct(g.recentSv)], ["場均失球", n(g.recentGaa)], ["完封", `${g.recentShutouts} 場`]], `近 ${g.recentPlayed} 場`)}
      </article>`;
    }
    function goalieDetail(g) {
      const record = g.record?.replace(/(\d+) (?=勝|敗|延長敗)/g, "$1\u00a0");
      return `<article class="stat-person">
        <h3 class="stat-name">${g.name} <small>${g.role}</small></h3>
        ${C.statGrid([["出賽 / 先發", `${g.gp} / ${g.gs}`], ["戰績", record],
          ["擋下射門", pct(g.sv)], ["場均失球", n(g.gaa)], ["完封", `${g.shutouts} 場`]])}
      </article>`;
    }
    function givingSpread(text, away, home) {
      const raw = String(text ?? "");
      const received = raw.match(/主隊受讓\s*([0-9.]+)\s*球/);
      if (received) return raw.replace(received[0], `${away} -${received[1]}`);
      const gave = raw.match(/主隊讓\s*([0-9.]+)\s*球/);
      if (gave) return raw.replace(gave[0], `${home} -${gave[1]}`);
      return raw.replace("讓球平手", "平手");
    }
    function historySpread(text, team, opp) {
      const raw = String(text ?? "");
      if (!raw) return "";
      if (raw.includes("平手")) return "平手";
      const received = raw.match(/受讓\s*([0-9.]+)/);
      if (received) return opp + "讓 " + received[1] + " 球";
      const named = raw.match(/^(.+?)\s*讓\s*([0-9.]+)\s*球?$/);
      if (named) return named[1].trim() + "讓 " + named[2] + " 球";
      const gave = raw.match(/讓\s*([0-9.]+)/);
      if (gave) return team + "讓 " + gave[1] + " 球";
      return raw;
    }
    function injuryBlock(list, name) {
      if (!list.length) return `<p>${name}傷兵名單未列出球員</p>`;
      return `<div class="chips">${list.map(i => `<span class="chip ${i.status === "缺陣" ? "out" : "dtd"}">${i.name}　${i.status}　${i.part}</span>`).join("")}</div>`;
    }
    function distBlock(pack, name) {
      const b = pack.marginBuckets;
      const rows = [
        ["贏 2 球以上", b.winBy2Plus],
        ["只贏 1 球", b.winBy1],
        ["正規時間平手", b.draw],
        ["只輸 1 球", b.lossBy1],
        ["輸 2 球以上", b.lossBy2Plus],
      ];
      return `<div class="dist-card">
        <h3>${name}　全季</h3>
        <h4>全季贏幾球／輸幾球分布</h4>
        <div class="chips">${rows.map(([label, count]) => `<span class="chip">${label}　${count} 場</span>`).join("")}</div>
      </div>`;
    }
    function skaterTable(rows, name) {
      return `<h3>${name}　全季</h3>
        <div class="stack">${rows.map(p => `<article class="mini match-row">
          <div class="match-main">
            <div>${p.name}</div>
            ${C.statGrid([["出賽", `${p.gp} 場`], ["進球", p.g], ["助攻", p.a], ["得分", p.p]])}
          </div>
        </article>`).join("")}</div>`;
    }
    function oddsScoreLines(team, row) {
      const [regFor, regAgainst] = String(row.reg).split("比").map(v => Number(v.trim()));
      const [finFor, finAgainst] = String(row.score).split("比").map(v => Number(v.trim()));
      const regResult = regFor > regAgainst ? "勝" : regFor < regAgainst ? "敗" : "和";
      if (row.finish && row.finish !== "正規時間結束") {
        const finalResult = finFor > finAgainst ? "勝" : finFor < finAgainst ? "敗" : "和";
        return `正規時間：${scoreLine(team, regFor, row.opp, regAgainst, regResult)}<br>${finishLabel(row.finish)}後：${scoreLine(team, finFor, row.opp, finAgainst, finalResult)}`;
      }
      return scoreLine(team, finFor, row.opp, finAgainst, finFor > finAgainst ? "勝" : finFor < finAgainst ? "敗" : "和");
    }
    function oddsRows(rows, team) {
      return `<div class="stack">${rows.map(r => `<article class="mini match-row">
        <div class="match-main">
          <div class="when">${r.date}　${r.side}場</div>
          <div class="score-block">${oddsScoreLines(team, r)}</div>
        </div>
        <div class="match-score"><span class="score-text">${historySpread(r.spreadText, team, r.opp)}</span><span class="pill">${r.spreadResult}</span></div>
        <div class="match-score"><span class="score-text">${r.totalText}</span><span class="pill">${r.totalResult}</span></div>
      </article>`).join("")}</div>`;
    }
    function lastGameCard(team, rest) {
      const oppSide = rest.lastSide === "主" ? "客" : "主";
      const teamLabel = `${team}（${rest.lastSide}）`;
      const oppLabel = `${rest.lastOpp}（${oppSide}）`;
      const lines = [scoreLine(teamLabel, rest.lastGf, oppLabel, rest.lastGa, rest.lastResult)];
      if (rest.lastFinish && rest.lastFinish !== "正規時間結束") {
        lines.push(`${finishLabel(rest.lastFinish)}後：${scoreLine(team, rest.lastFinalGf, rest.lastOpp, rest.lastFinalGa, rest.lastFinalResult)}`);
      }
      return `<article class="mini">
        <div class="when">${team}　上一場　${rest.lastDate}　${rest.lastSide}場</div>
        <div class="score-block">${lines.join("<br>")}</div>
      </article>`;
    }
    function h2hCard(m) {
      const awayLabel = `${m.away}（客）`;
      const homeLabel = `${m.home}（主）`;
      const lines = [];
      if (m.finish !== "正規時間結束") {
        lines.push(`正規時間：${scoreLine(awayLabel, m.regAway, homeLabel, m.regHome, "平手")}`);
        const finalWinner = m.finalAway > m.finalHome ? m.away : m.home;
        lines.push(`${finishLabel(m.finish)}後：${scoreLine(awayLabel, m.finalAway, homeLabel, m.finalHome, `${finalWinner}勝`)}`);
      } else {
        lines.push(scoreLine(awayLabel, m.regAway, homeLabel, m.regHome, `${m.winner}勝`));
      }
      return `<article class="game">
        <div class="when">${m.season}　${m.date}　台灣時間 ${m.taiwanDate}</div>
        <div class="when">${m.away} 客場　${m.home} 主場</div>
        <div class="score">${lines.join("<br>")}</div>
      </article>`;
    }


    function pctDec(v) {
      if (v === null || v === undefined || v === "") return "";
      const num = Number(v);
      if (Number.isNaN(num)) return "";
      const p = num <= 1 ? num * 100 : num;
      return `${p.toFixed(1)}%`;
    }
    function miniCell(label, val) {
      if (val === null || val === undefined || val === "") return "";
      return `<div class="mini-cell"><small>${label}</small><strong>${val}</strong></div>`;
    }
    function summaryCells(s) {
      if (!s || !s.games) return `<p class="note">本季暫無此類場次</p>`;
      return `<div class="mini-grid">
        ${miniCell("場數", `${s.games} 場`)}
        ${miniCell("含延長總勝敗", s.finalRecord)}
        ${miniCell("正規勝和敗", s.record)}
        ${miniCell("平均進／失球", `${n(s.avgFor)} ／ ${n(s.avgAgainst)}`)}
        ${s.atsRecord ? miniCell(`國際讓分（${s.atsSample} 場）`, s.atsRecord) : ""}
        ${s.ouRecord ? miniCell(`國際大小（${s.ouSample} 場）`, s.ouRecord) : ""}
      </div>`;
    }
    function goalieExtraCard(g, oppName) {
      if (!g || !g.gp) return "";
      const cells = [
        g.sa ? miniCell("全季擋下／射正", `${g.saves} ／ ${g.sa}`) : "",
        g.last10Starts != null ? miniCell("近 10 場先發", `${g.last10Starts} 場`) : "",
        g.reliefAppearances != null ? miniCell("本季替補登場", `${g.reliefAppearances} 場`) : "",
        g.last3Days ? miniCell("近 3 天出賽／射正", `${g.last3Days.toi}（${g.last3Days.sa} 射正）`) : "",
        g.lastGame ? miniCell("上次出賽（休幾天）", `${g.lastGame.date}（休 ${g.lastGame.restDays ?? 0} 天）`) : "",
        g.lastGame ? miniCell("上次對戰與表現", `對${g.lastGame.opp}　擋下 ${g.lastGame.saves}/${g.lastGame.sa}・失 ${g.lastGame.ga}・${g.lastGame.toi}`) : "",
        g.vsOpp ? miniCell(`對${oppName}（兩季 ${g.vsOpp.games} 場）`, `${g.vsOpp.record}・擋下 ${pctDec(g.vsOpp.sv)}`) : "",
        g.strengthSplits?.ev?.sv != null ? miniCell("均勢擋下射門比例", `${pctDec(g.strengthSplits.ev.sv)}（${g.strengthSplits.ev.saves}/${g.strengthSplits.ev.sa}）`) : "",
        g.strengthSplits?.pk?.sv != null ? miniCell("少打多擋下射門比例", `${pctDec(g.strengthSplits.pk.sv)}（${g.strengthSplits.pk.saves}/${g.strengthSplits.pk.sa}）`) : "",
        g.strengthSplits?.pp?.sv != null ? miniCell("多打少擋下射門比例", `${pctDec(g.strengthSplits.pp.sv)}（${g.strengthSplits.pp.saves}/${g.strengthSplits.pp.sa}）`) : "",
        g.tierSplits?.vsTodayTier ? miniCell(`對${g.tierSplits.todayOppTierLabel}（${g.tierSplits.vsTodayTier.games} 場）`, `${g.tierSplits.vsTodayTier.record}・擋下 ${pctDec(g.tierSplits.vsTodayTier.sv)}`) : "",
      ].filter(Boolean).join("");
      const recentTbl = (g.recentRows || []).length ? `<div class="compact-table-wrap"><table class="compact-table">
        <thead><tr><th>日期</th><th>對手</th><th>主客</th><th>失球</th><th>面對射正</th><th>擋下比例</th></tr></thead>
        <tbody>${g.recentRows.map(r => `<tr><td>${r.date.slice(5)}</td><td>${r.opp}</td><td>${r.side}</td><td>${r.ga}</td><td>${r.sa}</td><td>${pct(r.sv)}</td></tr>`).join("")}</tbody>
      </table></div>` : "";
      const tierRows = [["top", "前段強隊"], ["mid", "中段球隊"], ["bot", "後段球隊"]]
        .map(([k, lbl]) => {
          const t = g.tierSplits?.byTier?.[k];
          return t ? `<tr><td>${lbl}</td><td>${t.games}</td><td>${t.record}</td><td>${pctDec(t.sv)}</td><td>${n(t.gaa)}</td></tr>` : "";
        }).filter(Boolean).join("");
      const tierTbl = tierRows ? `<div class="compact-table-wrap"><table class="compact-table">
        <thead><tr><th>對手層級</th><th>場</th><th>戰績</th><th>擋下比例</th><th>場均失球</th></tr></thead>
        <tbody>${tierRows}</tbody>
      </table></div>` : "";
      return `<div class="mini">
        <strong>${g.name}（${g.role}）</strong>
        <div class="mini-grid">${cells}</div>
        ${recentTbl ? `<div class="when">近 5 場逐場明細</div>${recentTbl}` : ""}
        ${tierTbl ? `<div class="when">對各層級對手細分（全季）</div>${tierTbl}` : ""}
      </div>`;
    }
    function injuryEnhanced(list, retList, coach, teamName) {
      const injHtml = (list || []).length ? `<div class="stack">${list.map(x => {
        const meta = [
          x.pos || "",
          x.status || "",
          x.part && x.part !== "未公開" ? x.part : "",
        ].filter(Boolean).join("・");
        let stats = "";
        if (x.gp) {
          stats += '<div class="injury-scope"><div class="injury-scope-label">全季</div><div class="injury-grid">' +
            miniCell("出賽", x.gp + " 場") +
            (x.p != null ? miniCell("進球", x.g) + miniCell("助攻", x.a) + miniCell("得分", x.p) : "") +
            miniCell("場均時間", x.avgToi) +
            (x.sv != null ? miniCell("擋下射門", pct(x.sv)) : "") +
            (x.gaa != null ? miniCell("場均失球", x.gaa) : "") +
            "</div></div>";
        }
        if (x.l10) {
          stats += '<div class="injury-scope"><div class="injury-scope-label">近 ' + x.l10.games + ' 場</div><div class="injury-grid">' +
            miniCell("進球", x.l10.g) + miniCell("助攻", x.l10.a) + miniCell("射正", x.l10.sog) +
            "</div></div>";
        }
        return '<div class="mini"><strong>' + x.name + '</strong><div class="when">' + meta + '</div>' + stats + '</div>';
      }).join("")}</div>` : `<p class="note">${teamName}目前公開名單無傷停登錄。</p>`;
      const retHtml = (retList || []).length ? '<table class="compact-table injury-return"><thead><tr><th scope="col">近期回歸球員</th><th scope="col">位置</th><th scope="col">缺席場數</th><th scope="col">上一場</th></tr></thead><tbody>' + retList.map(r => {
        const m = String(r.note || "").match(/^近 (\d+) 場曾缺席 (\d+) 場，上一場已復出$/);
        return '<tr><td>' + r.name + '</td><td>' + (r.pos || "") + '</td><td>' + (m ? "近 " + m[1] + " 場中 " + m[2] + " 場" : (r.note || "")) + '</td><td>' + (m ? "已復出" : "") + '</td></tr>';
      }).join("") + '</tbody></table>' : '';
      const coachHtml = coach?.current ? '<div class="mini"><strong>本季總教練：' + coach.current + '</strong><div class="when">' + (coach.changed ? '曾換帥，共 ' + coach.segments.length + ' 任' : '未換帥') + '</div><div class="mini-grid">' + (coach.segments || []).map(s => miniCell(s.coach + ' 帶隊', s.record)).join('') + '</div></div>' : '';
      return injHtml + retHtml + coachHtml;
    }
    function commonOpponentsSection(data, awayName, homeName) {
      const rows = (data.commonOpponents || []).slice(0, 5);
      const sum = data.commonOpponentsSummary;
      if (!rows.length) {
        return `<section class="block" id="common-opponents">
          <h2>共同對手對照（本季）</h2>
          <p class="note">本季暫無共同對手</p>
        </section>`;
      }
      const renderSideGame = (g) => {
        const leftTeam = g.win ? `<b>${g.teamName}</b>` : g.teamName;
        const rightTeam = !g.win ? `<b>${g.oppName}</b>` : g.oppName;
        const fin = g.finish && g.finish !== "正規" ? `（${g.finish}）` : "";
        const oddsBits = [g.spreadResult ? `讓分${g.spreadResult}` : "", g.totalResult ? `大小${g.totalResult}` : ""].filter(Boolean).join("・");
        return `<div class="common-game">
          <div class="cg-meta">${g.date}　${g.sideLabel}場${fin}</div>
          <div class="cg-score">${leftTeam} ${g.teamScore} : ${g.oppScore} ${rightTeam}</div><div class="cg-meta" style="text-align:center">${g.win ? g.teamName : g.oppName}勝</div>
          ${oddsBits ? `<div class="cg-odds">國際盤：${oddsBits}</div>` : ""}
        </div>`;
      };
      const cards = rows.map(r => `<article class="common-card">
        <h3 class="common-opp">共同對手：${r.oppName}</h3>
        <div class="common-sides">
          <div class="common-side away">
            <div class="who">${awayName}（客）</div>
            <div class="record">${r.awayTeam.record}（${(r.awayTeam.games || []).length} 場）</div>
            <div class="games">${(r.awayTeam.games || []).map(renderSideGame).join("")}</div>
          </div>
          <div class="common-side home">
            <div class="who">${homeName}（主）</div>
            <div class="record">${r.homeTeam.record}（${(r.homeTeam.games || []).length} 場）</div>
            <div class="games">${(r.homeTeam.games || []).map(renderSideGame).join("")}</div>
          </div>
        </div>
      </article>`).join("");
      return `<section class="block" id="common-opponents">
        <h2>共同對手對照（本季，最近 ${rows.length} 支）</h2>
        <p class="note">僅採同一賽季交手紀錄（共 ${sum?.totalCommonCount || rows.length} 支共同對手，取最近 ${rows.length} 支）；讓分與大小均採國際盤。</p>
        ${sum ? `<div class="dual-cards">
          <article class="dual-card away"><div class="dual-who">${awayName}（客）對 ${sum.opponentCount} 支共同對手</div>${summaryCells(sum.away)}</article>
          <article class="dual-card home"><div class="dual-who">${homeName}（主）對 ${sum.opponentCount} 支共同對手</div>${summaryCells(sum.home)}</article>
        </div>` : ""}
        <div class="common-cards-always">${cards}</div>
      </section>`;
    }
    function comparisonsSection(data, awayName, homeName) {
      const st = data.sameTier || {};
      const vx = data.venueTierCross || {};
      const sr = data.sameRest || {};
      if (!st.away && !vx.away && !sr.away) return "";
      const tierMeta = [["top", "前段強隊（前 1/3）"], ["mid", "中段球隊（中 1/3）"], ["bot", "後段球隊（後 1/3）"]];
      const restMeta = [["b2b", "背靠背（休 0 天）"], ["rest1", "休 1 天"], ["rest2", "休 2 天"], ["rest3plus", "休 3 天以上"]];
      const tierDetail = tierMeta.map(([k, lbl]) => `<h4 class="sub-head">${lbl}</h4>
        <div class="dual-cards">
          <article class="dual-card away"><div class="dual-who">${awayName} 全場對${lbl}</div>${summaryCells(st.away?.byTier?.[k])}</article>
          <article class="dual-card home"><div class="dual-who">${homeName} 全場對${lbl}</div>${summaryCells(st.home?.byTier?.[k])}</article>
        </div>`).join("");
      const restDetail = restMeta.map(([k, lbl]) => `<h4 class="sub-head">${lbl}</h4>
        <div class="dual-cards">
          <article class="dual-card away"><div class="dual-who">${awayName}（${lbl}）</div>${summaryCells(sr.away?.byBucket?.[k])}</article>
          <article class="dual-card home"><div class="dual-who">${homeName}（${lbl}）</div>${summaryCells(sr.home?.byBucket?.[k])}</article>
        </div>`).join("");
      return `<section class="block" id="comparisons">
        <h2>同等級、主客場與同休息條件對照</h2>
        <p class="note">對手分級以每場開打前的聯盟勝率排名前 1/3、中 1/3、後 1/3 計算；過盤均採國際盤。</p>
        <h3 class="sub-head">同等級對手對照（本季全場）</h3>
        <div class="dual-cards">
          <article class="dual-card away"><div class="dual-who">${awayName}（客）對${st.away?.todayOppTierLabel || "同級對手"}</div>${summaryCells(st.away?.vsTodayTier)}</article>
          <article class="dual-card home"><div class="dual-who">${homeName}（主）對${st.home?.todayOppTierLabel || "同級對手"}</div>${summaryCells(st.home?.vsTodayTier)}</article>
        </div>
        <h3 class="sub-head">主客場＋同等級交叉（本季）</h3>
        <div class="dual-cards">
          <article class="dual-card away"><div class="dual-who">${awayName} 客場對${vx.away?.todayOppTierLabel || "同級對手"}</div>${summaryCells(vx.away?.vsTodayTier)}</article>
          <article class="dual-card home"><div class="dual-who">${homeName} 主場對${vx.home?.todayOppTierLabel || "同級對手"}</div>${summaryCells(vx.home?.vsTodayTier)}</article>
        </div>
        <h3 class="sub-head">同休息條件對照（本季）</h3>
        <div class="dual-cards">
          <article class="dual-card away"><div class="dual-who">${awayName}（本場：${sr.away?.todayBucketLabel || ""}${sr.away?.roadStreak ? `・連客第 ${sr.away.roadStreak} 場` : ""}）</div>${summaryCells(sr.away?.inTodayBucket)}</article>
          <article class="dual-card home"><div class="dual-who">${homeName}（本場：${sr.home?.todayBucketLabel || ""}${sr.home?.homeStreak ? `・連主第 ${sr.home.homeStreak} 場` : ""}）</div>${summaryCells(sr.home?.inTodayBucket)}</article>
        </div>
        <button class="more" type="button" data-open="comp-detail" aria-expanded="false" aria-controls="comp-detail">看更多明細 ▼</button>
        <div class="detail" id="comp-detail" hidden>
          <h3 class="sub-head">全季對三層級對手完整對照</h3>
          ${tierDetail}
          <h3 class="sub-head">全季各休息條件完整對照</h3>
          ${restDetail}
          <button class="more" type="button" data-close="comp-detail" aria-expanded="true">收合 ▲</button>
        </div>
      </section>`;
    }
    function distCells(d, labels) {
      if (!d) return "";
      return `<div class="mini-grid">${labels.map(([k, lbl]) => miniCell(lbl, `${d[k] ?? 0} 場`)).join("")}</div>`;
    }
    function skaterDetailTable(rows, teamName, oppName) {
      if (!(rows || []).length) return "";
      return `<h3 class="sub-head">${teamName}主要球員進階明細（全季與對${oppName}）</h3>
        <div class="compact-table-wrap"><table class="compact-table">
          <thead><tr><th>球員</th><th>均時間</th><th>射正（均）</th><th>多打少分</th><th>一／二助</th><th>2+分場</th><th>2+/3+/4+射正</th><th>對${oppName}</th></tr></thead>
          <tbody>${rows.map(r => `<tr>
            <td>${r.name}${r.pos ? `<br><small>${r.pos}</small>` : ""}</td>
            <td>${r.avgToi || ""}</td>
            <td>${r.sog ?? ""}（${r.avgSog ?? ""}）</td>
            <td>${r.ppPoints ?? ""}</td>
            <td>${r.primaryAssists ?? 0}／${r.secondaryAssists ?? 0}</td>
            <td>${r.multiPointGames ?? 0}</td>
            <td>${r.sogDist ? `${r.sogDist.ge2}/${r.sogDist.ge3}/${r.sogDist.ge4}` : ""}</td>
            <td>${r.vsOpp ? `${r.vsOpp.gp}場 ${r.vsOpp.g}球${r.vsOpp.a}助${r.vsOpp.sog}射` : ""}</td>
          </tr>`).join("")}</tbody>
        </table></div>`;
    }
    function renderScopePanel(aPack, hPack, scopeLabel, awayName, homeName) {
      if (!aPack || !hPack) return "";
      return `<div class="dual-cards">
        <article class="dual-card away">
          <div class="dual-who">${awayName}（${scopeLabel}・${aPack.played || 0} 場）</div>
          <div class="mini-grid">
            ${miniCell("正規勝和敗", aPack.record)}
            ${miniCell("含延長總勝敗", aPack.finalRecord)}
            ${miniCell("平均進／失球", `${n(aPack.avgFor)} ／ ${n(aPack.avgAgainst)}`)}
            ${miniCell("進／失球中位數", `${n(aPack.medianFor)} ／ ${n(aPack.medianAgainst)}`)}
            ${miniCell("場均射正／被射正", `${n(aPack.sogFor)} ／ ${n(aPack.sogAgainst)}`)}
            ${miniCell("五打五進／失球", aPack.ev5v5 ? `${aPack.ev5v5.gf} ／ ${aPack.ev5v5.ga}` : "")}
          </div>
        </article>
        <article class="dual-card home">
          <div class="dual-who">${homeName}（${scopeLabel}・${hPack.played || 0} 場）</div>
          <div class="mini-grid">
            ${miniCell("正規勝和敗", hPack.record)}
            ${miniCell("含延長總勝敗", hPack.finalRecord)}
            ${miniCell("平均進／失球", `${n(hPack.avgFor)} ／ ${n(hPack.avgAgainst)}`)}
            ${miniCell("進／失球中位數", `${n(hPack.medianFor)} ／ ${n(hPack.medianAgainst)}`)}
            ${miniCell("場均射正／被射正", `${n(hPack.sogFor)} ／ ${n(hPack.sogAgainst)}`)}
            ${miniCell("五打五進／失球", hPack.ev5v5 ? `${hPack.ev5v5.gf} ／ ${hPack.ev5v5.ga}` : "")}
          </div>
        </article>
      </div>`;
    }

    function render(data) {
      const game = C.previewGame(data, "hockey");
      const badges = [data.match.away.rankText, data.match.home.rankText];
      const app = document.getElementById("app");
      const aForm = data.venueForm.away;
      const hForm = data.venueForm.home;
      const aS = data.form.away.season;
      const hS = data.form.home.season;
      const awayName = data.match.away.name;
      const homeName = data.match.home.name;
      const seo = C.hockeySeo(data);
      const heading = seo.heading;
      const fileId = data.match.id ? `nhl-${data.match.id}` : "";
      C.setHead({
        title: seo.title,
        description: seo.description,
        canonical: C.absUrl(fileId ? `hockey-v2-preview.html?game=${encodeURIComponent(fileId)}` : "hockey-v2-preview.html"),
      });
      const missing = data.__missingGame
        ? `<p class="note">找不到指定場次，目前為您顯示精選場次，或可點此<a href="hockey-v2-hub.html">回聯賽總覽</a>。</p>`
        : "";
      app.innerHTML = C.dedupeScopeLabels(`
        ${C.siteNav("hockey-v2-preview.html")}
        ${missing}
        <p class="note"><a href="hockey-v2-hub.html">回聯賽總覽</a></p>
        <header class="hero">
          <div class="league"><span>${data.match.league}　${data.match.season}　${data.match.phase}</span><span>${homeName}主場</span></div>
          <h1 class="match-heading">${C.matchHeading(heading, game, C.leagueLabel(data.match.league || "NHL 北美冰球"))}</h1>
          ${C.matchBoard(game, badges)}
          <div class="meta">
            ${C.locationText(data.match.city, data.match.venue) ? `<span>${C.locationText(data.match.city, data.match.venue)}</span>` : ""}
            ${data.match.neutralSite ? `<span>中立場地</span>` : ""}
            <span>當場日期 ${data.match.localDate}</span>
            <span>60 分鐘正規時間</span>
            ${data.match.pointsRule ? `<span>${data.match.pointsRule}</span>` : ""}
          </div>
          ${(data.match.away.playoffGapText || data.match.home.playoffGapText) ? `<div class="tag-row">
            ${data.match.away.playoffGapText ? `<span class="tag-pill">${awayName}：${data.match.away.playoffGapText}</span>` : ""}
            ${data.match.home.playoffGapText ? `<span class="tag-pill">${homeName}：${data.match.home.playoffGapText}</span>` : ""}
            ${data.leagueAvg?.avgGoalsFor ? `<span class="tag-pill">聯盟場均進球 ${n(data.leagueAvg.avgGoalsFor)}・總進球 ${n(data.leagueAvg.avgTotalGoals)}</span>` : ""}
          </div>` : ""}
          <p class="note">${data.notes.rule}</p>
        </header>

        <section class="block" id="starters">
          <h2>本場先發門將</h2>
          ${C.statGrid([[awayName, data.startingGoalies?.away || "尚未公布"], [homeName, data.startingGoalies?.home || "尚未公布"]], "本場先發門將")}
          <p class="note">先發狀態：${data.goalieStatus || "尚未公布"}（以 NHL 官方賽前名單為準）。</p>
        </section>

        <section class="block" id="goalies">
          <h2>全季先發守門員</h2>
          <p>以下是兩隊主力與替補，不是本場先發門將。</p>
          ${compareHead(data)}
          <div class="split">
            <div class="stack">${data.goalies.away.map(g => goalieCard(g, awayName)).join("")}</div>
            <div class="stack">${data.goalies.home.map(g => goalieCard(g, homeName)).join("")}</div>
          </div>
        </section>

        <section class="block" id="injuries">
          <h2>傷停與回歸摘要</h2>
          ${compareHead(data)}
          <h3>${awayName}傷停與教練</h3>
          ${injuryEnhanced(data.injuries.away, data.returning?.away, data.coach?.away, awayName)}
          <h3>${homeName}傷停與教練</h3>
          ${injuryEnhanced(data.injuries.home, data.returning?.home, data.coach?.home, homeName)}
          <p class="note">長期傷兵名單與缺陣都先列上，回歸與否以公開名單為準，尚未確認的不寫成已回歸。</p>
        </section>

        <section class="block" id="venue">
          <h2>同場地近況</h2>
          ${C.statGrid([[`${awayName} 客場`, sample(aForm.played)], [`${homeName} 主場`, sample(hForm.played)]], "樣本")}
          <p class="note">勝和敗以 60 分鐘正規時間計算。</p>
          ${compareHead(data, `${awayName} 客場`, `${homeName} 主場`)}
          ${metric("勝和敗", aForm.record, hForm.record)}
          ${metric("含延長與射門決勝總勝敗", `${aForm.finalRecord}`, `${hForm.finalRecord}`)}
          ${metric("正規時間平手", `${aForm.ties} 場`, `${hForm.ties} 場`)}
          ${metric("打進延長賽場數", `${aForm.otGames} 場`, `${hForm.otGames} 場`)}
          ${metric("打進射門決勝場數", `${aForm.soGames} 場`, `${hForm.soGames} 場`)}
          ${metric("平均進球", C.hasValue(aForm.avgFor) ? `${n(aForm.avgFor)}（${sample(aForm.played)}）` : "", C.hasValue(hForm.avgFor) ? `${n(hForm.avgFor)}（${sample(hForm.played)}）` : "")}
          ${metric("平均失球", C.hasValue(aForm.avgAgainst) ? `${n(aForm.avgAgainst)}（${sample(aForm.played)}）` : "", C.hasValue(hForm.avgAgainst) ? `${n(hForm.avgAgainst)}（${sample(hForm.played)}）` : "")}
          <button class="more" type="button" data-open="venue-detail" aria-expanded="false" aria-controls="venue-detail">看更多明細 ▼</button>
          <div class="detail" id="venue-detail" hidden>
            <div class="split">
              <div><h3>${awayName} 客場逐場</h3>${formRows(data.venueForm.awayRows, awayName)}</div>
              <div><h3>${homeName} 主場逐場</h3>${formRows(data.venueForm.homeRows, homeName)}</div>
            </div>
            <button class="more" type="button" data-close="venue-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="h2h">
          <h2>本季、上季、前季交手</h2>
          ${C.statGrid([
            ["交手", `${data.h2h.played} 場`],
            [awayName, `${data.h2h.awayWins} 勝`],
            [homeName, `${data.h2h.homeWins} 勝`],
            ["正規時間平手", `${data.h2h.draws} 場`],
          ], "三季例行賽")}
          <div class="mini-grid" style="margin:8px 0">
            ${data.h2h.avgAwayReg != null ? miniCell(`${awayName}交手均正規進球`, n(data.h2h.avgAwayReg)) : ""}
            ${data.h2h.avgHomeReg != null ? miniCell(`${homeName}交手均正規進球`, n(data.h2h.avgHomeReg)) : ""}
            ${data.h2h.avgTotalReg != null ? miniCell("交手均正規總球數", n(data.h2h.avgTotalReg)) : ""}
            ${miniCell("延長／射門決勝", `延長 ${data.h2h.otGames ?? 0} 場・射門決勝 ${data.h2h.soGames ?? 0} 場`)}
            ${data.h2h.awayAtsText ? miniCell(`${awayName}交手國際讓分`, data.h2h.awayAtsText) : ""}
            ${data.h2h.totalOuText ? miniCell("交手國際大小", data.h2h.totalOuText) : ""}
          </div>
          <div class="h2h h2h-grid">${data.h2h.games.map(h2hCard).join("")}</div>
        </section>

        ${commonOpponentsSection(data, awayName, homeName)}

        ${comparisonsSection(data, awayName, homeName)}

        <section class="block" id="goalie-splits">
          <h2>全季守門員細分</h2>
          ${compareHead(data)}
          ${metric("全季擋下射門比例", pct(data.goalies.away[0].sv), pct(data.goalies.home[0].sv), "主力")}
          ${metric("全季平均每場失球", n(data.goalies.away[0].gaa), n(data.goalies.home[0].gaa), "主力")}
          ${metric("全季沒讓對手進球場數", `${data.goalies.away[0].shutouts} 場`, `${data.goalies.home[0].shutouts} 場`, "主力")}
          ${metric("全季擋下射門比例", pct(data.goalies.away[1].sv), pct(data.goalies.home[1].sv), "替補")}
          ${metric("全季平均每場失球", n(data.goalies.away[1].gaa), n(data.goalies.home[1].gaa), "替補")}
          <button class="more" type="button" data-open="goalie-detail" aria-expanded="false" aria-controls="goalie-detail">看更多明細 ▼</button>
          ${(() => {
            const rows = [["away", awayName, "客"], ["home", homeName, "主"]].map(([side, team, label]) => {
              const v = data.goalies[side + "B2bPattern"];
              if (!v || !v.text) return "";
              const m = String(v.text).match(/共 (\d+) 次：換門將 (\d+) 次、連守 (\d+) 次/);
              const vals = [v.total ?? (m ? m[1] : ""), v.split ?? (m ? m[2] : ""), v.same ?? (m ? m[3] : "")];
              return '<tr><th scope="row">' + team + '（' + label + '）</th>' + vals.map(v => '<td>' + v + '</td>').join('') + '</tr>';
            }).join("");
            return rows ? '<div class="compact-table-wrap b2b-goalies"><table class="compact-table"><caption>連兩天出賽的門將輪替（次）</caption><thead><tr><th scope="col">隊伍</th><th scope="col">連兩天</th><th scope="col">換門將</th><th scope="col">連守</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '';
          })()}
          <div class="detail" id="goalie-detail" hidden>
            <div class="split">
              <div class="stack">${data.goalies.away.map(g => goalieDetail(g) + goalieExtraCard(g, homeName)).join("")}${data.goalies.awayOther.map(goalieDetail).join("")}</div>
              <div class="stack">${data.goalies.home.map(g => goalieDetail(g) + goalieExtraCard(g, awayName)).join("")}${data.goalies.homeOther.map(goalieDetail).join("")}</div>
            </div>
            <button class="more" type="button" data-close="goalie-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="form">
          <h2>整體近況</h2>
          <div class="scope-tabs" role="tablist" aria-label="近況區間切換">
            <button class="scope-tab" type="button" role="tab" data-scope="season" aria-selected="true">本季全季</button>
            <button class="scope-tab" type="button" role="tab" data-scope="venue" aria-selected="false">同主客場</button>
            <button class="scope-tab" type="button" role="tab" data-scope="last10" aria-selected="false">近 10 場</button>
            <button class="scope-tab" type="button" role="tab" data-scope="last5" aria-selected="false">近 5 場</button>
          </div>
          <div id="scope-panel">${renderScopePanel(aS, hS, "本季全季", awayName, homeName)}</div>
          ${compareHead(data)}
          ${metric("近 5 場", data.form.away.last5.record, data.form.home.last5.record)}
          ${metric("近 5 場平均進球", n(data.form.away.last5.avgFor), n(data.form.home.last5.avgFor))}
          ${metric("近 5 場平均失球", n(data.form.away.last5.avgAgainst), n(data.form.home.last5.avgAgainst))}
          ${metric("近 10 場", data.form.away.last10.record, data.form.home.last10.record)}
          ${metric("近 10 場平均進球", n(data.form.away.last10.avgFor), n(data.form.home.last10.avgFor))}
          ${metric("近 10 場平均失球", n(data.form.away.last10.avgAgainst), n(data.form.home.last10.avgAgainst))}
          ${metric("全季正規時間勝和敗", aS.record, hS.record)}
          ${metric("全季含延長與射門決勝總勝敗", aS.finalRecord, hS.finalRecord)}
          ${metric("全季正規時間平手", `${aS.ties} 場`, `${hS.ties} 場`)}
          ${metric("全季打進延長賽場數", `${aS.otGames} 場`, `${hS.otGames} 場`)}
          ${metric("全季打進射門決勝場數", `${aS.soGames} 場`, `${hS.soGames} 場`)}
          ${metric("全季平均進球", C.hasValue(aS.avgFor) ? `${n(aS.avgFor)}（${sample(aS.played)}）` : "", C.hasValue(hS.avgFor) ? `${n(hS.avgFor)}（${sample(hS.played)}）` : "")}
          ${metric("全季平均失球", C.hasValue(aS.avgAgainst) ? `${n(aS.avgAgainst)}（${sample(aS.played)}）` : "", C.hasValue(hS.avgAgainst) ? `${n(hS.avgAgainst)}（${sample(hS.played)}）` : "")}
          <button class="more" type="button" data-open="form-detail" aria-expanded="false" aria-controls="form-detail">看更多明細 ▼</button>
          <div class="detail" id="form-detail" hidden>
            <div class="split">
              <div><h3>${awayName}近 10 場</h3>${formRows(data.form.away.rows, awayName)}</div>
              <div><h3>${homeName}近 10 場</h3>${formRows(data.form.home.rows, homeName)}</div>
            </div>
            <button class="more" type="button" data-close="form-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="goals">
          <h2>全季進失球、勝負分布與空門</h2>
          ${pairCard("全季平均進球與平均失球", data.compareHeader.away, data.compareHeader.home, n(aS.avgFor), n(aS.avgAgainst), n(hS.avgFor), n(hS.avgAgainst), "平均進球", "平均失球")}
          ${compareHead(data)}
          ${metric("全季沒進球場數", `${aS.blankFor} 場`, `${hS.blankFor} 場`)}
          ${metric("全季沒失球場數", `${aS.blankAgainst} 場`, `${hS.blankAgainst} 場`)}
          ${metric("全季兩隊都有進球場數", `${aS.bothScored} 場`, `${hS.bothScored} 場`)}
          ${metric("全季空門進球", `${aS.enFor} 球`, `${hS.enFor} 球`)}
          ${metric("全季空門失球", `${aS.enAgainst} 球`, `${hS.enAgainst} 球`)}
          <p class="note">空門進球與失球：落後時撤下守門員多換一名前鋒所產生的進球與失球。</p>
          ${metric("全季總進球中位數（含延長）", n(aS.medianTotalFinal), n(hS.medianTotalFinal))}
          ${metric("全季雙方皆進 2 球以上", `${aS.both2Plus ?? 0} 場`, `${hS.both2Plus ?? 0} 場`)}
          ${metric("全季不含空門平均進／失球", `${n(aS.nonEnAvgFor)} ／ ${n(aS.nonEnAvgAgainst)}`, `${n(hS.nonEnAvgFor)} ／ ${n(hS.nonEnAvgAgainst)}`)}
          ${metric("1 球差因空門拉開為 2 球差", `贏 ${aS.enWidenedWin ?? 0}・輸 ${aS.enWidenedLoss ?? 0} 場`, `贏 ${hS.enWidenedWin ?? 0}・輸 ${hS.enWidenedLoss ?? 0} 場`)}
          <div class="split dist-split">
            ${distBlock(aS, awayName)}
            ${distBlock(hS, homeName)}
          </div>
          <button class="more" type="button" data-open="goals-dist-detail" aria-expanded="false" aria-controls="goals-dist-detail">看更多明細 ▼</button>
          <div class="detail" id="goals-dist-detail" hidden>
            <div class="dual-cards">
              <article class="dual-card away">
                <div class="dual-who">${awayName} 總進球分布（含延長）</div>
                ${distCells(aS.totalGoalsDist, [["le4", "4 球以下"], ["g5", "5 球"], ["g6", "6 球"], ["g7", "7 球"], ["ge8", "8 球以上"]])}
                <div class="when" style="margin-top:6px">單隊進球分布（正規）</div>
                ${distCells(aS.gfDist, [["g01", "0–1 球"], ["g2", "2 球"], ["g3", "3 球"], ["ge4", "4 球以上"]])}
                <div class="when" style="margin-top:6px">單隊失球分布（正規）</div>
                ${distCells(aS.gaDist, [["g01", "0–1 球"], ["g2", "2 球"], ["g3", "3 球"], ["ge4", "4 球以上"]])}
              </article>
              <article class="dual-card home">
                <div class="dual-who">${homeName} 總進球分布（含延長）</div>
                ${distCells(hS.totalGoalsDist, [["le4", "4 球以下"], ["g5", "5 球"], ["g6", "6 球"], ["g7", "7 球"], ["ge8", "8 球以上"]])}
                <div class="when" style="margin-top:6px">單隊進球分布（正規）</div>
                ${distCells(hS.gfDist, [["g01", "0–1 球"], ["g2", "2 球"], ["g3", "3 球"], ["ge4", "4 球以上"]])}
                <div class="when" style="margin-top:6px">單隊失球分布（正規）</div>
                ${distCells(hS.gaDist, [["g01", "0–1 球"], ["g2", "2 球"], ["g3", "3 球"], ["ge4", "4 球以上"]])}
              </article>
            </div>
            <button class="more" type="button" data-close="goals-dist-detail" aria-expanded="true">收合 ▲</button>
          </div>
          <p class="note">勝負分布都用 60 分鐘正規時間。空門進球與空門失球取自逐場比賽紀錄，不含射門決勝。</p>
        </section>

        <section class="block" id="periods">
          <h2>全季各節得失球</h2>
          ${compareHead(data)}
          ${metric("全季第一節勝和敗", aS.p1Record, hS.p1Record)}
          ${metric("全季第一節平均進球", n(aS.periodAvgFor[0]), n(hS.periodAvgFor[0]))}
          ${metric("全季第一節平均失球", n(aS.periodAvgAgainst[0]), n(hS.periodAvgAgainst[0]))}
          ${metric("全季第二節平均進球", n(aS.periodAvgFor[1]), n(hS.periodAvgFor[1]))}
          ${metric("全季第二節平均失球", n(aS.periodAvgAgainst[1]), n(hS.periodAvgAgainst[1]))}
          ${metric("全季第三節平均進球", n(aS.periodAvgFor[2]), n(hS.periodAvgFor[2]))}
          ${metric("全季第三節平均失球", n(aS.periodAvgAgainst[2]), n(hS.periodAvgAgainst[2]))}
          ${metric("全季先進球場數", `${aS.scoredFirst} 場`, `${hS.scoredFirst} 場`)}
          ${metric("全季先失球場數", `${aS.concededFirst} 場`, `${hS.concededFirst} 場`)}
          ${metric("全季先得分勝率", `${pct(aS.firstWinPct)}（${aS.firstCount} 場）`, `${pct(hS.firstWinPct)}（${hS.firstCount} 場）`)}
          ${aS.periodWdl?.[1] ? metric("全季第二節勝和敗", aS.periodWdl[1].text, hS.periodWdl?.[1]?.text || "") : ""}
          ${aS.periodWdl?.[2] ? metric("全季第三節勝和敗", aS.periodWdl[2].text, hS.periodWdl?.[2]?.text || "") : ""}
          ${metric("全季第一節 0 比 0 場數", `${aS.p1ZeroZero ?? 0} 場`, `${hS.p1ZeroZero ?? 0} 場`)}
          ${aS.periodBothScored ? metric("各節雙方皆進球（一／二／三節）", aS.periodBothScored.join("／") + " 場", (hS.periodBothScored || []).join("／") + " 場") : ""}
          ${aS.concededFirstRecord ? metric("全季先失球後終場勝敗", `${aS.concededFirstRecord.finalWins} 勝 ${aS.concededFirstRecord.finalLosses} 敗`, `${hS.concededFirstRecord?.finalWins ?? 0} 勝 ${hS.concededFirstRecord?.finalLosses ?? 0} 敗`) : ""}
          ${aS.first10 ? metric("全季開賽前 10 分鐘進／失球", `${aS.first10.gf} 進 ${aS.first10.ga} 失（場均 ${n(aS.first10.avgFor)}）`, `${hS.first10?.gf ?? 0} 進 ${hS.first10?.ga ?? 0} 失（場均 ${n(hS.first10?.avgFor)}）`) : ""}
          ${aS.last5Min ? metric("全季第三節最後 5 分鐘進／失球", `${aS.last5Min.gf} 進 ${aS.last5Min.ga} 失`, `${hS.last5Min?.gf ?? 0} 進 ${hS.last5Min?.ga ?? 0} 失`) : ""}
          ${aS.after2 ? metric("全季兩節打完領先終場勝敗", `${aS.after2.lead.finalWins} 勝 ${aS.after2.lead.finalLosses} 敗`, `${hS.after2?.lead?.finalWins ?? 0} 勝 ${hS.after2?.lead?.finalLosses ?? 0} 敗`) : ""}
          ${aS.after2 ? metric("全季兩節打完落後終場勝敗", `${aS.after2.trail.finalWins} 勝 ${aS.after2.trail.finalLosses} 敗`, `${hS.after2?.trail?.finalWins ?? 0} 勝 ${hS.after2?.trail?.finalLosses ?? 0} 敗`) : ""}
          ${aS.flow ? metric("全季領先守成率", `${pct(aS.flow.heldLeadPct)}（${aS.flow.heldLeadWins}/${aS.flow.everLed}）`, `${pct(hS.flow?.heldLeadPct)}（${hS.flow?.heldLeadWins ?? 0}/${hS.flow?.everLed ?? 0}）`) : ""}
          ${aS.flow ? metric("全季落後追平／逆轉率", `追平 ${pct(aS.flow.comebackTiePct)}・逆轉 ${pct(aS.flow.comebackWinPct)}`, `追平 ${pct(hS.flow?.comebackTiePct)}・逆轉 ${pct(hS.flow?.comebackWinPct)}`) : ""}
          <p class="note">先得分勝率是正規時間先得分後，終場獲勝的比例，含延長賽與射門決勝。正規時間雙方都沒進球的場次，不列入先進球或先失球。</p>
        </section>

        <section class="block" id="shots">
          <h2>全季射正與被射正</h2>
          ${pairCard("全季場均射正與場均被射正", data.compareHeader.away, data.compareHeader.home, n(aS.sogFor), n(aS.sogAgainst), n(hS.sogFor), n(hS.sogAgainst), "場均射正", "場均被射正")}
          ${compareHead(data)}
          ${metric("全季進球命中率／對手命中率", `${pct(aS.shotPct)} ／ ${pct(aS.oppShotPct)}`, `${pct(hS.shotPct)} ／ ${pct(hS.oppShotPct)}`)}
          ${aS.ev5v5 ? metric("全季五打五均勢進／失球", `${aS.ev5v5.gf} 進 ${aS.ev5v5.ga} 失（均 ${n(aS.ev5v5.avgFor)}/${n(aS.ev5v5.avgAgainst)}）`, `${hS.ev5v5?.gf ?? 0} 進 ${hS.ev5v5?.ga ?? 0} 失（均 ${n(hS.ev5v5?.avgFor)}/${n(hS.ev5v5?.avgAgainst)}）`) : ""}
          ${metric("全季爭球勝率", pct(aS.faceoffPct), pct(hS.faceoffPct))}
          ${metric("全季場均衝撞／封阻", `${n(aS.avgHits)} ／ ${n(aS.avgBlocked)}`, `${n(hS.avgHits)} ／ ${n(hS.avgBlocked)}`)}
          ${aS.shotsByPeriod ? metric("分節場均射正（一／二／三節）", aS.shotsByPeriod.map(x => n(x.sog)).join("／"), (hS.shotsByPeriod || []).map(x => n(x.sog)).join("／")) : ""}
          ${aS.shotsByPeriod ? metric("分節場均被射正（一／二／三節）", aS.shotsByPeriod.map(x => n(x.sa)).join("／"), (hS.shotsByPeriod || []).map(x => n(x.sa)).join("／")) : ""}
          ${aS.sogDist ? `<button class="more" type="button" data-open="shots-detail" aria-expanded="false" aria-controls="shots-detail">看更多明細 ▼</button>
          <div class="detail" id="shots-detail" hidden>
            <div class="dual-cards">
              <article class="dual-card away">
                <div class="dual-who">${awayName} 射正次數分布</div>
                ${distCells(aS.sogDist, [["lt25", "24 次以下"], ["b25_29", "25–29 次"], ["b30_34", "30–34 次"], ["ge35", "35 次以上"]])}
                <div class="when" style="margin-top:6px">被射正次數分布</div>
                ${distCells(aS.saDist, [["lt25", "24 次以下"], ["b25_29", "25–29 次"], ["b30_34", "30–34 次"], ["ge35", "35 次以上"]])}
              </article>
              <article class="dual-card home">
                <div class="dual-who">${homeName} 射正次數分布</div>
                ${distCells(hS.sogDist, [["lt25", "24 次以下"], ["b25_29", "25–29 次"], ["b30_34", "30–34 次"], ["ge35", "35 次以上"]])}
                <div class="when" style="margin-top:6px">被射正次數分布</div>
                ${distCells(hS.saDist, [["lt25", "24 次以下"], ["b25_29", "25–29 次"], ["b30_34", "30–34 次"], ["ge35", "35 次以上"]])}
              </article>
            </div>
            <button class="more" type="button" data-close="shots-detail" aria-expanded="true">收合 ▲</button>
          </div>` : ""}
          <p class="note">樣本都是例行賽。</p>
        </section>

        <section class="block" id="special">
          <h2>全季多打少與少打多</h2>
          ${compareHead(data)}
          ${metric("全季多一人時進球比例", `${pct(aS.ppPct)}（${aS.ppGoals}／${aS.ppOpp}）`, `${pct(hS.ppPct)}（${hS.ppGoals}／${hS.ppOpp}）`)}
          ${metric("全季場均多打少次數", n(aS.ppPerGame), n(hS.ppPerGame))}
          ${metric("全季少一人時守住比例", `${pct(aS.pkPct)}（${aS.pkStopped}／${aS.pkOpp}）`, `${pct(hS.pkPct)}（${hS.pkStopped}／${hS.pkOpp}）`)}
          ${metric("全季場均少打多次數", n(aS.pkPerGame), n(hS.pkPerGame))}
          ${metric("全季少打多進球／被進球", `${aS.shGf ?? 0} 進 ／ ${aS.shGa ?? 0} 失`, `${hS.shGf ?? 0} 進 ／ ${hS.shGa ?? 0} 失`)}
          ${metric("全季五打三進球／三打五失球", `${aS.pp5v3Gf ?? 0} 進 ／ ${aS.pk3v5Ga ?? 0} 失`, `${hS.pp5v3Gf ?? 0} 進 ／ ${hS.pk3v5Ga ?? 0} 失`)}
          ${metric("全季場均犯規／製造犯規次數", `${n(aS.avgPenTaken)} ／ ${n(aS.avgPenDrawn)}`, `${n(hS.avgPenTaken)} ／ ${n(hS.avgPenDrawn)}`)}
          ${metric("全季場均受罰分鐘（本隊／對手）", `${n(aS.avgPimFor)} ／ ${n(aS.avgPimOpp)}`, `${n(hS.avgPimFor)} ／ ${n(hS.avgPimOpp)}`)}
          ${(data.referees ? '<div class="mini" style="margin-top:8px"><strong>本場主裁判與吹罰統計（' + data.referees.status + '）</strong>' +
            ((data.referees.assigned || []).length ? '<div class="compact-table-wrap"><table class="compact-table referee-table"><thead><tr><th scope="col">裁判</th><th scope="col">執法</th><th scope="col">場均犯規</th><th scope="col">場均受罰分鐘</th></tr></thead><tbody>' +
              data.referees.assigned.map((r, idx) => '<tr><th scope="row">' + (r.taiwanName || ("裁判 " + (idx + 1))) + '</th><td>' + (r.games ? r.games + ' 場' : '') + '</td><td>' + (r.games ? n(r.avgPenalties) : '') + '</td><td>' + (r.games ? n(r.avgPim) : '') + '</td></tr>').join('') +
              '</tbody></table></div>' : '<div class="when">本場裁判名單將於開賽前約 1 小時由 NHL 官方公布。</div>') + '</div>' : '')}
          <p class="note">多打少與少打多次數依逐場人數優勢計算，不用受罰分鐘代替。</p>
        </section>

        <section class="block" id="schedule">
          <h2>賽程、休息與移動</h2>
          ${compareHead(data)}
          ${metric("是否連兩天出賽", data.rest.away.backToBackText, data.rest.home.backToBackText)}
          ${metric("休息天數", `${data.rest.away.restDays} 天`, `${data.rest.home.restDays} 天`)}
          ${(data.rest.away.hoursSinceLastEnd != null || data.rest.home.hoursSinceLastEnd != null) ? metric("距上一場結束約", data.rest.away.hoursSinceLastEnd != null ? `${data.rest.away.hoursSinceLastEnd} 小時` : "", data.rest.home.hoursSinceLastEnd != null ? `${data.rest.home.hoursSinceLastEnd} 小時` : "") : ""}
          ${metric("近 4／6／7 天出賽", `${data.rest.away.gamesLast4 ?? 0}／${data.rest.away.gamesLast6 ?? 0}／${data.rest.away.gamesLast7} 場`, `${data.rest.home.gamesLast4 ?? 0}／${data.rest.home.gamesLast6 ?? 0}／${data.rest.home.gamesLast7} 場`)}
          ${metric("近七天出賽場數", `${data.rest.away.gamesLast7} 場`, `${data.rest.home.gamesLast7} 場`)}
          ${metric("連客／連主場次", data.rest.away.roadStreak ? `連續客場第 ${data.rest.away.roadStreak} 場` : "不是連續客場", data.rest.home.homeStreak ? `連續主場第 ${data.rest.home.homeStreak} 場` : "不是連續主場")}
          ${(data.rest.away.tzDiffText || data.rest.home.tzDiffText) ? metric("與上一場時區差", data.rest.away.tzDiffText || "", data.rest.home.tzDiffText || "") : ""}
          ${data.rest.home.firstHomeAfterRoadTrip ? `<div class="tag-row"><span class="tag-pill">${homeName}：結束連續 ${data.rest.home.prevRoadTripLen} 場客場之旅後回主場首戰</span></div>` : ""}
          ${(data.rest.away.roadTripCities || []).length > 1 ? `<div class="tag-row"><span class="tag-pill">${awayName}本趟客場之旅：${data.rest.away.roadTripCities.join(" → ")}</span></div>` : ""}
          ${(data.rest.away.lastOtDurationText || data.rest.home.lastOtDurationText) ? `<div class="tag-row">${data.rest.away.lastOtDurationText ? `<span class="tag-pill">${awayName}上一場：${data.rest.away.lastOtDurationText}</span>` : ""}${data.rest.home.lastOtDurationText ? `<span class="tag-pill">${homeName}上一場：${data.rest.home.lastOtDurationText}</span>` : ""}</div>` : ""}
          <h3>上一場</h3>
          <div class="split">
            ${lastGameCard(awayName, data.rest.away)}
            ${lastGameCard(homeName, data.rest.home)}
          </div>
          <p class="note">${data.rest.away.travel}。${data.rest.home.travel}。連兩天出賽以比賽當地日期判斷，不以台灣日期判斷。</p>
        </section>

        <section class="block" id="skaters">
          <h2>全季主要得分球員</h2>
          <div class="split">
            <div>${skaterTable(data.skaters.away, awayName)}</div>
            <div>${skaterTable(data.skaters.home, homeName)}</div>
          </div>
          <button class="more" type="button" data-open="skaters-detail" aria-expanded="false" aria-controls="skaters-detail">看更多明細 ▼</button>
          <div class="detail" id="skaters-detail" hidden>
            ${skaterDetailTable(data.skaters.away, awayName, homeName)}
            ${skaterDetailTable(data.skaters.home, homeName, awayName)}
            <button class="more" type="button" data-close="skaters-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="odds">
          <h2>本場盤口與近十場過倒</h2>
          ${C.oddsStats(givingSpread(data.odds.international, data.match.away.name, data.match.home.name))}
          ${taiwanOdds(data.odds.taiwan, [awayName, homeName])}
          <p class="note">運彩盤不參與任何計算。${C.ODDS_NOTE}</p>
          ${data.odds.movement ? `<p class="note">國際盤變動：初盤 ${data.odds.movement.openText} → 目前 ${data.odds.movement.closeText}${data.odds.movement.changed ? "（盤口有變動）" : "（盤口持平）"}</p>` : ""}
          ${C.marketStats(data.odds.away.text, data.odds.away.totalText, `${awayName}近 10 場國際盤`)}
          ${C.marketStats(data.odds.home.text, data.odds.home.totalText, `${homeName}近 10 場國際盤`)}
          ${(data.odds.away.asFavorite?.text || data.odds.home.asFavorite?.text || data.odds.away.asUnderdog?.text || data.odds.home.asUnderdog?.text) ? `<div class="dual-cards">
            <article class="dual-card away"><div class="dual-who">${awayName} 讓球／受讓過倒拆分（本季國際盤）</div><div class="mini-grid">
              ${data.odds.away.asFavorite?.text ? miniCell(`身為讓球方（${data.odds.away.asFavorite.games} 場）`, data.odds.away.asFavorite.text) : ""}
              ${data.odds.away.asUnderdog?.text ? miniCell(`身為受讓方（${data.odds.away.asUnderdog.games} 場）`, data.odds.away.asUnderdog.text) : ""}
            </div></article>
            <article class="dual-card home"><div class="dual-who">${homeName} 讓球／受讓過倒拆分（本季國際盤）</div><div class="mini-grid">
              ${data.odds.home.asFavorite?.text ? miniCell(`身為讓球方（${data.odds.home.asFavorite.games} 場）`, data.odds.home.asFavorite.text) : ""}
              ${data.odds.home.asUnderdog?.text ? miniCell(`身為受讓方（${data.odds.home.asUnderdog.games} 場）`, data.odds.home.asUnderdog.text) : ""}
            </div></article>
          </div>` : ""}
          <h3>全季進球場數</h3>
          <div class="mini-grid" style="margin-top:8px">
            ${miniCell(`${awayName} 總分 6 球以上`, `${aS.totalGoalsDist?.ge6 ?? 0}／${aS.played} 場`)}
            ${miniCell(`${homeName} 總分 6 球以上`, `${hS.totalGoalsDist?.ge6 ?? 0}／${hS.played} 場`)}
            ${miniCell(`${awayName} 贏 2 球以上`, `${aS.winBy2Plus ?? 0}／${aS.played} 場`)}
            ${miniCell(`${homeName} 贏 2 球以上`, `${hS.winBy2Plus ?? 0}／${hS.played} 場`)}
          </div>
          <p class="note">國際盤過／倒含延長賽與射門決勝。</p>
          <button class="more" type="button" data-open="odds-detail" aria-expanded="false" aria-controls="odds-detail">看更多明細 ▼</button>
          <div class="detail" id="odds-detail" hidden>
            <h3>${awayName}近十場</h3>
            ${oddsRows(data.odds.away.rows, awayName)}
            <h3>${homeName}近十場</h3>
            ${oddsRows(data.odds.home.rows, homeName)}
            <p class="note">${data.notes.odds?.replace("本場國際盤與台灣運彩盤若尚未開盤會直接標明。", "") || ""}</p>
            <button class="more" type="button" data-close="odds-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <footer class="page">
          ${sampleNote(data.notes.sample)}
          <p>${data.notes.noPrediction}</p>
          <p>${data.notes.sources}更新時間：台灣時間 ${data.updatedAt}</p>
        </footer>
      `);

      const scopeMap = {
        season: [aS, hS, "本季全季"],
        venue: [aForm, hForm, "同主客場"],
        last10: [data.form.away.last10, data.form.home.last10, "近 10 場"],
        last5: [data.form.away.last5, data.form.home.last5, "近 5 場"],
      };
      app.querySelectorAll(".scope-tab").forEach(btn => {
        btn.addEventListener("click", () => {
          const key = btn.getAttribute("data-scope");
          const pair = scopeMap[key];
          if (!pair) return;
          app.querySelectorAll(".scope-tab").forEach(b => b.setAttribute("aria-selected", b === btn ? "true" : "false"));
          const panel = app.querySelector("#scope-panel");
          if (panel) panel.innerHTML = renderScopePanel(pair[0], pair[1], pair[2], awayName, homeName);
        });
      });
      C.bindMatchDetails(app);
      C.watchMatch(app, game, badges);
    }

    function load(url) {
      return fetch(url, { cache: "no-store" }).then(r => {
        if (!r.ok) throw new Error("load");
        return r.json();
      });
    }
    function resultLine(row) {
      const winner = row.winner ? `（${row.winner}勝）` : "（和局）";
      const away = row.awayScore > row.homeScore ? `<b>${row.away}</b>` : row.away;
      const home = row.homeScore > row.awayScore ? `<b>${row.home}</b>` : row.home;
      const finish = row.finish ? `　${row.finish}` : "";
      return `${away} ${row.awayScore} 比 ${row.homeScore} ${home}<span class="winner">${winner}</span>${finish}`;
    }
    function fallbackBlock(lg, withIntro) {
      const results = lg.recentResults || [];
      const table = lg.standings || [];
      const league = lg.name || "";
      if (!results.length && !table.length) return `<div class="status-box">今日無賽事</div>`;
      return `${withIntro === false ? "" : `<div class="status-box">今日無賽事。以下為最近完賽與目前排名。</div>`}
        ${results.length ? `<h3>${league ? `${league}　` : ""}最近完賽</h3><div class="game-list">${results.map(r => `<article class="game-link"><span class="when">${r.taiwanDate}　${r.taiwanTime}</span><strong>${resultLine(r)}</strong></article>`).join("")}</div>` : ""}
        ${table.length ? `<h3>${league ? `${league}　` : ""}目前排名</h3><div class="chips">${table.map(r => `<span class="chip">${r.conference || ""}${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>` : ""}`;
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
      root.innerHTML = `
        ${C.siteNav("hockey-v2-hub.html")}
        <header class="hero">
          <div class="league"><span>冰球運彩分析數據</span><span>台灣時間</span></div>
          <h1>${C.pageSeo("hockey-v2-hub.html").h1}</h1>
          <p class="note">每個聯賽都用同一套賽前數據。沒有公開賽程或資料不足的聯賽會直接標明，不補假數字。</p>
          <p class="note"><a href="hockey-live-scores.html">冰球即時比分</a>　<a href="nhl-live-scores.html">NHL 北美冰球即時比分</a></p>
          <div class="tabs" role="tablist" aria-label="聯賽切換">
            <a role="tab" href="hockey-v2-hub.html" aria-selected="${selected === "all" ? "true" : "false"}">全部</a>
            ${leagues.map(lg => `<a role="tab" href="hockey-v2-hub.html?league=${encodeURIComponent(lg.name)}" aria-selected="${selected === lg.name ? "true" : "false"}">${lg.name}</a>`).join("")}
          </div>
        </header>
        <section class="hub-card" data-panel="all" ${selected === "all" ? "" : "hidden"}>
          <h2>全部</h2>
          ${allGames.length ? C.renderHubGameGroups(allGames, g => C.liveGameLink(C.liveGame(g, "hockey", hub.builtAt), `hockey-v2-preview.html?game=${encodeURIComponent((g.leagueId || "nhl") + "-" + g.id)}`, g.leagueName || g.league || "")) : allFallback(leagues)}
        </section>
        ${leagues.map(lg => `<section class="hub-card" data-panel="${lg.name}" ${selected === lg.name ? "" : "hidden"}>
          <h2>${lg.name}</h2>
          ${lg.games && lg.games.length ? C.renderHubGameGroups(lg.games, g => C.liveGameLink(C.liveGame(g, "hockey", hub.builtAt), `hockey-v2-preview.html?game=${encodeURIComponent((g.leagueId || "nhl") + "-" + g.id)}`, "")) : fallbackBlock(lg)}
        </section>`).join("")}
      `;
      C.bindHubTabs(root);
      C.watchHub(root, hub, "hockey");
      C.setHead({
        title: C.pageSeo("hockey-v2-hub.html").title,
        description: C.pageSeo("hockey-v2-hub.html").description,
        canonical: C.absUrl("hockey-v2-hub.html"),
      });
    }
    function featuredFileId(data) {
      return data && data.match && data.match.id ? `nhl-${data.match.id}` : "";
    }
    function bootPreview() {
      const game = gameParam();
      load(FALLBACK_URL).then(featured => {
        const featuredId = featuredFileId(featured);
        if (!game || game === featuredId || game === String(featured.match.id || "")) {
          render(featured);
          return null;
        }
        const fileId = game.includes("-") ? game : `nhl-${game}`;
        return load(`data/hockey-v2/games/${fileId}.json`).then(render).catch(() => {
          featured.__missingGame = true;
          render(featured);
        });
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
      });
    }
    function bootHub() {
      load("data/hockey-v2/hub.json").then(data => {
        renderHub(data, document.getElementById("app"));
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
      });
    }

  global.HockeyV2 = { render, renderHub, bootPreview, bootHub };
})(typeof window !== 'undefined' ? window : globalThis);
