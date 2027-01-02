(function (global) {
  const C = global.V2Common;
  function windDirLabel(deg) {
    if (deg === null || deg === undefined || Number.isNaN(Number(deg))) return "";
    const dirs = ["北", "東北", "東", "東南", "南", "西南", "西", "西北"];
    return dirs[Math.round(((Number(deg) % 360) / 45)) % 8] + "風";
  }
  function weatherBlock(weather) {
    if (!weather) return "";
    const elev = weather.elevationM !== null && weather.elevationM !== undefined ? `${Math.round(weather.elevationM)} 公尺` : null;
    if (weather.indoor) {
      const cells = [["場館", "室內"]];
      if (elev) cells.push(["海拔", elev]);
      return `<section class="block" id="weather"><h2>開賽天氣與海拔</h2>${C.statGrid(cells)}</section>`;
    }
    const cells = [];
    if (weather.tempC !== null && weather.tempC !== undefined) cells.push(["氣溫", `${weather.tempC} 度`]);
    if (weather.humidityPct !== null && weather.humidityPct !== undefined) cells.push(["濕度", `${weather.humidityPct}％`]);
    if (weather.rainMm !== null && weather.rainMm !== undefined) cells.push(["降雨", `${weather.rainMm} 毫米`]);
    if (weather.windKmh !== null && weather.windKmh !== undefined) {
      const dir = windDirLabel(weather.windDirDeg);
      cells.push(["風速", `${weather.windKmh} 公里／小時${dir ? `（${dir}）` : ""}`]);
    }
    if (elev) cells.push(["海拔", elev]);
    if (!cells.length) return "";
    return `<section class="block" id="weather"><h2>開賽天氣與海拔</h2>${C.statGrid(cells, "開賽時")}</section>`;
  }


function currentParams() {
      return new URLSearchParams((global.location && global.location.search) || "");
    }
    function gameParam() {
      return currentParams().get("game");
    }
    function dataUrl() {
      const game = gameParam();
      return game ? `data/tennis-v2/games/${game}.json` : "data/tennis-v2-preview.json";
    }
    const FALLBACK_URL = "data/tennis-v2-preview.json";
    const DEFAULT_RANGE_KEYS = [
      ["w52Outdoor", "近五十二週室外硬地"],
      ["y3Outdoor", "近三年室外硬地"],
      ["w52All", "近五十二週全場地"],
      ["last5", "最近五場"],
      ["last10", "最近十場"],
      ["year", "本季至今"],
      ["career", "生涯"]
    ];
    let RANGE_KEYS = DEFAULT_RANGE_KEYS;

    const n1 = (v) => (v === null || v === undefined || Number.isNaN(v)) ? "" : Number(v).toFixed(1).replace(/\.0$/, "");
    const n2 = (v) => (v === null || v === undefined || Number.isNaN(v)) ? "" : Number(v).toFixed(2).replace(/\.00$/, "");
    const ni = value => C.missingText(value);
    const unit = (value, suffix) => C.hasValue(value) ? value + suffix : "";
    const minutesText = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v))) ? "" : `${v} 分`;
    const signed = (v) => (v === null || v === undefined) ? "" : `${v > 0 ? "+" : ""}${Number(v).toFixed(2).replace(/\.00$/, "")}`;

    function compareHead(data) {
      return `<div class="compare-head">
        <div class="away">${data.compareHeader.jia}</div>
        <div class="mid" aria-hidden="true"></div>
        <div class="home">${data.compareHeader.yi}</div>
      </div>`;
    }
    function keepFrac(text) {
      const value = C.missingText(text);
      if (value.includes('<span class="stat-grid">')) return value;
      return value.replace(/（[^）]*）/g, m => `<span class="nowrap">${m}</span>`);
    }
    function metric(label, left, right, note, className = "") {
      if (!C.hasValue(left) && !C.hasValue(right)) return "";
      return `<div class="metric${className ? " " + className : ""}">
        <div class="val away">${keepFrac(left)}</div>
        <div class="lab">${label}${note ? `<small>${note}</small>` : ""}</div>
        <div class="val home">${keepFrac(right)}</div>
      </div>`;
    }
    function recordStats(text) {
      const match = /^(.*)，共 (\d+) 場$/.exec(text);
      return match ? C.statGrid([["戰績", match[1]], ["場次", `${match[2]} 場`]]) : text;
    }
    function rankText(p) {
      return `第 ${p.rank} 名（生涯最高第 ${p.peak} 名）`;
    }
    function rankStats(p) {
      return C.statGrid([["目前排名", `第 ${p.rank} 名`], ["生涯最高", `第 ${p.peak} 名`]]);
    }
    function rangeOf(player, key) {
      return player.ranges[key] || player.ranges[player.defaultSampleKey];
    }
    function sampleNote(player, key) {
      const pack = rangeOf(player, key);
      const n = pack.agg.matches;
      const bits = [`${player.name} ${pack.label}共 ${n} 場`];
      if (n >= 1 && n <= 4) bits.push("樣本只有一至四場，只寫次數不寫百分比");
      return bits.join("，");
    }
    function tourHold(data) {
      const t = data.tourAverage;
      return C.statGrid([
        ["保發率", t.holdDenom ? `${(t.holdNumer / t.holdDenom * 100).toFixed(1)}％` : null],
        ["破發率", t.breakDenom ? `${(t.breakNumer / t.breakDenom * 100).toFixed(1)}％` : null],
      ], t.label);
    }
    function h2hSummary(data) {
      return [["生涯交手", data.h2h.career], ["近三年", data.h2h.last3y], ["硬地", data.h2h.hard]]
        .map(([label, row]) => metric(label, `${row.jia} 勝`, `${row.yi} 勝`)).join("");
    }
    function workload(pack) {
      return C.statGrid([["場次", `${pack.matches} 場`], ["耗時", `${pack.minutes} 分`]]);
    }
    function h2hScore(data, m) {
      const winner = m.jiaWon ? data.jia.name : data.yi.name;
      const retire = m.retired ? (m.jiaWon ? "，對手退賽" : "，退賽") : "";
      const score = String(m.scoreText || "").replace(/、?0 比 0/g, "").replace(/^、/, "") || (m.retired ? "退賽" : "比分未完整");
      return `${data.jia.name} ${score} ${data.yi.name}<span class="nowrap">（<strong>${winner}</strong>勝${retire}）</span>`;
    }
    function recentScore(row) {
      const left = row.won ? `<b>${row.player}</b>` : row.player;
      const right = !row.won ? `<b>${row.opp}</b>` : row.opp;
      return `<div class="sc-center">${left} ${row.score} ${right}</div>`;
    }
    function recentTable(rows, name) {
      return `<h3>${name}近期逐場（近十場，不分場地）</h3>
        <div class="scroll recent-table"><table>
          <thead><tr><th>日期</th><th>賽事與場地</th><th>對手</th><th>比分</th><th class="num">總局</th><th class="num">淨局</th><th>結果</th><th class="num">耗時</th></tr></thead>
          <tbody>${rows.map(r => `<tr>
            <td>${r.date}</td>
            <td>${r.tourney}｜${r.surface}｜${r.round}</td>
            <td>${r.opp}${r.oppRank ? `（第 ${r.oppRank} 名）` : ""}</td>
            <td class="score">${recentScore(r)}</td>
            <td class="num">${r.total != null ? r.total : ""}</td>
            <td class="num">${r.net != null ? signed(r.net) : ""}</td>
            <td>${r.result}</td>
            <td class="num">${minutesText(r.minutes)}</td>
          </tr>`).join("")}</tbody>
        </table></div>`;
    }
    function moreButtons(id) {
      return `<button class="more" type="button" data-open="${id}" aria-expanded="false" aria-controls="${id}">看更多明細 ▼</button>
        <div class="detail" id="${id}" hidden></div>`;
    }
    function recordHeading(data, key) {
      return (data.rangeHeadings && data.rangeHeadings[key]) || rangeOf(data.jia, key).recordHeading || "戰績";
    }

    function miniCell(label, val) {
      if (val === null || val === undefined || val === "") return "";
      return `<div class="mini-cell"><small>${label}</small><strong>${val}</strong></div>`;
    }
    function bioGrid(player) {
      const b = player.bio || {};
      const eh = player.surfaceSplits && player.surfaceSplits.eventHistory;
      const cells = [];
      if (b.age != null) cells.push(["年齡", `${b.age} 歲`]);
      if (b.heightCm != null) cells.push(["身高", `${b.heightCm} 公分`]);
      if (b.hand) cells.push(["持拍手", b.hand]);
      if (b.rankPoints != null) cells.push(["官方積分", `${b.rankPoints} 分`]);
      if (player.seed != null) cells.push(["種子序", `第 ${player.seed} 種子`]);
      if (eh && eh.lastYearRound) cells.push([`${eh.lastYear} 本站`, eh.lastYearRound]);
      return cells.length ? C.statGrid(cells) : "";
    }
    function h2hDetailBlock(data, m) {
      const parts = [];
      if (m.stats && m.stats.jia && m.stats.yi) {
        const sj = m.stats.jia, sy = m.stats.yi;
        const rows = [
          ["一發進球", sj.firstIn, sy.firstIn],
          ["一發得分", sj.firstWon, sy.firstWon],
          ["二發得分", sj.secondWon, sy.secondWon],
          ["發球直接得分", sj.ace, sy.ace],
          ["雙發失誤", sj.df, sy.df],
          ["挽救破發點", sj.bpSaved, sy.bpSaved],
        ].filter(([, a, b]) => (a !== "" && a != null) || (b !== "" && b != null));
        if (rows.length) {
          parts.push(`<div class="compact-table-wrap"><table class="compact-table"><thead><tr><th>項目</th><th>${data.jia.name}（甲）</th><th>${data.yi.name}（乙）</th></tr></thead><tbody>${rows.map(([k, a, b]) => `<tr><th scope="row">${k}</th><td>${a ?? ""}</td><td>${b ?? ""}</td></tr>`).join("")}</tbody></table></div>`);
        }
      }
      if (m.odds && m.odds.closeJiaPct != null) {
        const cells = [];
        if (m.odds.openJiaPct != null) cells.push(["初盤甲勝率", `${m.odds.openJiaPct}％`]);
        cells.push(["收盤甲勝率", `${m.odds.closeJiaPct}％`]);
        if (m.odds.fairJiaOdds != null) cells.push(["收盤甲賠率", m.odds.fairJiaOdds]);
        if (m.odds.fairYiOdds != null) cells.push(["收盤乙賠率", m.odds.fairYiOdds]);
        parts.push(C.statGrid(cells, "當時國際盤"));
      }
      if (!parts.length) return "";
      return `<details class="h2h-detail"><summary>本場技術數據與當時國際盤</summary>${parts.join("")}</details>`;
    }
    function commonOpponentsSection(data) {
      const co = data.commonOpponents;
      if (!co) return "";
      const title = co.shownCount ? `共同對手對照（${co.windowLabel}，最近 ${co.shownCount} 位）` : `共同對手對照（${co.windowLabel}）`;
      if (!co.opponents || !co.opponents.length) {
        return `<section class="block" id="common-opponents"><h2>${title}</h2><p class="note">${co.windowLabel}暫無共同對手</p></section>`;
      }
      const sumCard = (name, sideLabel, cls, sum) => `<article class="dual-card ${cls}">
        <div class="dual-who">${name}（${sideLabel}）對 ${co.shownCount} 位共同對手</div>
        <div class="mini-grid">
          ${miniCell("場數", `${sum.matches} 場`)}
          ${miniCell("戰績", sum.record)}
          ${miniCell("得局率", sum.gamesWonPct)}
          ${miniCell("平均淨局", signed(sum.avgNet))}
          ${miniCell("保發率", sum.hold)}
          ${miniCell("破發率", sum.break)}
        </div>
      </article>`;
      const renderGame = (g) => {
        const left = g.won ? `<b>${g.playerName}</b>` : g.playerName;
        const right = !g.won ? `<b>${g.oppName}</b>` : g.oppName;
        const winner = g.won ? g.playerName : g.oppName;
        return `<div class="co-game">
          <div class="co-meta">${g.date}　${g.surface}　${g.round}</div>
          <div class="co-score">${left} ${g.score} ${right}</div>
          <div class="co-winner">${winner}勝</div>
          <div class="co-cells">
            ${miniCell("淨局", g.net != null ? signed(g.net) : "")}
            ${miniCell("總局", g.total != null ? `${g.total} 局` : "")}
            ${g.oddsRole ? miniCell("國際盤", g.oddsRole) : ""}
          </div>
        </div>`;
      };
      const oppCards = co.opponents.map(o => `<div class="co-opp">
        <h3>共同對手：${o.oppName}</h3>
        <div class="dual-cards">
          <article class="dual-card away">
            <div class="dual-who">${data.jia.name}（甲）　${o.jiaRecord}</div>
            ${o.jiaGames.map(renderGame).join("")}
          </article>
          <article class="dual-card home">
            <div class="dual-who">${data.yi.name}（乙）　${o.yiRecord}</div>
            ${o.yiGames.map(renderGame).join("")}
          </article>
        </div>
      </div>`).join("");
      return `<section class="block" id="common-opponents">
        <h2>${title}</h2>
        <p class="note">固定比較｜共 ${co.totalCommonOpponents} 位共同對手，列最近 ${co.shownCount} 位。</p>
        <div class="dual-cards">
          ${sumCard(data.jia.name, "甲", "away", co.jiaSummary)}
          ${sumCard(data.yi.name, "乙", "home", co.yiSummary)}
        </div>
        ${oppCards}
      </section>`;
    }
    function comparisonsSection(data, ja, ya) {
      const jt = data.jia.tierSplits, yt = data.yi.tierSplits;
      const js = data.jia.surfaceSplits, ys = data.yi.surfaceSplits;
      const jr = data.jia.sameRest, yr = data.yi.sameRest;
      const tierCard = (name, sideLabel, cls, ts) => {
        if (!ts || !ts.tiers) return "";
        const hit = ts.tiers.find(t => t.isOppTier);
        const top = hit ? `<div class="mini-grid">
          ${miniCell("對同級戰績", hit.record || "0 場")}
          ${miniCell("得局率", hit.gamesWonPct)}
          ${miniCell("保發率", hit.hold)}
          ${miniCell("破發率", hit.break)}
          ${miniCell("平均淨局", signed(hit.avgNet))}
          ${miniCell("平均總局", hit.avgTotal != null ? `${n1(hit.avgTotal)} 局` : "")}
        </div>` : "";
        const tbl = `<div class="compact-table-wrap"><table class="compact-table">
          <thead><tr><th>等級</th><th>戰績</th><th>得局</th><th>保發</th><th>破發</th><th>淨局</th></tr></thead>
          <tbody>${ts.tiers.filter(t => t.matches > 0).map(t => `<tr${t.isOppTier ? ' class="hl-row"' : ""}>
            <th scope="row">${t.label.replace("第 ", "").replace("以後", "+")}</th><td>${t.record}</td><td>${t.gamesWonPct ? t.gamesWonPct.split("（")[0] : ""}</td>
            <td>${t.hold ? t.hold.split("（")[0] : ""}</td><td>${t.break ? t.break.split("（")[0] : ""}</td><td>${signed(t.avgNet)}</td>
          </tr>`).join("")}</tbody>
        </table></div>`;
        return `<article class="dual-card ${cls}">
          <div class="dual-who">${name}（${sideLabel}）${ts.oppTierLabel ? `對${ts.oppTierLabel}` : ""}</div>
          ${top}${tbl}
        </article>`;
      };
      const surfaceTable = (name, sideLabel, cls, sp) => {
        if (!sp) return "";
        const rows = (sp.w52 || []).filter(r => r.matches > 0);
        const carRows = (sp.career || []).filter(r => r.matches > 0);
        return `<article class="dual-card ${cls}">
          <div class="dual-who">${name}（${sideLabel}）</div>
          ${rows.length ? `<div class="compact-table-wrap"><table class="compact-table">
            <caption>近五十二週</caption>
            <thead><tr><th>場地</th><th>戰績</th><th>保發</th><th>破發</th><th>淨局</th></tr></thead>
            <tbody>${rows.map(r => `<tr><th scope="row">${r.label}</th><td>${r.record}</td><td>${r.hold ? r.hold.split("（")[0] : ""}</td><td>${r.break ? r.break.split("（")[0] : ""}</td><td>${signed(r.avgNet)}</td></tr>`).join("")}</tbody>
          </table></div>` : ""}
          ${carRows.length ? `<div class="compact-table-wrap"><table class="compact-table">
            <caption>生涯各場地</caption>
            <thead><tr><th>場地</th><th>戰績</th><th>保發</th><th>破發</th><th>淨局</th></tr></thead>
            <tbody>${carRows.map(r => `<tr><th scope="row">${r.label}</th><td>${r.record}</td><td>${r.hold ? r.hold.split("（")[0] : ""}</td><td>${r.break ? r.break.split("（")[0] : ""}</td><td>${signed(r.avgNet)}</td></tr>`).join("")}</tbody>
          </table></div>` : ""}
          <div class="mini-grid" style="margin-top:6px">
            ${sp.careerGrandSlam && sp.careerGrandSlam.matches ? miniCell("生涯大滿貫", sp.careerGrandSlam.record) : ""}
            ${sp.eventHistory && sp.eventHistory.matches ? miniCell("歷屆本站", sp.eventHistory.record) : ""}
            ${sp.eventHistory && sp.eventHistory.lastYearRound ? miniCell(`${sp.eventHistory.lastYear} 本站`, sp.eventHistory.lastYearRound) : ""}
          </div>
        </article>`;
      };
      const restTable = (name, sideLabel, cls, sr) => {
        if (!sr || !sr.buckets) return "";
        const rows = sr.buckets.filter(b => b.matches > 0);
        if (!rows.length) return "";
        return `<article class="dual-card ${cls}">
          <div class="dual-who">${name}（${sideLabel}）${sr.todayBucketLabel ? `今日：${sr.todayBucketLabel}` : ""}</div>
          <div class="compact-table-wrap"><table class="compact-table">
            <thead><tr><th>休息區間</th><th>戰績</th><th>平均淨局</th><th>平均總局</th></tr></thead>
            <tbody>${rows.map(b => `<tr${b.isToday ? ' class="hl-row"' : ""}><th scope="row">${b.label}</th><td>${b.record}</td><td>${signed(b.avgNet)}</td><td>${b.avgTotal != null ? `${n1(b.avgTotal)} 局` : ""}</td></tr>`).join("")}</tbody>
          </table></div>
        </article>`;
      };
      const handGrid = (pack) => pack && pack.matches ? C.statGrid([["戰績", pack.record], ["淨局", signed(pack.avgNet)]]) : "";
      return `<section class="block" id="comparisons">
        <h2>同等級對手、場地細分與同休息條件對照</h2>
        <p class="note">依每場開打前對手排名分級；標亮列為本場對應條件。</p>
        <h3>同等級對手對照（近五十二週）</h3>
        <div class="dual-cards">
          ${tierCard(data.jia.name, "甲", "away", jt)}
          ${tierCard(data.yi.name, "乙", "home", yt)}
        </div>
        <h3>各場地細分與大滿貫、歷屆本站</h3>
        <div class="dual-cards">
          ${surfaceTable(data.jia.name, "甲", "away", js)}
          ${surfaceTable(data.yi.name, "乙", "home", ys)}
        </div>
        <h3>對右手與左手選手戰績（隨範圍更新）</h3>
        ${compareHead(data)}
        ${metric("對右手選手", handGrid(ja.vsRight), handGrid(ya.vsRight))}
        ${metric("對左手選手", handGrid(ja.vsLeft), handGrid(ya.vsLeft))}
        <h3>同休息條件對照（近五十二週）</h3>
        <div class="dual-cards">
          ${restTable(data.jia.name, "甲", "away", jr)}
          ${restTable(data.yi.name, "乙", "home", yr)}
        </div>
      </section>`;
    }
    function venueSpeedBlock(vs) {
      if (!vs) return "";
      const head = C.statGrid([
        ["每盤平均", unit(n1(vs.avgGamesPerSet), " 局")],
        ["搶七率", vs.tiebreakRateDenom ? `${(vs.tiebreakRateNumer / vs.tiebreakRateDenom * 100).toFixed(1)}％` : ""],
        ["搶七盤數／總盤數", `${vs.tiebreakRateNumer}／${vs.tiebreakRateDenom} 盤`],
      ], vs.years);
      const yrs = (vs.byYear || []);
      const tbl = yrs.length > 1 ? `<div class="compact-table-wrap"><table class="compact-table">
        <thead><tr><th>年份</th><th>場數</th><th>每盤平均</th><th>搶七盤數</th></tr></thead>
        <tbody>${yrs.map(y => `<tr><th scope="row">${y.year}</th><td>${y.matches} 場</td><td>${unit(n1(y.avgGamesPerSet), " 局")}</td><td>${y.tiebreakRateNumer}／${y.tiebreakRateDenom}</td></tr>`).join("")}</tbody>
      </table></div>` : "";
      return head + tbl;
    }
    function lastMatchCard(player, sideLabel, cls) {
      const r = player.rest || {};
      const cells = [];
      if (r.lastDate) cells.push(["日期", r.lastDate]);
      if (r.lastTourney) cells.push(["上一站", `${r.lastTourney}${r.lastRound ? `・${r.lastRound}` : ""}`]);
      if (r.lastOpp) cells.push(["對手", r.lastOpp]);
      if (r.lastSurface) cells.push(["上一站場地", `${r.lastSurface}${r.surfaceChanged ? "（換場地）" : "（同場地）"}`]);
      if (r.lastCity) cells.push(["上一站城市", r.lastCity]);
      if (r.restDays != null) cells.push(["休息天數", `${r.restDays} 天`]);
      if (r.consecutiveDays != null) cells.push(["連續出賽", `${r.consecutiveDays} 天`]);
      if (r.lastMinutes != null) cells.push(["上一場耗時", `${r.lastMinutes} 分`]);
      if (r.longestMinutes != null) cells.push(["近一年最長", `${r.longestMinutes} 分${r.longestOpp ? `（對${r.longestOpp}）` : ""}`]);
      return `<article class="dual-card ${cls}"><div class="dual-who">${player.name}（${sideLabel}）</div><div class="mini-grid">${cells.map(([k, v]) => miniCell(k, v)).join("")}</div></article>`;
    }

    function render(data, state) {
      const key = state.range;
      const j = rangeOf(data.jia, key);
      const y = rangeOf(data.yi, key);
      const jd = j.display, yd = y.display;
      const ja = j.agg, ya = y.agg;
      const game = C.previewGame(data, "tennis");
      const badges = [rankText(data.jia), rankText(data.yi)];
      const app = document.getElementById("app");
      const heading = recordHeading(data, key);

      const seo = C.tennisSeo(data);
      const headingText = seo.heading;
      const fileId = data.match.tourId && data.match.id ? `${data.match.tourId}-${data.match.id}` : (gameParam() || "");
      C.setHead({
        title: seo.title,
        description: seo.description,
        canonical: C.absUrl(fileId ? `tennis-v2-preview.html?game=${encodeURIComponent(fileId)}` : "tennis-v2-preview.html"),
      });
      RANGE_KEYS = data.rangeKeys || DEFAULT_RANGE_KEYS;
      app.innerHTML = C.dedupeScopeLabels(`
        ${C.siteNav("tennis-v2-preview.html")}
        <a class="backlink" href="tennis-v2-hub.html">回聯賽總覽</a>
        ${state.missingGame ? `<p class="banner" id="missing-game">找不到指定場次，目前顯示預設代表場次。<a href="tennis-v2-hub.html">回聯賽總覽</a></p>` : ""}
        <header class="hero">
          <div class="league"><span>${data.match.tour}　${data.match.event}</span><span>${data.match.level}　${data.match.round}</span></div>
          <h1 class="match-heading">${C.matchHeading(headingText, game, C.tennisLeagueLabel(data.match))}</h1>
          ${C.matchBoard(game, badges)}
          <div class="meta">
            <span>${data.match.surface}</span>
            <span>${data.match.format}｜${data.match.decider}</span>
            ${C.locationText(data.match.venue, data.match.city) ? `<span>${C.locationText(data.match.venue, data.match.city)}</span>` : ""}
            <span>甲：${data.jia.entry}｜乙：${data.yi.entry}</span>
          </div>
          <p class="note">${data.cutoffNote}</p>
          <div class="toolbar" id="range-bar" role="tablist" aria-label="數據範圍">
            ${RANGE_KEYS.map(([k, lab]) => `<button type="button" data-range="${k}" aria-pressed="${k === key}">${lab}</button>`).join("")}
          </div>
          ${C.statGrid([[data.jia.name, `${j.label}共 ${j.agg.matches} 場`], [data.yi.name, `${y.label}共 ${y.agg.matches} 場`]], "目前範圍")}
          ${[j, y].some(pack => pack.agg.matches >= 1 && pack.agg.matches <= 4) ? '<p class="note">樣本只有一至四場，只寫次數不寫百分比</p>' : ""}<p class="note">上方範圍切換會更新標示「隨範圍更新」的區塊。標示「固定比較」的區塊不隨近況範圍改變。</p>
        </header>
        ${weatherBlock(data.weather)}

        <section class="block" id="first">
          <h2>第一眼必看</h2>
          <p class="note">隨範圍更新</p>
          ${compareHead(data)}
          ${h2hSummary(data)}
          ${compareHead(data)}
          ${metric("世界排名", rankStats(data.jia), rankStats(data.yi), "", "rank-metric")}
          ${metric("選手基本資料", bioGrid(data.jia), bioGrid(data.yi))}
          ${metric(heading, recordStats(jd.record), recordStats(yd.record), sampleNote(data.jia, key))}
          ${metric("常打的對手排名", ja.oppRankMedian == null ? "" : `第 ${n1(ja.oppRankMedian)} 名`, ya.oppRankMedian == null ? "" : `第 ${n1(ya.oppRankMedian)} 名`)}
          ${metric("自己發球局守住比例 配 破掉對手發球局比例", C.statGrid([["保發", jd.hold], ["破發", jd.break]]), C.statGrid([["保發", yd.hold], ["破發", yd.break]]))}
          ${tourHold(data)}
          ${metric("發球得分比例 配 接發球得分比例", C.statGrid([["發球得分", jd.serveWon], ["接發球得分", jd.returnWon]]), C.statGrid([["發球得分", yd.serveWon], ["接發球得分", yd.returnWon]]), "接發球得分計入對手雙發失誤")}
          ${metric("贏局 配 失局", C.statGrid([["贏局", ja.gamesWon], ["失局", ja.gamesLost]]), C.statGrid([["贏局", ya.gamesWon], ["失局", ya.gamesLost]]))}
          ${metric("平均每場贏局 配 平均每場輸局", C.statGrid([["贏局", n2(jd.avgGamesWon)], ["輸局", n2(jd.avgGamesLost)]]), C.statGrid([["贏局", n2(yd.avgGamesWon)], ["輸局", n2(yd.avgGamesLost)]]))}
          ${metric("平均淨局 配 淨局中位數", C.statGrid([["平均淨局", signed(ja.avgNet)], ["中位數", signed(ja.medianNet)]]), C.statGrid([["平均淨局", signed(ya.avgNet)], ["中位數", signed(ya.medianNet)]]))}
          ${metric("常見總局數", unit(ni(jd.medianTotal), " 局"), unit(ni(yd.medianTotal), " 局"), jd.totalRange ? `甲區間 ${jd.totalRange}` : "")}
          ${metric("總局數分布", totalDistText(rangeRows(data.jia, key), data.jia, key), totalDistText(rangeRows(data.yi, key), data.yi, key), "依實際完賽總局數統計")}
          ${metric("最近七日", workload(data.jia.rest.last7), workload(data.yi.rest.last7))}
          ${metric("最近十四日", workload(data.jia.rest.last14), workload(data.yi.rest.last14))}
          ${metric("上一場耗時", minutesText(data.jia.rest.lastMinutes), minutesText(data.yi.rest.lastMinutes), `${data.jia.name}${data.jia.rest.restNote}；${data.yi.name}${data.yi.rest.restNote}`)}
        </section>

        <section class="block" id="h2h">
          <h2>生涯逐場交手</h2>
          <p class="note">固定比較</p>
          <p class="note">固定${data.jia.name}在左、${data.yi.name}在右。比分以甲的局數在前。搶七小分不計入局數。</p>
          <div class="h2h">${data.h2h.meetings.map(m => `<article class="game">
            <div class="when">${m.year}　${m.date}　${m.tourney}　${m.surface}　${m.round}</div>
            <div class="score sc-center">${h2hScore(data, m)}</div>${h2hDetailBlock(data, m)}
            ${C.statGrid([[`${data.jia.name}贏盤`, m.setsJia], [`${data.yi.name}贏盤`, m.setsYi],
              [`${data.jia.name}贏局`, m.gamesJia], [`${data.yi.name}贏局`, m.gamesYi], ["耗時", minutesText(m.minutes)]])}
          </article>`).join("")}</div>
          ${metric("生涯交手累計贏盤", `${data.h2h.setsJia} 盤`, `${data.h2h.setsYi} 盤`)}
          ${metric("生涯交手累計贏局", `${data.h2h.gamesJia} 局`, `${data.h2h.gamesYi} 局`)}
          <button class="more" type="button" data-open="h2h-detail" aria-expanded="false" aria-controls="h2h-detail">看更多明細 ▼</button>
          <div class="detail" id="h2h-detail" hidden>
            ${compareHead(data)}
            ${metric("交手第一盤", `${data.h2h.firstSetJia} 勝 ${data.h2h.firstSetYi} 敗`, `${data.h2h.firstSetYi} 勝 ${data.h2h.firstSetJia} 敗`)}
            ${metric("交手搶七", `${data.h2h.tbJia} 勝 ${data.h2h.tbYi} 敗`, `${data.h2h.tbYi} 勝 ${data.h2h.tbJia} 敗`)}
            ${metric("交手平均總局", unit(n1(data.h2h.avgTotal), " 局"), unit(n1(data.h2h.avgTotal), " 局"))}
            <button class="more" type="button" data-close="h2h-detail" aria-expanded="true">收合 ▲</button>
          </div>
        </section>

        ${commonOpponentsSection(data)}
        ${comparisonsSection(data, ja, ya)}

        <section class="block" id="form">
          <h2>近期戰績（最近十場，不分場地）</h2>
          <p class="note">固定比較</p>
          ${compareHead(data)}
          ${metric("最近五場合計多贏／少贏幾局", unit(signed(data.jia.last5Net), " 局"), unit(signed(data.yi.last5Net), " 局"))}
          ${metric("最近十場戰績", recordStats(data.jia.ranges.last10.display.record), recordStats(data.yi.ranges.last10.display.record), "不分場地")}
          ${metric("本季至今硬地", recordStats(data.jia.yearHard.record), recordStats(data.yi.yearHard.record), "含室內與室外硬地")}
          ${recentTable(data.jia.recent, data.jia.name)}
          ${recentTable(data.yi.recent, data.yi.name)}
          <button class="more" type="button" data-open="form-detail" aria-expanded="false" aria-controls="form-detail">看更多明細 ▼</button>
          <div class="detail" id="form-detail" hidden>
            ${compareHead(data)}
            ${metric("對前二十名", `${ja.vsTop20.wins} 勝 ${ja.vsTop20.losses} 敗`, `${ya.vsTop20.wins} 勝 ${ya.vsTop20.losses} 敗`, heading)}
            ${metric("對第二十一至五十名", `${ja.vs21to50.wins} 勝 ${ja.vs21to50.losses} 敗`, `${ya.vs21to50.wins} 勝 ${ya.vs21to50.losses} 敗`)}
            ${metric("對第五十一名以後", `${ja.vs51plus.wins} 勝 ${ja.vs51plus.losses} 敗`, `${ya.vs51plus.wins} 勝 ${ya.vs51plus.losses} 敗`)}
            <p class="note">${data.jia.event && data.jia.event.started ? "本屆已有公開場次。" : "本屆尚未開打，兩人都還沒有本屆場次。"}</p>
            <button class="more" type="button" data-close="form-detail">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="sets">
          <h2>盤局結構與搶七紀錄（${j.label}）</h2>
          <p class="note">隨範圍更新</p>
          ${venueSpeedBlock(data.venueSpeed)}
          ${compareHead(data)}
          ${metric("贏盤 配 失盤", C.statGrid([["贏盤", ja.setsWon], ["失盤", ja.setsLost]]), C.statGrid([["贏盤", ya.setsWon], ["失盤", ya.setsLost]]))}
          ${metric("每盤平均局數", n1(ja.avgGamesPerSet), n1(ya.avgGamesPerSet))}
          ${metric("第一盤平均總局 配 淨局、搶七", C.statGrid([["平均總局", unit(n2(jd.avgFirstSetTotal), " 局")], ["平均淨局", jd.avgFirstSetNet], ["第一盤搶七", `${ja.firstTiebreaks} 場`]]), C.statGrid([["平均總局", unit(n2(yd.avgFirstSetTotal), " 局")], ["平均淨局", yd.avgFirstSetNet], ["第一盤搶七", `${ya.firstTiebreaks} 場`]]))}
          ${metric("直落二盤 配 打滿三盤", C.statGrid([["直落二盤", `${ja.straight}／${ja.completedMatches} 場`], ["打滿三盤", `${ja.distance}／${ja.completedMatches} 場`]]), C.statGrid([["直落二盤", `${ya.straight}／${ya.completedMatches} 場`], ["打滿三盤", `${ya.distance}／${ya.completedMatches} 場`]]))}
          ${metric("第一盤戰績", C.statGrid([["勝", ja.firstWins], ["敗", ja.firstLosses]]), C.statGrid([["勝", ya.firstWins], ["敗", ya.firstLosses]]))}
          ${metric("第一盤贏局 配 失局", C.statGrid([["贏局", ja.firstGamesWon], ["失局", ja.firstGamesLost]]), C.statGrid([["贏局", ya.firstGamesWon], ["失局", ya.firstGamesLost]]))}
          ${metric("有搶七的比賽", `${ja.tbMatches}／${ja.completedMatches} 場`, `${ya.tbMatches}／${ya.completedMatches} 場`)}
          ${metric("搶七勝敗", C.statGrid([["勝", ja.tbWon], ["敗", ja.tbLost]]), C.statGrid([["勝", ya.tbWon], ["敗", ya.tbLost]]), (ja.matches <= 4 || ya.matches <= 4) ? "小樣本只寫次數" : "")}
          <h3>完整盤比分分布</h3>
          <div class="split">
            <div>${C.statGrid(Object.entries(ja.scorelines).map(([score, count]) => [score, `${count} 場`]), data.jia.name)}</div>
            <div>${C.statGrid(Object.entries(ya.scorelines).map(([score, count]) => [score, `${count} 場`]), data.yi.name)}</div>
          </div>
          <button class="more" type="button" data-open="sets-detail" aria-expanded="false" aria-controls="sets-detail">看更多明細 ▼</button>
          <div class="detail" id="sets-detail" hidden>
            ${compareHead(data)}
            ${metric("決勝盤戰績", C.statGrid([["勝", ja.decidingWins], ["敗", ja.decidingLosses]]), C.statGrid([["勝", ya.decidingWins], ["敗", ya.decidingLosses]]))}
            ${metric("打兩盤常見總局數", unit(ni(ja.medianTwoSet), " 局"), unit(ni(ya.medianTwoSet), " 局"))}
            ${metric("打三盤常見總局數", unit(ni(ja.medianThreeSet), " 局"), unit(ni(ya.medianThreeSet), " 局"))}
            ${metric("贏球卻輸總局數", `${ja.wonButLostGames} 場`, `${ya.wonButLostGames} 場`)}
            ${metric("先贏第一盤後勝", `${ja.afterFirstWin.win}／${ja.afterFirstWin.n} 場`, `${ya.afterFirstWin.win}／${ya.afterFirstWin.n} 場`)}
            ${metric("先輸第一盤後逆轉", `${ja.afterFirstLoss.win}／${ja.afterFirstLoss.n} 場`, `${ya.afterFirstLoss.win}／${ya.afterFirstLoss.n} 場`)}
            ${metric("先贏／先輸第一盤總局中位數", C.statGrid([["先贏第一盤", unit(ni(ja.afterFirstWinMedian), " 局")], ["先輸第一盤", unit(ni(ja.afterFirstLossMedian), " 局")]]), C.statGrid([["先贏第一盤", unit(ni(ya.afterFirstWinMedian), " 局")], ["先輸第一盤", unit(ni(ya.afterFirstLossMedian), " 局")]]))}
            ${metric("單盤壓制與拉鋸比例", C.statGrid([["單盤失 3 局以下", jd.setLoseLe3Pct], ["打到 6 比 4 以上", jd.setTo64Pct]]), C.statGrid([["單盤失 3 局以下", yd.setLoseLe3Pct], ["打到 6 比 4 以上", yd.setTo64Pct]]))}
            ${metric("搶七小分累計", ja.tbSetsWithPoints ? C.statGrid([["得分", ja.tbPointsWon], ["失分", ja.tbPointsLost]]) : "", ya.tbSetsWithPoints ? C.statGrid([["得分", ya.tbPointsWon], ["失分", ya.tbPointsLost]]) : "")}
            ${(ja.superTbPlayed || ya.superTbPlayed) ? metric("決勝盤搶十", ja.superTbPlayed ? `${ja.superTbWon} 勝 ${ja.superTbPlayed - ja.superTbWon} 敗` : "", ya.superTbPlayed ? `${ya.superTbWon} 勝 ${ya.superTbPlayed - ya.superTbWon} 敗` : "") : ""}
            <p class="note">搶七小分不算進局數，七比六永遠是十三局。本場三盤兩勝，沒有取代決勝盤的決勝局搶十分。</p>
            <button class="more" type="button" data-close="sets-detail">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="serve">
          <h2>發球與接發球（${j.label}）</h2>
          <p class="note">隨範圍更新</p>
          ${compareHead(data)}
          ${metric("第一次發球進界比例", jd.firstServeIn, yd.firstServeIn)}
          ${metric("一發得分 配 接一發得分", C.statGrid([["一發得分", jd.firstServeWon], ["接一發得分", jd.returnFirstWon]]), C.statGrid([["一發得分", yd.firstServeWon], ["接一發得分", yd.returnFirstWon]]))}
          ${metric("二發得分 配 接二發得分", C.statGrid([["二發得分", jd.secondServeWon], ["接二發得分", jd.returnSecondWon]]), C.statGrid([["二發得分", yd.secondServeWon], ["接二發得分", yd.returnSecondWon]]))}
          ${metric("發球直接得分 配 被直接得分（每百球）", C.statGrid([["發球直接得分", ni(jd.acePer100)], ["被直接得分", ni(jd.oppAcePer100)]]), C.statGrid([["發球直接得分", ni(yd.acePer100)], ["被直接得分", ni(yd.oppAcePer100)]]))}
          ${metric("雙發失誤 配 對手雙發失誤（每百次二發）", C.statGrid([["自己雙誤", ni(jd.dfPer100Second)], ["對手雙誤", ni(jd.oppDfPer100Second)]]), C.statGrid([["自己雙誤", ni(yd.dfPer100Second)], ["對手雙誤", ni(yd.oppDfPer100Second)]]))}
          ${metric("守住破發點 配 搶下破發點", C.statGrid([["守住破發點", jd.bpSaved], ["搶下破發點", jd.bpConv]]), C.statGrid([["守住破發點", yd.bpSaved], ["搶下破發點", yd.bpConv]]))}
          ${metric("每發球局面臨破發點 配 每接發局取得", C.statGrid([["面臨破發點", n2(jd.bpFacedPerSvg)], ["取得破發點", n2(jd.bpOppPerReturnSvg)]]), C.statGrid([["面臨破發點", n2(yd.bpFacedPerSvg)], ["取得破發點", n2(yd.bpOppPerReturnSvg)]]))}
          ${metric("全場總得分 配 總失分（總得分率）", jd.totalPtsWon != null ? C.statGrid([["總得分", jd.totalPtsWon], ["總失分", jd.totalPtsLost], ["總得分率", jd.totalPtsWonPct]]) : "", yd.totalPtsWon != null ? C.statGrid([["總得分", yd.totalPtsWon], ["總失分", yd.totalPtsLost], ["總得分率", yd.totalPtsWonPct]]) : "")}
          <h3>交叉對照</h3>
          ${C.statGrid([["甲保發", jd.hold], ["乙破發", yd.break]])}
          ${C.statGrid([["乙保發", yd.hold], ["甲破發", jd.break]])}
          <button class="more" type="button" data-open="serve-detail" aria-expanded="false" aria-controls="serve-detail">看更多明細 ▼</button>
          <div class="detail" id="serve-detail" hidden>
            ${compareHead(data)}
            ${metric("自己發球局守住比例", jd.hold, yd.hold)}
            ${metric("破掉對手發球局比例", jd.break, yd.break)}
            ${metric("接發球得分比例", jd.returnWon, yd.returnWon)}
            <button class="more" type="button" data-close="serve-detail">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="load">
          <h2>體能與賽程休息</h2>
          <p class="note">固定比較</p>
          ${compareHead(data)}
          ${metric("最近七日場數與耗時", workload(data.jia.rest.last7), workload(data.yi.rest.last7))}
          ${metric("最近十四日場數與耗時", workload(data.jia.rest.last14), workload(data.yi.rest.last14))}
          ${metric("最近三場總時間", `${data.jia.rest.last3Minutes} 分`, `${data.yi.rest.last3Minutes} 分`)}
          ${metric("最近三場總局", `${data.jia.rest.last3Games} 局`, `${data.yi.rest.last3Games} 局`)}
          ${metric("近十二個月本人退賽 配 賽前棄權", C.statGrid([["比賽中退賽", `${data.jia.retirements.selfCount} 次`], ["賽前棄權", `${data.jia.retirements.selfWalkoverCount ?? 0} 次`]]), C.statGrid([["比賽中退賽", `${data.yi.retirements.selfCount} 次`], ["賽前棄權", `${data.yi.retirements.selfWalkoverCount ?? 0} 次`]]))}
          ${metric("近十二個月對手退賽 配 賽前棄權", C.statGrid([["對手退賽", `${data.jia.retirements.oppCount} 次`], ["對手棄權", `${data.jia.retirements.oppWalkoverCount ?? 0} 次`]]), C.statGrid([["對手退賽", `${data.yi.retirements.oppCount} 次`], ["對手棄權", `${data.yi.retirements.oppWalkoverCount ?? 0} 次`]]))}
          ${(data.jia.event?.started || data.yi.event?.started) ? metric("本屆已打場數與不同對手", C.statGrid([["場數", `${data.jia.event.matches} 場`], ["不同對手", `${data.jia.event.distinctOpponents ?? 0} 位`]]), C.statGrid([["場數", `${data.yi.event.matches} 場`], ["不同對手", `${data.yi.event.distinctOpponents ?? 0} 位`]])) : ""}
          <h3>上一場與行程對照</h3>
          <div class="dual-cards">
            ${lastMatchCard(data.jia, "甲", "away")}
            ${lastMatchCard(data.yi, "乙", "home")}
          </div>
          <button class="more" type="button" data-open="load-detail" aria-expanded="false" aria-controls="load-detail">看更多明細 ▼</button>
          <div class="detail" id="load-detail" hidden>
            <h3>退賽明細</h3>
            <p>${data.jia.name}本人退賽：${data.jia.retirements.self.map(x => `${x.date} ${x.tourney} ${x.player} ${x.score} ${x.opp}<span class="nowrap">（${x.result}）</span>`).join("；") || "近十二個月沒有本人退賽"}</p>
            <p>${data.yi.name}本人退賽：${data.yi.retirements.self.map(x => `${x.date} ${x.tourney} ${x.player} ${x.score} ${x.opp}<span class="nowrap">（${x.result}）</span>`).join("；") || "近十二個月沒有本人退賽"}</p>
            <p>${data.jia.name}對手退賽：${data.jia.retirements.opp.map(x => `${x.date} ${x.tourney} ${x.player} ${x.score} ${x.opp}<span class="nowrap">（${x.result}）</span>`).join("；") || "近十二個月沒有對手退賽"}</p>
            <p>${data.yi.name}對手退賽：${data.yi.retirements.opp.map(x => `${x.date} ${x.tourney} ${x.player} ${x.score} ${x.opp}<span class="nowrap">（${x.result}）</span>`).join("；") || "近十二個月沒有對手退賽"}</p>
            <p class="note">${data.notes.retireRule}</p>
            <button class="more" type="button" data-close="load-detail">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="odds">
          <h2>國際盤參考</h2>
          <p class="note">固定比較</p>
          ${C.hasValue(data.odds?.source) && !/尚未|未公布/.test(data.odds.source) ? C.statGrid([
            ["甲獨贏", data.odds.jia], ["乙獨贏", data.odds.yi], ["甲讓局", data.odds.spreadJia],
            ["大小局", data.odds.total],
          ], "國際盤") : ""}
          ${C.lotteryOdds(data.odds?.taiwan)} ${data.odds?.taiwan && data.odds?.taiwanNames ? C.statGrid(["jia","yi"].filter(side=>data.odds.taiwanNames[side]).map(side=>[data[side].name+(side==="jia"?"（甲）":"（乙）"),data.odds.taiwanNames[side]]),"台灣運彩投注單名稱") : ""}
          ${(data.jia.oddsSplits?.matchedMatches || data.yi.oddsSplits?.matchedMatches) ? `<h3>近五十二週國際盤熱門與冷門戰績</h3>
          ${compareHead(data)}
          ${metric("身為熱門", data.jia.oddsSplits?.asFavorite?.record ? C.statGrid([["戰績", data.jia.oddsSplits.asFavorite.record], ["樣本", `${data.jia.oddsSplits.asFavorite.matches} 場`]]) : "", data.yi.oddsSplits?.asFavorite?.record ? C.statGrid([["戰績", data.yi.oddsSplits.asFavorite.record], ["樣本", `${data.yi.oddsSplits.asFavorite.matches} 場`]]) : "")}
          ${metric("身為冷門", data.jia.oddsSplits?.asUnderdog?.record ? C.statGrid([["戰績", data.jia.oddsSplits.asUnderdog.record], ["樣本", `${data.jia.oddsSplits.asUnderdog.matches} 場`]]) : "", data.yi.oddsSplits?.asUnderdog?.record ? C.statGrid([["戰績", data.yi.oddsSplits.asUnderdog.record], ["樣本", `${data.yi.oddsSplits.asUnderdog.matches} 場`]]) : "")}` : ""}
          <p class="note">運彩盤不參與任何計算。</p>
          <p class="note">${C.ODDS_NOTE}</p>
        </section>

        <footer class="page">
          <p>${data.notes.noPrediction}</p>
          <p>${data.notes.serveRule}</p>
          <p>${data.notes.retireRule}</p>
          <p>${data.notes.scopeRule}</p>
          <p>資料範圍：${data.match.tour}主戰表｜本頁提供比分、交手、近況與發球明細。來源包括公開對戰檔、官方賽程與排名、公開百科與公開新聞，關鍵數字已交叉核對。</p>
        </footer>
      `);

      document.querySelectorAll("[data-range]").forEach(btn => {
        btn.addEventListener("click", () => {
          state.range = btn.getAttribute("data-range");
          render(data, state);
        });
      });

      C.bindMatchDetails(app);
      C.watchMatch(app, game, badges);
    }

    function rangeRows(player, key) {
      const recent = player.recent || [];
      if (key === "last5") return recent.slice(0, 5);
      if (key === "last10") return recent.slice(0, 10);
      return recent;
    }
    function totalDistText(rows, player, key) {
      const dist = (((player || {}).ranges || {})[key] || {}).agg || {};
      if (dist.totalDist && Object.keys(dist.totalDist).length) {
        return C.statGrid(Object.entries(dist.totalDist).sort((a, b) => Number(a[0]) - Number(b[0])).map(([total, n]) => [`${total} 局`, `${n} 場`]));
      }
      const counts = {};
      for (const row of rows || []) {
        if (row.total === null || row.total === undefined || row.total === "") continue;
        counts[row.total] = (counts[row.total] || 0) + 1;
      }
      const parts = Object.entries(counts).sort((a, b) => Number(a[0]) - Number(b[0])).map(([total, n]) => [`${total} 局`, `${n} 場`]);
      return parts.length ? C.statGrid(parts) : "";
    }
    function load(url) {
      return fetch(url, { cache: "no-store" }).then(r => {
        if (!r.ok) throw new Error("load");
        return r.json();
      });
    }
    function gameLink(g) {
      return C.liveGameLink(C.liveGame(g, "tennis"), `tennis-v2-preview.html?game=${encodeURIComponent(g.game)}`,
        [g.event, g.tour].filter(Boolean).join("　"));
    }
    function renderHub(hub, root) {
      const tours = hub.tours || [];
      const selected = currentParams().get("tour") || "all";
      const upcoming = hub.upcoming || [];
      const windowGames = C.sortUpcomingFirst(tours.flatMap(t => t.games || []));
      const listed = windowGames.length ? windowGames : C.sortUpcomingFirst(upcoming);
      const tourGames = (tour) => (tour.games && tour.games.length) ? tour.games : upcoming.filter(g => g.tourId === tour.id);
      root.innerHTML = `
        ${C.siteNav("tennis-v2-hub.html")}
        <header class="hero">
          <div class="league"><span>網球運彩分析數據</span><span>台灣時間</span></div>
          <h1>${C.pageSeo("tennis-v2-hub.html").h1}</h1>
          <p class="note">每個巡迴賽都用同一套賽前數據。沒有公開賽程會直接標明，不補假數字。</p>
          <p class="note"><a href="tennis-live-scores.html">網球即時比分</a></p>
          ${hub.status === "今日無賽事" || hub.status === "今日暫無開賽" ? `<div class="status-box">今日無賽事。以下列出即將開打場次與目前排名。</div>` : ""}
          <div class="tabs" role="tablist" aria-label="巡迴賽切換">
            <a role="tab" href="tennis-v2-hub.html" aria-selected="${selected === "all" ? "true" : "false"}">全部</a>
            ${tours.map(tour => `<a role="tab" href="tennis-v2-hub.html?tour=${encodeURIComponent(tour.id)}" aria-selected="${selected === tour.id ? "true" : "false"}">${tour.name}</a>`).join("")}
          </div>
        </header>
        <section class="hub-card" data-panel="all" ${selected === "all" ? "" : "hidden"}>
          <h2>全部</h2>
          ${listed.length ? C.renderHubGameGroups(listed, gameLink) : `<div class="status-box">今日無賽事</div>`}
          ${tours.map(tour => (tour.rankings || []).length ? `<h3>${tour.name}　目前排名</h3><div class="chips">${tour.rankings.map(r => `<span class="chip">第 ${r.rank} 名　${r.name}</span>`).join("")}</div>` : "").join("")}
        </section>
        ${tours.map(tour => `<section class="hub-card" data-panel="${tour.id}" ${selected === tour.id ? "" : "hidden"}>
          <h2>${tour.name}</h2>
          ${tourGames(tour).length ? C.renderHubGameGroups(tourGames(tour), gameLink) : `<div class="status-box">今日無賽事${tour.reason ? `。${tour.reason}` : ""}</div>`}
          ${tour.games && tour.games.length ? "" : ((tour.rankings || []).length ? `<h3>目前排名</h3><div class="chips">${tour.rankings.map(r => `<span class="chip">第 ${r.rank} 名　${r.name}</span>`).join("")}</div>` : "")}
        </section>`).join("")}
      `;
      C.bindHubTabs(root);
      C.watchHub(root, hub, "tennis");
      C.setHead({
        title: C.pageSeo("tennis-v2-hub.html").title,
        description: C.pageSeo("tennis-v2-hub.html").description,
        canonical: C.absUrl("tennis-v2-hub.html"),
      });
    }
    function featuredFileId(data) {
      return data && data.match ? `${data.match.tourId}-${data.match.id}` : "";
    }
    function bootPreview() {
      const game = gameParam();
      load(FALLBACK_URL).then(featured => {
        if (!game || game === featuredFileId(featured)) {
          render(featured, { range: featured.jia.defaultSampleKey, missingGame: false });
          return null;
        }
        return load(`data/tennis-v2/games/${game}.json`).then(data => {
          render(data, { range: data.jia.defaultSampleKey, missingGame: false });
        }).catch(() => {
          render(featured, { range: featured.jia.defaultSampleKey, missingGame: true });
        });
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
      });
    }
    function bootHub() {
      load("data/tennis-v2/hub.json").then(data => {
        renderHub(data, document.getElementById("app"));
      }).catch(() => {
        document.getElementById("app").innerHTML = "<p>資料載入失敗</p>";
      });
    }

  global.TennisV2 = { render, renderHub, bootPreview, bootHub };
})(typeof window !== 'undefined' ? window : globalThis);
