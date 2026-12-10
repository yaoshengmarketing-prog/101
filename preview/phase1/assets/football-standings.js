(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Phase1FootballStandings = api;
})(globalThis, function () {
  'use strict';

  const minTeamGames = 5;
  const minMarketGames = 5;
  const formLength = 5;
  const sizes = {
    'eng.1':[20,38], 'esp.1':[20,38], 'ita.1':[20,38], 'ger.1':[18,34], 'fra.1':[18,34],
    'jpn.1':[20,38], 'aus.1':[12,26], 'uefa.champions':[36], 'uefa.europa':[36],
  };
  const scopes = {all:'總榜',home:'主場',away:'客場'};
  const modes = {ranking:'排名',market:'盤路'};
  const fields = [['played','已賽','賽'],['wins','勝'],['draws','和'],['losses','負'],['points','積分','分'],
    ['goalsFor','進球','得'],['goalsAgainst','失球','失'],['difference','淨勝球','淨']];
  const marketFields = [['over','大於 2.5 球'],['both','兩隊都進球'],['clean','零封'],['blank','未進球'],
    ['halfGoals','半場有進球'],['goalsFor','平均得球'],['goalsAgainst','平均失球'],['odd','總進球單雙']];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const date = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit'});
  const integer = value => Number.isInteger(value) && value >= 0;
  const validPair = values => values?.length === 2 && Array.isArray(values) && values.every(integer);
  const mean = (count,total) => total ? (count / total).toFixed(2) : '—';
  const percentage = (count,total) => total ? (100 * count / total).toFixed(1) + '%' : '—';
  const totalOf = (rows,key) => rows.reduce((sum,row) => sum + row[key],0);
  const eu = id => id === 'uefa.champions' || id === 'uefa.europa';
  const leagueName = league => ({'jpn.1':'日本甲級聯賽','aus.1':'澳洲甲級聯賽'}[league.id] ?? league.name);
  const monthDay = time => date.format(time).split('/').reverse().join('/');

  const promotion = ['champions',1,4,'歐冠區'];
  const europa = ['europa',5,5,'歐霸區'];
  const conference = ['conference',6,6,'歐協區'];
  const relegation = (first,last) => ['out',first,last,'降級區'];
  const relegationPlayoff = ['playoff',16,16,'升降級附加賽'];
  const europeZones = [
    ['direct',1,8,'直接晉級十六強'], ['playoff',9,24,'附加賽'], ['out',25,36,'淘汰區'],
  ];
  // 國內聯賽的歐戰區標示基本名額。盃賽、衛冕隊及年度額外名額會改變實際資格。
  const seasonZones = {
    'eng.1':[promotion,europa,conference,relegation(18,20)],
    'esp.1':[promotion,europa,conference,relegation(18,20)],
    'ita.1':[promotion,europa,conference,relegation(18,20)],
    'ger.1':[promotion,europa,conference,relegationPlayoff,relegation(17,18)],
    'fra.1':[['champions',1,3,'歐冠區'],['qualifying',4,4,'歐冠資格賽'],europa,conference,relegationPlayoff,relegation(17,18)],
    'jpn.1':[relegation(18,20)],
    'aus.1':[['direct',1,2,'直接進入準決賽'],['playoff',3,6,'季後淘汰賽']],
    'uefa.champions':europeZones,
    'uefa.europa':europeZones,
  };
  function zonesFor(id, season, teams, scope) {
    return scope === 'all' && season === 2026 && teams === sizes[id]?.[0] ? seasonZones[id] : [];
  }

  function matchRows(archive, id, teams, cutoff, historical) {
    const byId = new Set(teams.map(row => String(row.team.id)));
    const limit = Date.parse(cutoff);
    return Object.entries(archive ?? {}).flatMap(([key,row]) => {
      if (!key.startsWith(id + '/') || !validPair(row?.score) || row.teams?.length !== 2 ||
          row.teams[0] === row.teams[1] || !row.teams.every(team => byId.has(String(team))) ||
          (eu(id) ? row.stage !== 'league-phase' : row.stage && row.stage !== 'regular-season')) return [];
      const at = Date.parse(row.start);
      const end = Date.parse(row.endedAt);
      if (historical && (!Number.isFinite(at) || !Number.isFinite(limit))) return [];
      if (at >= limit || end > limit || historical && !Number.isFinite(end) && at + 90 * 60000 > limit) return [];
      const half = validPair(row.half) && row.half.every((goals,i) => goals <= row.score[i]) ? row.half : null;
      return [{...row,half,key,at}];
    });
  }

  function teamBlank(team) {
    return {team,played:0,wins:0,draws:0,losses:0,goalsFor:0,goalsAgainst:0,difference:0,points:0,
      market:{over:0,both:0,clean:0,blank:0,halfPlayed:0,halfGoals:0,odd:0},
      form:[],undated:0};
  }
  function resultFor(row, scored, allowed, match) {
    const result = scored > allowed ? 'wins' : scored === allowed ? 'draws' : 'losses';
    row.played++;
    row[result]++;
    row.goalsFor += scored;
    row.goalsAgainst += allowed;
    row.difference += scored - allowed;
    row.points += result === 'wins' ? 3 : result === 'draws' ? 1 : 0;
    const market = row.market;
    market.over += Number(scored + allowed > 2);
    market.both += Number(scored > 0 && allowed > 0);
    market.clean += Number(allowed === 0);
    market.blank += Number(scored === 0);
    market.odd += (scored + allowed) % 2;
    if (match.half) {
      market.halfPlayed++;
      market.halfGoals += Number(match.half[0] + match.half[1] > 0);
    }
    if (Number.isFinite(match.at)) row.form.push({result,at:match.at,key:match.key,scored,allowed});
    else row.undated++;
  }

  function extrema(rows) {
    const eligible = rows.filter(row => row.played >= minTeamGames &&
      integer(row.goalsFor) && integer(row.goalsAgainst));
    const pick = (field, order) => {
      const compare = (a,b) => order * (a[field] * b.played - b[field] * a.played);
      const leader = eligible.reduce((best,row) => !best || compare(row,best) < 0 ? row : best,null);
      return leader && {value:mean(leader[field],leader.played),teams:eligible.filter(row => compare(row,leader) === 0).map(row => row.team)};
    };
    return {eligible:eligible.length, values:[pick('goalsFor',-1),pick('goalsFor',1),pick('goalsAgainst',1),pick('goalsAgainst',-1)]};
  }

  function splitRank(rows) {
    const compare = (a,b) => b.points - a.points || b.difference - a.difference || b.goalsFor - a.goalsFor;
    const sorted = rows.toSorted((a,b) => Number(b.played > 0) - Number(a.played > 0) || compare(a,b));
    return sorted.map((row,index) => {
      if (!row.played) return {...row,rank:null};
      const first = sorted.findIndex(other => other.played && compare(other,row) === 0);
      return {...row,rank:first + 1,tied:first !== index || !!sorted[index + 1]?.played && compare(row,sorted[index + 1]) === 0};
    });
  }

  function summarize(id, standings, archive, cutoff, historical = false, schedule) {
    const overall = (standings ?? []).toSorted((a,b) => (a.rank ?? Infinity) - (b.rank ?? Infinity));
    const games = matchRows(archive,id,overall,cutoff,historical);
    const index = new Map(overall.map(({team}) => [String(team.id),[teamBlank(team),teamBlank(team),teamBlank(team)]]));
    const goals = {home:0,away:0};
    const outcomes = {home:0,draw:0,away:0};
    const extras = {over:0,both:0,odd:0,oneGoal:0,homeClean:0,awayClean:0};
    const goalBands = [0,0,0,0];
    const halves = {count:0,distribution:[0,0,0,0]};
    for (const match of games) {
      const [home,away] = match.score, sum = home + away;
      const [host,visitor] = match.teams.map(team => index.get(String(team)));
      resultFor(host[0],home,away,match);
      resultFor(host[1],home,away,match);
      resultFor(visitor[0],away,home,match);
      resultFor(visitor[2],away,home,match);
      goals.home += home;
      goals.away += away;
      outcomes[home > away ? 'home' : home === away ? 'draw' : 'away']++;
      extras.over += Number(sum > 2);
      goalBands[sum <= 1 ? 0 : sum <= 3 ? 1 : sum <= 6 ? 2 : 3]++;
      extras.both += Number(home > 0 && away > 0);
      extras.odd += sum % 2;
      extras.oneGoal += Number(Math.abs(home - away) === 1);
      extras.homeClean += Number(away === 0);
      extras.awayClean += Number(home === 0);
      if (match.half) {
        halves.count++;
        halves.distribution[Math.min(3,match.half[0] + match.half[1])]++;
      }
    }
    const [teams,rounds] = sizes[id] ?? [];
    const reliableTable = overall.length === teams && overall.every(row => integer(row.played)) &&
      totalOf(overall,'played') % 2 === 0;
    const played = reliableTable ? totalOf(overall,'played') / 2 : null;
    let remaining = null;
    if (played !== null) {
      if (eu(id)) {
        const verified = schedule?.length === teams && schedule.every(row =>
          integer(row.remaining) && row.opponents?.length === row.remaining);
        if (verified) {
          const pending = totalOf(schedule,'remaining');
          if (pending % 2 === 0) remaining = pending / 2;
        }
      } else {
        const seasonGames = teams * rounds / 2;
        if (played <= seasonGames) remaining = seasonGames - played;
      }
    }
    let complete = reliableTable;
    for (const row of overall) {
      const [record,home,away] = index.get(String(row.team.id));
      const same = ['played','wins','draws','losses','goalsFor','goalsAgainst'].every(key => row[key] === record[key]);
      record.incomplete = !same;
      home.incomplete = away.incomplete = !same;
      complete &&= same;
    }
    function withHistory(row, record) {
      const {market,played,goalsFor,goalsAgainst,form,incomplete,undated} = record;
      return {...row,market:{...market,played,goalsFor,goalsAgainst},formIncomplete:incomplete || !!undated,
        form:form.toSorted((a,b) => b.at - a.at || a.key.localeCompare(b.key)).slice(0,formLength)};
    }
    const all = overall.map(row => withHistory(row,index.get(String(row.team.id))[0]));
    const tables = {all};
    for (const [key,slot] of [['home',1],['away',2]]) {
      tables[key] = splitRank([...index.values()].map(records => records[slot]))
        .map(row => withHistory(row,row));
    }
    return {tables, played, remaining, samples:games.length, goals, outcomes, extras, goalBands, halves, complete,
      threshold:Number.isInteger(teams) ? Math.ceil(teams * minTeamGames / 2) : minTeamGames,
      extrema:Object.fromEntries(Object.entries(tables).map(([key,rows]) => [key,extrema(rows)]))};
  }

  const metric = (label,value,detail = '',tone = '') =>
    `<div class="fs-metric${tone ? ' fs-tone-' + tone : ''}"><dt>${label}</dt><dd>${value}</dd>${detail ? `<dd class="fs-detail">${detail}</dd>` : ''}</div>`;
  const number = value => integer(value) ? value : '—';
  const sampleMark = '<span class="fs-sample">累積中</span>';

  function summary(model, name, summaryId) {
    const {played,remaining,samples,goals,outcomes,extras,goalBands,halves,complete,threshold} = model;
    const displayName = team => esc(name(team));
    const record = (label,value,tone) => samples >= minTeamGames ?
      metric(label,value + ' 場',percentage(value,samples),tone) : metric(label,sampleMark);
    const goalLine = (label,value,tone) => samples >= minTeamGames ?
      metric(label,value + ' 球',`場均 ${mean(value,samples)}`,tone) : metric(label,sampleMark);
    const listRates = (entries,total) => entries.map(([label,count]) =>
      `<div><dt>${label}</dt><dd>${total >= minTeamGames ? `${percentage(count,total)} <small>${count} 場</small>` : sampleMark}</dd></div>`).join('');
    return `<section class="fs-summary" id="${summaryId}" aria-label="聯賽摘要">
      <header class="fs-heading"><h3>聯賽摘要</h3>${samples < threshold || !complete ? sampleMark : ''}</header>
      <dl class="fs-metrics fs-progress">${metric('已賽',played === null ? '—' : played + ' 場')}${metric('未賽',remaining === null ? '—' : remaining + ' 場')}</dl>
      <div class="fs-overview">
        <section><h4>全場賽果 <small>不讓分</small></h4><dl class="fs-metrics">
          ${record('主勝',outcomes.home,'home')}${record('和局',outcomes.draw,'draw')}${record('客勝',outcomes.away,'away')}</dl></section>
        <section><h4>進球分布 <small>大小</small></h4><dl class="fs-metrics">
          ${goalLine('總進球',goals.home + goals.away,'total')}${goalLine('主隊進球',goals.home,'home')}${goalLine('客隊進球',goals.away,'away')}</dl></section>
      </div>
      <p class="fs-note">${complete ? '統計涵蓋本季全部已賽且有比分的比賽。' :
        `已有 ${samples} 場比分。逐場比分仍在核對。`}</p>
      <section class="fs-extremes"><h4>進攻與防守 <small>大小／讓分</small></h4><div class="table-wrap" role="region" aria-label="場均進球與失球" tabindex="0">
        <table><thead><tr><th scope="col">每場平均</th>${Object.values(scopes).map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${['最佳進攻','最差進攻','最佳防守','最差防守'].map((label,i) => `<tr><th scope="row">${label}</th>${
          Object.values(model.extrema).map((group,slot) => {
            const v = group.values[i];
            if (!v) return `<td>${sampleMark}</td>`;
            const accumulating = group.eligible < model.tables.all.length || (slot !== 0 && !complete);
            return `<td><b>${v.value} 球</b><span>${v.teams.map(displayName).join('、')}</span>${accumulating ? sampleMark : ''}</td>`;
          }).join('')}</tr>`).join('')}</tbody></table></div>
        <p class="fs-note">每隊至少 ${minTeamGames} 場才納入比較，同值並列。攻擊比進球，防守比失球。</p>
      </section>
      <section class="fs-extra"><h4>進球與比分細項</h4><div class="fs-extra-grid">
        <div><h5>全場</h5><dl>${listRates([
          ['大 2.5 球（大小）',extras.over],['雙方都有進球（雙方進球）',extras.both],
          ['總進球單數（單雙）',extras.odd],['分差剛好 1 球（讓分）',extras.oneGoal],
          ['主隊零封（雙方進球）',extras.homeClean],['客隊零封（雙方進球）',extras.awayClean]],samples)}</dl></div>
        <div><h5>全場總進球（大小）</h5><dl>${
          listRates(['0–1 球','2–3 球','4–6 球','7 球以上'].map((label,i) => [label,goalBands[i]]),samples)}</dl></div>
        <div><h5>上半場進球（半場大小） ${halves.count < threshold || halves.count < samples ? sampleMark : ''}</h5><dl>${
          listRates(['0 球','1 球','2 球','3 球以上'].map((label,i) => [label,halves.distribution[i]]),halves.count)}</dl></div>
      </div></section>
    </section>`;
  }

  const formStyles = {wins:'勝',draws:'和',losses:'負'};
  function recent(row) {
    return `<div class="fs-form">${row.form.map(({result,at,scored,allowed}) => {
      const label = formStyles[result];
      const description = `${monthDay(at)} ${label} ${scored} 比 ${allowed}`;
      return `<span class="fs-form-${result}" role="img" title="${description}" aria-label="${description}">${label}</span>`;
    }).join('') || '—'}${row.form.length < formLength || row.formIncomplete ? sampleMark : ''}</div>`;
  }

  function marketCells({market}) {
    return marketFields.map(([field]) => {
      const count = field === 'halfGoals' ? market.halfPlayed : market.played;
      const value = market[field];
      let content = sampleMark;
      if (count >= minMarketGames) {
        if (field === 'odd') content = `單 ${percentage(value,count)}／雙 ${percentage(count - value,count)}`;
        else if (field === 'goalsFor' || field === 'goalsAgainst') content = mean(value,count);
        else content = percentage(value,count);
      }
      return `<td class="fs-market-value">${content}${count >= minMarketGames && ['over','halfGoals'].includes(field) ?
        `<small>${count} 場</small>` : ''}</td>`;
    }).join('');
  }

  function rankingCells(row, scope) {
    const drawShare = !integer(row.played) || row.played < minTeamGames ? sampleMark :
      integer(row.draws) ? percentage(row.draws,row.played) : '—';
    return fields.map(([field]) => `<td${field === 'points' ? ' class="fs-points"' : ''}>${Number.isInteger(row[field]) &&
      (scope === 'all' || row.played) ? row[field] : '—'}</td>`).join('') + `<td>${drawShare}</td><td>${recent(row)}</td>`;
  }

  function table(id, model, {scope = 'all', mode = 'ranking', name, season, title}) {
    const rows = model.tables[scope];
    if (!rows.length) return '<p class="muted">積分榜累積中</p>';
    const zones = zonesFor(id,season,rows.length,scope);
    const crossings = new Map();
    for (const [index,[, , boundary,label]] of zones.entries()) {
      const last = rows[boundary - 1], next = rows[boundary];
      if (next && last.rank === next.rank) {
        const following = zones[index + 1];
        crossings.set(last.rank,following?.[1] === boundary + 1 ? label + '與' + following[3] + '分界並列' : label + '分界並列');
      }
    }
    const europe = eu(id);
    const open = europe && model.remaining !== 0;
    const marketMode = mode === 'market';
    const columns = (marketMode ? marketFields : fields).map(([,label,short]) => short
      ? `<th scope="col" aria-label="${label}"><span class="fs-label-full">${label}</span><abbr class="fs-label-short" title="${label}">${short}</abbr></th>`
      : `<th scope="col">${label}</th>`).join('');
    const notes = rows.map(row => [
      row.tied && !crossings.has(row.rank) ? '並列' : '',
      open && scope === 'all' ? '暫列' : '',
      !integer(row.played) || row.played < minTeamGames || row.incomplete ? '累積中' : '',
    ].filter(Boolean).join('・'));
    const showNotes = notes.some(Boolean);
    return `${zones.length ? `<ul class="fs-legend" aria-label="排名區間">${[...zones,...(crossings.size ? [['tie',null,null,'分界並列']] : [])].map(([key,first,last,label]) =>
        `<li class="stand-zone-${key}">${first === null ? '' : '第 ' + first + (last === first ? '' : '–' + last) + ' 名 '}${label}</li>`).join('')}</ul>` : ''}
      <p class="fs-swipe">橫向滑動查看各欄</p>
      <div class="table-wrap fs-table-wrap" data-stand-mode="${mode}" role="region" aria-label="${esc(title)}${scopes[scope]}${marketMode ? '盤路' : '積分榜'}" tabindex="0">
      <table class="tbl fs-table"><thead><tr><th scope="col">排名</th><th scope="col">球隊</th>${columns}${marketMode ? '' :
        `<th scope="col">和局比例</th><th scope="col" class="fs-recent-heading">近 ${formLength} 場 <small>最新在左</small></th>`}${showNotes ? '<th scope="col">備註</th>' : ''}</tr></thead>
      <tbody>${rows.map((row,i) => {
        const zone = zones.find(([,first,last]) => i + 1 >= first && i + 1 <= last);
        const tied = crossings.has(row.rank);
        const key = tied ? 'tie' : zone?.[0];
        const place = tied ? crossings.get(row.rank) : zone?.[3];
        return `<tr class="${i % 2 ? 'stand-alt ' : ''}${key ? 'stand-zone-' + key : ''}">
          <td>${esc(row.rank ?? '—')}</td><th scope="row"><span class="fs-team">${esc(name(row.team))}</span>${place ? `<span class="fs-position">（${place}）</span>` : ''}</th>
          ${marketMode ? marketCells(row) : rankingCells(row,scope)}${showNotes ? `<td><small>${notes[i] || '—'}</small></td>` : ''}</tr>`;
      }).join('')}</tbody></table></div>
      <div class="fs-table-note">
        ${scope !== 'all' ? '<p>依積分、淨勝球、進球排序。同值並列。積分按勝 3、和 1、負 0 計。</p>' : ''}
        ${scope === 'all' && id === 'jpn.1' && zones.length ? '<p>升降級名額仍須視次級聯賽球隊的參賽資格。</p>' : ''}
        ${scope === 'all' && id === 'ita.1' && zones.length ? '<p>第 17、18 名同積分時，依保級附加賽決定。</p>' : ''}
        ${scope === 'all' && zones.some(([key]) => key === 'champions') ? '<p>歐戰區為基本名額，實際席次會受盃賽及年度額外席次影響。</p>' : ''}
        ${scope !== 'all' && !model.complete ? '<p>主客比分仍在核對，榜表按已取得的場次計算。</p>' : ''}
        ${marketMode
          ? `<p>百分比按所選範圍內本季已賽且有比分的場次計算。半場只計有半場比分的場次。每項未滿 ${minMarketGames} 場顯示累積中。</p>
             <p>零封指本隊未失球。半場有進球指上半場兩隊合計至少 1 球。</p>`
          : `<p>近 ${formLength} 場從左到右由新到舊。和局比例按該榜已賽場次計算。</p>`}
      </div>`;
  }

  function render(league, model, options) {
    const rankId = esc('足球排名-' + league.id);
    const summaryId = esc('聯賽摘要-' + league.id);
    const buttons = (labels,attribute,active) => Object.entries(labels).map(([key,label]) =>
      `<button type="button" class="f" data-stand-${attribute}="${key}" aria-pressed="${key === active}">${label}</button>`).join('');
    return `<section class="fs-rankings" id="${rankId}" aria-label="積分榜表格">
      <header class="fs-heading">
        <div class="fs-controls">
          <div class="fs-choices" role="group" aria-label="積分榜視圖">${buttons(modes,'view',options.mode ?? 'ranking')}</div>
          <div class="fs-choices" role="group" aria-label="積分榜範圍">${buttons({...scopes,all:'總'},'scope',options.scope ?? 'all')}</div>
        </div>
        <div class="fs-updated"><a class="fs-jump" href="#${summaryId}">看聯賽摘要</a></div>
      </header>
        <div data-football-table>${table(league.id,model,options)}</div>
      </section>${summary(model,options.name,summaryId)}`;
  }

  return {leagueName, summarize, zonesFor, table, render};
});
