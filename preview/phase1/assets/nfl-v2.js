(function (global) {
  const C = global.V2Common;
  const esc = (v) => String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]));
  const fmt = (v, suffix = "") => (v === null || v === undefined || v === "" ? "" : esc(v) + suffix);
  const signed = (v, suffix = "") => {
    if (v === null || v === undefined || v === "") return "";
    const n = Number(v);
    if (!Number.isFinite(n)) return "";
    return (n > 0 ? "+" : "") + n + suffix;
  };
  const tagClass = (v) => (v === "過" || v === "大" || v === "勝" ? "tag-g" : v === "倒" || v === "小" || v === "敗" ? "tag-r" : "");
  const badge = (v) => (v ? `<span class="${tagClass(v)}">${esc(v)}</span>` : "");

  function centeredScore(r) {
    if (r.awayScore == null || r.homeScore == null) return "";
    const aCls = r.winner === "away" ? "win" : r.winner === "home" ? "lose" : "";
    const hCls = r.winner === "home" ? "win" : r.winner === "away" ? "lose" : "";
    const ot = r.overtime ? " <small>延長</small>" : "";
    return `<span class="score-center"><span class="${aCls}">${esc(r.awayShort)}</span><span class="score-num">${r.awayScore} : ${r.homeScore}</span><span class="${hCls}">${esc(r.homeShort)}</span>${ot}</span>`;
  }

  const STADIUM_ZH = {
    "State Farm Stadium": "亞歷桑那州立農場球場",
    "Mercedes-Benz Stadium": "亞特蘭大賓士球場",
    "M&T Bank Stadium": "巴爾的摩美東銀行球場",
    "Highmark Stadium": "水牛城高標球場",
    "Bank of America Stadium": "卡羅萊納美國銀行球場",
    "Soldier Field": "芝加哥軍人球場",
    "Paycor Stadium": "辛辛那提佩科球場",
    "Huntington Bank Field": "克里夫蘭亨廷頓銀行球場",
    "AT&T Stadium": "達拉斯美電信球場",
    "Empower Field at Mile High": "丹佛一英里高球場",
    "Ford Field": "底特律福特球場",
    "Lambeau Field": "綠灣藍波球場",
    "Reliant Stadium": "休士頓球場",
    "NRG Stadium": "休士頓球場",
    "Lucas Oil Stadium": "印第安納波里斯盧卡斯油田球場",
    "EverBank Stadium": "傑克森維爾永恆銀行球場",
    "GEHA Field at Arrowhead Stadium": "堪薩斯城箭頭球場",
    "SoFi Stadium": "洛杉磯索菲球場",
    "Allegiant Stadium": "拉斯維加斯忠誠航空球場",
    "Hard Rock Stadium": "邁阿密硬石球場",
    "U.S. Bank Stadium": "明尼蘇達美國合眾銀行球場",
    "Gillette Stadium": "新英格蘭吉列球場",
    "Caesars Superdome": "紐奧良凱薩超級巨蛋",
    "MetLife Stadium": "紐約大都會人壽球場",
    "Lincoln Financial Field": "費城林肯金融球場",
    "Acrisure Stadium": "匹茲堡艾克瑞蘇球場",
    "Lumen Field": "西雅圖流明球場",
    "Levi's Stadium": "舊金山李維斯球場",
    "Raymond James Stadium": "坦帕灣雷蒙德詹姆斯球場",
    "Nissan Stadium": "田納西日產球場",
    "Northwest Stadium": "華盛頓西北球場"
  };
  const INJURY_ZH = {
    "knee":"膝蓋","ankle":"腳踝","hamstring":"大腿後側","shoulder":"肩膀","concussion":"腦震盪",
    "back":"背部","lower back":"下背","upper back":"上背","foot":"腳部","groin":"鼠蹊部","calf":"小腿",
    "hip":"髖部","ribs":"肋骨","rib":"肋骨","elbow":"手肘","wrist":"手腕","hand":"手部","finger":"手指",
    "thumb":"拇指","quad":"大腿前側","quadricep":"大腿前側","quadriceps":"大腿前側","achilles":"阿基里斯腱",
    "neck":"頸部","chest":"胸部","pectoral":"胸肌","oblique":"腹斜肌","abdomen":"腹部","ab":"腹部",
    "toe":"腳趾","heel":"腳跟","shin":"脛骨","illness":"生病","rest":"輪休","personal":"個人因素",
    "kidney":"腎臟","stinger":"肩頸神經傷","triceps":"上手臂後側","biceps":"上手臂前側","fibula":"小腿外側骨",
    "tibia":"脛骨","leg":"腿部","arm":"手臂","forearm":"前臂","head":"頭部","eye":"眼睛","nose":"鼻子",
    "jaw":"下巴","face":"臉部","ear":"耳朵","glute":"臀部","glutes":"臀部","adductor":"大腿內側",
    "thigh":"大腿","pelvis":"骨盆","ankle/foot":"腳踝／腳部","shoulder/neck":"肩膀／頸部",
    "knee - acl":"膝蓋前十字韌帶","acl":"膝蓋前十字韌帶","mcl":"膝蓋內側韌帶","pcl":"膝蓋後十字韌帶",
    "ankle - high":"高位腳踝","high ankle":"高位腳踝","shoulder surgery":"肩膀手術",
    "core muscle":"腹部肌肉","hernia":"疝氣","sports hernia":"疝氣","collarbone":"鎖骨","clavicle":"鎖骨",
    "undisclosed":"未公開原因","concussion protocol":"腦震盪觀察","dehydration":"缺水","flu":"流感",
    "appendix":"盲腸","spleen":"脾臟","lung":"肺部","sternum":"胸骨","tailbone":"尾骨","quads":"大腿前側",
    "calves":"小腿","feet":"腳部","achilles tendon":"阿基里斯腱","patellar tendon":"膝蓋肌腱",
    "labrum":"關節盂唇","rotator cuff":"肩部旋轉肌","shoulder/pectoral":"肩膀／胸肌"
  };
  const POS_ZH = {
    "QB":"四分衛","RB":"跑衛","HB":"跑衛","FB":"全衛","WR":"外接手","TE":"近端鋒","C":"中鋒","G":"護鋒",
    "OG":"護鋒","T":"截鋒","OT":"截鋒","OL":"進攻線","DE":"防守端鋒","DT":"防守截鋒","NT":"鼻鋒",
    "DL":"防守線","LB":"線衛","ILB":"內線衛","OLB":"外線衛","MLB":"中線衛","EDGE":"衝傳手",
    "CB":"角衛","S":"安全衛","FS":"游衛","SS":"強衛","DB":"防守後衛","K":"踢球員","PK":"踢球員",
    "P":"棄踢員","LS":"長開球員","KR":"回攻員","PR":"回攻員"
  };
  const PEN_ZH = {
    "Defensive 12 On-field":"防守十二人上場","Offensive 12 On-field":"進攻十二人上場",
    "Illegal Substitution":"非法換人","Illegal Touch Pass":"非法觸碰傳球","Illegal Touch Kick":"非法觸碰踢球",
    "Illegal Forward Pass":"非法向前傳球","Illegal Use of Hands ": "非法用手","Chop Block":"高低夾擊阻擋",
    "Clipping":"背後阻擋","Roughing the Kicker":"粗暴對待踢球員","Roughing the Snapper":"粗暴對待開球員",
    "Running Into the Kicker":"衝撞踢球員","Illegal Kick/Kicking Loose Ball":"非法踢球",
    "Kicker Interference":"干擾踢球員","Ineligible Downfield Kick":"踢球時不合資格球員越位",
    "Illegal Contact With Snapper":"非法接觸開球員","Offensive Offside":"進攻越位",
    "Leverage":"踩踏隊友阻擋","Defensive Too Many Men on Field":"防守人數過多",
    "Offensive Too Many Men on Field":"進攻人數過多","Delay of Kickoff":"延誤開球",
    "Unnecessary Roughness - Unnecessary Roughness":"無必要粗暴","Lowering the Head to Initiate Contact":"低頭衝撞",
    "Illegal Blindside Block":"盲區非法阻擋","Helping the Runner":"拉推帶球員","Offensive Holding":"進攻拉人"
  };
  function injuryZh(v) {
    const t=String(v||"").trim();
    if(!/[A-Za-z]/.test(t)) return t;
    const l=t.toLowerCase().replace(/_/g," ");
    if(l.includes("resting")) return "輪休";
    if(l.includes("personal")) return "個人因素";
    if(l.includes("discipline")) return "紀律處分";
    if(l.includes("not injury")) return "非傷病";
    if(INJURY_ZH[l]) return INJURY_ZH[l];
    if(/[,;/]/.test(l)) {
      const xs=l.split(/[,;/]/).map(x=>injuryZh(x.trim())).filter(Boolean);
      return xs.join("、");
    }
    const hits=[];
    for(const k of Object.keys(INJURY_ZH).sort((a,b)=>b.length-a.length)) {
      if(new RegExp("(^|[^a-z])"+k+"([^a-z]|$)").test(l)) {
        if(!hits.some(h=>h.includes(INJURY_ZH[k])||INJURY_ZH[k].includes(h))) hits.push(INJURY_ZH[k]);
      }
    }
    return hits.join("、");
  }
  function zhPlain(html) {
    return String(html).split(/(<[^>]*>)/g).map(t => {
      if(t.startsWith("<")) return t;
      return t.replace(/AFC/g,"美聯").replace(/NFC/g,"國聯")
        .replace(/°C/g," 度")
        .replace(/ km\/h/g," 公里／小時").replace(/(\d) mm\b/g,"$1 公釐").replace(/ mm\b/g," 公釐")
        .replace(/ cm\b/g," 公分").replace(/#(\d+)/g,"$1")
        .replace(/短週作戰/g,"休息較少").replace(/短週戰績/g,"休息較少戰績");
    }).join("");
  }
  function chineseHtml(html) {
    const navEnd=html.indexOf("</nav>");
    if(navEnd<0) return zhPlain(html);
    const end=navEnd+6;
    return html.slice(0,end)+zhPlain(html.slice(end));
  }

  function renderWeather(data) {
    const v = data.venue || {};
    const w = v.weather || {};
    const cells = [];
    if (v.stadium) cells.push({ l: "球場", v: STADIUM_ZH[v.stadium] || (/[A-Za-z]/.test(v.stadium) ? (data.game.neutralSite ? "中立場" : data.game.home.short + "主場") : v.stadium) });
    if (v.roof) cells.push({ l: "屋頂", v: v.roof });
    if (v.surface) cells.push({ l: "草皮", v: v.surface });
    if (v.elevationM != null) cells.push({ l: "海拔", v: `${v.elevationM} 公尺` });
    if (w.tempC != null) cells.push({ l: "開賽氣溫", v: `${w.tempC}°C` });
    if (w.humidityPct != null) cells.push({ l: "濕度", v: `${w.humidityPct}%` });
    if (w.windKmh != null) cells.push({ l: "風速", v: `${w.windKmh} km/h${w.windDir ? " " + w.windDir : ""}`, s: w.gustKmh != null ? `陣風 ${w.gustKmh} km/h` : "" });
    if (w.precipProbPct != null) {
      const extra = w.snowCm > 0 ? `降雪 ${w.snowCm} cm` : w.precipMm > 0 ? `降雨 ${w.precipMm} mm` : "";
      cells.push({ l: "降雨／降雪機率", v: `${w.precipProbPct}%`, s: extra });
    }
    if (!cells.length) return "";
    return `<section class="block" id="weather"><h2>場地、屋頂與天氣</h2><div class="kpi-grid">${cells.map(c =>
      `<div class="kpi-cell"><div class="kpi-label">${esc(c.l)}</div><div class="kpi-val">${esc(c.v)}</div>${c.s ? `<div class="kpi-sub">${esc(c.s)}</div>` : ""}</div>`
    ).join("")}</div></section>`;
  }

  function renderForm(data) {
    const g = data.game;
    const fA = data.form.away, fH = data.form.home;
    const aN = g.away.short, hN = g.home.short;
    const rows = [
      ["客隊客場／主隊主場戰績", `客場 ${fA.away.record}`, `主場 ${fH.home.record}`],
      ["客場／主場平均得分／失分", `${fmt(fA.away.pfAvg)} / ${fmt(fA.away.paAvg)}`, `${fmt(fH.home.pfAvg)} / ${fmt(fH.home.paAvg)}`],
      ["客場／主場平均多贏分數", signed(fA.away.diffAvg), signed(fH.home.diffAvg)],
      ["客場／主場國際讓分過／倒", fA.away.ats, fH.home.ats],
      ["全季戰績", fA.all.record, fH.all.record],
      ["全季平均得分／失分", `${fmt(fA.all.pfAvg)} / ${fmt(fA.all.paAvg)}`, `${fmt(fH.all.pfAvg)} / ${fmt(fH.all.paAvg)}`],
      ["全季國際讓分過／倒", fA.all.ats, fH.all.ats],
      ["全季國際大小分", fA.all.ou, fH.all.ou],
      ["近 5 場戰績", fA.last5.record, fH.last5.record],
      ["近 5 場平均得分／失分", `${fmt(fA.last5.pfAvg)} / ${fmt(fA.last5.paAvg)}`, `${fmt(fH.last5.pfAvg)} / ${fmt(fH.last5.paAvg)}`],
      ["近 5 場國際讓分／大小", `${fA.last5.ats}｜${fA.last5.ou}`, `${fH.last5.ats}｜${fH.last5.ou}`],
    ];
    const recentTable = (title, list) => `<div class="mini-card"><div class="mini-card-head"><span>${esc(title)}</span></div><div class="table-scroll"><table class="compact-table"><thead><tr><th>日期</th><th>主客</th><th>比分（勝方粗體）</th><th>讓分</th><th>大小</th></tr></thead><tbody>${list.map(r =>
      `<tr><td class="nowrap">${esc(r.date)}</td><td>${esc(r.site)}</td><td>${centeredScore(r)}</td><td>${badge(r.ats)}</td><td>${badge(r.ou)}</td></tr>`
    ).join("")}</tbody></table></div></div>`;

    return `<section class="block" id="form"><h2>全季主客場與近五場<small>客隊優先看客場、主隊優先看主場；盤口統計採國際盤</small></h2>
      <div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">項目</th><th>${esc(aN)}（客）</th><th>${esc(hN)}（主）</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td class="left">${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`
      ).join("")}</tbody></table></div>
      <div class="two-col" style="margin-top:10px">${recentTable(`${aN}（客）近 5 場`, fA.recent)}${recentTable(`${hN}（主）近 5 場`, fH.recent)}</div>
    </section>`;
  }

  function renderCommonOpponents(data) {
    const co = data.commonOpponents || {};
    const g = data.game;
    const aN = g.away.short, hN = g.home.short;
    if (!co.count) {
      return `<section class="block" id="common-opponents"><h2>共同對手對照<small>${esc(co.scope || "")}</small></h2><p class="note-line">本季兩隊尚未交手共同對手。</p></section>`;
    }
    const sumRows = [
      ["對共同對手戰績", co.awaySummary.record, co.homeSummary.record],
      ["平均得分／失分", `${fmt(co.awaySummary.pfAvg)} / ${fmt(co.awaySummary.paAvg)}`, `${fmt(co.homeSummary.pfAvg)} / ${fmt(co.homeSummary.paAvg)}`],
      ["平均多贏分數", signed(co.awaySummary.diffAvg), signed(co.homeSummary.diffAvg)],
      ["國際讓分過／倒", co.awaySummary.ats, co.homeSummary.ats],
      ["國際大小分", co.awaySummary.ou, co.homeSummary.ou],
    ];
    function compactGame(m, team) {
      const c = (label, value, sub) => '<div class="co-cell"><span class="co-label">' + label + '</span><span>' + value + '</span>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</div>';
      return '<div class="co-game"><div class="co-score">' + centeredScore(m) + '</div><div class="co-meta">' +
        c('日期／主客', esc(m.date), m.site ? m.site + '場' : '') +
        c('本場球隊', esc(team), '') +
        c('讓分', badge(m.ats), m.spreadText) +
        c('大小', badge(m.ou), m.totalLine != null ? m.totalLine : '') + '</div></div>';
    }
    const matchRows = (co.opponents || []).map(op => '<div class="co-group"><div class="co-opponent"><b>' + esc(op.opponent) + '</b><small>' + (op.opponentRecord ? '戰績 ' + esc(op.opponentRecord) : '') + '</small></div>' +
      (op.awayGames || []).map(m => compactGame(m, aN + '（客）')).join('') +
      (op.homeGames || []).map(m => compactGame(m, hN + '（主）')).join('') + '</div>').join('');
    return `<section class="block" id="common-opponents"><h2>共同對手對照<small>${esc(co.scope)} 共 ${co.count} 隊</small></h2>
      <div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">彙整項目</th><th>${esc(aN)}（客）</th><th>${esc(hN)}（主）</th></tr></thead><tbody>${sumRows.map(r =>
        `<tr><td class="left">${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`
      ).join("")}</tbody></table></div>
      <h3 class="sub-h">逐場明細（國際盤讓分與大小）</h3>
      <div class="co-list">${matchRows}</div>
    </section>`;
  }

  function renderComparisons(data) {
    const g = data.game;
    const aN = g.away.short, hN = g.home.short;
    const tierTable = (title, siteLabel, list) => `<div class="mini-card"><div class="mini-card-head"><span>${esc(title)}</span><small>依勝率分組：強隊 60% 以上、中段 40–59%、弱隊未滿 40%</small></div><div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">對手強弱</th><th>全季</th><th>${esc(siteLabel)}</th><th>得分／失分</th><th>讓分</th><th>大小</th></tr></thead><tbody>${(list || []).map(t =>
      `<tr class="${t.isOppTier ? "hl-row" : ""}"><td class="left nowrap">${esc(t.tier)}${t.isOppTier ? " ★" : ""}</td><td class="nowrap">${esc(t.all.record)}</td><td class="nowrap">${esc(t.site.record)}</td><td class="nowrap">${fmt(t.all.pfAvg)}/${fmt(t.all.paAvg)}</td><td class="nowrap">${esc(t.all.ats)}</td><td class="nowrap">${esc(t.all.ou)}</td></tr>`
    ).join("")}</tbody></table></div></div>`;

    return `<section class="block" id="comparisons"><h2>對不同強弱球隊與季後賽排名<small>★ 標示本場對手的強弱</small></h2>
      <div class="kpi-grid" style="margin-bottom:10px">
        <div class="kpi-cell"><div class="kpi-label">${esc(aN)}（客）季後賽排名</div><div class="kpi-val">${esc(g.away.conference)} 第 ${esc(g.away.seed)} 種子</div><div class="kpi-sub">${esc(g.away.division)}｜${esc(g.away.playoffNote)}</div></div>
        <div class="kpi-cell"><div class="kpi-label">${esc(hN)}（主）季後賽排名</div><div class="kpi-val">${esc(g.home.conference)} 第 ${esc(g.home.seed)} 種子</div><div class="kpi-sub">${esc(g.home.division)}｜${esc(g.home.playoffNote)}</div></div>
      </div>
      <div class="two-col">${tierTable(`${aN}（客）對不同強弱球隊`, "客場", data.tierSplits.away)}${tierTable(`${hN}（主）對不同強弱球隊`, "主場", data.tierSplits.home)}</div>
    </section>`;
  }

  function renderOffDef(data) {
    const g = data.game;
    const aO = data.offDef.away.off, aD = data.offDef.away.def;
    const hO = data.offDef.home.off, hD = data.offDef.home.def;
    const aN = g.away.short, hN = g.home.short;
    const rows = [
      ["平均每場總碼數（攻／守）", `${fmt(aO.yardsPerGame)} / ${fmt(aD.yardsAllowedPerGame)}`, `${fmt(hO.yardsPerGame)} / ${fmt(hD.yardsAllowedPerGame)}`],
      ["平均每場傳球碼（攻／守）", `${fmt(aO.passYardsPerGame)} / ${fmt(aD.passYardsAllowedPerGame)}`, `${fmt(hO.passYardsPerGame)} / ${fmt(hD.passYardsAllowedPerGame)}`],
      ["每次傳球碼（攻／守）", `${fmt(aO.yardsPerPass)} / ${fmt(aD.yardsPerPassAllowed)}`, `${fmt(hO.yardsPerPass)} / ${fmt(hD.yardsPerPassAllowed)}`],
      ["平均每場跑球碼（攻／守）", `${fmt(aO.rushYardsPerGame)} / ${fmt(aD.rushYardsAllowedPerGame)}`, `${fmt(hO.rushYardsPerGame)} / ${fmt(hD.rushYardsAllowedPerGame)}`],
      ["每次跑球碼（攻／守）", `${fmt(aO.yardsPerRush)} / ${fmt(aD.yardsPerRushAllowed)}`, `${fmt(hO.yardsPerRush)} / ${fmt(hD.yardsPerRushAllowed)}`],
    ];
    return `<section class="block" id="offdef"><h2>本季進攻與防守對照<small>進攻越高越好；防守數值越低越強</small></h2>
      <div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">攻守項目</th><th>${esc(aN)}（客）</th><th>${esc(hN)}（主）</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td class="left">${esc(r[0])}</td><td class="nowrap">${esc(r[1])}</td><td class="nowrap">${esc(r[2])}</td></tr>`
      ).join("")}</tbody></table></div>
    </section>`;
  }

  function renderEfficiency(data) {
    const g = data.game;
    const aO = data.offDef.away.off, aD = data.offDef.away.def, aTm = data.offDef.away.turnoverMargin;
    const hO = data.offDef.home.off, hD = data.offDef.home.def, hTm = data.offDef.home.turnoverMargin;
    const aN = g.away.short, hN = g.home.short;
    const rows = [
      ["每次持球得分（攻／防）", `${fmt(aO.pointsPerDrive)} / ${fmt(aD.pointsPerDriveAllowed)}`, `${fmt(hO.pointsPerDrive)} / ${fmt(hD.pointsPerDriveAllowed)}`],
      ["每次持球取得分數比例（攻／防）", `${fmt(aO.scoreDrivePct, "%")} / ${fmt(aD.scoreDriveAllowedPct, "%")}`, `${fmt(hO.scoreDrivePct, "%")} / ${fmt(hD.scoreDriveAllowedPct, "%")}`],
      ["第三次進攻成功（攻／防）", `${fmt(aO.thirdDownPct, "%")} / ${fmt(aD.thirdDownAllowedPct, "%")}`, `${fmt(hO.thirdDownPct, "%")} / ${fmt(hD.thirdDownAllowedPct, "%")}`],
      ["第四次進攻成功（攻／防）", `${fmt(aO.fourthDownPct, "%")} / ${fmt(aD.fourthDownAllowedPct, "%")}`, `${fmt(hO.fourthDownPct, "%")} / ${fmt(hD.fourthDownAllowedPct, "%")}`],
      ["接近得分區打成達陣（攻／防）", `${fmt(aO.redZoneTdPct, "%")} / ${fmt(aD.redZoneTdAllowedPct, "%")}`, `${fmt(hO.redZoneTdPct, "%")} / ${fmt(hD.redZoneTdAllowedPct, "%")}`],
      ["每場傳球 20 碼以上次數（攻／防）", `${fmt(aO.explosivePassPerGame)} / ${fmt(aD.explosivePassAllowedPerGame)}`, `${fmt(hO.explosivePassPerGame)} / ${fmt(hD.explosivePassAllowedPerGame)}`],
      ["每場跑球 10 碼以上次數（攻／防）", `${fmt(aO.explosiveRushPerGame)} / ${fmt(aD.explosiveRushAllowedPerGame)}`, `${fmt(hO.explosiveRushPerGame)} / ${fmt(hD.explosiveRushAllowedPerGame)}`],
      ["每場擒殺對方／被擒殺", `${fmt(aD.sacksPerGame)} / ${fmt(aO.sacksAllowedPerGame)}`, `${fmt(hD.sacksPerGame)} / ${fmt(hO.sacksAllowedPerGame)}`],
      ["干擾對方傳球／傳球被干擾", `${fmt(aD.pressurePct, "%")} / ${fmt(aO.pressureAllowedPct, "%")}`, `${fmt(hD.pressurePct, "%")} / ${fmt(hO.pressureAllowedPct, "%")}`],
      ["搶到球減丟掉球", `${signed(aTm)}（${aD.takeaways}−${aO.giveaways}）`, `${signed(hTm)}（${hD.takeaways}−${hO.giveaways}）`],
      ["被抄截／掉球次數", `${aO.intThrown} 抄 / ${aO.fumblesLost} 掉`, `${hO.intThrown} 抄 / ${hO.fumblesLost} 掉`],
    ];
    return `<section class="block" id="efficiency"><h2>本季突破機會、接近得分區與失誤<small>接近得分區指距對方得分線 20 碼內</small></h2>
      <div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">項目</th><th>${esc(aN)}（客）</th><th>${esc(hN)}（主）</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td class="left">${esc(r[0])}</td><td class="nowrap">${esc(r[1])}</td><td class="nowrap">${esc(r[2])}</td></tr>`
      ).join("")}</tbody></table></div>
    </section>`;
  }

  function renderPlayers(data) {
    const g = data.game;
    const sideCard = (label, p) => {
      const q = p.qb || {};
      const qbHtml = q.name ? `<div class="kpi-cell" style="margin-bottom:8px"><div class="kpi-label">先發四分衛</div><div class="kpi-val">${esc(q.name)}</div>${q.games ? `<div class="kpi-sub">${q.games} 場｜${q.comp}/${q.att}（${q.compPct}%）｜${q.passYds} 碼｜${q.passTd} 達陣 ${q.passInt} 抄截${q.rushYds ? `｜跑 ${q.rushYds} 碼` : ""}</div>` : ""}</div>` : "";
      const rbRows = (p.rushers || []).map(r => `<tr><td class="left">${esc(r.name)}</td><td>${esc(r.pos)}</td><td>${r.carries} 跑 ${r.rushYds} 碼</td><td>${r.ypc == null ? "" : "每次 " + fmt(r.ypc)}</td><td>${r.rushTd} 次</td></tr>`).join("");
      const wrRows = (p.receivers || []).map(r => `<tr><td class="left">${esc(r.name)}</td><td>${esc(r.pos)}</td><td>${r.rec}/${r.targets} 接</td><td>${r.recYds} 碼</td><td>${r.recTd} 次</td></tr>`).join("");
      return `<div class="mini-card"><div class="mini-card-head"><span>${esc(label)}</span></div>${qbHtml}<div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">主力球員</th><th>位置</th><th>推進</th><th>碼數</th><th>達陣</th></tr></thead><tbody>${rbRows}${wrRows}</tbody></table></div></div>`;
    };
    return `<section class="block" id="players"><h2>先發四分衛與本季核心球員</h2><div class="two-col">${sideCard(`${g.away.short}（客）`, data.players.away)}${sideCard(`${g.home.short}（主）`, data.players.home)}</div></section>`;
  }

  function renderInjuries(data) {
    const g = data.game;
    const renderSide = (label, inj) => {
      const ol = inj.ol || [], ot = inj.other || [];
      const listHtml = (arr) => arr.length ? `<div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">球員</th><th>位置</th><th>部位</th><th>狀態</th></tr></thead><tbody>${arr.map(r =>
        `<tr><td class="left">${esc(r.name)}</td><td>${esc(POS_ZH[r.posZh] || (/[A-Za-z]/.test(r.posZh || "") ? "" : r.posZh))}</td><td>${esc(injuryZh(r.injury))}</td><td><span class="${r.status === "缺陣" ? "tag-r" : ""}">${esc(r.status)}</span></td></tr>`
      ).join("")}</tbody></table></div>` : `<p class="note-line">目前沒有傷兵紀錄</p>`;
      return `<div class="mini-card"><div class="mini-card-head"><span>${esc(label)}</span>${inj.week ? `<small>第 ${inj.week} 週報告</small>` : ""}</div>
        <h3 class="sub-h">進攻線傷停（${ol.length} 人）</h3>${listHtml(ol)}
        <h3 class="sub-h">其他位置傷停（${ot.length} 人）</h3>${listHtml(ot)}
      </div>`;
    };
    return `<section class="block" id="injuries"><h2>傷兵名單與進攻線傷停<small>中鋒／護鋒／截鋒獨立整理</small></h2><div class="two-col">${renderSide(`${g.away.short}（客）`, data.injuries.away)}${renderSide(`${g.home.short}（主）`, data.injuries.home)}</div></section>`;
  }

  function renderRestAndChanges(data) {
    const g = data.game;
    const rA = data.rest.away, rH = data.rest.home;
    const cA = data.changes.away, cH = data.changes.home;
    const sideCard = (label, r, c) => {
      const tags = (r.tags || []).map(t => `<span class="pill ${t.includes("短週") ? "warn" : "good"}">${esc(t)}</span>`).join(" ");
      const items = [
        { l: "距上場休息", v: r.days != null ? `${r.days} 天` : "" },
        { l: "總教練", v: c.coach || "", s: c.coachChanged ? `本季換帥（原 ${c.prevCoach}）` : "" },
      ];
      if (r.shortWeekRecord) items.push({ l: "本季短週戰績", v: r.shortWeekRecord.record, s: `讓分 ${r.shortWeekRecord.ats}` });
      if (r.afterByeRecord) items.push({ l: "本季輪休後戰績", v: r.afterByeRecord.record, s: `讓分 ${r.afterByeRecord.ats}` });
      let qbHtml = "";
      if (c.qbChange) {
        const q = c.qbChange;
        qbHtml = `<div class="table-scroll" style="margin-top:8px"><table class="compact-table"><thead><tr><th class="left">先發四分衛階段</th><th>戰績</th><th>得分／失分</th><th>國際讓分</th></tr></thead><tbody>
          <tr><td class="left">原 ${esc(q.prevQb)}</td><td>${esc(q.before.record)}</td><td>${fmt(q.before.pfAvg)}/${fmt(q.before.paAvg)}</td><td>${esc(q.before.ats)}</td></tr>
          <tr class="hl-row"><td class="left">現 ${esc(q.currentQb)}</td><td>${esc(q.after.record)}</td><td>${fmt(q.after.pfAvg)}/${fmt(q.after.paAvg)}</td><td>${esc(q.after.ats)}</td></tr>
        </tbody></table></div>`;
      }
      return `<div class="mini-card"><div class="mini-card-head"><span>${esc(label)}</span><span>${tags}</span></div><div class="kpi-grid">${items.filter(i => i.v).map(i =>
        `<div class="kpi-cell"><div class="kpi-label">${esc(i.l)}</div><div class="kpi-val">${esc(i.v)}</div>${i.s ? `<div class="kpi-sub">${esc(i.s)}</div>` : ""}</div>`
      ).join("")}</div>${qbHtml}</div>`;
    };
    const diffText = data.rest.diff != null ? (data.rest.diff === 0 ? "兩隊休息天數相同" : data.rest.diff > 0 ? `主隊多休 ${data.rest.diff} 天` : `客隊多休 ${Math.abs(data.rest.diff)} 天`) : "";
    return `<section class="block" id="rest"><h2>休息天數、輪休週與季中變動<small>${esc(g.weekdayLabel)}${diffText ? "｜" + esc(diffText) : ""}</small></h2><div class="two-col">${sideCard(`${g.away.short}（客）`, rA, cA)}${sideCard(`${g.home.short}（主）`, rH, cH)}</div></section>`;
  }

  function renderSpecialAndRef(data) {
    const g = data.game;
    const sA = data.special.away, sH = data.special.home;
    const aN = g.away.short, hN = g.home.short;
    const penStr = (s) => (s.topPenalties || []).map(p => `${PEN_ZH[p.type] || (/[A-Za-z]/.test(p.type || "") ? "其他犯規" : p.type)}（${p.count}次）`).join("、");
    const rows = [
      ["射門命中率（中/試）", sA.fgAtt ? `${sA.fgPct}%（${sA.fgMade}/${sA.fgAtt}）` : "", sH.fgAtt ? `${sH.fgPct}%（${sH.fgMade}/${sH.fgAtt}）` : ""],
      ["加分踢命中率（中/試）", sA.patAtt ? `${sA.patPct}%（${sA.patMade}/${sA.patAtt}）` : "", sH.patAtt ? `${sH.patPct}%（${sH.patMade}/${sH.patAtt}）` : ""],
      ["放棄進攻踢球平均碼數", fmt(sA.puntAvg, " 碼"), fmt(sH.puntAvg, " 碼")],
      ["開球／放棄進攻回攻平均碼數", `${fmt(sA.kickRetAvg)} / ${fmt(sA.puntRetAvg)}`, `${fmt(sH.kickRetAvg)} / ${fmt(sH.puntRetAvg)}`],
      ["場均犯規次數／罰碼", `${fmt(sA.penaltiesPerGame)} 次 / ${fmt(sA.penaltyYardsPerGame)} 碼`, `${fmt(sH.penaltiesPerGame)} 次 / ${fmt(sH.penaltyYardsPerGame)} 碼`],
      ["最常見判罰類型", penStr(sA), penStr(sH)],
    ];
    let refHtml = "";
    if (data.referee && data.referee.name) {
      const rf = data.referee;
      refHtml = `<div class="kpi-grid" style="margin-top:10px">
        <div class="kpi-cell"><div class="kpi-label">本場主裁判</div><div class="kpi-val">${esc(rf.name)}</div><div class="kpi-sub">本季執法 ${rf.games} 場</div></div>
        <div class="kpi-cell"><div class="kpi-label">場均吹判犯規</div><div class="kpi-val">${fmt(rf.penaltiesPerGame, " 次")}</div><div class="kpi-sub">場均 ${fmt(rf.penaltyYardsPerGame, " 罰碼")}</div></div>
        <div class="kpi-cell"><div class="kpi-label">主隊勝率／大分率</div><div class="kpi-val">${fmt(rf.homeWinPct, "%")} / ${fmt(rf.overPct, "%")}</div></div>
      </div>`;
    }
    return `<section class="block" id="special"><h2>本季踢球、回攻、犯規與裁判</h2>
      <div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">項目</th><th>${esc(aN)}（客）</th><th>${esc(hN)}（主）</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td class="left">${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`
      ).join("")}</tbody></table></div>${refHtml}
    </section>`;
  }

  function renderH2H(data) {
    const h = data.h2h || {};
    const g = data.game;
    const aN = g.away.short, hN = g.home.short;
    if (!h.games) {
      return `<section class="block" id="h2h"><h2>歷史交手紀錄<small>${esc(h.scope || "")}</small></h2><p class="note-line">近十季兩隊無交手紀錄。</p></section>`;
    }
    return `<section class="block" id="h2h"><h2>歷史交手紀錄<small>${esc(h.scope)} 共 ${h.games} 場</small></h2>
      <div class="kpi-grid" style="margin-bottom:10px">
        <div class="kpi-cell"><div class="kpi-label">${esc(aN)}（客）勝場</div><div class="kpi-val">${h.awayWins} 勝</div></div>
        <div class="kpi-cell"><div class="kpi-label">${esc(hN)}（主）勝場</div><div class="kpi-val">${h.homeWins} 勝</div></div>
        <div class="kpi-cell"><div class="kpi-label">場均總分</div><div class="kpi-val">${fmt(h.avgTotal)}</div></div>
        <div class="kpi-cell"><div class="kpi-label">國際盤大小分</div><div class="kpi-val">${esc(h.ou)}</div></div>
      </div>
      ${'<div class="co-list">' + (h.rows || []).map(r => '<div class="co-group"><div class="co-game"><div class="co-score">' + centeredScore(r) + '</div>' +
'<div class="co-meta co-meta-h2h">' +
'<div class="co-cell"><span class="co-label">日期</span><span>' + esc(r.date) + '</span><small>' + esc(r.round) + '</small></div>' +
'<div class="co-cell"><span class="co-label">讓分</span><span>' + esc(r.spreadText) + '</span></div>' +
'<div class="co-cell"><span class="co-label">大小</span><span>' + badge(r.ou) + '</span>' + (r.totalLine != null ? '<small>' + esc(r.totalLine) + '</small>' : '') + '</div>' +
'</div>' + ((r.awayQb || r.homeQb) ? '<div class="co-qb">當時四分衛：' + esc(r.awayShort) + ' ' + esc(r.awayQb || '') + '／' + esc(r.homeShort) + ' ' + esc(r.homeQb || '') + '</div>' : '') +
'</div></div>').join('') + '</div>'}
    </section>`;
  }

  function renderOdds(data) {
    const intl = (data.odds || {}).international || {};
    const tw = (data.odds || {}).taiwan;
    const g = data.game;
    const rows = [
      ["國際盤", intl.spreadText || "", fmt(intl.totalLine), intl.awayMl && intl.homeMl ? `客 ${intl.awayMl} / 主 ${intl.homeMl}` : ""],
    ];
    if (tw) {
      rows.push([`台灣運彩${tw.code ? " 編號 " + tw.code : ""}`, tw.spreadText || "", fmt(tw.totalLine), tw.awayMl && tw.homeMl ? `客 ${tw.awayMl} / 主 ${tw.homeMl}` : ""]);
    }
    return `<section class="block" id="odds"><h2>盤口參考<small>讓分統一由讓分方呈現；過盤統計只採國際盤</small></h2>
      <div class="table-scroll"><table class="compact-table"><thead><tr><th class="left">來源</th><th>讓分</th><th>大小分</th><th>獨贏賠率</th></tr></thead><tbody>${rows.map(r =>
        `<tr><td class="left nowrap">${esc(r[0])}</td><td class="nowrap"><b>${esc(r[1])}</b></td><td>${esc(r[2])}</td><td class="nowrap">${esc(r[3])}</td></tr>`
      ).join("")}</tbody></table></div>
      <p class="note-line">國際盤與台灣運彩的計算方式不同；台灣運彩僅供參考，不計入讓分與大小分統計。資料更新：${esc(data.builtAt)}</p>
    </section>`;
  }

  function renderSingle(data, app) {
    const g = data.game;
    const title = `${C.mdDate(g.taiwanDate)} ${g.away.name}對${g.home.name}｜NFL 美式足球運彩分析數據｜運彩101`;
    const lCode = C.numericLotteryCode ? C.numericLotteryCode(g) : (g.lotteryCode || "");
    const desc = `${g.taiwanDate} NFL 美式足球 ${g.away.name}（客）對 ${g.home.name}（主）：共同對手、對不同強弱球隊戰績、攻守數據、四分衛、傷兵與多季交手數據。${lCode ? `台灣運彩編號 ${lCode}。` : ""}`;
    if (C.setHead) C.setHead({ title, description: desc, canonical: C.absUrl(`nfl-v2-preview.html?game=${encodeURIComponent(g.id)}`) }); else document.title = title;

    const scoreMid = g.state === "post" && g.away.score != null && g.home.score != null
      ? `<div class="hero-score">${g.away.score} : ${g.home.score}</div><div class="hero-status">${g.overtime ? "延長賽完賽" : "已完賽"}</div>`
      : `<div class="hero-score">對戰</div><div class="hero-status">${esc(g.taiwanTime)}</div>`;

    const html = `${C.siteNav("nfl-v2.html")}
      <header class="hero" id="first">
        <div class="league-bar">
          <span><a href="nfl-v2.html" style="color:var(--accent);text-decoration:none;font-weight:700">← NFL 美式足球</a>　${esc(g.roundLabel)}</span>
          <span>${esc(g.taiwanDate)} ${esc(g.taiwanTime)} 台北時間${g.lotteryCode ? `　<span class="pill">運彩編號 ${esc(g.lotteryCode)}</span>` : ""}</span>
        </div>
        <h1 class="page-h1">${esc(g.away.name)}（客）對 ${esc(g.home.name)}（主）</h1>
        <div class="match-hero">
          <div class="team-col away">
            <div class="team-role">客隊｜${esc(g.away.conference)} 第 ${esc(g.away.seed)} 名</div>
            <div class="team-name">${esc(g.away.name)}</div>
            <div class="team-sub">${esc(g.away.record)}${data.players.away.qb?.name ? "｜四分衛 " + esc(data.players.away.qb.name) : ""}</div>
          </div>
          <div class="hero-mid">${scoreMid}</div>
          <div class="team-col home">
            <div class="team-role">主隊｜${esc(g.home.conference)} 第 ${esc(g.home.seed)} 名</div>
            <div class="team-name">${esc(g.home.name)}</div>
            <div class="team-sub">${esc(g.home.record)}${data.players.home.qb?.name ? "｜四分衛 " + esc(data.players.home.qb.name) : ""}</div>
          </div>
        </div>
        <nav class="jump-nav" aria-label="快速跳轉">
          <a href="#weather">場地天氣</a><a href="#form">主客近況</a><a href="#common-opponents">共同對手</a>
          <a href="#comparisons">球隊強弱</a><a href="#offdef">攻守對照</a><a href="#efficiency">得分與搶球</a>
          <a href="#players">核心球員</a><a href="#injuries">傷兵名單</a><a href="#rest">休息變動</a>
          <a href="#special">踢球裁判</a><a href="#h2h">歷史交手</a><a href="#odds">盤口參考</a>
        </nav>
      </header>
      ${renderWeather(data)}
      ${renderForm(data)}
      ${renderCommonOpponents(data)}
      ${renderComparisons(data)}
      ${renderOffDef(data)}
      ${renderEfficiency(data)}
      ${renderPlayers(data)}
      ${renderInjuries(data)}
      ${renderRestAndChanges(data)}
      ${renderSpecialAndRef(data)}
      ${renderH2H(data)}
      ${renderOdds(data)}
    `;
    app.innerHTML = chineseHtml(C.dedupeScopeLabels(html));
    if (C.bindTheme) C.bindTheme();
  }

  function renderHub(hub, app) {
    const title = "NFL 美式足球 運彩分析數據｜本週賽程、季後賽卡位、攻守與交手｜運彩101";
    const desc = "NFL 美式足球本週例行賽與季後賽賽程、共同對手、對不同強弱球隊戰績、攻守數據、先發四分衛、傷兵與 美聯／國聯 季後賽卡位整理。";
    if (C.setHead) C.setHead({ title, description: desc, canonical: C.absUrl("nfl-v2.html") }); else { document.title = title; }

    const upcoming = (hub.games || []).filter(g => g.state !== "post");
    const finished = (hub.games || []).filter(g => g.state === "post");

    const card = (g) => {
      const winner = g.awayScore != null && g.homeScore != null ? (g.awayScore > g.homeScore ? "away" : g.homeScore > g.awayScore ? "home" : "tie") : "";
      const bodyLeft = g.state === "post"
        ? `<div>${centeredScore({ awayShort: g.awayShort, homeShort: g.homeShort, awayScore: g.awayScore, homeScore: g.homeScore, winner })}</div>`
        : `<div>
            <div class="gc-team"><span><span class="gc-role">客</span>${esc(g.away)}</span><small>${esc(g.awayRecord)}</small></div>
            <div class="gc-team"><span><span class="gc-role">主</span>${esc(g.home)}</span><small>${esc(g.homeRecord)}</small></div>
          </div>`;
      return `<a class="game-card" href="nfl-v2-preview.html?game=${encodeURIComponent(g.id)}">
        <div class="gc-top"><span>${esc(g.roundLabel)}</span><span>${esc(g.taiwanDate)} ${esc(g.taiwanTime)}</span></div>
        <div class="gc-body">${bodyLeft}
          <div class="gc-odds">
            <span>國際</span><b>${esc(g.spreadText || "")}</b>
            ${g.totalLine != null ? `<span>大小 ${g.totalLine}</span>` : ""}
            ${g.taiwanSpreadText ? `<span>運彩 ${esc(g.taiwanSpreadText)}</span>` : ""}
          </div>
        </div>
      </a>`;
    };

    const standTable = (conf, list) => `<div class="mini-card"><div class="mini-card-head"><span>${esc(conf)} 季後賽卡位</span><small>前 7 名晉級季後賽</small></div><div class="table-scroll"><table class="compact-table"><thead><tr><th>種子</th><th class="left">球隊</th><th>戰績</th><th>主／客</th><th>得分／失分</th><th class="left">卡位狀態</th></tr></thead><tbody>${(list || []).map(r =>
      `<tr class="${r.seed <= 7 ? "hl-row" : ""}"><td>第 ${r.seed} 名</td><td class="left nowrap">${esc(r.short)}</td><td class="nowrap">${esc(r.record)}</td><td class="nowrap">${esc(r.homeRecord)} / ${esc(r.awayRecord)}</td><td class="nowrap">${fmt(r.pfAvg)}/${fmt(r.paAvg)}</td><td class="left">${esc(r.playoffNote)}</td></tr>`
    ).join("")}</tbody></table></div></div>`;

    const html = `${C.siteNav("nfl-v2.html")}
      <header class="hero">
        <div class="league-bar"><span>NFL 美式足球</span><span>資料更新：${esc(hub.builtAt)}</span></div>
        <h1 class="page-h1">NFL 美式足球 運彩分析數據</h1>
        <p class="note-line">優先顯示未開賽賽程（例行賽末段與季後賽皆適用）；點擊任一場查看共同對手、攻守數據、四分衛、傷兵與多季交手。</p>
      </header>
      <section class="block" id="upcoming"><h2>未開賽賽程<small>${upcoming.length} 場</small></h2><div class="game-list">${upcoming.map(card).join("")}</div></section>
      ${finished.length ? `<section class="block" id="finished"><h2>本週已完賽<small>${finished.length} 場</small></h2><div class="game-list">${finished.map(card).join("")}</div></section>` : ""}
      <section class="block" id="standings"><h2>美聯／國聯 戰績排名與季後賽卡位</h2><div class="two-col">${standTable("美聯", (hub.standings || {}).AFC)}${standTable("國聯", (hub.standings || {}).NFC)}</div></section>
    `;
    app.innerHTML = chineseHtml(C.dedupeScopeLabels(html));
    if (C.bindTheme) C.bindTheme();
  }

  async function bootSingle() {
    const app = document.getElementById("app");
    const params = new URLSearchParams(location.search);
    const gid = params.get("game");
    const url = gid ? `data/nfl-v2/games/${encodeURIComponent(gid)}.json` : "data/nfl-v2-preview.json";
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error("fetch failed");
      const data = await resp.json();
      renderSingle(data, app);
    } catch (_) {
      const resp = await fetch("data/nfl-v2-preview.json");
      renderSingle(await resp.json(), app);
    }
  }

  async function bootHub() {
    const app = document.getElementById("app");
    const resp = await fetch("data/nfl-v2/hub.json");
    renderHub(await resp.json(), app);
  }

  global.NflV2 = { renderSingle, renderHub, bootSingle, bootHub };
})(window);
