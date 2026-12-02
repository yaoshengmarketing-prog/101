(() => {
  'use strict';

  const feed = new URL(document.currentScript.dataset.feed, location.href);
  const params = new URLSearchParams(location.search);
  const get = id => document.getElementById(id);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const desktop = matchMedia('(min-width: 960px)');
  const time = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Taipei', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const clockSeconds = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Taipei', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
  const weekday = new Intl.DateTimeFormat('zh-Hant-TW', { timeZone:'UTC', weekday:'narrow' });
  const statuses = { live:'進行中', scheduled:'未開打', final:'已結束', postponed:'延期', cancelled:'取消', unknown:'尚未取得' };
  const rank = { live:0, scheduled:1, postponed:2, cancelled:2, unknown:2, final:3 };
  const checks = { verified:'已核對', pending:'待核對', conflict:'來源不一致', missing:'尚未取得' };
  const cardTitles = { daily:'每日賽事總覽', nba:'NBA 賽事', football:'足球五大聯賽', lottery:'最新開獎' };
  const missing = '<span class="market-missing">尚未取得</span>';
  const mark = '<span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>';
  let data;
  let update;
  const detailPreferences = new Map();
  let sport = 'all';
  let dismissed = false;
  let noticeTimer;
  const live = globalThis.Phase1Live;
  const overrides = new Map();
  const liveState = { timer:null, busy:false, failures:0, skipped:0, polling:false, at:null, started:false };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const localDay = date => new Date(Date.parse(date) + 8 * 3600000).toISOString().slice(0,10);
  const hm = date => time.format(new Date(date));
  const monthDay = date => date.slice(5).replace('-', '/');
  const shortDate = date => `${monthDay(date)}（${weekday.format(new Date(date + 'T00:00:00Z'))}）`;
  const timeStamp = date => shortDate(localDay(date)) + ' ' + hm(date);
  const teamLabel = team => esc(!team?.unmapped && /\p{Script=Han}/u.test(team?.name ?? '') ? team.name : '隊名尚未對照');
  function matchupName(team, football, tag) {
    const label = teamLabel(team);
    const [, name, alias] = football ? label.match(/^(.+?)（([^（）]+)）$/) ?? [] : [];
    return `<${tag} class="team-name">${name ?? label}</${tag}>${alias ? `<small class="team-alias">（${alias}）</small>` : ''}`;
  }

  const obtainedAt = value => update?.sources?.[value?.url] ?? value?.updatedAt;
  const source = value => {
    if (!value?.source) return missing;
    const obtained = obtainedAt(value);
    const published = update?.published?.[value.url] ?? value.publishedAt;
    return `${esc(value.source)}${obtained ? ' · 本站取得 ' + hm(obtained) : ''}${
      published ? ' · 來源發布 ' + timeStamp(published) : ''}`;
  };
  const kickoff = game => hm(game.start);
  const when = game => shortDate(localDay(game.start)) + ' ' + kickoff(game);
  const scheduleFor = league => update?.schedule?.[league.id] ?? league.schedule ?? {status:'missing',sources:[]};
  const allFinished = leagues => {
    const games = leagues.flatMap(league => league.matches);
    return games.some(game => game.status === 'final') &&
      games.every(game => ['final','cancelled'].includes(game.status)) &&
      leagues.every(league => scheduleFor(league).status === 'ok');
  };

  function freshness() {
    const last = update?.lastSuccessAt;
    const at = Date.parse(last);
    const now = Date.now();
    const stale = Number.isFinite(at) && now - at > 2*3600000;
    return `${Number.isFinite(at) ? monthDay(localDay(last)) + ' ' + hm(last) + ' 更新（台灣時間）' : '更新時間尚未取得'}
      ${stale ? '<span class="stale">資料可能過期</span>' : ''}`;
  }

  const disclosure = (key, defaultOpen = false) =>
    `data-disclosure="${esc(key)}" ${(detailPreferences.get(key) ?? defaultOpen) ? 'open' : ''}`;
  const compare = (a,b) => rank[a.status] - rank[b.status] || Date.parse(a.start) - Date.parse(b.start);
  const status = game => `<span class="status status-${game.status}">${statuses[game.status]}</span>`;

  function readSetting(key) {
    try { return localStorage.getItem('phase1-' + key); } catch { return null; }
  }
  function saveSetting(key,value) {
    try { localStorage.setItem('phase1-' + key,value); } catch { /* Local storage can be disabled. */ }
  }
  const pins = new Set((readSetting('pins') || '').split(',').filter(Boolean));

  function applyTheme() {
    const requested = get('daily-card') ? params.get('theme') : null;
    const theme = ['light','dark'].includes(requested) ? requested : readSetting('theme') || (dark.matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    const button = get('theme');
    if (button) {
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.setAttribute('aria-label', theme === 'dark' ? '切換淺色模式' : '切換深色模式');
      button.firstElementChild.textContent = theme === 'dark' ? '☀' : '☾';
    }
  }

  async function loadData() {
    if (feed.protocol !== 'file:') {
      try {
        const response = await fetch(feed, {cache:'no-store'});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        if (result.schema !== 1) throw new Error('資料版本無效');
        return result;
      } catch { /* Try the adjacent script. */ }
    }
    return new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = new URL('today.js',feed);
      script.onload = () => {
        script.remove();
        if (window.__PHASE1__?.schema === 1) resolve(window.__PHASE1__);
        else reject(new Error('資料尚未取得'));
      };
      script.onerror = error => { script.remove(); reject(error); };
      document.head.append(script);
    });
  }

  async function loadUpdate() {
    if (feed.protocol === 'file:') return null;
    try {
      const response = await fetch(new URL('status.json',feed),{cache:'no-store'});
      return response.ok ? await response.json() : null;
    } catch { return null; }
  }

  // 即時比分（訪客瀏覽器直接向 ESPN 取得）只覆蓋比分、狀態與比賽進度，隊名等其他欄位維持靜態資料。
  const effective = game => live ? live.effective(game,overrides.get(game.id)) : game;
  function leagueDays(date) {
    return data.leagues.map(league => {
      const games = league.games.map(effective);
      return { ...league, games, matches:games.filter(game => localDay(game.start) === date) };
    });
  }

  function metrics(leagues) {
    const matches = leagues.flatMap(league => league.matches);
    const next = leagues.flatMap(league => [
      ...league.games.filter(game => game.status === 'scheduled'),
      ...(league.next?.away && league.next?.home ? [league.next] : [])
    ]).sort((a,b) => Date.parse(a.start)-Date.parse(b.start))[0];
    const complete = leagues.every(league => scheduleFor(league).status === 'ok');
    return `<dl class="metrics">
      ${[['有賽聯賽',leagues.filter(league => league.matches.length).length],
        ['比賽場次',matches.length],['進行中',matches.filter(game => game.status === 'live').length]].map(([label,value],i) =>
        `<div class="metric${i === 2 ? ' metric-live' : ''}"><dt>${label}</dt><dd>${complete ? value : '—'}</dd></div>`).join('')}
      <div class="metric-next"><dt>下一場</dt>
        <dd>${next ? `<time datetime="${esc(next.start)}">${when(next)}</time>
          <span class="next-match">${teamLabel(next.away)} vs ${teamLabel(next.home)}</span>
          <small>${source(next.provenance)}</small>` : '—'}</dd>
      </div>
    </dl>`;
  }

  function team(game, side, football) {
    const info = game[side];
    const sideIndex = side === 'away' ? 0 : 1;
    const prior = game.pregame.sides?.[sideIndex];
    const badge = info.abbreviation ? `<span class="badge" aria-hidden="true">${esc(info.abbreviation)}</span>` : '';
    const label = side === 'away' ? '客' : '主';
    const detail = `<div>${matchupName(info,football,'strong')}<small>${label}${prior?.record ? ` · ${prior.record.value.join('–')}` : ''}
      ${(game.backToBack?.[sideIndex] ?? prior?.backToBack)?.value ? ' · 背靠背' : ''}</small></div>`;
    return `<div class="team ${side}">${side === 'away' ? badge+detail : detail+badge}</div>`;
  }

  function gameDetails(game, league) {
    const key = [league.id,localDay(game.start),game.away.key,game.home.key].join('/');
    if (league.sport === 'nba') {
      const sides = ['away','home'].map((side,i) => {
        const prior = game.pregame.sides?.[i];
        const record = prior?.record ?? game.currentRecords?.[i];
        const backToBack = game.backToBack?.[i] ?? prior?.backToBack;
        const list = prior?.injuries?.value;
        const lines = [
          record ? (prior?.record ? '賽前戰績 ' : '目前戰績 ') + record.value.join(' 勝 ') + ' 負' : '',
          backToBack ? '背靠背 ' + (backToBack.value ? '是' : '否') : '',
          list ? '賽前傷兵 ' + (list.map(row => esc(row.name) + (row.status ? '（' + esc(row.status) + '）' : '')).join('、') || '來源未列傷兵') : ''
        ].filter(Boolean);
        return lines.length ? `<p><b>${teamLabel(game[side])}</b><br>${lines.join('<br>')}</p>` : '';
      }).join('');
      return sides ? `<details class="pregame-details" ${disclosure(key)}>
        <summary>戰績、背靠背及賽前傷兵</summary>${sides}</details>` : '';
    }
    const lineup = game.pregame.lineup;
    const starters = lineup
      ? `<details class="pregame-details" ${disclosure(key)}><summary><span class="lineup-tag confirmed">先發已公布</span></summary>
           ${['away','home'].map((side,i) => `<p><b>${teamLabel(game[side])}</b> ${lineup.value[i].map(esc).join('、')}</p>`).join('')}
         </details>`
      : game.status === 'scheduled' && Date.parse(game.start) > Date.now() && update?.lineupFailures?.includes(game.id)
        ? '<p class="match-extra">先發 本次更新未取得</p>' : '';
    if (game.status !== 'final' || !game.stats) return starters;
    const stats = [['shots','射門'],['onTarget','射正'],['possession','控球']].flatMap(([key,label]) => {
      const values = game.stats.value.map(side => side[key]);
      if (values.every(value => value == null)) return [];
      return `<span>${label} ${values.map(value => value == null ? '—' : value+(key === 'possession' ? '%' : '')).join(' : ')}</span>`;
    });
    return starters + (stats.length ? `<div class="match-extra">${stats.join('')}</div>` : '');
  }

  function gameCard(game, league) {
    const score = game.score ? `<strong class="score" aria-label="客隊 ${game.score[0]} 比主隊 ${game.score[1]}">${game.score.join(' : ')}</strong>`
      : ['live','final'].includes(game.status) ? missing : '<span class="vs">vs</span>';
    const progress = game.status === 'live' && game.liveDetail ? `<span class="live-detail">${esc(game.liveDetail)}</span>` : '';
    return `<article class="match" data-status="${game.status}" data-game="${esc(game.id)}">
      <div class="match-top"><b>${kickoff(game)}</b><span class="match-state">${progress}${status(game)}</span></div>
      <div class="matchup">${team(game,'away',league.sport === 'football')}${score}${team(game,'home',league.sport === 'football')}</div>
      ${gameDetails(game,league)}
      </article>`;
  }

  const east = new Set('ATL BOS BKN CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' '));

  function standings(league) {
    const table = league.standings;
    if (!table) return `<p class="standings">${league.sport === 'nba' ? '戰績' : '積分榜'} ${missing}</p>`;
    const grid = (rows, fields, heading = '') => `${heading ? '<h4>' + heading + '</h4>' : ''}
      <div class="standings-table"><table><thead><tr><th scope="col">名次</th><th scope="col">隊伍</th>
      ${fields.map(([,label]) => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows.map((row,index) =>
        `<tr><td>${row.rank ?? index+1}</td><th scope="row">${teamLabel(row.team)}</th>
          ${fields.map(([key]) => `<td>${esc(row[key] ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    const label = league.sport === 'nba' ? 'NBA 目前戰績' : '積分榜';
    let content;
    if (league.sport === 'nba') {
      const optional = [['home','主場'],['away','客場'],['lastTen','近 10 場']].filter(([key]) => table.value.some(row => row[key]));
      content = [['east','東區'],['west','西區']].map(([group,title]) => {
        const rows = table.value.filter(row => (row.conference ?? (east.has(row.team.key) ? 'east' : 'west')) === group);
        rows.sort((a,b) => (a.rank ?? Infinity)-(b.rank ?? Infinity) || b.wins/(b.wins+b.losses || 1) - a.wins/(a.wins+a.losses || 1));
        return rows.length ? grid(rows,[['wins','勝'],['losses','負'],...optional],title) : '';
      }).join('');
    } else {
      const rows = table.value.toSorted((a,b) => (a.rank ?? Infinity)-(b.rank ?? Infinity));
      content = grid(rows,[['played','賽'],['wins','勝'],['draws','和'],['losses','負'],['goalsFor','進'],
        ['goalsAgainst','失'],['difference','差'],['points','分']]);
    }
    return `<details class="standings" ${disclosure(league.id + '/standings')}><summary>${label}</summary>
      ${content}</details>`;
  }

  function leagueSources(league, showStandings = true) {
    const publishers = new Map();
    const matchSources = league.matches.flatMap(game => [
      game.provenance,game.stats?.provenance,game.pregame.lineup?.provenance,
      ...[...(game.backToBack ?? []),...(game.pregame.sides ?? []).flatMap(side => [
        side.record,side.injuries,side.backToBack
      ]),...(game.currentRecords ?? [])].map(record => record?.provenance)
    ]);
    const values = [...matchSources,showStandings ? league.standings?.provenance : null,
      ...(!league.matches.length ? [league.next?.provenance,...scheduleFor(league).sources] : [])];
    const time = item => Date.parse(obtainedAt(item)) || 0;
    for (const value of values.filter(Boolean)) {
      if (!publishers.has(value.source) || time(value) > time(publishers.get(value.source))) publishers.set(value.source,value);
    }
    return publishers.size ? `<p class="league-sources">${[...publishers.values()].map(source).join('／')}</p>` : '';
  }

  const pinButton = league => `<button type="button" class="pin" data-pin="${league.id}" aria-pressed="${pins.has(league.id)}"
    aria-label="${pins.has(league.id) ? '取消釘選' : '釘選'} ${esc(league.name)}">${pins.has(league.id) ? '★ 已釘選' : '☆ 釘選'}</button>`;

  function leagueBlock(league, suffix = '', showStandings = true) {
    return `<section class="league" id="league-${league.id}${suffix}">
      <div class="league-head"><h3 class="league-title">${esc(league.name)}</h3>${pinButton(league)}</div>
      <div class="match-grid">${league.matches.toSorted(compare).map(game => gameCard(game,league)).join('')}</div>
      ${showStandings ? standings(league) : ''}${leagueSources(league,showStandings)}</section>`;
  }

  function leagueSort(a,b) {
    const first = league => league.matches.toSorted(compare)[0];
    const x = first(a), y = first(b);
    return Number(pins.has(b.id))-Number(pins.has(a.id)) || rank[x.status]-rank[y.status] ||
      (x.status === 'scheduled' ? Date.parse(x.start)-Date.parse(y.start) : 0);
  }

  function renderSchedule(leagues) {
    const pinned = data.leagues.filter(league => pins.has(league.id));
    get('pins').classList.toggle('pins-empty',!pinned.length);
    get('pins').innerHTML = `<h2 id="pin-title">我的釘選聯賽</h2>${pinned.map(league =>
      `<span class="pin-chip">${esc(league.name)} <button type="button" class="chip-remove" data-pin="${league.id}" aria-label="取消釘選 ${esc(league.name)}">×</button></span>`).join('') || '<small>尚未釘選</small>'}`;
    const groups = (items,include) => items.map(league =>
      ({ ...league, matches:league.matches.filter(include) })).filter(league => league.matches.length).sort(leagueSort);
    const isResult = game => ['final','cancelled'].includes(game.status);
    const active = groups(leagues,game => !isResult(game));
    const results = groups(leagues,isResult);
    const tomorrow = groups(leagueDays(data.tomorrow).filter(league => sport === 'all' || league.sport === sport),() => true);
    const finished = allFinished(leagues);
    const tomorrowBlock = `<details class="inactive-details" id="tomorrow" ${disclosure('tomorrow',finished || !active.length && !results.length || desktop.matches)}>
      <summary>明天 · ${shortDate(data.tomorrow)}</summary>
      ${tomorrow.map(league => leagueBlock(league,'-tomorrow',false)).join('') ||
        `<p>${leagues.every(league => scheduleFor(league).status === 'ok') ? '明天無賽' : '賽程 ' + missing}</p>`}</details>`;
    const resultBlocks = results.map(league =>
      leagueBlock(league,'-results',!active.some(item => item.id === league.id))).join('');
    const resultsBlock = results.length ? `<details class="inactive-details results-title" ${disclosure('results',!finished)}>
      <summary>今日結果</summary>${resultBlocks}</details>` : '';
    get('schedule').innerHTML = `<div class="section-head"><h2>${finished ? '賽程與賽果' : '今日賽事'}</h2><small>每 15 分鐘檢查、資料有變才更新 · 客左／主右 · 台灣時間<span class="live-note" id="live-note"${liveState.polling ? '' : ' hidden'}>${liveNote()}</span></small></div>
      ${active.map(league => leagueBlock(league)).join('')}
      ${leagues.some(league => scheduleFor(league).status !== 'ok') ? `<p class="empty">部分賽程 ${missing}</p>` : ''}
      ${!active.length && !results.length && leagues.every(league => scheduleFor(league).status === 'ok')
        ? '<p class="empty">今日無賽</p>' : ''}
      ${finished ? tomorrowBlock + resultsBlock : resultsBlock + tomorrowBlock}`;
  }

  function renderInactive(leagues) {
    const idle = leagues.filter(league => !league.matches.length);
    const baseball = sport === 'all' || sport === 'baseball';
    get('inactive').innerHTML = idle.length || baseball ? `<details class="inactive-details" id="inactive-list" ${disclosure('inactive',desktop.matches)}>
      <summary>今日無賽／休賽中</summary>
      ${idle.map(league => `<section class="inactive-item"><div class="league-head"><h3>${esc(league.name)}</h3>${pinButton(league)}</div>
        <p>${scheduleFor(league).status === 'ok' ? '今日無賽' : missing} · 下一場 ${league.next ? when(league.next) : missing}</p>
        ${standings(league)}${leagueSources(league)}</section>`).join('')}
      ${baseball ? '<section class="inactive-item"><h3>MLB／日職／中職</h3><p>休賽中 · 開季前上線</p><a href="/101/live/">棒球數據（試營運） →</a></section>' : ''}</details>` : '';
  }

  const ball = (value, special = false) => `<span class="ball${special ? ' special' : ''}">${String(value).padStart(2,'0')}</span>`;
  const balls = draw => `<span class="balls">${draw.numbers.map(value => ball(value)).join('')}
    ${draw.special === null ? '' : `<span class="export-special"><small>特別號</small>${ball(draw.special,true)}</span>`}</span>`;
  const check = draw => `<span class="lineup-tag draw-status ${draw.status === 'verified' ? 'confirmed' :
    draw.status === 'conflict' ? 'status-postponed' : draw.status === 'pending' ? 'status-scheduled' : 'market-missing'}">${checks[draw.status]}</span>`;

  function drawGroups(draw) {
    if (!draw.groups.length) return '';
    if (draw.status === 'verified') return `<div class="draw-group">${balls(draw.groups[0])}
      ${draw.groups.map(row => `<small>${source(row.provenance)}</small>`).join('')}</div>`;
    return draw.groups.map(row => `<div class="draw-group">${balls(row)}
      <small>${source(row.provenance)}${draw.status === 'conflict' && row.period ? ' · 第 '+esc(row.period)+' 期' : ''}</small></div>`).join('');
  }

  function drawDate(draw) {
    if (!draw.localDate) return '';
    const period = draw.period ? '第 '+esc(draw.period)+' 期 · ' : '期號尚未取得 · ';
    if (draw.id === 'fantasy5') {
      return `${period}加州 ${shortDate(draw.localDate)} 開獎（當地 18:30 截止後）・台灣 ${shortDate(draw.taiwanDate)} 公布`;
    }
    const expected = draw.id === 'daily539' ? '20:30' : '21:30';
    return `${period}${shortDate(draw.localDate)} ${draw.drawAt ? hm(draw.drawAt) : expected+'（官方排定）'} 台灣時間`;
  }

  const lotteryNames = {daily539:'今彩 539',marksix:'六合彩',fantasy5:'天天樂'};
  const drawNumbers = row => row.numbers.map(value => String(value).padStart(2,'0')).join(' ') +
    (row.special === null ? '' : ' ＋ ' + String(row.special).padStart(2,'0'));
  const compactDrawDate = draw => draw.localDate ? (draw.period ? '第 '+esc(draw.period)+' 期' : '期號尚未取得') +
    ' · ' + shortDate(draw.localDate) + (draw.id === 'fantasy5' ? ' 加州' : '') : '';

  function renderLatestDraws() {
    get('latest-draws').innerHTML = `<h2>最新開獎</h2>${data.lottery.map(draw => {
      const groups = draw.status === 'verified' ? draw.groups.slice(0,1) : draw.groups;
      const numbers = groups.map(drawNumbers).join('／');
      return `<a href="#lottery" data-show-lottery><strong>${lotteryNames[draw.id]}</strong>
        <span>${compactDrawDate(draw)}</span><b>${numbers || missing}</b>
        ${['pending','conflict'].includes(draw.status) ? ' · ' + checks[draw.status] : ''}</a>`;
    }).join('')}`;
  }

  function renderLottery() {
    get('lottery').innerHTML = `<div class="section-head"><h2>彩球開獎</h2></div>
      <div class="lottery-list">${data.lottery.map(draw => `<div class="lottery-entry">
        <div class="lottery-line"><strong>${esc(draw.name)}</strong>${check(draw)}</div>
        <small>${drawDate(draw)}</small>${drawGroups(draw)}</div>`).join('')}</div>`;
    clearTimeout(noticeTimer);
    const current = Date.now();
    const observedAt = draw => Date.parse(draw.drawAt || update?.firstSeen?.[draw.id + '/' + draw.localDate] || draw.firstSeenAt);
    const noticeDuration = 4*3600000;
    const recent = dismissed ? [] : data.lottery.filter(draw => {
      const age = current - observedAt(draw);
      return draw.status !== 'missing' && draw.taiwanDate === data.date && age >= 0 && age < noticeDuration;
    });
    if (recent.length) {
      const expire = Math.min(...recent.map(draw => observedAt(draw) + noticeDuration));
      noticeTimer = setTimeout(renderLottery, Math.max(1,expire-current));
    }
    const close = '<button class="theme" type="button" data-close-notice aria-label="關閉開獎提示">×</button>';
    get('recent-top').innerHTML = recent.length ? `<a href="#lottery">● ${recent.map(draw => esc(draw.name)).join('、')} 開獎結果已更新 →</a>${close}` : '';
  }

  function cardUrl(focus) {
    const query = new URLSearchParams({ theme:document.documentElement.dataset.theme });
    if (focus !== 'daily') query.set('focus',focus);
    return 'card/daily-card.html?' + query;
  }

  function liveNote() {
    return ' · <b>比分每 30 秒自動更新</b>' + (liveState.at ? '（' + clockSeconds.format(liveState.at) + ' 更新）' : '');
  }

  function renderHome() {
    const today = leagueDays(data.date);
    const selected = today.filter(league => sport === 'all' || league.sport === sport);
    get('date-line').textContent = shortDate(data.date) + ' · 台灣時間';
    get('fresh').innerHTML = freshness();
    const schedule = sport !== 'lottery' && sport !== 'baseball';
    get('dashboard').dataset.sport = schedule ? sport : 'lottery';
    get('dashboard').querySelector('.match-column').hidden = !schedule;
    get('highlights').hidden = !schedule;
    get('highlights').innerHTML = `<div class="section-head"><h2 id="highlights-title">今日重點</h2></div>
      ${metrics(selected)}<small>每 15 分鐘檢查、資料有變才更新 · 台灣時間</small>`;
    if (schedule) renderSchedule(selected);
    renderInactive(selected);
    renderLottery();
    renderLatestDraws();
    get('lottery').hidden = !['all','lottery'].includes(sport);
    get('recent-top').hidden = get('lottery').hidden;
    get('feature').hidden = sport === 'baseball';
    get('feature').innerHTML = `<div class="section-head"><h2>今日圖卡</h2></div>
      <div class="feature-row">${Object.entries(cardTitles).map(([focus,title]) =>
        `<button type="button" class="thumbnail" data-focus="${focus}"><small>運彩 101</small><strong>${title}</strong>
          <span class="mini-score">${shortDate(data.date)} · 預覽版</span></button>`).join('')}</div>`;
  }

  function renderExport(root) {
    const focus = params.get('focus');
    const lotteryOnly = focus === 'lottery';
    const filtered = date => leagueDays(date).filter(league => !['nba','football'].includes(focus) || league.sport === focus);
    const finished = allFinished(filtered(data.date));
    const upcoming = finished || !filtered(data.date).some(league => league.matches.length) &&
      filtered(data.tomorrow).some(league => league.matches.length);
    const listingDate = upcoming ? data.tomorrow : data.date;
    const allGames = filtered(listingDate).flatMap(league => league.matches.map(game => ({...game,league:league.name,sport:league.sport}))).sort(compare);
    const pageSize = 5;
    const pageCount = Math.max(1,Math.ceil(allGames.length/pageSize));
    const page = Math.max(1,Math.min(pageCount,Math.trunc(Number(params.get('page'))) || 1));
    const games = allGames.slice((page-1)*pageSize,page*pageSize);
    const pageLink = (number,label) => {
      const query = new URLSearchParams(params);
      query.set('page',number);
      return `<a href="?${esc(query)}">${label}</a>`;
    };
    const hasDraws = !['nba','football','lottery'].includes(focus);
    const pageLeagues = filtered(listingDate).map(league => ({
      ...league,matches:games.filter(game => game.league === league.name)
    })).filter(league => league.matches.length);
    root.classList.toggle('export-lottery',lotteryOnly);
    root.innerHTML = `<div class="export-brand"><div class="brand">${mark}<span>運彩 <b>101</b></span></div><span class="export-label">預覽版</span></div>
      ${lotteryOnly ? '' : `<p class="date-line">${shortDate(listingDate)} · 台灣時間</p>`}
      <h1>${lotteryOnly ? cardTitles.lottery : (upcoming ? '明天賽程' : '今日賽事') + (['nba','football'].includes(focus) ? ' · ' + cardTitles[focus] : '')}</h1>
      ${lotteryOnly ? `<section class="export-draws">${data.lottery.map(draw => `<article class="export-draw ${draw.status === 'conflict' ? 'is-conflict' : ''}">
        <div class="export-draw-head"><h2>${esc(draw.name)}</h2>${check(draw)}</div>
        <small>${drawDate(draw)}</small>${drawGroups(draw)}</article>`).join('')}</section>`
        : `<div class="export-pagination"><strong>${upcoming ? '明天' : '今天'}共 ${allGames.length} 場</strong><span>本張 ${games.length} 場</span>
          ${pageCount > 1 ? `<span>第 ${page}／${pageCount} 張</span>
            ${page > 1 ? pageLink(page-1,'上一張') : ''}${page < pageCount ? pageLink(page+1,'下一張') : ''}` : ''}
          </div><section class="export-rows">${games.map(game => `<article class="export-row">
          <div><strong>${esc(game.league)}</strong><br><small>${kickoff(game)} 開賽</small></div>
          <div class="left">${matchupName(game.away,game.sport === 'football','span')}<small class="export-side">客</small></div>
          <div class="mid">${game.score?.join(' : ') ?? (['live','final'].includes(game.status) ? '<small>尚未取得</small>' : 'vs')}</div>
          <div>${matchupName(game.home,game.sport === 'football','span')}<small class="export-side">主</small></div>
          <div class="row-source">${status(game)}</div>
          </article>`).join('') || '<p class="empty">此日賽程尚未列出，請查看首頁賽程狀態。</p>'}</section>`}
      ${hasDraws ? `<section class="export-brief"><h2>最新開獎</h2>${data.lottery.map(draw => {
        const groups = draw.status === 'verified' ? draw.groups.slice(0,1) : draw.groups;
        return `<div><p><strong>${lotteryNames[draw.id]}</strong> <span>${compactDrawDate(draw)}</span>${check(draw)}</p>
          ${groups.map(row => `<p><span>${drawNumbers(row)}</span>
          <small>${(draw.status === 'verified' ? draw.groups : [row]).map(group => source(group.provenance)).join('／')}</small></p>`).join('')}</div>`;
      }).join('')}</section>` : ''}
      <footer>${pageLeagues.length ? `<div class="export-sources">${pageLeagues.map(league =>
        `<div><strong>${esc(league.name)}</strong>${leagueSources(league,false)}</div>`).join('')}</div>` : ''}
        <p>${freshness()} · 每 15 分鐘檢查、資料有變才更新</p><p>本站僅提供賽事與開獎資訊，不提供、不媒介任何投注。</p></footer>`;
  }

  function renderDialog(title,html) {
    get('dialog-title').textContent = title;
    get('dialog-content').innerHTML = html;
    get('dialog').showModal();
  }

  const noticeKey = () => 'phase1-notice-' + data.lottery.map(draw => draw.localDate).join('-');
  function syncNotice() {
    try { dismissed = sessionStorage.getItem(noticeKey()) === '1'; } catch { /* Session storage can be disabled. */ }
  }

  function setupHome() {
    syncNotice();
    renderHome();
    document.addEventListener('click', event => {
      const disclosureNode = event.target.closest('summary')?.parentElement;
      if (disclosureNode?.dataset.disclosure && !event.target.closest('a,button')) {
        detailPreferences.set(disclosureNode.dataset.disclosure,!disclosureNode.open);
      }
      if (event.target.closest('[data-show-lottery]') && get('lottery').hidden) {
        event.preventDefault();
        document.querySelector('button[data-sport="lottery"]').click();
        location.hash = 'lottery';
        get('lottery').scrollIntoView();
      }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.id === 'theme') {
        saveSetting('theme',document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
        applyTheme();
      } else if (button.hasAttribute('data-close-notice')) {
        dismissed = true;
        try { sessionStorage.setItem(noticeKey(),'1'); } catch { /* Session storage can be disabled. */ }
        renderLottery();
      } else if (button.dataset.pin) {
        const id = button.dataset.pin;
        if (pins.has(id)) pins.delete(id);
        else pins.add(id);
        saveSetting('pins',[...pins].join(','));
        renderHome();
        document.querySelector(`button.pin[data-pin="${CSS.escape(id)}"]`)?.focus({preventScroll:true});
      } else if (button.dataset.sport) {
        sport = button.dataset.sport === 'basketball' ? 'nba' : button.dataset.sport;
        document.querySelectorAll('[data-sport][aria-pressed]').forEach(item => item.setAttribute('aria-pressed',String(item === button)));
        renderHome();
      } else if (button.dataset.focus) {
        const focus = button.dataset.focus;
        const url = cardUrl(focus);
        renderDialog(cardTitles[focus],`<div class="card-preview"><iframe title="${cardTitles[focus]}" src="${esc(url)}"></iframe></div><a href="${esc(url)}">開啟完整圖卡 →</a>`);
      } else if (button.dataset.info) {
        const pages = [
          ['NBA 官方傷兵報告','https://official.nba.com/nba-injury-report-2026-27-season/'],
          ['ESPN NBA','https://www.espn.com/nba/scoreboard'],
          ['ESPN 足球','https://www.espn.com/soccer/scoreboard'],
          ['CBS Sports','https://www.cbssports.com/nba/standings/'],
          ['Basketball Reference','https://www.basketball-reference.com/leagues/'],
          ['FotMob','https://www.fotmob.com/leagues'],
          ['台灣彩券','https://www.taiwanlottery.com/lotto/result/daily_cash'],
          ['香港賽馬會','https://bet.hkjc.com/ch/marksix/results'],
          ['加州彩券','https://www.calottery.com/draw-games/fantasy-5'],
          ['星彩網','https://star539.com/'],
          ['樂透導航','https://www.lottonavi.com/'],
          ['Lottery.net','https://www.lottery.net/california/fantasy-5/numbers'],
          ['LotteryUSA','https://www.lotteryusa.com/california/fantasy-5/']
        ];
        renderDialog('資料來源', `<p>每 15 分鐘檢查一次，有變動才更新。</p><ul>${pages.map(([name,url]) =>
          `<li><a href="${esc(url)}">${esc(name)}</a></li>`).join('')}</ul>`);
      }
    });
    get('dialog').addEventListener('close',() => { get('dialog-content').textContent = ''; });
  }

  // ---- 即時比分 ----
  // 只在有比賽進行中、或 15 分鐘內開打時，每 30 秒向 ESPN 查一次；分頁在背景、或比賽都結束時不發任何請求。
  // 抓不到就靜默維持原本的靜態資料（每 15 分鐘更新那份）。
  async function fetchScoreboard(url) {
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(),10000);
    try {
      const response = await fetch(url,{signal:control.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  function patchCards(ids) {
    for (const id of ids) {
      const league = data.leagues.find(item => item.games.some(game => game.id === id));
      const game = league && effective(league.games.find(item => item.id === id));
      if (!game) continue;
      const fresh = document.createElement('div');
      fresh.innerHTML = gameCard(game,league);
      const next = fresh.firstElementChild;
      document.querySelectorAll(`.match[data-game="${CSS.escape(id)}"]`).forEach(card => {
        const oldScore = card.querySelector('.matchup > .score')?.textContent;
        card.querySelector('.match-top').replaceWith(next.querySelector('.match-top').cloneNode(true));
        const score = card.querySelector('.matchup > .score, .matchup > .vs, .matchup > .market-missing');
        const replacement = next.querySelector('.matchup > .score, .matchup > .vs, .matchup > .market-missing').cloneNode(true);
        score.replaceWith(replacement);
        if (oldScore && replacement.textContent !== oldScore) {
          replacement.classList.add('score-changed');
          replacement.addEventListener('animationend',() => replacement.classList.remove('score-changed'),{once:true});
        }
      });
    }
  }

  function showLiveNote(show) {
    liveState.polling = show;
    const note = get('live-note');
    if (note) { note.hidden = !show; note.innerHTML = liveNote(); }
  }

  async function liveTick() {
    if (!live || !data || document.hidden || liveState.busy) return;
    const games = data.leagues.flatMap(league => league.games.map(effective));
    const urls = live.targets(games,Date.now());
    if (!urls.length) { showLiveNote(false); return; }
    // 連續失敗 5 次後放慢成每 2 分鐘試一次，不浪費訪客流量。
    if (liveState.failures >= 5 && ++liveState.skipped < 4) return;
    liveState.skipped = 0;
    liveState.busy = true;
    try {
      const results = await Promise.allSettled(urls.map(async url =>
        live.parse(await fetchScoreboard(url),url.includes('/basketball/') ? 'nba' : 'football')));
      const events = new Map();
      for (const result of results) if (result.status === 'fulfilled') for (const [id,event] of result.value) events.set(id,event);
      if (!events.size) { liveState.failures++; if (liveState.failures >= 3) showLiveNote(false); return; }
      liveState.failures = 0;
      liveState.at = new Date();
      let reorder = false;
      const changed = [];
      for (const league of data.leagues) for (const game of league.games) {
        const next = live.overlay(game,events.get(game.id));
        if (!next) continue;
        const before = effective(game);
        overrides.set(game.id,next);
        const after = effective(game);
        if (after.status !== before.status) reorder = true;
        else if (after.status === 'live' && (JSON.stringify(after.score) !== JSON.stringify(before.score) || after.liveDetail !== before.liveDetail)) changed.push(game.id);
      }
      // 有比賽換了狀態（開打、結束）時，整頁重排；只有比分或時間變動時，只更新那張卡，不影響展開中的區塊。
      if (reorder) renderHome();
      else patchCards(changed);
      showLiveNote(true);
    } catch { /* 靜默維持靜態資料 */ }
    finally { liveState.busy = false; }
  }

  function startLive() {
    if (!live || liveState.started) return;
    liveState.started = true;
    const start = () => { if (!liveState.timer) { liveState.timer = setInterval(liveTick,live.interval); liveTick(); } };
    const stop = () => { clearInterval(liveState.timer); liveState.timer = null; };
    document.addEventListener('visibilitychange',() => document.hidden ? stop() : start());
    if (!document.hidden) start();
  }

  applyTheme();
  dark.addEventListener('change',applyTheme);
  const root = get('daily-card') || get('dashboard');
  async function refresh(initial = false) {
    const [snapshot,status] = await Promise.all([loadData(),loadUpdate()]);
    const previousNotice = data && noticeKey();
    data = snapshot;
    if (status?.date === data.date) update = status;
    else if (update?.date !== data.date) update = null;
    if (get('daily-card')) renderExport(root);
    else if (initial) setupHome();
    else {
      if (noticeKey() !== previousNotice) syncNotice();
      renderHome();
    }
  }

  refresh(true).catch(() => {
    if (get('load-error')) {
      get('load-error').hidden = false;
      root.hidden = true;
    } else root.innerHTML = '<p class="empty">資料尚未取得</p>';
  }).finally(() => {
    root.setAttribute('aria-busy','false');
    if (feed.protocol === 'file:') return;
    if (data && !get('daily-card')) startLive();
    async function poll() {
      try {
        await refresh(!data);
        if (get('load-error')) get('load-error').hidden = true;
        root.hidden = false;
      } catch {
        if (data && get('fresh')) get('fresh').innerHTML = freshness();
        if (data && get('daily-card')) renderExport(root);
      } finally { setTimeout(poll,5*60000); }
    }
    setTimeout(poll,5*60000);
  });
})();
