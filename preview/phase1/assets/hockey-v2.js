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
      if (v === null || v === undefined || Number.isNaN(Number(v))) return "未提供";
      const num = Number(v);
      if (Number.isInteger(num) && d === 0) return String(num);
      return num.toFixed(d).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
    };
    const pct = (v) => (v === null || v === undefined) ? "未提供" : `${Number(v).toFixed(1)}％`;
    const oddsTime = new Intl.DateTimeFormat("zh-TW", {timeZone:"Asia/Taipei",month:"2-digit",day:"2-digit",
      hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    function taiwanOdds(source) {
      if (!/^\d{4}$/.test(source?.code) || source.availability === "recorded") {
        return C.statGrid([["台灣運彩盤", typeof source === "string" ? source : "尚未開盤"]]);
      }
      const labels = {away:"客隊",home:"主隊",draw:"和局",over:"大",under:"小"};
      const rows = Object.entries({spread:"讓分",moneyline:"不讓分",total:"大小分"}).flatMap(([kind,label]) => {
        const market = source.markets?.[kind];
        if (!market) return [];
        const line = Number.isFinite(market.line) ?
          (kind === "spread" ? `主隊 ${market.line > 0 ? "+" : ""}${market.line} 球` : `${market.line} 球`) : "";
        const prices = Object.entries(labels).flatMap(([side,name]) => Number.isFinite(market.prices?.[side]) ?
          [`${name} ${market.prices[side].toFixed(2)}`] : []);
        if (!line && !prices.length) return [];
        const at = Date.parse(market.updatedAt ?? source.updatedAt);
        const time = Number.isFinite(at) ? `${oddsTime.format(new Date(at))} 擷取` : "擷取時間未提供";
        return [[label,[line,...prices,time].filter(Boolean).join("・")]];
      });
      const code = source.code + (source.availability === "closed" ? "・停開" : "");
      return C.statGrid([["運彩編號",code],...rows],"台灣運彩盤（正規 60 分鐘）");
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
    function injuryBlock(list, name) {
      if (!list.length) return `<p>${name}目前沒有列上傷兵名單的球員</p>`;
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
        <div class="match-score"><span class="score-text">${r.spreadText}</span><span class="pill">${r.spreadResult}</span></div>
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
      app.innerHTML = `
        ${C.siteNav("hockey-v2-preview.html")}
        ${missing}
        <p class="note"><a href="hockey-v2-hub.html">回聯賽總覽</a></p>
        <header class="hero">
          <div class="league"><span>${data.match.league}　${data.match.season}　${data.match.phase}</span><span>${homeName}主場</span></div>
          <h1 class="match-heading">${C.matchHeading(heading, game, C.leagueLabel(data.match.league || "NHL 北美冰球"))}</h1>
          ${C.matchBoard(game, badges)}
          <div class="meta">
            <span>${data.match.city}　${data.match.venue}</span>
            <span>當場日期 ${data.match.localDate}</span>
            <span>60 分鐘正規時間</span>
          </div>
          <p class="note">${data.notes.rule}</p>
        </header>

        <section class="block" id="starters">
          <h2>本場先發門將</h2>
          <p>本場先發門將：${data.startingGoalies && (data.startingGoalies.away || data.startingGoalies.home) ? `${awayName} ${data.startingGoalies.away || "尚未公布"}，${homeName} ${data.startingGoalies.home || "尚未公布"}` : (data.goalieStatus === "尚未公布" || !data.goalieStatus ? "尚未公布" : data.goalieStatus)}</p>
        </section>

        <section class="block" id="goalies">
          <h2>全季先發守門員</h2>
          <p>以下是兩隊全季主力與替補，不是本場先發門將。</p>
          ${compareHead(data)}
          <div class="split">
            <div class="stack">${data.goalies.away.map(g => goalieCard(g, awayName)).join("")}</div>
            <div class="stack">${data.goalies.home.map(g => goalieCard(g, homeName)).join("")}</div>
          </div>
        </section>

        <section class="block" id="injuries">
          <h2>傷停與回歸摘要</h2>
          ${compareHead(data)}
          <h3>${awayName}傷停</h3>
          ${injuryBlock(data.injuries.away, awayName)}
          <h3>${homeName}傷停</h3>
          ${injuryBlock(data.injuries.home, homeName)}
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
          ${metric("平均進球", `${n(aForm.avgFor)}（${sample(aForm.played)}）`, `${n(hForm.avgFor)}（${sample(hForm.played)}）`)}
          ${metric("平均失球", `${n(aForm.avgAgainst)}（${sample(aForm.played)}）`, `${n(hForm.avgAgainst)}（${sample(hForm.played)}）`)}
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
          ${C.statGrid([["交手", `${data.h2h.played} 場`], [awayName, `${data.h2h.awayWins} 勝`],
            [homeName, `${data.h2h.homeWins} 勝`], ["正規時間平手", `${data.h2h.draws} 場`]], "三季例行賽")}
          <div class="h2h h2h-grid">${data.h2h.games.map(h2hCard).join("")}</div>
        </section>

        <section class="block" id="goalie-splits">
          <h2>全季守門員細分</h2>
          ${compareHead(data)}
          ${metric("全季擋下射門比例", pct(data.goalies.away[0].sv), pct(data.goalies.home[0].sv), "主力")}
          ${metric("全季平均每場失球", n(data.goalies.away[0].gaa), n(data.goalies.home[0].gaa), "主力")}
          ${metric("全季沒讓對手進球場數", `${data.goalies.away[0].shutouts} 場`, `${data.goalies.home[0].shutouts} 場`, "主力")}
          ${metric("全季擋下射門比例", pct(data.goalies.away[1].sv), pct(data.goalies.home[1].sv), "替補")}
          ${metric("全季平均每場失球", n(data.goalies.away[1].gaa), n(data.goalies.home[1].gaa), "替補")}
          <button class="more" type="button" data-open="goalie-detail" aria-expanded="false" aria-controls="goalie-detail">看更多明細 ▼</button>
          <div class="detail" id="goalie-detail" hidden>
            <div class="split">
              <div>${data.goalies.away.map(goalieDetail).join("")}${data.goalies.awayOther.map(goalieDetail).join("")}</div>
              <div>${data.goalies.home.map(goalieDetail).join("")}${data.goalies.homeOther.map(goalieDetail).join("")}</div>
            </div>
            <button class="more" type="button" data-close="goalie-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="form">
          <h2>整體近況</h2>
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
          ${metric("全季平均進球", `${n(aS.avgFor)}（${sample(aS.played)}）`, `${n(hS.avgFor)}（${sample(hS.played)}）`)}
          ${metric("全季平均失球", `${n(aS.avgAgainst)}（${sample(aS.played)}）`, `${n(hS.avgAgainst)}（${sample(hS.played)}）`)}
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
          <p class="note">全季空門進球與失球：落後時撤下守門員多換一名前鋒所產生的進球與失球。</p>
          <div class="split dist-split">
            ${distBlock(aS, awayName)}
            ${distBlock(hS, homeName)}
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
          <p class="note">先得分勝率是正規時間先得分後，終場獲勝的比例，含延長賽與射門決勝。正規時間雙方都沒進球的場次，不列入先進球或先失球。</p>
        </section>

        <section class="block" id="shots">
          <h2>全季射正與被射正</h2>
          ${pairCard("全季場均射正與場均被射正", data.compareHeader.away, data.compareHeader.home, n(aS.sogFor), n(aS.sogAgainst), n(hS.sogFor), n(hS.sogAgainst), "場均射正", "場均被射正")}
          <p class="note">樣本都是本季例行賽全季場次。</p>
        </section>

        <section class="block" id="special">
          <h2>全季多打少與少打多</h2>
          ${compareHead(data)}
          ${metric("全季多一人時進球比例", `${pct(aS.ppPct)}（${aS.ppGoals}／${aS.ppOpp}）`, `${pct(hS.ppPct)}（${hS.ppGoals}／${hS.ppOpp}）`)}
          ${metric("全季場均多打少次數", n(aS.ppPerGame), n(hS.ppPerGame))}
          ${metric("全季少一人時守住比例", `${pct(aS.pkPct)}（${aS.pkStopped}／${aS.pkOpp}）`, `${pct(hS.pkPct)}（${hS.pkStopped}／${hS.pkOpp}）`)}
          ${metric("全季場均少打多次數", n(aS.pkPerGame), n(hS.pkPerGame))}
          <p class="note">多打少與少打多次數依逐場人數優勢計算，不用受罰分鐘代替。</p>
        </section>

        <section class="block" id="schedule">
          <h2>賽程、休息與移動</h2>
          ${compareHead(data)}
          ${metric("是否連兩天出賽", data.rest.away.backToBackText, data.rest.home.backToBackText)}
          ${metric("休息天數", `${data.rest.away.restDays} 天`, `${data.rest.home.restDays} 天`)}
          ${metric("近七天出賽場數", `${data.rest.away.gamesLast7} 場`, `${data.rest.home.gamesLast7} 場`)}
          ${metric("客場連戰", data.rest.away.roadStreak ? `連續客場第 ${data.rest.away.roadStreak} 場` : "不是連續客場", data.rest.home.roadStreak ? `連續客場第 ${data.rest.home.roadStreak} 場` : "不是連續客場")}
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
        </section>

        <section class="block" id="odds">
          <h2>本場盤口與近十場過倒</h2>
          ${C.oddsStats(data.odds.international)}
          ${taiwanOdds(data.odds.taiwan)}
          <p class="note">運彩盤不參與任何計算。${C.ODDS_NOTE}</p>
          ${C.marketStats(data.odds.away.text, data.odds.away.totalText, `${awayName}近 10 場國際盤`)}
          ${C.marketStats(data.odds.home.text, data.odds.home.totalText, `${homeName}近 10 場國際盤`)}
          <p class="note">國際盤過／倒含延長賽與射門決勝。</p>
          <button class="more" type="button" data-open="odds-detail" aria-expanded="false" aria-controls="odds-detail">看更多明細 ▼</button>
          <div class="detail" id="odds-detail" hidden>
            <h3>${awayName}近十場</h3>
            ${oddsRows(data.odds.away.rows, awayName)}
            <h3>${homeName}近十場</h3>
            ${oddsRows(data.odds.home.rows, homeName)}
            <p class="note">${data.notes.odds}</p>
            <button class="more" type="button" data-close="odds-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        <footer class="page">
          ${sampleNote(data.notes.sample)}
          <p>${data.notes.noPrediction}</p>
          <p>${data.notes.sources}更新時間：台灣時間 ${data.updatedAt}</p>
        </footer>
      `;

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
      if (!results.length && !table.length) return `<div class="status-box">今日無賽事</div><p class="note">暫無此項資料（來源未提供）</p>`;
      return `${withIntro === false ? "" : `<div class="status-box">今日無賽事。以下為最近完賽與目前排名。</div>`}
        ${results.length ? `<h3>${league ? `${league}　` : ""}最近完賽</h3><div class="game-list">${results.map(r => `<article class="game-link"><span class="when">${r.taiwanDate}　${r.taiwanTime}</span><strong>${resultLine(r)}</strong></article>`).join("")}</div>` : `<p class="note">${league ? `${league}　` : ""}最近完賽：來源未提供</p>`}
        ${table.length ? `<h3>${league ? `${league}　` : ""}目前排名</h3><div class="chips">${table.map(r => `<span class="chip">${r.conference || ""}${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.points != null ? `　${r.points} 分` : ""}</span>`).join("")}</div>` : `<p class="note">${league ? `${league}　` : ""}目前排名：來源未提供</p>`}`;
    }
    function allFallback(leagues) {
      const blocks = (leagues || []).filter(lg => (lg.recentResults || []).length || (lg.standings || []).length);
      if (!blocks.length) return `<div class="status-box">今日無賽事</div><p class="note">暫無此項資料（來源未提供）</p>`;
      return `<div class="status-box">今日無賽事。以下為各聯賽最近完賽與目前排名。</div>${blocks.map(lg => fallbackBlock(lg, false)).join("")}`;
    }
    function renderHub(hub, root) {
      const leagues = hub.leagues || [];
      const selected = currentParams().get("league") || "all";
      const allGames = C.sortByKickoff(leagues.flatMap(lg => (lg.games || []).map(g => ({ ...g, leagueName: lg.name }))));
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
          ${allGames.length ? `<div class="game-list">${allGames.map(g => C.liveGameLink(C.liveGame(g, "hockey", hub.builtAt), `hockey-v2-preview.html?game=${encodeURIComponent((g.leagueId || "nhl") + "-" + g.id)}`, g.leagueName || g.league || "")).join("")}</div>` : allFallback(leagues)}
        </section>
        ${leagues.map(lg => `<section class="hub-card" data-panel="${lg.name}" ${selected === lg.name ? "" : "hidden"}>
          <h2>${lg.name}</h2>
          ${lg.games && lg.games.length ? `<div class="game-list">${lg.games.map(g => C.liveGameLink(C.liveGame(g, "hockey", hub.builtAt), `hockey-v2-preview.html?game=${encodeURIComponent((g.leagueId || "nhl") + "-" + g.id)}`, "")).join("")}</div>` : fallbackBlock(lg)}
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
        document.getElementById("app").innerHTML = "<p>暫無此項資料（資料載入失敗）</p>";
      });
    }
    function bootHub() {
      load("data/hockey-v2/hub.json").then(data => {
        renderHub(data, document.getElementById("app"));
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>暫無此項資料（資料載入失敗）</p>";
      });
    }

  global.HockeyV2 = { render, renderHub, bootPreview, bootHub };
})(typeof window !== 'undefined' ? window : globalThis);
