(() => {
  'use strict';

  const tabs = [['lineup','陣容'],['players','球員'],['recent','近況'],['open','開局'],['periods','半場與各節'],['live','走地']];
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

  const noJumps = {x:0,y:0,missing:0};
  const inactive = ({status,detail}) => /缺陣|停賽|禁賽|停權|suspend/i.test(`${status} ${detail ?? ''}`);
  const uncertain = ({status}) => status === '出賽待定' || status === '出賽機率低';

  function jumpRankings(rows) {
    const players = new Map();
    for (const [index,{game,side}] of rows.entries()) {
      if (!game.tip) continue;
      const id = game.tip[side+1];
      if (!players.has(id)) players.set(id,{id,recent:0,latest:index,rate:{...noJumps}});
      const player = players.get(id);
      player.rate.y++;
      player.rate.x += Number(game.tip[0] === side);
      player.recent += Number(index < 10);
    }
    return [...players.values()].sort((a,b) => b.rate.y-a.rate.y || b.recent-a.recent || a.latest-b.latest);
  }

  function jumpSelection(rows, archive, lineup, injuries, localizedName, simulatedInjury) {
    const ranked = jumpRankings(rows);
    const [primary,backup] = ranked;
    const namesFor = id => [archive.players[id],localizedName(id)].filter(Boolean).map(playerKey);
    const mainNames = primary ? namesFor(primary.id) : [];
    const isPrimary = ({name}) => mainNames.includes(playerKey(name));
    if (simulatedInjury && mainNames.length) {
      injuries = [...injuries.filter(row => !isPrimary(row)),{name:archive.players[primary.id] ?? localizedName(primary.id),status:simulatedInjury}];
    }
    const mainInjuries = injuries.filter(isPrimary);
    const outNames = new Set(injuries.filter(inactive).map(player => playerKey(player.name)));

    const centerName = lineup?.center;
    const centerKey = playerKey(centerName);
    const centerId = lineup?.centerId ?? (centerName && Object.keys(archive.players).find(id => namesFor(id).includes(centerKey)));
    const center = centerName && {id:centerId,name:centerName,rate:ranked.find(row => row.id === centerId)?.rate ?? noJumps};
    const confirmed = lineup?.confirmed === true && lineup.players?.length === 5;
    const starters = confirmed ? lineup.players.map(playerKey) : [];
    const confirmedCenter = center && starters.includes(centerKey) ? center : null;
    const otherCenter = primary && confirmedCenter &&
      (confirmedCenter.id ? confirmedCenter.id !== primary.id : !mainNames.includes(centerKey)) ? confirmedCenter : null;
    let reason = '';
    if (mainInjuries.some(inactive)) reason = '本場缺陣';
    else if (mainInjuries.some(uncertain)) reason = '本場出賽成疑';
    else if (mainNames.length && confirmed && confirmedCenter?.id !== primary.id &&
      !starters.some(name => mainNames.includes(name))) reason = '本場沒有先發';

    if (center && !outNames.has(centerKey) && !namesFor(centerId).some(name => outNames.has(name))) {
      return {jumper:{...center,label:lineup.confirmed ? '確認先發中鋒' : '預計先發中鋒'},primary,backup,reason,otherCenter};
    }
    const active = ranked.find(row => !namesFor(row.id).some(name => outNames.has(name)));
    const jumper = active ? {...active,label:active === primary ? '本季主跳' : '本季常跳球員'} : null;
    return {jumper,primary,backup,reason,otherCenter};
  }

  function openStats(rows, archive, lineup, injuries, localizedName = () => undefined, simulatedInjury) {
    const stats = field => count(rows,({game,side}) => played(field(game,side),side));
    const tipped = rows.filter(({game,side}) => game.tip?.[0] === side);
    const jumping = jumpSelection(rows,archive,lineup,injuries,localizedName,simulatedInjury);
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
      tip:stats(game => game.tip?.[0]), ...jumping, first:stats(game => game.firstScore?.[0]),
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

  function openHtml(teams, names, archive, game, playerLabel, simulatedInjury) {
    const stats = teams.map((rows,i) => openStats(rows,archive,game.pregame?.lineup?.teams?.[i],
      game.pregame?.sides?.[i]?.injuries?.value ?? [],playerLabel,simulatedInjury));
    const player = (id, missingLabel) => escape(playerLabel(id) ?? missingLabel ?? `球員編號 ${id}`);
    const row = (label,hint,format,extra = '') => `<div class="nba-metric"><h3>${label}</h3><p>${hint}</p>${sidePair(stats.map(format))}${extra}</div>`;
    const metric = (key,label,hint) => row(label,hint,data => rate(data[key]));
    const jumperName = ({id,name}, fallback = '中鋒') => player(id,
      /\p{Script=Han}/u.test(name ?? '') && !/[a-z]/i.test(name) ? name : id ? undefined : fallback);
    const sample = ({x,y}) => {
      if (y >= minimum) return `本季跳 ${y} 場，拿到 ${x} 次開場球權`;
      return y ? `本季跳球紀錄很少（${y} 場）` : '本季沒有可核對的跳球紀錄';
    };
    const jumperRate = record => record.y >= minimum ? rate(record) :
      `<strong>累積中</strong> <span class="nba-sample">${record.y} 場</span>`;
    const alerts = stats.map(({primary,backup,reason,otherCenter},i) => {
      if (!reason && !otherCenter) return '';
      const noBackup = '本季沒有其他人跳過球';
      const details = [];
      if (reason) {
        const next = backup ? `次常跳球的是${jumperName(backup)}` : noBackup;
        const record = backup && backup.id !== otherCenter?.id ? '，' + sample(backup.rate) : '';
        details.push(`主跳${jumperName(primary)}${reason}，${next}${record}`);
      } else {
        details.push(`本季主跳是${jumperName(primary)}`);
      }
      if (otherCenter) {
        const name = jumperName(otherCenter,'');
        const center = name ? `確認先發中鋒（${name}）` : '確認先發中鋒';
        details.push(`本場較可能由${center}跳球，${sample(otherCenter.rate)}`);
        if (!reason && !backup) details.push(noBackup);
      }
      return `<p class="nba-jumper-alert"><b>${names[i]}</b><span>${details.join('。')}。</span></p>`;
    }).join('');
    const leaders = ({rows,known,missing}) => {
      const names = rows.length ? rows.map(([id,n]) => `<li>${player(id)} <b>${n} 次</b></li>`).join('') :
        '<li>沒有球員拿到</li>';
      return `${known < minimum ? '<strong>累積中</strong>' : `<ul>${names}</ul>`}${missingText(missing)}`;
    };
    const jump = metric('tip','球隊開場跳球勝率','比賽開始時，第一次跳球取得球權的比例。') +
      row('球員開場跳球勝率','採該球員本季替這隊跳球的紀錄。',({jumper}) => jumper
        ? `<small class="nba-jumper-label">${jumper.label}</small><b class="nba-jumper-name">${jumperName(jumper)}</b>${jumperRate(jumper.rate)}`
        : jumperRate(noJumps),alerts) +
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

  const marketScopes = [['本季',Infinity,10],['近 10 場',10,10],['近 5 場',5,5]];
  const shortScopes = marketScopes.slice(0,2);
  const accumulating = n => `累積中（${n} 場）`;
  const marketSection = (title,body,key) => section(title,body,' nba-market-' + key);
  const minuteValue = text => {
    const [minutes,seconds = 0] = text.split(':').map(Number);
    return minutes * 60 + seconds;
  };
  const dateUpdate = archive => archive.updatedAt ?
    `<small class="nba-market-update">${mmdd(dateOf(archive.updatedAt))} ${time.format(new Date(archive.updatedAt))} 更新</small>` : '';

  // 本場已確認或預計先發優先，缺額用最近一場可核對名單補齊。
  // 取近五場球隊比賽的總出場時間，未出賽為零。同分鐘依球員編號排序。
  function mainPlayers(rows,lineup,archive,playerNames,injuries=[]) {
    const boxes = rows.slice(0,5).map(({game,side}) => game.box?.players[side]);
    const latest = boxes.find(Boolean);
    const matches = new Map();
    for (const [id,name] of Object.entries(archive.players)) {
      for (const value of [name,playerNames?.[id]]) if (value) matches.set(playerKey(value),id);
    }
    const starters = lineup?.ids ?? (lineup?.players ?? []).map(name => matches.get(playerKey(name))).filter(Boolean);
    const unavailable = new Set(injuries.filter(inactive).map(row => matches.get(playerKey(row.name))));
    const minutes = id => sum(boxes.map(box => box?.[id] ? minuteValue(box[id][0]) : 0));
    const ranked = Object.keys(latest ?? {}).filter(id => minutes(id) > 0)
      .sort((a,b) => minutes(b)-minutes(a) || Number(a)-Number(b));
    return [...new Set([...starters,...ranked])].filter(id => !unavailable.has(id)).slice(0,5);
  }

  const chineseName = name => /\p{Script=Han}/u.test(name ?? '') && /^[\p{Script=Han}\s・．·－-]+$/u.test(name);
  function localizePlayer(archive,playerNames) {
    const players = archive?.players ?? {};
    const ids = new Map(Object.entries(players).map(([id,name]) => [playerKey(name),id]));
    return (name,{id = ids.get(playerKey(name)),onMissing} = {}) => {
      const original = name?.trim();
      if (chineseName(original) && !/^姓名(?:未對照|尚未收錄|尚未提供)$/.test(original)) return original;
      const label = playerNames?.[id];
      if (chineseName(label)) return label;
      const english = /\p{Script=Latin}/u.test(original ?? '') ? original : players[id];
      onMissing?.(english,id);
      return english || '姓名尚未提供';
    };
  }

  // 百分位採排序後的 (場數−1)×百分位，索引落在兩場之間時線性插值。
  function percentile(values,p) {
    const rows = values.toSorted((a,b) => a-b);
    const index = (rows.length-1)*p;
    const bottom = Math.floor(index);
    return rows[bottom] + (rows[Math.ceil(index)]-rows[bottom])*(index-bottom);
  }

  function playerForm(games,id) {
    const history = games.flatMap(game => {
      const box = game.box?.players.find(team => team && Object.hasOwn(team,id));
      return box ? [{game,side:game.box.players.indexOf(box),line:box[id]}] : [];
    });
    const played = history.filter(row => row.line);
    const recent = played.slice(0,5);
    const since = recent.length === 5 ? recent.at(-1).game.start : '';
    const absent = history.filter(row => row.line === null && row.game.start >= since);
    if (played.length < 10) return {recent,absent,count:played.length};

    const points = played.map(({line}) => line[2]);
    const quartiles = [0.25,0.5,0.75].map(p => percentile(points,p));
    const medians = [2,3,4,5].map(index => percentile(played.map(({line}) => line[index]),0.5));
    // 將得分中位數對到最近的 5 分整數門檻，再往上下各取一個。
    // 最低 5 分，整數線能獨立列出剛好等於門檻的場數。
    const center = Math.max(10,5*Math.round(medians[0]/5));
    const thresholds = [center-5,center,center+5].map(line =>
      [line,...[n => n > line,n => n === line,n => n < line].map(test => points.filter(test).length)]);
    return {recent,absent,count:played.length,medians,quartiles,thresholds};
  }

  function playersHtml(game,teams,names,games,archive,playerNames,catalog,disclosure) {
    const fmt = value => Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
    const match = ({game,side}) => `${mmdd(game.day)}・${escape(catalog[game.teams[1-side]]?.taiwan ?? '對手')}`;
    const cards = teams.map((rows,i) => {
      const current = game.status === 'final' && archive.games[game.espnId ?? game.id]?.box?.players[i];
      const lineup = current ? {ids:Object.keys(current).filter(id => current[id]?.[1])} : game.pregame?.lineup?.teams?.[i];
      const injuries = current ? [] : game.pregame?.sides?.[i]?.injuries?.value;
      const players = mainPlayers(rows,lineup,archive,playerNames,injuries).map(id => {
        const {recent,absent,count,medians,quartiles,thresholds} = playerForm(games,id);
        if (!count && !absent.length) return '';
        const label = playerNames?.[id];
        const name = chineseName(label) ? label : `球員編號 ${id}`;
        const appearances = recent.map(row => {
          const [minutes,starter,...stats] = row.line;
          return [match(row),minutes,starter ? '先發' : '替補',...stats];
        });
        return `<details class="nba-player-form" ${disclosure('player/' + (game.espnId ?? game.id) + '/' + id)}><summary>${escape(name)} <small>本季出賽 ${count} 場</small></summary>
          ${appearances.length ? `<h4>最近 ${appearances.length} 次出賽</h4><div class="nba-market-scroll" tabindex="0" aria-label="球員逐場數據，可左右滑動">${table(['日期與對手','出場分鐘','身分','得分','助攻','籃板','三分命中','投籃出手','三分出手'],appearances)}</div>` : ''}
          ${absent.length ? `<p>缺陣／未出賽（${absent.length} 場）</p><ul>${absent.map(row => `<li>${match(row)}</li>`).join('')}</ul>` : ''}
          ${medians ? `<p>本季各項數據的中間水準　得分 ${fmt(medians[0])}・助攻 ${fmt(medians[1])}・籃板 ${fmt(medians[2])}・三分命中 ${fmt(medians[3])}</p>
          <p>本季得分分布　較低的四分之一場次上限 ${fmt(quartiles[0])}・中間水準 ${fmt(quartiles[1])}・較高的四分之一場次下限 ${fmt(quartiles[2])}</p>
          ${table(['參考門檻（分）','高於（場）','等於（場）','低於（場）'],thresholds)}` :
          `<p>本季中間水準與得分分布　${accumulating(count)}</p>`}</details>`;
      }).filter(Boolean);
      if (!players.length) return '';
      return `<div class="nba-market-team"><h3>${names[i]}</h3>${players.join('')}</div>`;
    });
    if (!cards.some(Boolean)) return '';
    return marketSection('球員近 5 次出賽',`<p>每隊最多五人，優先列先發，其餘按近五場出場時間。排除本場確定缺陣者。點姓名可看逐場數字。${dateUpdate(archive)}</p>
      <p>另列這段期間有紀錄的未出賽場次。本季出賽滿 10 次後，才顯示各項數據的中間水準與得分分布。</p>
      <div class="nba-market-teams">${cards.join('')}</div>`,'players');
  }

  // 每筆歷史賽事按該場主隊減客隊計算，保持正負號及時段。
  function margins(game) {
    const [away,home] = game.periods;
    return [2,4,home.length].map(end => sum(home.slice(0,end))-sum(away.slice(0,end)));
  }
  function marginCounts(rows,period) {
    const counts = [0,0,0,0,0,0,0,0,0];
    for (const {game} of rows) {
      const diff = margins(game)[period], magnitude = Math.abs(diff);
      const bucket = Math.min(3,Math.floor((magnitude-1)/5));
      counts[diff === 0 ? 4 : diff > 0 ? bucket : 8-bucket]++;
    }
    return counts;
  }
  function overtime(rows) {
    const games = rows.filter(({game}) => game.periods[0].length > 4);
    const added = games.map(({game}) => game.periods.map(points => sum(points.slice(4))));
    return {count:games.length,total:rows.length,
      extra:added.length ? sum(added.map(sum))/added.length : null,
      parity:[pair => sum(pair),pair => pair[1],pair => pair[0]].map(n => added.filter(pair => n(pair)%2).length)};
  }

  const teamsByScope = (teams,names,windows,render) => `<div class="nba-market-teams">${teams.map((rows,i) =>
    `<div class="nba-market-team"><h3>${names[i]}</h3>${windows.map(([title,size,minimum]) =>
      `<h4>${title}</h4>${render(rows.slice(0,size),minimum)}`).join('')}</div>`).join('')}</div>`;

  function marginsHtml(teams,names,archive,showFinal) {
    const headers = ['分差（分）','上半場','第四節末',...(showFinal ? ['終場'] : [])];
    const labels = ['主勝 1–5','主勝 6–10','主勝 11–15','主勝 16 以上','平手','客勝 16 以上','客勝 11–15','客勝 6–10','客勝 1–5'];
    const spreads = teamsByScope(teams,names,shortScopes,(rows,minimum) => {
      if (rows.length < minimum) return `<p>${accumulating(rows.length)}</p>`;
      const counts = headers.slice(1).map((_,i) => marginCounts(rows,i));
      return `<p>共 ${rows.length} 場</p>${table(headers,labels.map((label,i) => [label,...counts.map((col,j) => i === 4 && j === 2 ? '—' : col[i])]))}`;
    });
    const extra = teamsByScope(teams,names,shortScopes,(rows,minimum) => {
      const {count,total,extra,parity} = overtime(rows);
      return `<p>延長 ${count}／${total} 場</p>` +
        (total < minimum ? `<p>${accumulating(total)}</p>` : count ? `<p>有延長的比賽平均增加 ${extra.toFixed(1)} 分</p>
          ${table(['單雙改變','場數'],['全場總分','主隊得分','客隊得分'].map((label,i) => [label,parity[i]]))}` : '');
    });
    return marketSection('分差區間',`<p>每場以當時的主隊減客隊。上半場取前兩節，第四節末取前四節。${showFinal ? '終場含延長。' : ''}${dateUpdate(archive)}</p>${spreads}`,'margins') +
      marketSection('延長賽',`<p>增加分數為所有延長時段的合計。單雙比較第四節結束與含延長的終場，新增奇數分才會改變單雙。${dateUpdate(archive)}</p>${extra}`,'overtime');
  }

  // 兩隊各以投籃出手＋0.44×罰球出手−進攻籃板＋總失誤估算回合，再取平均。
  // 每個時窗用合計回合、比賽分鐘與比分計算，延長每段五分鐘。
  function efficiency(rows) {
    let possessions = 0, minutes = 0, scored = 0, allowed = 0, count = 0;
    for (const {game,side} of rows) {
      if (!game.box?.teams.every(Boolean)) continue;
      possessions += sum(game.box.teams.map(([shots,freeThrows,rebounds,turnovers]) =>
        shots + 0.44*freeThrows - rebounds + turnovers))/2;
      minutes += 48 + 5*(game.periods[0].length-4);
      scored += game.totals[side][0];
      allowed += game.totals[1-side][0];
      count++;
    }
    return {count,values:count ? [48*possessions/minutes,100*scored/possessions,100*allowed/possessions] : []};
  }
  function firstQuarter(rows) {
    const valid = rows.filter(({game}) => sum(game.totals.map(t => t[0])) > 0);
    const share = valid.map(({game}) => sum(game.periods.map(p => p[0]))/sum(game.totals.map(t => t[0])));
    const margin = valid.map(({game,side}) => game.periods[side][0]-game.periods[1-side][0]);
    return {count:valid.length,values:valid.length ? [`${average(share.map(n => 100*n))}%`,average(margin)] : []};
  }
  function scopeTable(teams,names,labels,calculate,windows=marketScopes) {
    return `<div class="nba-market-teams">${teams.map((rows,i) => {
      const groups = windows.map(([,size,minimum]) => {
        const {count,values} = calculate(rows.slice(0,size));
        return {sample:count >= minimum ? `${count} 場` : accumulating(count),values:count >= minimum ? values : []};
      });
      return `<div class="nba-market-team"><h3>${names[i]}</h3>${table(['項目',...windows.map(w => w[0])],
        [['樣本',...groups.map(group => group.sample)],...labels.map((label,j) => [label,...groups.map(group => group.values[j] ?? '—')])])}</div>`;
    }).join('')}</div>`;
  }
  function paceHtml(teams,names,archive) {
    if (!teams.some(rows => efficiency(rows).count)) return '';
    return marketSection('節奏與攻防效率',`<p>回合用投籃出手、失誤與部分罰球估算，扣除延續原回合的進攻籃板，兩隊取同一個平均。節奏換算成每 48 分鐘，效率換算成每百回合得分或失分。${dateUpdate(archive)}</p>
      ${scopeTable(teams,names,['每 48 分鐘回合','進攻效率','防守效率'],rows => {
        const {count,values} = efficiency(rows);
        return {count,values:values.map(n => n.toFixed(1))};
      })}`,'pace');
  }

  const referenceTotal = 225;
  function resultTotals(rows,totals) {
    const groups = {taiwan:[0,0,0,0,0],international:[0,0,0,0,0],reference:[0,0,0,0,0]};
    for (const {game,id} of rows) {
      const [away,home] = game.totals.map(t => t[0]);
      if (away === home) continue;
      const lines = totals?.[id + '/' + new Date(game.start).toISOString()];
      const key = Number.isFinite(lines?.taiwan) ? 'taiwan' :
        Number.isFinite(lines?.international) ? 'international' : 'reference';
      const line = lines?.[key] ?? referenceTotal;
      const total = away+home;
      groups[key][total === line ? 4 : (home > away ? 0 : 2) + (total > line ? 0 : 1)]++;
    }
    return groups;
  }
  function resultTotalsHtml(teams,names,totals,archive) {
    const groupLabels = {taiwan:'運彩盤最後觀測',international:'國際盤最後觀測',reference:`參考門檻 ${referenceTotal} 分`};
    const columns = Object.keys(groupLabels).filter(key => key === 'reference' ||
      teams.some(rows => sum(resultTotals(rows,totals)[key])));
    const blocks = teamsByScope(teams,names,shortScopes,(rows,minimum) => {
      const counts = resultTotals(rows,totals);
      return columns.map(key => {
        const [homeOver,homeUnder,awayOver,awayUnder,equal] = counts[key];
        const count = sum(counts[key]);
        return `<div class="nba-market-result"><p><b>${groupLabels[key]}</b>・${count >= minimum ? count + ' 場' : accumulating(count)}</p>
          ${count >= minimum ? table(['結果','高於（場）','低於（場）'],[['主勝',homeOver,homeUnder],['客勝',awayOver,awayUnder]]) +
            `<p>等於門檻 ${equal} 場</p>` : ''}</div>`;
      }).join('');
    });
    return marketSection('勝負與總分',`<p>每場以當時的主客隊和含延長總分計算。優先用該場可用的運彩盤最後觀測線，其次用國際盤，缺線用固定參考門檻。三組各自計數。${dateUpdate(archive)}</p>${blocks}`,'totals');
  }

  const scoreMinimum = 8;
  const scoreRow = (label,values,calculate) => [label,...values.map(value =>
    value.length < scoreMinimum ? accumulating(value.length) : calculate(value))];

  function marginMarkets(snapshot,names) {
    if (!snapshot) return '';
    const {teams,stamp} = snapshot;
    const fullMinimum = shortScopes[0][2];
    const sampleText = (sample,minimum) => `<p>${sample < minimum ? accumulating(sample) : `共 ${sample} 場`}</p>`;
    const teamTables = render => `<div class="nba-market-teams">${teams.map((team,i) =>
      `<div class="nba-market-team"><h3>${names[i]}</h3>${render(team)}</div>`).join('')}</div>`;
    const quarters = teamTables(({sample,quarters}) => sampleText(sample,scoreMinimum) + (sample < scoreMinimum ? '' :
      table(['節次','主勝>2分','客勝>2分','其他'],quarters.map((counts,i) => [`第${i+1}節`,...counts]))));
    const bands = ['1–5','6–10','11–15','16–20','21–25','>25'];
    const full = key => teamTables(team => {
      const {sample,home,away} = team[key];
      return sampleText(sample,fullMinimum) + (sample < fullMinimum ? '' :
        table(['分差（分）','主勝（場）','客勝（場）'],bands.map((label,i) => [escape(label),home[i],away[i]])));
    });
    return `<div class="nba-margin-markets">${marketSection('單節勝分差',`<p>統計本季已收錄的例行賽，主勝、客勝指各場當時的主隊、客隊。各節分開計數，分差在 2 分以內或同分屬「其他」。表內單位為場，每隊滿 ${scoreMinimum} 場顯示。${dateUpdate({updatedAt:stamp})}</p>${quarters}`,'quarter-margin')}
      ${marketSection('勝分差',`<p>統計本季已收錄的例行賽，主勝、客勝各六個固定級距，每隊滿 ${fullMinimum} 場顯示。盤口說明未註明延長賽口徑，這裡沿用站內含延長的終場比分。</p>${full('full')}
        <details class="nba-data-details"><summary>近 10 場勝分差</summary>${full('recent')}</details>`,'full-margin')}</div>`;
  }

  function scoreMarkets(history,names,archive,line,marginHtml) {
    const quarterTotals = game => game.quarterTotals ?? game.periods[0].slice(0,4).map((score,i) => score + game.periods[1][i]);
    const totals = read => history.map(rows => rows.map(read));
    const counts = (label,values,test) => scoreRow(label,values,rows => rows.filter(test).length);
    const sampleRow = values => ['樣本（場）',...values.map(rows => rows.length)];
    const totalSection = (title,description,key,values,threshold) => {
      const rows = [sampleRow(values),scoreRow('平均（分）',values,average),
        scoreRow('中間水準（分）',values,rows => percentile(rows,.5))];
      if (Number.isFinite(threshold)) {
        rows.push(counts('高於門檻（場）',values,n => n > threshold),
          counts('等於門檻（場）',values,n => n === threshold),counts('低於門檻（場）',values,n => n < threshold));
      } else {
        rows.push(scoreRow('中間半數（分）',values,rows => [percentile(rows,.25),percentile(rows,.75)]
          .map(n => Number(n.toFixed(1))).join('–')));
      }
      return marketSection(title,`<p>${description}${Number.isFinite(threshold) ? ` 本場門檻 ${threshold} 分。` : ''}</p>
        ${table(['歷史紀錄',...names],rows)}`,'score-' + key);
    };

    const full = totals(({game}) => game.totals[0][0] + game.totals[1][0]);
    const half = totals(({game}) => sum(quarterTotals(game).slice(0,2)));
    const first = totals(({game}) => quarterTotals(game)[0]);
    const margins = totals(({game,side}) => game.periods[side][0] - game.periods[1-side][0]);
    const highest = totals(({game}) => {
      const scores = quarterTotals(game), best = Math.max(...scores);
      return scores.filter(n => n === best).length === 1 ? scores.indexOf(best) : 4;
    });
    const firstMargin = [['落後至少 3 分',n => n < -2],['落後 1–2 分',n => n === -2 || n === -1],
      ['平手',n => n === 0],['領先 1–2 分',n => n === 1 || n === 2],['領先至少 3 分',n => n > 2]];
    const highestRows = ['第1節','第2節','第3節','第4節','一樣多']
      .map((label,i) => counts(label,highest,n => n === i));
    return `<div class="nba-score-markets"><p>本季開賽前例行賽。大小、首節分差與最高分節皆為每隊滿 ${scoreMinimum} 場顯示。${dateUpdate(archive)}</p>
      ${totalSection('全場大小','兩隊終場合計，含延長。','full',full,line)}
      ${totalSection('上半場大小','兩隊第 1、2 節得分合計。','half',half)}
      ${totalSection('第1節大小','兩隊第 1 節得分合計。','first',first)}
      ${marketSection('第1節讓分與勝分差',table(['本隊首節分差',...names],
        [sampleRow(margins),...firstMargin.map(([label,test]) => counts(label + '（場）',margins,test))]),'score-margin')}
      ${marginHtml}
      ${marketSection('得分最高單節','<p>比較四節的雙方合計分數，同分最高歸入「一樣多」。</p>' +
        table(['最高分節（場）',...names],[sampleRow(highest),...highestRows]),'score-highest')}</div>`;
  }

  function content(game,archive,catalog,playerNames,names,{line = '',trailing = '',simulatedInjury,totals,disclosure = () => ''} = {}) {
    const marketMargins = marginMarkets(game.pregame?.nbaMargins,names);
    const teams = archive?.schema === 1 && archive.games ? [game.away.key,game.home.key].map(key => teamGames(archive,key)) : [];
    if (!teams.some(rows => rows.length)) return {periods:line+marketMargins+trailing};
    const label = id => playerNames?.[id];
    const id = game.espnId ?? game.id;
    const season = Object.entries(archive.games).filter(([key,row]) =>
      Date.parse(row.start) < Date.parse(game.start) || key === id && game.status === 'final')
      .sort(([,a],[,b]) => Date.parse(b.start)-Date.parse(a.start));
    const history = [game.away.key,game.home.key].map(key => season.flatMap(([id,game]) =>
      game.teams.includes(key) ? [{id,game,side:game.teams.indexOf(key)}] : []));
    const hasHistory = history.some(rows => rows.length);
    const priorHistory = history.map(rows => rows.filter(({game: row}) => Date.parse(row.start) < Date.parse(game.start)));
    const marketScores = scoreMarkets(priorHistory,names,archive,game.odds?.taiwan?.total,marketMargins);
    const recent = hasHistory ? paceHtml(history,names,archive) +
      marketSection('第一節得分占比',
        `<p>每場第一節兩隊合計分數除以含延長的終場總分，再取平均。淨勝分以本隊減對手計算。${dateUpdate(archive)}</p>
          ${scopeTable(history,names,['總分占比','淨勝分'],firstQuarter,shortScopes)}`,'first-quarter') : '';
    return {
      players:playersHtml(game,history,names,season.map(([,row]) => row),archive,playerNames,catalog,disclosure),
      recent:recentHtml(teams,names,catalog) + recent,
      open:openHtml(teams,names,archive,game,label,simulatedInjury),
      periods:parityHtml(teams,names,line) + marketScores + segmentHtml(teams,names) + leadHtml(teams,names) + trailing +
        (hasHistory ? marginsHtml(history,names,archive,!marketMargins) + resultTotalsHtml(history,names,totals,archive) : ''),
    };
  }

  const selectedTab = (items, hash) => items.find(([key]) => `#tab-${key}` === hash)?.[0] ?? items[0]?.[0];

  function layout(panels,hash,labels = tabs) {
    const items = labels.filter(([key]) => panels[key]);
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

  function bind(root,{current = () => location.hash,url = hash => hash} = {}) {
    const list = root.querySelector('.nba-tab-list');
    if (!list) return;
    const activate = button => {
      const hash = '#' + button.getAttribute('aria-controls');
      if (current() !== hash) history.pushState(null,'',url(hash));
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
    select(root,current());
  }

  globalThis.Phase1NbaTabs = {content,layout,bind,select,seasonOf,openStats,teamGames,localizePlayer,mainPlayers,playerForm,
    percentile,margins,marginCounts,overtime,efficiency,firstQuarter,resultTotals};
})();
