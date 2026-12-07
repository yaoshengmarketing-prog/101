(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Phase1FootballStandings = api;
})(globalThis, function () {
  'use strict';

  const minTeamGames = 3;
  const formLength = 5;
  const sizes = {
    'eng.1':[20,38], 'esp.1':[20,38], 'ita.1':[20,38], 'ger.1':[18,34], 'fra.1':[18,34],
    'jpn.1':[20,38], 'aus.1':[12,26], 'uefa.champions':[36,8], 'uefa.europa':[36,8],
  };
  const scopes = {all:'總榜',home:'主場',away:'客場'};
  const fields = [['played','已賽'],['wins','勝'],['draws','和'],['losses','負'],['goalsFor','進球'],
    ['goalsAgainst','失球'],['difference','淨勝球'],['points','積分']];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const hour = new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const date = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit'});
  const integer = value => Number.isInteger(value) && value >= 0;
  const validPair = values => values?.length === 2 && Array.isArray(values) && values.every(integer);
  const mean = (count,total) => total ? (count / total).toFixed(2) : '—';
  const percentage = (count,total) => total ? (100 * count / total).toFixed(1) + '%' : '—';
  const totalOf = (rows,key) => rows.reduce((sum,row) => sum + row[key],0);
  const eu = id => id === 'uefa.champions' || id === 'uefa.europa';
  const leagueName = league => ({'jpn.1':'日本甲級聯賽','aus.1':'澳洲甲級聯賽'}[league.id] ?? league.name);
  const monthDay = time => date.format(time).split('/').reverse().join('/');
  function stamp(time) {
    const at = Date.parse(time);
    return Number.isFinite(at) ? `<time datetime="${esc(time)}">${monthDay(at)} ${hour.format(at)} 更新</time>` : '';
  }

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

  function summarize(id, standings, archive, cutoff, historical = false) {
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
    const seasonGames = teams * rounds / 2;
    const remaining = played !== null && played <= seasonGames ? seasonGames - played : null;
    let complete = reliableTable;
    for (const row of overall) {
      const [record,home,away] = index.get(String(row.team.id));
      const same = fields.slice(0,6).every(([key]) => row[key] === record[key]);
      record.incomplete = !same;
      home.incomplete = away.incomplete = !same;
      complete &&= same;
    }
    function form(row) {
      return row.form.toSorted((a,b) => b.at - a.at || a.key.localeCompare(b.key)).slice(0,formLength);
    }
    const all = overall.map(row => {
      const record = index.get(String(row.team.id))[0];
      return {...row,form:form(record),formIncomplete:record.incomplete || !!record.undated};
    });
    const tables = {all};
    for (const [key,slot] of [['home',1],['away',2]]) {
      tables[key] = splitRank([...index.values()].map(records => records[slot]))
        .map(row => ({...row,form:form(row),formIncomplete:row.incomplete || !!row.undated}));
    }
    return {tables, played, remaining, samples:games.length, goals, outcomes, extras, goalBands, halves, complete,
      threshold:Number.isInteger(teams) ? Math.ceil(teams * minTeamGames / 2) : minTeamGames,
      extrema:Object.fromEntries(Object.entries(tables).map(([key,rows]) => [key,extrema(rows)]))};
  }

  const metric = (label,value,detail = '',tone = '') =>
    `<div class="fs-metric${tone ? ' fs-tone-' + tone : ''}"><dt>${label}</dt><dd>${value}</dd>${detail ? `<dd class="fs-detail">${detail}</dd>` : ''}</div>`;
  const number = value => integer(value) ? value : '—';
  const sampleMark = '<span class="fs-sample">累積中</span>';

  function summary(model, name) {
    const {played,remaining,samples,goals,outcomes,extras,goalBands,halves,complete,threshold} = model;
    const displayName = team => esc(name(team));
    const record = (label,value,tone) => metric(label,samples ? value + ' 場' : '—',percentage(value,samples),tone);
    const goalLine = (label,value,tone) => metric(label,samples ? value + ' 球' : '—',`場均 ${mean(value,samples)}`,tone);
    const listRates = (entries,total) => entries.map(([label,count]) =>
      `<div><dt>${label}</dt><dd>${percentage(count,total)}${total ? ` <small>${count}／${total} 場</small>` : ''}</dd></div>`).join('');
    return `<section class="fs-summary" aria-label="聯賽摘要">
      <header class="fs-heading"><h3>聯賽摘要</h3>${samples < threshold || !complete ? sampleMark : ''}</header>
      <dl class="fs-metrics fs-progress">${metric('已賽',played === null ? '—' : played + ' 場')}${metric('未賽',remaining === null ? '—' : remaining + ' 場')}</dl>
      <div class="fs-overview">
        <section><h4>全場賽果 <small>不讓分</small></h4><dl class="fs-metrics">
          ${record('主勝',outcomes.home,'home')}${record('和局',outcomes.draw,'draw')}${record('客勝',outcomes.away,'away')}</dl></section>
        <section><h4>進球分布 <small>大小</small></h4><dl class="fs-metrics">
          ${goalLine('總進球',goals.home + goals.away,'total')}${goalLine('主隊進球',goals.home,'home')}${goalLine('客隊進球',goals.away,'away')}</dl></section>
      </div>
      <p class="fs-note">統計涵蓋本季 ${samples} 場已賽且有比分的比賽。${!complete && played !== null ? `總榜已賽 ${played} 場，逐場比分仍在核對。` : ''}</p>
      <section class="fs-extremes"><h4>進攻與防守 <small>大小／讓分</small></h4><div class="table-wrap" role="region" aria-label="場均進球與失球" tabindex="0">
        <table><thead><tr><th scope="col">每場平均</th>${Object.values(scopes).map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${['最佳進攻','最差進攻','最佳防守','最差防守'].map((label,i) => `<tr><th scope="row">${label}</th>${
          Object.values(model.extrema).map((group,slot) => {
            const v = group.values[i];
            const accumulating = group.eligible < model.tables.all.length || (slot !== 0 && !complete);
            return `<td>${v ? `<b>${v.value} 球</b><span>${v.teams.map(displayName).join('、')}</span>` : '—'}${accumulating ? sampleMark : ''}</td>`;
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

  const formStyles = {wins:['勝','home'],draws:['和','draw'],losses:['負','away']};
  function recent(row) {
    return `<div class="fs-form">${row.form.map(({result,at,scored,allowed}) => {
      const [label,tone] = formStyles[result];
      const description = `${monthDay(at)} ${label} ${scored} 比 ${allowed}`;
      return `<span class="fs-tone-${tone}" role="img" title="${description}" aria-label="${description}">${label}</span>`;
    }).join('') || '—'}${row.form.length < formLength || row.formIncomplete ? sampleMark : ''}</div>`;
  }

  function table(id, model, {scope = 'all', name, season, title}) {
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
    return `<div class="fs-table-note">${scope === 'all'
      ? (zones.length ? `<ul class="fs-legend" aria-label="排名區間">${[...zones,...(crossings.size ? [['tie',null,null,'分界並列']] : [])].map(([key,first,last,label]) =>
        `<li class="stand-zone-${key}">${first === null ? '' : '第 ' + first + (last === first ? '' : '–' + last) + ' 名 '}${label}</li>`).join('')}</ul>` : '')
      : '<p>依積分、淨勝球、進球排序。同值並列。積分按勝 3、和 1、負 0 計。</p>'}
      ${scope === 'all' && id === 'jpn.1' && zones.length ? '<p>升降級名額仍須視次級聯賽球隊的參賽資格。</p>' : ''}
      ${scope === 'all' && id === 'ita.1' && zones.length ? '<p>第 17、18 名同積分時，依保級附加賽決定。</p>' : ''}
      ${scope === 'all' && zones.some(([key]) => key === 'champions') ? '<p>歐戰區為基本名額，實際席次會受盃賽及年度額外席次影響。</p>' : ''}
      ${scope !== 'all' && !model.complete ? '<p>主客比分仍在核對，榜表按已取得的場次計算。</p>' : ''}
      <p>近 ${formLength} 場從左到右由新到舊。和局比例按該榜已賽場次計算。手機可橫向滑動查看各欄。</p></div>
      <div class="table-wrap fs-table-wrap" role="region" aria-label="${esc(title)}${scopes[scope]}積分榜" tabindex="0">
      <table class="tbl fs-table"><thead><tr><th scope="col">排名</th><th scope="col">球隊</th>${fields.map(([,label]) =>
        `<th scope="col">${label}</th>`).join('')}<th scope="col">和局比例</th><th scope="col">近 ${formLength} 場<br><small>最新在左</small></th></tr></thead>
      <tbody>${rows.map((row,i) => {
        const zone = zones.find(([,first,last]) => i + 1 >= first && i + 1 <= last);
        const tied = crossings.has(row.rank);
        const key = tied ? 'tie' : zone?.[0];
        const place = tied ? crossings.get(row.rank) : zone?.[3];
        const accumulating = row.played < minTeamGames || !integer(row.played) || row.incomplete;
        const notes = [row.tied && !tied ? '並列' : '', open && scope === 'all' ? '暫列' : '',
          accumulating ? '累積中' : ''].filter(Boolean);
        const drawShare = integer(row.draws) && integer(row.played) ? percentage(row.draws,row.played) : '—';
        return `<tr class="${i % 2 ? 'stand-alt ' : ''}${key ? 'stand-zone-' + key : ''}">
          <td>${esc(row.rank ?? '—')}</td><th scope="row">${esc(name(row.team))}${place ? `<small class="fs-position">${place}</small>` : ''}
          ${notes.length ? `<small>${notes.join('・')}</small>` : ''}</th>
          ${fields.map(([field]) => `<td${field === 'points' ? ' class="fs-points"' : ''}>${Number.isInteger(row[field]) &&
            (scope === 'all' || row.played) ? row[field] : '—'}</td>`).join('')}<td>${drawShare}</td><td>${recent(row)}</td></tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function render(league, model, options) {
    const rankId = esc('足球排名-' + league.id);
    return `<div class="fs-updated">${stamp(options.updatedAt)}
        ${model.tables.all.length ? `<a class="fs-jump" href="#${rankId}">跳至排名與近況</a>` : ''}</div>${summary(model,options.name)}
      <section class="fs-rankings" id="${rankId}" aria-label="排名與近況"><header class="fs-heading"><h3>排名與近況</h3>
        <div class="fs-scopes" role="group" aria-label="積分榜範圍">${Object.entries(scopes).map(([key,label]) =>
          `<button type="button" class="f" data-stand-scope="${key}" aria-pressed="${key === options.scope}">${label}</button>`).join('')}</div></header>
        <div data-football-table>${table(league.id,model,options)}</div>
      </section>`;
  }

  return {leagueName, summarize, zonesFor, table, render};
});
