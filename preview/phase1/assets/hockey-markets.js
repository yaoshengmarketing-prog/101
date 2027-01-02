(() => {
  const teamMarkets = {spread:"讓分", moneyline:"不讓分"};
  const totalMarkets = {total:"大小分", firstPeriodTotal:"第一節大小", awayTotal:"客隊大小", homeTotal:"主隊大小"};
  const escape = value => String(value ?? "").replace(/[&<>"']/g, char =>
    ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"})[char]);
  const taipei = new Intl.DateTimeFormat("zh-TW", {
    timeZone:"Asia/Taipei", month:"2-digit", day:"2-digit", hour:"2-digit", minute:"2-digit", hourCycle:"h23"
  });
  const time = at => `<time datetime="${new Date(at).toISOString()}">${taipei.format(at)}</time>`;

  function render(source, names, label, {lottery = false} = {}) {
    const markets = source.markets ?? {};
    // Older quotes have a single timestamp on the source. Mixed quotes use each market's own timestamp.
    const legacyTime = Object.values(markets).some(market => market?.updatedAt != null)
      ? NaN : Date.parse(source.updatedAt);
    const rows = Object.entries({...teamMarkets, ...totalMarkets}).flatMap(([kind, title]) => {
      const market = markets[kind];
      if (!market) return [];
      const prices = market.prices ?? {};
      const sides = kind in teamMarkets ? ["away", "home", "draw"] : ["over", "under"];
      let line = Number.isFinite(market.line) && kind !== "moneyline" ? market.line + " 球" : "";
      if (line && kind === "spread" && lottery) {
        if (market.line === 0) line = "平手";
        else {
          const giver = market.line > 0 ? 0 : 1;
          line = names[giver] + "（" + (giver === 0 ? "客" : "主") + "） -" + Math.abs(market.line);
        }
      } else if (line && kind === "spread") {
        line = "主 " + (market.line > 0 ? "+" : "") + market.line + " 球";
      }
      if (!line && !sides.some(side => Number.isFinite(prices[side]))) return [];
      return [{kind, title, line, prices, at:market.updatedAt == null ? legacyTime : Date.parse(market.updatedAt)}];
    });
    const [first] = rows;
    const sharedTime = lottery && Number.isFinite(first?.at) && rows.every(row => row.at === first.at);
    const showRowTime = lottery && !sharedTime;
    const code = /^\d{4}$/.test(source.code) ? `<span>運彩編號 <strong>${escape(source.code)}</strong></span>` : "";
    const status = source.availability === "closed" ? "<span>停開</span>" :
      source.availability === "open" && sharedTime ? "<span>擷取時開放</span>" : "";
    const meta = lottery ? [code, status, sharedTime ? `<span>擷取時間 ${time(first.at)}</span>` : ""].join("") : "";

    function table(group, sides, headings, title) {
      if (!group.length) return "";
      return `<table class="hockey-market-table" aria-label="${escape(title)}">
        <thead><tr><th scope="col">玩法${showRowTime ? "<small>擷取時間</small>" : ""}</th><th scope="col">盤口</th>
          ${headings.map(heading => `<th scope="col">${heading}</th>`).join("")}</tr></thead>
        <tbody>${group.map(row => `<tr><th scope="row">${row.title}${showRowTime && Number.isFinite(row.at)
          ? `<small>${time(row.at)}</small>` : ""}</th><td>${escape(row.line || "")}</td>
          ${sides.map(side => `<td>${Number.isFinite(row.prices[side]) ? row.prices[side].toFixed(2) : ""}</td>`).join("")}</tr>`).join("")}</tbody>
      </table>`;
    }

    const teams = rows.filter(row => row.kind in teamMarkets);
    const totals = rows.filter(row => row.kind in totalMarkets);
    const sides = ["away", "home"];
    const headings = names.map((name, i) => `${escape(name)}<span class="hockey-market-role">（${i === 0 ? "客" : "主"}）</span>`);
    if (teams.some(row => Number.isFinite(row.prices.draw))) {
      sides.push("draw");
      headings.push("和局");
    }
    return `${meta ? `<p class="hockey-market-meta">${meta}</p>` : ""}
      ${table(teams, sides, headings, `${label}隊伍賠率`)}
      ${table(totals, ["over", "under"], ["大", "小"], `${label}大小分賠率`)}`;
  }

  globalThis.HockeyMarkets = {render};
})();
