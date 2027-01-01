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
    const coachKnown = (coach) => coach && coach.name && coach.name !== "未提供";
    const coachChange = (coach) => {
      if (!coachKnown(coach)) return "未提供";
      return coach.changed ? "開季前換帥" : "本季未換帥";
    };
    function weatherBlock(weather) {
      if (!weather) return "";
      if (weather.indoor) return `<section class="block" id="weather"><h2>開賽天氣</h2><p>室內</p></section>`;
      const cells = [];
      if (weather.tempC !== null && weather.tempC !== undefined) cells.push(["氣溫", `${weather.tempC} 度`]);
      if (weather.rainMm !== null && weather.rainMm !== undefined) cells.push(["降雨", `${weather.rainMm} 毫米`]);
      if (weather.windKmh !== null && weather.windKmh !== undefined) cells.push(["風速", `${weather.windKmh} 公里／小時`]);
      if (!cells.length) return "";
      return `<section class="block" id="weather"><h2>開賽天氣</h2>${C.statGrid(cells, "開賽時")}</section>`;
    }
    function injuryChips(list, status) {
      const rows = (list || []).filter(i => status ? i.status === status : i.status !== "停賽");
      if (!rows.length) return `<span class="chip">來源未提供</span>`;
      return rows.map(i => `<span class="chip ${i.status === "出賽未定" ? "dtd" : "out"}">${i.name}　${i.status}</span>`).join("");
    }
    const rankText = (team) => (team.rank == null || team.points == null) ? "排名未提供" : `第 ${team.rank} 名　${team.points} 分`;
    const listOrMissing = (rows) => (rows && rows.length) ? rows : ["未提供"];
    const n = (v) => (v === null || v === undefined || Number.isNaN(Number(v))) ? "未提供" : String(v);
    const avg = (v, sample) => v === null || v === undefined ? "未提供" : `${n(v)}（${sample}）`;
    const lineText = (line, team, opp) => {
      const v = Number(line);
      if (!Number.isFinite(v) || Math.abs(v) < 1e-9) return "平手";
      const shown = String(Math.abs(v)).replace(/\.0$/, "");
      const giver = v < 0 ? team : opp;
      return giver ? `${giver} -${shown}` : (v < 0 ? `讓 ${shown} 球` : `${opp || "對手"} -${shown}`);
    };
    const totalLineText = (line) => {
      const v = Number(line);
      if (!Number.isFinite(v)) return "未提供";
      return `大小 ${String(v).replace(/\.0$/, "")} 球`;
    };
    const bareName = (name) => String(name).replace(/（主）|（客）|（全季）/g, "");
    const winnerMark = (left, lg, rg, right) => {
      if (lg > rg) return `（${bareName(left)}勝）`;
      if (rg > lg) return `（${bareName(right)}勝）`;
      return "（和局）";
    };
    const scoreLine = (left, lg, rg, right, withWinner = true) => {
      const leftHtml = lg > rg ? `<b>${left}</b>` : left;
      const rightHtml = rg > lg ? `<b>${right}</b>` : right;
      return `${leftHtml} ${lg} 比 ${rg} ${rightHtml}${withWinner ? `<span class="winner">${winnerMark(left, lg, rg, right)}</span>` : ""}`;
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
      return compareHead(data, `${data.match.away.name}（全季）`, `${data.match.home.name}（全季）`);
    }
    function formTitle(range) {
      if (range === "all") return "全季近況";
      if (range === "last5") return "近 5 場近況";
      if (range === "last10") return "近 10 場近況";
      return "主客場近況";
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
      if (state.range === "all") {
        return {
          away: data.forms.away.all, home: data.forms.home.all,
          left: `${data.match.away.name} 全季`, right: `${data.match.home.name} 全季`,
          sampleA: `全季 ${data.forms.away.all.played} 場`, sampleH: `全季 ${data.forms.home.all.played} 場`,
        };
      }
      if (state.range === "last5") {
        return {
          away: data.forms.away.last5, home: data.forms.home.last5,
          left: `${data.match.away.name} 近 5 場`, right: `${data.match.home.name} 近 5 場`,
          sampleA: "近 5 場", sampleH: "近 5 場",
        };
      }
      if (state.range === "last10") {
        return {
          away: data.forms.away.last10, home: data.forms.home.last10,
          left: `${data.match.away.name} 近 10 場`, right: `${data.match.home.name} 近 10 場`,
          sampleA: "近 10 場", sampleH: "近 10 場",
        };
      }
      return {
        away: data.forms.away.away, home: data.forms.home.home,
        left: `${data.match.away.name} 客場`, right: `${data.match.home.name} 主場`,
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
    function scoreChips(entries, team, emptyText) {
      if (!entries.length) return `<p class="note">${emptyText}</p>`;
      return `<div class="chips">${entries.map(([label, count]) => {
        const [gf, ga] = label.split(" 比 ").map(Number);
        return `<span class="chip">${scoreLine(team, gf, ga, "對手")}　${count} 場</span>`;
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
          ["全隊", `${pack.teamGoals} 球`], ["佔全隊", `${pack.top2Share}％`]], "前兩名射手") : '<p class="note">未提供</p>'}
        ${pack.ownGoalNote ? `<p class="note">${pack.ownGoalNote}。</p>` : ""}`;
    }
    function distBlock(dist, name, team) {
      const who = team || name;
      const wins = Object.entries(dist.winMargins).map(([k,v]) => [`贏 ${k} 球`, v]);
      const losses = Object.entries(dist.lossMargins).map(([k,v]) => [`輸 ${k} 球`, v]);
      return `<div class="dist-card">
        <h3>${name}</h3>
        <h4>常見比分</h4>
        ${scoreChips(topEntries(dist.scores, 5), who, "沒有比分樣本")}
        <h4>上半場常見比分</h4>
        ${scoreChips(topEntries(dist.htScores, 3), who, "沒有上半場比分樣本")}
        <h4>贏幾球／輸幾球分布</h4>
        ${chipRow([...wins, ...losses], "沒有勝負樣本")}
        <h4>半全場分布</h4>
        ${chipRow(Object.entries(dist.htft), "沒有半全場樣本")}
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
      return scoreLine(`${m.home}（主）`, m.ftHome, m.ftAway, `${m.away}（客）`);
    }
    function h2hHalf(m) {
      const lead = m.htHome > m.htAway ? `${m.home}領先` : m.htAway > m.htHome ? `${m.away}領先` : "平手";
      return `上半場 ${m.home}（主） ${m.htHome} 比 ${m.htAway} ${m.away}（客）・<span class="winner">${lead}</span>`;
    }

    function seasonSamples(data, away, home) {
      return C.statGrid([[data.match.away.name, `${away.played} 場`],
        [data.match.home.name, `${home.played} 場`]], `${data.match.league}全季樣本`);
    }
    function nextGames(name, rows) {
      return `<div><h4>${name}</h4>${rows?.length ? `<ul>${rows.map(g =>
        `<li>${g.date} ${g.time}　${g.league}　${g.side}場對 ${g.opp}</li>`).join("")}</ul>` : "<p>未提供</p>"}</div>`;
    }
    function injuryDetail(i) {
      return `<article class="stat-person">
        <h4 class="stat-name">${i.name} <small>${i.status}${i.note || ""}</small></h4>
        ${C.statGrid([["出場", i.apps], ["先發", i.starts], ["進球", i.goals]])}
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

    function render(data, state) {
      const game = C.previewGame(data, "football");
      const badges = [rankText(data.match.away), rankText(data.match.home)];
      const app = document.getElementById("app");
      const form = formPack(data, state);
      const a = form.away, h = form.home;
      const seasonA = data.forms.away.all, seasonH = data.forms.home.all;
      const pressed = (key) => state.range === key ? "true" : "false";
      app.innerHTML = `
        ${C.siteNav("football-v2-preview.html")}
        <header class="hero">
          <p class="note"><a href="football-v2-hub.html">回聯賽總覽</a></p>
          <div class="league"><span>${data.match.league}　${data.match.season}　${data.match.round}</span><span>${data.match.home.name}主場</span></div>
          <h1 class="match-heading">${C.matchHeading(applyGameHead(data), game, C.leagueLabel(data.match.leagueId || data.match.league))}</h1>
          ${C.matchBoard(game, badges)}
          <div class="meta">
            <span>${data.match.venue}　${data.match.city}</span>
            <span>本場 90 分鐘含補時</span>
          </div>
        </header>
        ${weatherBlock(data.weather)}

        <section class="block" id="coach">
          <h2>傷停與先發變動摘要</h2>
          ${compareHead(data)}
          <h3>先發名單</h3>
          <p>${data.match.away.name}：${(data.lineups.away.starters || []).join("、") || "來源未提供"}</p>
          <p>${data.match.home.name}：${(data.lineups.home.starters || []).join("、") || "來源未提供"}</p>
          <p class="note">${data.lineups.announced ? "本場先發已公布。" : "本場先發尚未公布，先列上一場名單。"}</p>
          <h3>${data.match.away.name}傷停</h3>
          <div class="chips">${injuryChips(data.injuries.away)}</div>
          <h3>${data.match.home.name}傷停</h3>
          <div class="chips">${injuryChips(data.injuries.home)}</div>
          <h3>${data.match.away.name}停賽</h3>
          <div class="chips">${injuryChips(data.injuries.away, "停賽")}</div>
          <h3>${data.match.home.name}停賽</h3>
          <div class="chips">${injuryChips(data.injuries.home, "停賽")}</div>
          ${metric("目前主帥", data.coaches.away.name, data.coaches.home.name)}
          ${metric("換帥", coachChange(data.coaches.away), coachChange(data.coaches.home))}
          ${metric("上季主帥", data.coaches.away.previous, data.coaches.home.previous)}
        </section>

        <section class="block" id="form">
          <h2>${formTitle(state.range)}</h2>
          <div class="toolbar" id="venue-bar">
            <button type="button" data-range="split" aria-pressed="${pressed("split")}">主客場</button>
            <button type="button" data-range="all" aria-pressed="${pressed("all")}">全季</button>
            <button type="button" data-range="last5" aria-pressed="${pressed("last5")}">近 5 場</button>
            <button type="button" data-range="last10" aria-pressed="${pressed("last10")}">近 10 場</button>
          </div>
          ${compareHead(data, form.left, form.right)}
          ${metric("勝和敗", a.record, h.record)}
          ${metric("平均進球", avg(a.avgFor, form.sampleA), avg(h.avgFor, form.sampleH))}
          ${metric("平均失球", avg(a.avgAgainst, form.sampleA), avg(h.avgAgainst, form.sampleH))}
          ${metric("沒進球場數", `${a.failToScore}／${a.played} 場`, `${h.failToScore}／${h.played} 場`)}
          ${metric("沒失球場數", `${a.cleanSheet}／${a.played} 場`, `${h.cleanSheet}／${h.played} 場`)}
          ${metric("兩隊都有進球", `${a.btts}／${a.played} 場`, `${h.btts}／${h.played} 場`)}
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

        <section class="block" id="h2h">
          <h2>兩隊近三年交手</h2>
          ${C.statGrid([["交手", `${data.h2h.matches.length} 場`], [data.match.away.name, `${data.h2h.awayWins ?? data.h2h.cityWins} 勝`],
            ["和局", data.h2h.draws], [data.match.home.name, `${data.h2h.homeWins ?? data.h2h.newcastleWins} 勝`]])}
          <p class="note">比分都是 90 分鐘含補時。</p>
          <div class="h2h h2h-grid">${data.h2h.matches.map(m => `<article class="game">
            <div class="when">${m.year}　${m.date}　${m.league}</div>
            <div class="score">${h2hScore(m)}</div>
            <div class="when">${h2hHalf(m)}</div>
            ${C.statGrid([["主隊紅牌", m.redHome], ["客隊紅牌", m.redAway]])}${m.extra ? `<div class="when">${m.extra}</div>` : ""}
          </article>`).join("")}</div>
          <button class="more" type="button" data-open="h2h-detail" aria-expanded="false" aria-controls="h2h-detail">看更多明細 ▼</button>
          <div class="detail" id="h2h-detail" hidden>
            ${h2hSample(data.h2h.detail, data.h2h.matches.length)}
            ${h2hCompetitionNote(data.h2h.compNote)}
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
        </section>

        <section class="block" id="schedule">
          <h2>最近比賽與休息天數</h2>
          ${compareHead(data)}
          ${metric("上一場", `${data.rest.away.lastDate}<br>${data.rest.away.lastScoreText.replace(/（([^）]+)勝）/, '<span class="winner">（$1勝）</span>')}`, `${data.rest.home.lastDate}<br>${data.rest.home.lastScoreText.replace(/（([^）]+)勝）/, '<span class="winner">（$1勝）</span>')}`)}
          ${metric("距本場相隔", `${data.rest.away.restDays} 天`, `${data.rest.home.restDays} 天`)}
          ${metric("最近 14 天踢幾場", `${data.rest.away.matchesLast14} 場`, `${data.rest.home.matchesLast14} 場`, data.rest.window)}
          <div class="split">
            <div>${recentTable(data.recent.away, data.match.away.name)}</div>
            <div>${recentTable(data.recent.home, data.match.home.name)}</div>
          </div>
          <h3>接下來賽程</h3>
          <div class="split">
            ${nextGames(data.match.away.name, data.next.away)}
            ${nextGames(data.match.home.name, data.next.home)}
          </div>
          <p class="note">${data.notes.cup}</p>
        </section>

        <section class="block" id="lineup">
          <h2>先發名單與傷停明細</h2>
          <p class="note">本場先發尚未公布。以下是上一場先發。</p>
          <div class="split">
            <div>
              <h3>${data.match.away.name}　${data.lineups.away.date}</h3>
              <p>${listOrMissing(data.lineups.away.starters).join("、")}</p>
            </div>
            <div>
              <h3>${data.match.home.name}　${data.lineups.home.date}</h3>
              <p>${listOrMissing(data.lineups.home.starters).join("、")}</p>
            </div>
          </div>
          <h3>${data.match.away.name}缺席與未定</h3>
          ${(data.injuries.away || []).length ? data.injuries.away.map(injuryDetail).join("") : "<p>未提供</p>"}
          <h3>${data.match.home.name}缺席與未定</h3>
          ${(data.injuries.home || []).length ? data.injuries.home.map(injuryDetail).join("") : "<p>未提供</p>"}
        </section>

        <section class="block" id="shots">
          <h2>全季射門與射正</h2>
          ${pairCard("場均射門與被射門", `${data.match.away.name}（全季）`, `${data.match.home.name}（全季）`, seasonA.shots, seasonA.shotsAgainst, seasonH.shots, seasonH.shotsAgainst, "場均射門", "場均被射門")}
          ${pairCard("場均射正與被射正", `${data.match.away.name}（全季）`, `${data.match.home.name}（全季）`, seasonA.sot, seasonA.sotAgainst, seasonH.sot, seasonH.sotAgainst, "場均射正", "場均被射正")}
          ${seasonSamples(data, seasonA, seasonH)}
        </section>

        <section class="block" id="minutes">
          <h2>全季進球時段</h2>
          ${seasonHead(data)}
          ${data.periods.labels.map((lab, i) => metric(lab, C.statGrid([["進球", data.periods.away.for[i]], ["失球", data.periods.away.against[i]]]), C.statGrid([["進球", data.periods.home.for[i]], ["失球", data.periods.home.against[i]]]))).join("")}
          ${seasonSamples(data, seasonA, seasonH)}
          <p class="note">進球分鐘含十二碼與烏龍球。</p>
        </section>

        <section class="block" id="corners">
          <h2>全季角球統計</h2>
          ${seasonHead(data)}
          ${pairCard("場均角球與被對手拿到的角球", `${data.match.away.name}（全季）`, `${data.match.home.name}（全季）`, seasonA.corners, seasonA.cornersAgainst, seasonH.corners, seasonH.cornersAgainst, "場均角球", "被對手拿到的角球")}
          ${metric("平均總角球", avg(data.corners.away.avgTotal, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgTotal, `全季 ${seasonH.played} 場`))}
          ${metric("上半場平均總角球", avg(data.corners.away.avgHtTotal, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgHtTotal, `全季 ${seasonH.played} 場`))}
          ${metric("下半場平均總角球", avg(data.corners.away.avgShTotal, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgShTotal, `全季 ${seasonH.played} 場`))}
          ${metric("上半場平均角球", avg(data.corners.away.avgHtFor, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgHtFor, `全季 ${seasonH.played} 場`))}
          ${metric("下半場平均角球", avg(data.corners.away.avgShFor, `全季 ${seasonA.played} 場`), avg(data.corners.home.avgShFor, `全季 ${seasonH.played} 場`))}
          <p class="note">樣本都是本季${data.match.league}全季場次。</p>
        </section>

        <section class="block" id="cards">
          <h2>全季黃紅牌與十二碼</h2>
          ${seasonHead(data)}
          ${metric("平均黃牌", avg(seasonA.yellow, `全季 ${seasonA.played} 場`), avg(seasonH.yellow, `全季 ${seasonH.played} 場`))}
          ${metric("對手黃牌", avg(seasonA.yellowAgainst, `全季 ${seasonA.played} 場`), avg(seasonH.yellowAgainst, `全季 ${seasonH.played} 場`))}
          ${metric("紅牌", `${seasonA.red} 張`, `${seasonH.red} 張`)}
          ${metric("被罰紅牌", `${seasonA.redAgainst} 張`, `${seasonH.redAgainst} 張`)}
          ${metric("十二碼罰進", `${seasonA.penFor} 球`, `${seasonH.penFor} 球`)}
          ${metric("被罰進十二碼", `${seasonA.penAgainst} 球`, `${seasonH.penAgainst} 球`)}
          <p class="note">黃牌與紅牌分開列，不合成總牌數。</p>
        </section>

        <section class="block" id="referee">
          <h2>主裁判紀錄</h2>
          <p>${data.referee.status}。</p>
          <p>國際賽事　${data.referee.international || data.referee.detail}</p>
          <p>國內聯賽　${data.referee.domestic || data.referee.detail}</p>
          <p>國內盃賽　${data.referee.cup || data.referee.detail}</p>
          <p class="note">裁判未公布時只標未提供，不拿聯賽平均代替個人紀錄。</p>
        </section>

        <section class="block" id="players">
          <h2>全季主力球員數據</h2>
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
      `;

      document.querySelectorAll("[data-range]").forEach(btn => {
        btn.addEventListener("click", () => {
          state.range = btn.getAttribute("data-range");
          render(data, state);
        });
      });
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
        return `<div class="status-box">今日無賽事</div><p class="note">暫無此項資料（來源未提供）</p>`;
      }
      return `${withIntro === false ? "" : `<div class="status-box">今日無賽事。以下為最近完賽與目前排名。</div>`}
        ${results.length ? `<h3>${league ? `${league}　` : ""}最近完賽</h3><div class="game-list">${results.map(r => `<article class="game-link"><span class="when">${r.taiwanDate}　${r.taiwanTime}</span><strong>${resultLine(r)}</strong></article>`).join("")}</div>` : `<p class="note">${league ? `${league}　` : ""}最近完賽：來源未提供</p>`}
        ${table.length ? `<h3>${league ? `${league}　` : ""}目前排名</h3><div class="chips">${table.map(r => `<span class="chip">${r.rank ? `第 ${r.rank} 名　` : ""}${r.name}${r.points != null ? `　${r.points} 分` : ""}${r.record ? `　${r.record}` : ""}</span>`).join("")}</div>` : `<p class="note">${league ? `${league}　` : ""}目前排名：來源未提供</p>`}`;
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
          ${allGames.length ? `<div class="game-list">${allGames.map(g => C.liveGameLink(C.liveGame(g, "football", hub.builtAt), `football-v2-preview.html?game=${encodeURIComponent(g.fileId || g.id)}`, g.leagueName || g.league || "")).join("")}</div>` : allFallback(leagues)}
        </section>
        ${leagues.map(lg => `<section class="hub-card" data-panel="${lg.leagueId || lg.name}" ${selected === (lg.leagueId || lg.name) || selected === lg.name ? "" : "hidden"}>
          <h2>${lg.name}</h2>
          ${lg.games && lg.games.length ? `<div class="game-list">${lg.games.map(g => C.liveGameLink(C.liveGame(g, "football", hub.builtAt), `football-v2-preview.html?game=${encodeURIComponent(g.fileId || g.id)}`, "")).join("")}</div>` : fallbackBlock(lg)}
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
        document.getElementById("app").innerHTML = "<p>暫無此項資料（資料載入失敗）</p>";
      });
    }
    function bootHub() {
      loadJson("data/football-v2/hub.json").then(data => {
        renderHub(data, document.getElementById("app"));
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>暫無此項資料（資料載入失敗）</p>";
      });
    }
  global.FootballV2 = { render, renderHub, bootPreview, bootHub, resolveData, applyGameHead };
})(typeof window !== 'undefined' ? window : globalThis);
