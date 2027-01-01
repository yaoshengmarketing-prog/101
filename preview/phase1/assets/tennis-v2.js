(function (global) {
  const C = global.V2Common;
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
      const total = row.total === null || row.total === undefined ? "總局未完整" : `總局 ${row.total}`;
      return `${row.player} ${row.score} ${row.opp}<span class="nowrap">（${row.result}）</span><span class="nowrap">｜${total}</span>`;
    }
    function recentTable(rows, name) {
      return `<h3>${name}近期逐場（近十場，不分場地）</h3>
        <div class="scroll recent-table"><table>
          <thead><tr><th>日期</th><th>賽事與場地</th><th>對手</th><th>比分</th><th>結果</th><th class="num">耗時</th></tr></thead>
          <tbody>${rows.map(r => `<tr>
            <td>${r.date}</td>
            <td>${r.tourney}｜${r.surface}｜${r.round}</td>
            <td>${r.opp}${r.oppRank ? `（當時第 ${r.oppRank} 名）` : ""}</td>
            <td class="score">${recentScore(r)}</td>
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
      app.innerHTML = `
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
          ${metric(heading, recordStats(jd.record), recordStats(yd.record), sampleNote(data.jia, key))}
          ${metric("常打的對手排名", ja.oppRankMedian == null ? "" : `第 ${n1(ja.oppRankMedian)} 名`, ya.oppRankMedian == null ? "" : `第 ${n1(ya.oppRankMedian)} 名`)}
          ${metric("自己發球局守住比例 配 破掉對手發球局比例", C.statGrid([["保發", jd.hold], ["破發", jd.break]]), C.statGrid([["保發", yd.hold], ["破發", yd.break]]))}
          ${tourHold(data)}
          ${metric("發球得分比例 配 接發球得分比例", C.statGrid([["發球得分", jd.serveWon], ["接發球得分", jd.returnWon]]), C.statGrid([["發球得分", yd.serveWon], ["接發球得分", yd.returnWon]]), "接發球得分計入對手雙發失誤")}
          ${metric("贏局 配 失局", C.statGrid([["贏局", ja.gamesWon], ["失局", ja.gamesLost]]), C.statGrid([["贏局", ya.gamesWon], ["失局", ya.gamesLost]]))}
          ${metric("平均每場贏局 配 平均每場輸局", C.statGrid([["贏局", n2(jd.avgGamesWon)], ["輸局", n2(jd.avgGamesLost)]]), C.statGrid([["贏局", n2(yd.avgGamesWon)], ["輸局", n2(yd.avgGamesLost)]]))}
          ${metric("平均每場多贏／少贏幾局", signed(ja.avgNet), signed(ya.avgNet))}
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
            <div class="score">${h2hScore(data, m)}</div>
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
          ${C.statGrid([["每盤平均", unit(n1(data.venueSpeed.avgGamesPerSet), " 局")],
            ["搶七率", data.venueSpeed.tiebreakRateDenom ? `${(data.venueSpeed.tiebreakRateNumer / data.venueSpeed.tiebreakRateDenom * 100).toFixed(1)}％` : ""],
            ["搶七盤數／總盤數", `${data.venueSpeed.tiebreakRateNumer}／${data.venueSpeed.tiebreakRateDenom} 盤`]], data.venueSpeed.years)}
          ${compareHead(data)}
          ${metric("贏盤 配 失盤", C.statGrid([["贏盤", ja.setsWon], ["失盤", ja.setsLost]]), C.statGrid([["贏盤", ya.setsWon], ["失盤", ya.setsLost]]))}
          ${metric("每盤平均局數", n1(ja.avgGamesPerSet), n1(ya.avgGamesPerSet))}
          ${metric("第一盤平均總局數", unit(n2(jd.avgFirstSetTotal), " 局"), unit(n2(yd.avgFirstSetTotal), " 局"))}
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
            <p class="note">搶七小分不算進局數，七比六永遠是十三局。本場三盤兩勝，沒有取代決勝盤的決勝局搶十分。</p>
            <button class="more" type="button" data-close="sets-detail">收合 ▲</button>
          </div>
        </section>

        <section class="block" id="serve">
          <h2>發球與接發球（${j.label}）</h2>
          <p class="note">隨範圍更新</p>
          ${compareHead(data)}
          ${metric("第一次發球進界比例", jd.firstServeIn, yd.firstServeIn)}
          ${metric("發球直接得分率", ni(jd.acePer100), ni(yd.acePer100))}
          ${metric("被發球直接得分率", ni(jd.oppAcePer100), ni(yd.oppAcePer100))}
          ${metric("雙發失誤率", ni(jd.dfPer100Second), ni(yd.dfPer100Second))}
          ${metric("守住破發點 配 搶下破發點", C.statGrid([["守住破發點", jd.bpSaved], ["搶下破發點", jd.bpConv]]), C.statGrid([["守住破發點", yd.bpSaved], ["搶下破發點", yd.bpConv]]))}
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
          ${metric("近十二個月本人退賽", `${data.jia.retirements.selfCount} 次`, `${data.yi.retirements.selfCount} 次`)}
          ${metric("近十二個月對手退賽", `${data.jia.retirements.oppCount} 次`, `${data.yi.retirements.oppCount} 次`)}
          <p>${data.jia.name}上一場 ${data.jia.rest.lastDate} ${data.jia.rest.lastTourney}${data.jia.rest.lastRound}，對 ${data.jia.rest.lastOpp}。</p>
          <p>${data.yi.name}上一場 ${data.yi.rest.lastDate} ${data.yi.rest.lastTourney}${data.yi.rest.lastRound}，對 ${data.yi.rest.lastOpp}。</p>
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
          ${C.statGrid([["台灣運彩盤", data.odds?.taiwan]])}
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
