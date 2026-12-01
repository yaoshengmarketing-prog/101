(() => {
  'use strict';

  const feed = new URL(document.currentScript.dataset.feed, location.href);
  const params = new URLSearchParams(location.search);
  const get = id => document.getElementById(id);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const desktop = matchMedia('(min-width: 960px)');
  const dates = new Intl.DateTimeFormat('zh-Hant-TW', { timeZone:'Asia/Taipei', dateStyle:'full' });
  const time = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Taipei', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const stamp = new Intl.DateTimeFormat('zh-Hant-TW', { timeZone:'Asia/Taipei', year:'numeric', month:'2-digit',
    day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const statuses = { live:'進行中', scheduled:'未開打', final:'已結束', postponed:'延期', cancelled:'取消', unknown:'尚未取得' };
  const rank = { live:0, scheduled:1, postponed:2, cancelled:2, unknown:2, final:3 };
  const checks = { verified:'已核對', pending:'待核對', conflict:'來源不一致', missing:'尚未取得' };
  const cardTitles = { daily:'每日賽事總覽', nba:'NBA 今日', football:'足球五大聯賽', lottery:'彩球開獎卡' };
  const missing = '<span class="market-missing">尚未取得</span>';
  const mark = '<span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>';
  let data;
  let sport = 'all';
  let dismissed = false;
  let noticeTimer;

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const localDay = date => new Date(Date.parse(date) + 8 * 3600000).toISOString().slice(0,10);
  const hm = date => time.format(new Date(date));
  const twStamp = date => stamp.format(new Date(date));
  const shortDate = date => date.slice(5).replace('-', '/');
  const source = value => value?.updatedAt ? `${esc(value.source)} · ${twStamp(value.updatedAt)} 台灣時間` : missing;
  const kickoff = game => hm(game.start);
  const when = game => {
    const date = localDay(game.start);
    const label = date === data.date ? '' : date === data.tomorrow ? '明天 ' : shortDate(date) + ' ';
    return label + kickoff(game);
  };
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
        const response = await fetch(feed);
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        if (result.schema !== 1) throw new Error('資料版本無效');
        return result;
      } catch { /* Try the adjacent script. */ }
    }
    return new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = new URL('today.js',feed);
      script.onload = () => window.__PHASE1__?.schema === 1 ? resolve(window.__PHASE1__) : reject(new Error('資料尚未取得'));
      script.onerror = reject;
      document.head.append(script);
    });
  }

  function leagueDays(date) {
    return data.leagues.map(league => ({ ...league, matches:league.games.filter(game => localDay(game.start) === date) }));
  }

  function metrics(leagues) {
    const matches = leagues.flatMap(league => league.matches);
    const next = leagues.flatMap(league => [
      ...league.games.filter(game => game.status === 'scheduled'),
      ...(league.next?.away && league.next?.home ? [league.next] : [])
    ]).sort((a,b) => Date.parse(a.start)-Date.parse(b.start))[0];
    const complete = leagues.every(league => league.schedule.status === 'ok');
    return `<dl class="metrics">
      ${[['有賽聯賽',leagues.filter(league => league.matches.length).length],
        ['比賽場次',matches.length],['進行中',matches.filter(game => game.status === 'live').length]].map(([label,value],i) =>
        `<div class="metric${i === 2 ? ' metric-live' : ''}"><dt>${label}</dt><dd>${complete ? value : '—'}</dd></div>`).join('')}
      <div class="metric-next"><dt>下一場</dt>
        <dd>${next ? `<time datetime="${esc(next.start)}">${when(next)}</time>
          <span class="next-match">${esc(next.away.name)} vs ${esc(next.home.name)}</span>
          <small>${source(next.provenance)}</small>` : '—'}</dd>
      </div>
    </dl>`;
  }

  function team(game, side) {
    const info = game[side];
    const sideIndex = side === 'away' ? 0 : 1;
    const prior = game.pregame.sides?.[sideIndex];
    const badge = info.abbreviation ? `<span class="badge" aria-hidden="true">${esc(info.abbreviation)}</span>` : '';
    const label = side === 'away' ? '客' : '主';
    const detail = `<div><strong>${esc(info.name)}</strong><small>${label}${prior?.record ? ` · <span title="${esc(prior.record.provenance.source)} · ${twStamp(prior.record.provenance.updatedAt)} 台灣時間">${prior.record.value.join('–')}</span>` : ''}
      ${(game.backToBack?.[sideIndex] ?? prior?.backToBack)?.value ? ' · 背靠背' : ''}</small></div>`;
    return `<div class="team ${side}">${side === 'away' ? badge+detail : detail+badge}</div>`;
  }

  function gameDetails(game, league) {
    if (league.sport === 'nba') {
      return `<details class="pregame-details"><summary>戰績、背靠背及賽前傷兵</summary>
        ${['away','home'].map((side,i) => {
          const prior = game.pregame.sides?.[i];
          const record = prior?.record ?? game.currentRecords?.[i];
          const backToBack = game.backToBack?.[i] ?? prior?.backToBack;
          const list = prior?.injuries?.value;
          const injured = list ? list.map(row => esc(row.name) + (row.status ? `（${esc(row.status)}）` : '')).join('、') || '來源未列傷兵' : missing;
          return `<p><b>${esc(game[side].name)}</b><br>
            ${!prior?.record && record ? '目前戰績' : '賽前戰績'} ${record ? record.value.join(' 勝 ')+' 負 · '+source(record.provenance) : missing}<br>
            背靠背 ${backToBack ? (backToBack.value ? '是' : '否')+' · '+source(backToBack.provenance) : missing}<br>
            賽前傷兵 ${injured}${list ? '<br>'+source(prior.injuries.provenance) : ''}</p>`;
        }).join('')}</details>`;
    }
    const lineup = game.pregame.lineup;
    const starters = lineup
      ? `<details class="pregame-details"><summary><span class="lineup-tag confirmed">先發已公布</span></summary>
           <p>${source(lineup.provenance)} · 首次取得 ${twStamp(lineup.firstAt)} 台灣時間</p>
           ${['away','home'].map((side,i) => `<p><b>${esc(game[side].name)}</b> ${lineup.value[i].map(esc).join('、')}</p>`).join('')}
         </details>`
      : `<p class="match-extra">先發 ${missing}</p>`;
    const stats = game.stats;
    if (game.status !== 'final') return starters;
    const statLabels = [['shots','射門'],['onTarget','射正'],['possession','控球']];
    return starters + (stats
      ? `<div class="match-extra">${statLabels.map(([key,label]) => {
        const values = stats.value.map(side => side[key]);
        return `<span>${label} ${values.map(value => value == null ? missing : value+(key === 'possession' ? '%' : '')).join(' : ')}</span>`;
      }).join('')}<small>${source(stats.provenance)}</small></div>`
      : `<p class="match-extra">射門／射正／控球 ${missing}</p>`);
  }

  function gameCard(game, league) {
    const score = game.score ? `<strong class="score" aria-label="客隊 ${game.score[0]} 比主隊 ${game.score[1]}">${game.score.join(' : ')}</strong>`
      : ['live','final'].includes(game.status) ? missing : '<span class="vs">vs</span>';
    return `<article class="match" data-status="${game.status}">
      <div class="match-top"><b>${kickoff(game)}</b>${status(game)}</div>
      <div class="matchup">${team(game,'away')}${score}${team(game,'home')}</div>
      ${gameDetails(game,league)}
      <div class="markets"><small>盤口 <span class="market-missing">尚未取得</span></small></div>
      <div class="match-foot"><small>${source(game.provenance)}</small></div></article>`;
  }

  function standings(league) {
    const table = league.standings;
    if (!table) return `<p class="standings">${league.sport === 'nba' ? '戰績' : '積分榜'} ${missing}</p>`;
    if (league.sport === 'nba') {
      return `<details class="standings"><summary>NBA 目前戰績</summary><small>${source(table.provenance)}</small>
        <ul>${table.value.toSorted((a,b) => b.wins-a.wins || a.losses-b.losses).map(row =>
          `<li>${esc(row.team.name)} · ${row.wins} 勝 ${row.losses} 負</li>`).join('')}</ul></details>`;
    }
    return `<details class="standings"><summary>積分榜</summary><small>${source(table.provenance)}</small>
      <ol>${table.value.toSorted((a,b) => (a.rank ?? Infinity)-(b.rank ?? Infinity)).map(row =>
        `<li>${esc(row.team.name)} · ${row.points ?? missing} 分</li>`).join('')}</ol></details>`;
  }

  const pinButton = league => `<button type="button" class="pin" data-pin="${league.id}" aria-pressed="${pins.has(league.id)}"
    aria-label="${pins.has(league.id) ? '取消釘選' : '釘選'} ${esc(league.name)}">${pins.has(league.id) ? '★ 已釘選' : '☆ 釘選'}</button>`;

  function leagueBlock(league, suffix = '', showStandings = true) {
    return `<section class="league" id="league-${league.id}${suffix}">
      <div class="league-head"><h3 class="league-title">${esc(league.name)}</h3>${pinButton(league)}</div>
      <div class="match-grid">${league.matches.toSorted(compare).map(game => gameCard(game,league)).join('')}</div>
      ${showStandings ? standings(league) : ''}</section>`;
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
    const active = groups(leagues,game => game.status !== 'final');
    const results = groups(leagues,game => game.status === 'final');
    const tomorrow = groups(leagueDays(data.tomorrow).filter(league => sport === 'all' || league.sport === sport),() => true);
    const wasOpen = get('tomorrow')?.open ?? desktop.matches;
    get('schedule').innerHTML = `<div class="section-head"><h2>今日賽事</h2><small>即時比分 · 客左／主右 · 台灣時間</small></div>
      ${active.map(league => leagueBlock(league)).join('')}
      ${leagues.some(league => league.schedule.status !== 'ok') ? `<p class="empty">部分賽程 ${missing}</p>` : ''}
      ${!active.length && leagues.every(league => league.schedule.status === 'ok') ? `<p class="empty">
        ${results.length ? '今天的比賽都已結束' : '今日無賽'}，<a href="#tomorrow">明天賽程見下方</a></p>` : ''}
      ${results.length ? `<div class="section-head results-title"><h2>今日結果</h2></div>${results.map(league =>
        leagueBlock(league,'-results',!active.some(item => item.id === league.id))).join('')}` : ''}
      <details class="inactive-details" id="tomorrow" ${wasOpen ? 'open' : ''}><summary>明天 · ${shortDate(data.tomorrow)}</summary>
      ${tomorrow.map(league => leagueBlock(league,'-tomorrow',false)).join('') || `<p>賽程 ${missing}</p>`}</details>`;
  }

  function renderInactive(leagues) {
    const idle = leagues.filter(league => !league.matches.length);
    const baseball = sport === 'all' || sport === 'baseball';
    const open = get('inactive-list')?.open ?? desktop.matches;
    get('inactive').innerHTML = idle.length || baseball ? `<details class="inactive-details" id="inactive-list" ${open ? 'open' : ''}>
      <summary>今日無賽／休賽中</summary>
      ${idle.map(league => `<section class="inactive-item"><div class="league-head"><h3>${esc(league.name)}</h3>${pinButton(league)}</div>
        <p>${league.schedule.status === 'ok' ? '今日無賽' : missing} · 下一場 ${league.next ? localDay(league.next.start)+' '+hm(league.next.start) : missing}</p>
        <small>${source(league.next?.provenance || league.schedule.sources[0])}</small>${standings(league)}</section>`).join('')}
      ${baseball ? '<section class="inactive-item"><h3>MLB／日職／中職</h3><p>休賽中 · 開季前上線</p><a href="/101/live/">棒球即時數據 →</a></section>' : ''}</details>` : '';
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
    const period = draw.period ? '第 '+esc(draw.period)+' 期 · ' : '';
    if (draw.id === 'fantasy5') {
      const californiaOffset = new Intl.DateTimeFormat('en', {
        timeZone:'America/Los_Angeles', timeZoneName:'longOffset'
      }).formatToParts(new Date(draw.localDate+'T20:00:00Z')).find(part => part.type === 'timeZoneName').value.slice(3);
      const expected = draw.localDate+'T18:30:00'+californiaOffset;
      return `${period}加州 ${shortDate(draw.localDate)} 開獎 · 台灣 ${shortDate(draw.taiwanDate)} 公布 ·
        ${draw.drawAt ? hm(draw.drawAt) : hm(expected)+'（官方排定）'} 台灣時間`;
    }
    const zone = draw.id === 'daily539' ? '台灣' : '香港';
    const expected = draw.id === 'daily539' ? '20:30' : '21:30';
    return `${period}${draw.localDate} ${draw.drawAt ? hm(draw.drawAt) : expected+'（官方排定）'} ${zone}時間`;
  }

  function renderLottery() {
    get('lottery').innerHTML = `<div class="section-head"><h2>彩球開獎</h2></div>
      <div class="lottery-list">${data.lottery.map(draw => `<div class="lottery-entry">
        <div class="lottery-line"><strong>${esc(draw.name)}</strong>${check(draw)}</div>
        <small>${drawDate(draw)}</small>${drawGroups(draw)}</div>`).join('')}</div>`;
    clearTimeout(noticeTimer);
    const current = Date.now();
    const observedAt = draw => Date.parse(draw.drawAt || draw.firstSeenAt);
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

  function renderHome() {
    const today = leagueDays(data.date);
    const selected = today.filter(league => sport === 'all' || league.sport === sport);
    get('date-line').textContent = dates.format(new Date(data.date+'T00:00:00+08:00')) + ' · 台灣時間';
    get('fresh').textContent = `更新 ${hm(data.generatedAt)}`;
    get('fresh').title = twStamp(data.generatedAt) + ' 台灣時間';
    const schedule = sport !== 'lottery' && sport !== 'baseball';
    get('dashboard').dataset.sport = schedule ? sport : 'lottery';
    get('dashboard').querySelector('.match-column').hidden = !schedule;
    get('highlights').hidden = !schedule;
    get('highlights').innerHTML = `<div class="section-head"><h2 id="highlights-title">今日重點</h2></div>
      ${metrics(selected)}<small>依各聯賽賽程統計 · ${hm(data.generatedAt)} 台灣時間</small>`;
    if (schedule) renderSchedule(selected);
    renderInactive(selected);
    renderLottery();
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
    const chosen = leagueDays(data.date).filter(league => focus !== 'nba' && focus !== 'football' || league.sport === focus);
    const gamesOn = leagues => leagues.flatMap(league => league.matches.map(game => ({...game,league:league.name}))).sort(compare);
    const today = gamesOn(chosen);
    const tomorrow = gamesOn(leagueDays(data.tomorrow).filter(league => focus !== 'nba' && focus !== 'football' || league.sport === focus));
    const games = [...today, ...tomorrow].slice(0,focus === 'nba' || focus === 'football' ? 7 : 5);
    root.classList.toggle('export-lottery',lotteryOnly);
    root.innerHTML = `<div class="export-brand"><div class="brand">${mark}<span>運彩 <b>101</b></span></div><span class="export-label">預覽版</span></div>
      <p class="date-line">${dates.format(new Date(data.date+'T00:00:00+08:00'))} · 台灣時間</p>
      <h1>${Object.hasOwn(cardTitles,focus) ? cardTitles[focus] : cardTitles.daily}</h1>
      ${lotteryOnly ? `<section class="export-draws">${data.lottery.map(draw => `<article class="export-draw ${draw.status === 'conflict' ? 'is-conflict' : ''}">
        <div class="export-draw-head"><h2>${esc(draw.name)}</h2>${check(draw)}</div>
        <small>${drawDate(draw)}</small>${drawGroups(draw)}</article>`).join('')}</section>`
        : `${metrics(chosen)}<section class="export-rows">${games.map(game => `<article class="export-row">
          <div><strong>${esc(game.league)}</strong><br><small>${when(game)} 開賽</small></div>
          <div class="left"><span class="team-name">${esc(game.away.name)}</span><small class="export-side">客</small></div>
          <div class="mid">${game.score?.join(' : ') ?? (['live','final'].includes(game.status) ? '<small>尚未取得</small>' : 'vs')}</div>
          <div><span class="team-name">${esc(game.home.name)}</span><small class="export-side">主</small></div>
          <div class="row-source">${status(game)}<br>${esc(game.provenance.source)}<br>${hm(game.provenance.updatedAt)} 更新</div>
          </article>`).join('') || '<p class="empty">今日賽事尚未列出，請查看首頁賽程狀態。</p>'}</section>`}
      ${!focus || focus === 'daily' ? `<section class="export-brief" aria-label="彩球摘要">${data.lottery.map(draw => {
        const groups = draw.status === 'verified' ? draw.groups.slice(0,1) : draw.groups;
        return `<div><p><strong>${esc(draw.name)}</strong>${check(draw)}</p>${groups.map(row =>
          `<p><span>${row.numbers.map(value => String(value).padStart(2,'0')).join(' · ')}
           ${row.special === null ? '' : '｜特別號 ' + row.special}</span>
           <small>${(draw.status === 'verified' ? draw.groups : [row])
            .map(group => esc(group.provenance.source) + ' ' + hm(group.provenance.updatedAt)).join('／')} 台灣時間</small></p>`).join('')}</div>`;
      }).join('')}</section>` : ''}
      <footer><p>資料更新 ${twStamp(data.generatedAt)} 台灣時間 · 數據僅供參考</p></footer>`;
  }

  function renderDialog(title,html) {
    get('dialog-title').textContent = title;
    get('dialog-content').innerHTML = html;
    get('dialog').showModal();
  }

  function setupHome() {
    const noticeKey = 'phase1-notice-' + data.lottery.map(draw => draw.localDate).join('-');
    try { dismissed = sessionStorage.getItem(noticeKey) === '1'; } catch { /* Session storage can be disabled. */ }
    renderHome();
    document.addEventListener('click', event => {
      if (event.target.closest('a[href="#tomorrow"]')) get('tomorrow').open = true;
      const button = event.target.closest('button');
      if (!button) return;
      if (button.id === 'theme') {
        saveSetting('theme',document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
        applyTheme();
      } else if (button.hasAttribute('data-close-notice')) {
        dismissed = true;
        try { sessionStorage.setItem(noticeKey,'1'); } catch { /* Session storage can be disabled. */ }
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
        const used = new Map(data.sources.map(row => [row.source,row.url]));
        renderDialog('資料來源', `<ul>${[...used].map(([name,url]) =>
          `<li><a href="${esc(url)}">${esc(name)}</a></li>`).join('')}</ul>
          <p><a href="data/sources-report.json">本批抓取紀錄</a></p>`);
      }
    });
    get('dialog').addEventListener('close',() => { get('dialog-content').textContent = ''; });
  }

  applyTheme();
  dark.addEventListener('change',applyTheme);
  const root = get('daily-card') || get('dashboard');
  loadData().then(value => {
    data = value;
    if (get('daily-card')) renderExport(root);
    else setupHome();
  }).catch(() => {
    if (get('load-error')) get('load-error').hidden = false;
    root.innerHTML = '<p class="empty">資料尚未取得</p>';
    if (get('load-error')) root.hidden = true;
  }).finally(() => root.setAttribute('aria-busy','false'));
})();
