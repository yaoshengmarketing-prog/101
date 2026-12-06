(() => {
  'use strict';

  const tabs = [['lineup','陣容'],['recent','近況'],['open','開局'],['periods','半場與各節'],['live','走地']];
  const thresholds = [10.5,12.5,15.5,17.5,20.5];
  const minimum = 5;
  const time = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const escape = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const playerKey = name => String(name ?? '').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[.’']/g,'').replace(/\s+(?:jr|sr|ii|iii|iv)$/,'').replace(/[^\p{L}\p{N}]/gu,'')
    .replace(/^hansenyang$/,'yanghansen');
  const sum = values => values.reduce((total,value) => total + value,0);
  const average = values => (sum(values) / values.length).toFixed(1);
  const percent = (x,y) => Math.round(100*x/y) + '%';
  const mmdd = date => date.slice(5,10).replace('-','/');
  const dateOf = value => new Date(Date.parse(value) + 8*3600000).toISOString();
  const seasonOf = value => {
    const date = dateOf(value);
    return Number(date.slice(0,4)) - Number(date.slice(5,7) < '07');
  };

  function teamGames(archive, team) {
    return Object.values(archive.games).filter(game => game.teams.includes(team))
      .sort((a,b) => Date.parse(b.start) - Date.parse(a.start)).map(game => ({game,side:game.teams.indexOf(team)}));
  }

  function count(rows, read) {
    const values = rows.map(read).filter(value => typeof value === 'boolean');
    return {x:values.filter(Boolean).length,y:values.length,missing:rows.length-values.length};
  }

  const played = (team, ours) => team == null ? null : team === ours;
  const missingText = n => n ? `<small class="nba-missing">缺紀錄 ${n} 場</small>` : '';
  function rate({x,y,missing}) {
    const sample = `<span class="nba-sample">${x}/${y}</span>`;
    return `${y >= minimum ? `<strong>${percent(x,y)}</strong>` : '<strong>累積中</strong>'} ${sample}${missingText(missing)}`;
  }

  function jumpSelection(rows, archive, lineup, injuries) {
    const inactive = new Set(injuries.filter(player =>
      /缺陣|停賽|禁賽|停權|suspend/i.test(`${player.status} ${player.detail ?? ''}`)
    ).map(player => playerKey(player.name)));
    const available = name => name && !inactive.has(playerKey(name));
    const center = lineup?.center;
    const aliases = Object.entries(archive.players);
    const jumperAt = ({game,side}) => game.tip?.[side+1];
    if (available(center)) {
      const centerKey = playerKey(center);
      const eligible = new Set(lineup.centerId ? [lineup.centerId] :
        aliases.filter(([,name]) => playerKey(name) === centerKey).map(([id]) => id));
      const matches = rows.filter(row => eligible.has(jumperAt(row)));
      const id = matches.length ? jumperAt(matches[0]) : eligible.values().next().value ?? lineup.centerId;
      return {id, label:lineup.confirmed ? '確認先發中鋒' : '預計先發中鋒',matches};
    }
    // 由近十場辨識實際跳球者。次數相同時選最近一次有跳球紀錄的球員。
    const recent = new Map();
    for (const row of rows.slice(0,10)) {
      const id = jumperAt(row);
      if (available(archive.players[id])) recent.set(id,(recent.get(id) ?? 0)+1);
    }
    const [id] = [...recent].sort((a,b) => b[1]-a[1])[0] ?? [];
    return id ? {id,label:'近期最常跳球的球員',matches:rows.filter(row => jumperAt(row) === id)} : null;
  }

  function openStats(rows, archive, lineup, injuries) {
    const stats = field => count(rows,({game,side}) => played(field(game,side),side));
    const tipped = rows.filter(({game,side}) => game.tip?.[0] === side);
    const jumper = jumpSelection(rows,archive,lineup,injuries);
    if (jumper) jumper.rate = count(jumper.matches,({game,side}) => game.tip[0] === side);
    function leaders(field) {
      const totals = new Map();
      let known = 0;
      for (const {game,side} of rows) {
        const [team,id] = game[field] ?? [];
        if (id == null) continue;
        known++;
        if (team === side) totals.set(id,(totals.get(id) ?? 0)+1);
      }
      const best = Math.max(0,...totals.values());
      return {rows:[...totals].filter(([,n]) => n === best),known,missing:rows.length-known};
    }
    return {
      tip:stats(game => game.tip?.[0]), jumper, first:stats(game => game.firstScore?.[0]),
      afterTip:count(tipped,({game,side}) => played(game.firstScore?.[0],side)),
      firstGoal:stats(game => game.firstGoal?.[0]),
      teamShot:count(rows,({game,side}) => game.teamShots[side]),
      gameShot:count(rows,({game}) => game.firstShot),
      firstPlayers:leaders('firstScore'), goalPlayers:leaders('firstGoal'),
      races:[0,1,2].map(i => stats(game => game.race[i])), last:stats(game => game.lastScore),
    };
  }

  const titlePair = names => `<div class="nba-team-pair nba-team-caption">${names.map(name => `<b>${name}</b>`).join('')}</div>`;
  const sidePair = cells => `<div class="nba-team-pair">${cells.map(cell => `<div>${cell}</div>`).join('')}</div>`;
  const section = (title,body,extra = '') => `<section class="nba-section nba-data-section${extra}"><h2>${title}</h2>${body}</section>`;

  function openHtml(teams, names, archive, game, playerLabel) {
    const stats = teams.map((rows,i) => openStats(rows,archive,game.pregame?.lineup?.teams?.[i],
      game.pregame?.sides?.[i]?.injuries?.value ?? []));
    const player = (id, missingLabel) => escape(playerLabel(id) ?? missingLabel ?? `球員編號 ${id}`);
    const row = (label,hint,format) => `<div class="nba-metric"><h3>${label}</h3><p>${hint}</p>${sidePair(stats.map(format))}</div>`;
    const metric = (key,label,hint) => row(label,hint,data => rate(data[key]));
    const leaders = ({rows,known,missing}) => {
      const names = rows.length ? rows.map(([id,n]) => `<li>${player(id)} <b>${n} 次</b></li>`).join('') :
        '<li>沒有球員拿到</li>';
      return `${known < minimum ? '<strong>累積中</strong>' : `<ul>${names}</ul>`}${missingText(missing)}`;
    };
    const jump = metric('tip','球隊開場跳球勝率','比賽開始時，第一次跳球取得球權的比例。') +
      row('球員開場跳球勝率','採該球員本季替這隊跳球的紀錄。',({jumper}) => jumper
        ? `<small class="nba-jumper-label">${jumper.label}</small><b class="nba-jumper-name">${jumper.id ? player(jumper.id) : '中鋒'}</b>${rate(jumper.rate)}`
        : '<strong>累積中</strong> <span class="nba-sample">0/0</span>') +
      metric('afterTip','跳球取得球權後首分率','只看取得開場球權的場次，接著由同隊先得分的比例。');
    const first = metric('first','全場首分率','全場第一次得分來自這隊的比例，包含罰球。') +
      metric('firstGoal','全場第一個運動戰進球率','全場第一個投進的兩分球或三分球來自這隊的比例。') +
      row('最常拿下全場首分的球員','包含罰球，次數相同並列。',data => leaders(data.firstPlayers)) +
      row('最常投進全場第一球的球員','只算兩分球與三分球，次數相同並列。',data => leaders(data.goalPlayers));
    const shots = metric('teamShot','球隊首次投籃命中率','看這隊每場自己的第一次兩分球或三分球出手。') +
      metric('gameShot','全場首次投籃命中率','看這隊出賽時，雙方合計的第一次兩分球或三分球出手。');
    const other = [10,15,20].map((n,i) => row(`先得 ${n} 分的比率`,`先達到或超過 ${n} 分的比例。`,
      data => rate(data.races[i]))).join('') +
      metric('last','全場尾分率','全場最後一次得分來自這隊的比例，包含罰球與延長賽。');
    const stamp = Date.parse(archive.updatedAt);
    const updated = Number.isFinite(stamp) ? `<p class="nba-data-time"><time datetime="${escape(archive.updatedAt)}">${mmdd(dateOf(archive.updatedAt))} ${time.format(stamp)} 更新</time></p>` : '';
    return `<p class="nba-data-intro">本季例行賽。比例旁的場次為「符合場數／可核對場數」，滿五場才顯示比例。</p>
      ${section('開場跳球',titlePair(names)+jump)}
      ${section('首分與第一球',titlePair(names)+first)}
      ${section('首次投籃命中率',titlePair(names)+shots)}
      ${section('先到分數與尾分',titlePair(names)+other)}
      ${updated}`;
  }

  const scopes = teams => [['本季至今',teams],['近 10 場',teams.map(rows => rows.slice(0,10))]];
  function parityHtml(teams,names,line) {
    const rules = [['全場總分',({game}) => game.parity[0]],['本隊得分',({game,side}) => game.parity[2+side]],
      ['上半場總分',({game}) => game.parity[1]]];
    const text = (rows,read) => {
      const odd = sum(rows.map(read));
      return rows.length ? `單 ${odd} 場、雙 ${rows.length-odd} 場<br>${rows.length < minimum ? '累積中' : `單占 ${percent(odd,rows.length)}`}` : '累積中';
    };
    const blocks = scopes(teams).map(([label,rows]) => `<h3 class="nba-scope">${label}</h3>${titlePair(names)}${rules.map(([title,read]) =>
      `<div class="nba-metric"><h3>${title}</h3>${sidePair(rows.map(team => text(team,read)))}</div>`).join('')}`).join('');
    return section('總分單雙',`${line}<p>全場總分與本隊得分含延長賽。上半場總分合計第一、二節。</p>${blocks}`);
  }

  function table(headers,rows) {
    return `<table class="nba-data-table"><thead><tr>${headers.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows.map(([label,...cells]) =>
      `<tr><th scope="row">${label}</th>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  const segments = [['第一節',[0,1]],['第二節',[1,2]],['第三節',[2,3]],['第四節',[3,4]],['上半場',[0,2]],['下半場',[2,4]]];
  function splits(rows,[start,end]) {
    const scored = rows.map(({game,side}) => sum(game.periods[side].slice(start,end)));
    const allowed = rows.map(({game,side}) => sum(game.periods[1-side].slice(start,end)));
    const wins = scored.filter((value,i) => value > allowed[i]).length;
    const ties = scored.filter((value,i) => value === allowed[i]).length;
    return {scored,allowed,wins,ties,losses:rows.length-wins-ties};
  }

  function distribution(values,ends) {
    let start = 0;
    return [...ends,Infinity].map(end => {
      const label = end === Infinity ? `${start} 以上` : `${start}–${end}`;
      const n = values.filter(value => value >= start && value <= end).length;
      start = end+1;
      return [label,n];
    });
  }

  function segmentHtml(teams,names) {
    const body = segments.map(([label,range],i) => {
      const results = teams.map(rows => splits(rows,range));
      const buckets = i < 4 ? [19,29,39] : [39,49,59,69];
      const summary = results.map(({scored,allowed,wins,ties,losses}) => scored.length < minimum ?
        `累積中 ${scored.length} 場` : `平均得 ${average(scored)}／失 ${average(allowed)} 分<br>${wins} 勝 ${ties} 平 ${losses} 負`);
      const charts = results.map(({scored,allowed},j) => {
        const conceded = distribution(allowed,buckets);
        return `<b>${names[j]}</b>` + table(['分數','得分','失分'],distribution(scored,buckets).map(([band,n],k) => [band,n,conceded[k][1]]));
      });
      return `<div class="nba-metric"><h3>${label}</h3>${sidePair(summary)}
        <details class="nba-data-details"><summary>${label}得失分分布（場數）</summary>${sidePair(charts)}</details></div>`;
    }).join('');
    return section('各節與半場得失分',`<p>本季例行賽。下半場只算第三、四節。勝、平、負以該段得分比較。</p>${titlePair(names)}${body}`);
  }

  function leadHtml(teams,names) {
    const blocks = scopes(teams).map(([label,rows]) => {
      const byTeam = rows.map(team => team.flatMap(({game,side}) => game.lead ? [game.lead[side]] : []));
      const averages = byTeam.map((values,i) => (values.length >= minimum ? `<strong>${average(values)} 分</strong>` : '<strong>累積中</strong>') +
        ` <span class="nba-sample">${values.length} 場</span>` + missingText(rows[i].length-values.length));
      const distributions = byTeam.map(values => distribution(values,[5,10,15,20]));
      const ranges = distributions[0].map(([band,n],i) => [band,n,distributions[1][i][1]]);
      const lines = thresholds.map(line => [line,...rows.map(team => rate(count(team,({game}) =>
        game.lead ? Math.max(...game.lead) > line : null)))]);
      return `<h3 class="nba-scope">${label}</h3>${titlePair(names)}
        <div class="nba-metric"><h3>本隊最大領先平均</h3>${sidePair(averages)}</div>
        ${table(['最大領先分布（場數）',...names],ranges)}
        ${table(['曾領先超過（分）',...names],lines)}`;
    }).join('');
    return section('最大領先分數',`<p>平均與分布看本隊最大領先。超過分數的場數採兩隊任一方曾超過該分數，每場只算一次。</p>${blocks}`);
  }

  function recentHtml(teams,names,catalog) {
    const cards = teams.map((rows,i) => {
      const items = rows.slice(0,5).map(({game,side}) => {
        const ours = game.totals[side][0], theirs = game.totals[1-side][0];
        const result = ours === theirs ? '平' : ours > theirs ? '勝' : '負';
        const opponent = escape(catalog[game.teams[1-side]]?.taiwan ?? '對手');
        return `<li><time datetime="${escape(game.day)}">${mmdd(game.day)}</time><span>${side ? '主' : '客'}</span><b>${opponent}</b>
          <span class="nba-recent-score"><strong>${ours}–${theirs}</strong><small aria-label="全場總分${game.parity[0] ? '單數' : '雙數'}">${game.parity[0] ? '單' : '雙'}</small></span>
          <span class="nba-recent-result">${result}</span></li>`;
      }).join('');
      return `<div class="nba-recent-team"><h3>${names[i]}</h3>${items ? `<ul>${items}</ul>` : '<p>累積中</p>'}</div>`;
    });
    return section('各隊近 5 場',`<p>只列例行賽完賽。比分以本隊在前，單雙看兩隊全場合計。</p><div class="nba-recent-teams">${cards.join('')}</div>`);
  }

  function content(game,archive,catalog,playerNames,names,{line = '',trailing = ''} = {}) {
    const teams = archive?.schema === 1 && archive.games ? [game.away.key,game.home.key].map(key => teamGames(archive,key)) : [];
    if (!teams.some(rows => rows.length)) return {periods:line+trailing};
    const label = id => playerNames?.[id];
    return {
      recent:recentHtml(teams,names,catalog),
      open:openHtml(teams,names,archive,game,label),
      periods:parityHtml(teams,names,line) + segmentHtml(teams,names) + leadHtml(teams,names) + trailing,
    };
  }

  const availableTabs = panels => tabs.filter(([key]) => panels[key]);
  const selectedTab = (items, hash) => items.find(([key]) => `#tab-${key}` === hash)?.[0] ?? items[0]?.[0];

  function layout(panels,hash) {
    const items = availableTabs(panels);
    if (items.length < 2) return items.map(([key]) => `<section id="tab-${key}">${panels[key]}</section>`).join('');
    const active = selectedTab(items,hash);
    const list = items.map(([key,label]) => `<button type="button" id="selector-${key}" role="tab" aria-controls="tab-${key}" aria-selected="${key === active}" tabindex="${key === active ? 0 : -1}">${label}</button>`);
    const sections = items.map(([key]) => `<section role="tabpanel" id="tab-${key}" aria-labelledby="selector-${key}" tabindex="0"${key === active ? '' : ' hidden'}>${panels[key]}</section>`);
    return `<div class="nba-tab-list" role="tablist" aria-label="單場資料">${list.join('')}</div>${sections.join('')}`;
  }

  function select(root,hash,focus = false) {
    const buttons = [...root.querySelectorAll('.nba-tab-list [role=tab]')];
    const target = buttons.find(button => '#' + button.getAttribute('aria-controls') === hash) ?? buttons[0];
    if (!target) return;
    for (const button of buttons) {
      const active = button === target;
      button.setAttribute('aria-selected',String(active));
      button.tabIndex = active ? 0 : -1;
      root.querySelector('#' + button.getAttribute('aria-controls')).hidden = !active;
    }
    if (focus) target.focus({preventScroll:true});
    const list = target.parentElement;
    const bounds = list.getBoundingClientRect(), buttonBounds = target.getBoundingClientRect();
    if (buttonBounds.left < bounds.left) list.scrollLeft -= bounds.left-buttonBounds.left;
    else if (buttonBounds.right > bounds.right) list.scrollLeft += buttonBounds.right-bounds.right;
  }

  function bind(root) {
    const list = root.querySelector('.nba-tab-list');
    if (!list) return;
    const activate = button => {
      const hash = '#' + button.getAttribute('aria-controls');
      if (location.hash !== hash) history.pushState(null,'',hash);
      select(root,hash,true);
    };
    list.addEventListener('click',event => {
      const button = event.target.closest('[role=tab]');
      if (button) activate(button);
    });
    list.addEventListener('keydown',event => {
      const target = event.target.closest('[role=tab]');
      if (!target) return;
      const buttons = [...list.querySelectorAll('[role=tab]')];
      const current = buttons.indexOf(target), size = buttons.length;
      const index = {ArrowLeft:(current+size-1)%size, ArrowRight:(current+1)%size, Home:0, End:size-1}[event.key];
      if (index === undefined) return;
      event.preventDefault();
      activate(buttons[index]);
    });
    select(root,location.hash);
  }

  globalThis.Phase1NbaTabs = {content,layout,bind,select,seasonOf,openStats,teamGames};
})();
