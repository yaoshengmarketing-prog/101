(() => {
  'use strict';

  // 用 htmlpreview.github.io 預覽分支時，資料改從 GitHub 原始檔讀取（正式網站不受影響）。
  const preview = location.hostname === 'htmlpreview.github.io' && /^\?https:\/\/github\.com\/[^/]+\/[^/]+\/blob\//.test(location.search);
  const base = preview ? location.search.slice(1).replace('https://github.com/','https://raw.githubusercontent.com/').replace('/blob/','/') : location.href;
  const feed = new URL(document.currentScript?.dataset.feed ?? document.querySelector('meta[name="phase1-feed"]')?.content ?? './data/today.json', base);
  const params = new URLSearchParams(location.search);
  const get = id => document.getElementById(id);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const time = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Taipei', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const clockSeconds = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Taipei', hour:'2-digit', minute:'2-digit', second:'2-digit', hourCycle:'h23' });
  const weekday = new Intl.DateTimeFormat('zh-Hant-TW', { timeZone:'UTC', weekday:'narrow' });
  const statuses = { live:'進行中', scheduled:'未開打', final:'已結束', postponed:'延期', cancelled:'取消', unknown:'尚未取得' };
  const rowStatus = { live:'● 進行中', scheduled:'未開賽', final:'完賽', postponed:'延期', cancelled:'取消', unknown:'尚未取得' };
  const rank = { live:0, scheduled:1, postponed:2, cancelled:2, unknown:2, final:3 };
  const cardTitles = { daily:'每日賽事總覽', nba:'NBA 賽事', football:'足球五大聯賽' };
  const footballIds = ['eng.1','esp.1','ita.1','ger.1','fra.1'];
  const missing = '<span class="market-missing">尚未取得</span>';
  const mark = '<span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>';
  let data;
  let update;
  const detailPreferences = new Map();
  const state = { day:'today', sport:'all', liveOnly:false };
  const live = globalThis.Phase1Live;
  const detailApi = globalThis.Phase1Detail;
  const detailCache = new Map();
  const overrides = new Map();
  const liveState = { timer:null, detailTimer:null, busy:false, failures:0, skipped:0, polling:false, at:null, started:false };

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
  // 首頁隊名：足球「台灣名（香港名）」依設定只顯示其中一個。
  function shownName(team) {
    const label = teamLabel(team);
    const [, name, alias] = label.match(/^(.+?)（([^（）]+)）$/) ?? [];
    if (!name) return label;
    return readSetting('names') === 'hk' ? alias : name;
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

  // 例行暫停與 Worker cron 空隙一致：台灣時間 12:00–15:45 不派送預覽資料。
  // 15:45 後寬限至 16:15，讓 16:00 起的更新有時間寫入；時段以 Asia/Taipei 計算，與訪客時區無關。
  const PAUSE_START_MIN = 12 * 60;
  const STALE_RESUME_MIN = 16 * 60 + 15;
  const PAUSE_NOTE = '<span class="pause-note">中午 12:00–15:45 為例行暫停更新時段，16:00 後恢復</span>';

  function taipeiMinutes(ms) {
    const parts = time.formatToParts(new Date(ms));
    const hour = Number(parts.find(part => part.type === 'hour')?.value);
    const minute = Number(parts.find(part => part.type === 'minute')?.value);
    return hour * 60 + minute;
  }

  function inUpdatePause(ms = Date.now()) {
    const minutes = taipeiMinutes(ms);
    return minutes >= PAUSE_START_MIN && minutes < STALE_RESUME_MIN;
  }

  function freshness() {
    const last = update?.lastSuccessAt;
    const at = Date.parse(last);
    const now = Date.now();
    const paused = inUpdatePause(now);
    const stale = Number.isFinite(at) && now - at > 2*3600000 && !paused;
    return (Number.isFinite(at) ? monthDay(localDay(last)) + ' ' + hm(last) + ' 更新（台灣時間）' : '更新時間尚未取得') +
      (stale ? '<span class="stale">資料可能過期</span>' : paused ? PAUSE_NOTE : '');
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

  // 主題：圖卡可用網址 theme= 指定；首頁可選「跟隨裝置／淺色／深色」。
  function themeChoice() {
    const saved = readSetting('theme');
    return ['light','dark'].includes(saved) ? saved : 'auto';
  }
  function applyTheme() {
    const requested = params.get('theme');
    const choice = themeChoice();
    const theme = ['light','dark'].includes(requested) ? requested : choice !== 'auto' ? choice : (dark.matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = theme;
    document.querySelectorAll?.('[data-theme-choice]').forEach(button =>
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === choice)));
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

  // ---- 每日圖卡（1080×1350） ----
  function renderExport(root) {
    const focus = params.get('focus');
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
    const pageLeagues = filtered(listingDate).map(league => ({
      ...league,matches:games.filter(game => game.league === league.name)
    })).filter(league => league.matches.length);
    root.innerHTML = `<div class="export-brand"><div class="brand">${mark}<span>運彩 <b>101</b></span></div><span class="export-label">預覽版</span></div>
      <p class="date-line">${shortDate(listingDate)} · 台灣時間</p>
      <h1>${(upcoming ? '明天賽程' : '今日賽事') + (['nba','football'].includes(focus) ? ' · ' + cardTitles[focus] : '')}</h1>
      <div class="export-pagination"><strong>${upcoming ? '明天' : '今天'}共 ${allGames.length} 場</strong><span>本張 ${games.length} 場</span>
          ${pageCount > 1 ? `<span>第 ${page}／${pageCount} 張</span>
            ${page > 1 ? pageLink(page-1,'上一張') : ''}${page < pageCount ? pageLink(page+1,'下一張') : ''}` : ''}
          </div><section class="export-rows">${games.map(game => `<article class="export-row">
          <div><strong>${esc(game.league)}</strong><br><small>${kickoff(game)} 開賽</small></div>
          <div class="left">${matchupName(game.away,game.sport === 'football','span')}<small class="export-side">客</small></div>
          <div class="mid">${game.score?.join(' : ') ?? (['live','final'].includes(game.status) ? '<small>尚未取得</small>' : 'vs')}</div>
          <div>${matchupName(game.home,game.sport === 'football','span')}<small class="export-side">主</small></div>
          <div class="row-source">${status(game)}</div>
          </article>`).join('') || '<p class="empty">此日賽程尚未列出，請查看首頁賽程狀態。</p>'}</section>
      <footer>${pageLeagues.length ? `<div class="export-sources">${pageLeagues.map(league =>
        `<div><strong>${esc(league.name)}</strong>${leagueSources(league,false)}</div>`).join('')}</div>` : ''}
        <p>${freshness()} · 每 15 分鐘檢查、資料有變才更新</p><p>本站只整理公開賽事數據，不提供、不媒介任何投注。</p></footer>`;
  }

  // ---- 首頁 ----
  const fmt = () => globalThis.Phase1Format;
  const east = new Set('ATL BOS BKN CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' '));
  const conference = row => row.conference ?? (east.has(row.team.key) ? 'east' : 'west');
  const byRank = (a,b) => (a.rank ?? Infinity)-(b.rank ?? Infinity) || b.wins/(b.wins+b.losses || 1) - a.wins/(a.wins+a.losses || 1);

  function recordText(game, league, i) {
    if (league.sport === 'nba') {
      const record = game.pregame.sides?.[i]?.record ?? game.currentRecords?.[i];
      return record?.value ? `${record.value[0]}勝${record.value[1]}敗` : '';
    }
    const team = i ? game.home : game.away;
    const row = league.standings?.value?.find(item => item.team?.key === team.key || (item.team?.id != null && item.team.id === team.id));
    return row ? `第 ${row.rank} 名・${row.points} 分` : '';
  }

  const gameKey = (game, league) => [league.id,localDay(game.start),game.away.key,game.home.key].join('/');

  // 單場數據（ESPN 單場資料）：進行中與已結束的場次才有；內容由 loadDetail 取得後填入。
  function detailHtml(game, league) {
    const entry = detailCache.get(game.id);
    if (!entry?.model) return `<p class="gd-wait">${entry?.failures ? '目前無法取得單場數據，稍後會再試。' : '單場數據載入中…'}</p>`;
    return detailApi.render(entry.model,{ awayHtml:shownName(game.away), homeHtml:shownName(game.home),
      disclosure:disclosure('stats/' + gameKey(game,league),true), at:entry.at ? clockSeconds.format(entry.at) : '' });
  }

  function gameDetails(game, league) {
    const key = gameKey(game,league);
    const parts = [];
    if (detailApi && ['live','final'].includes(game.status) && detailApi.url(game,league))
      parts.push(`<div class="gd" data-gd="${esc(game.id)}">${detailHtml(game,league)}</div>`);
    if (league.sport === 'nba') {
      for (const [i,side] of ['away','home'].entries()) {
        const prior = game.pregame.sides?.[i];
        const backToBack = game.backToBack?.[i] ?? prior?.backToBack;
        const list = prior?.injuries?.value;
        const lines = [
          backToBack ? '背靠背 ' + (backToBack.value ? '是' : '否') : '',
          list ? '傷兵 ' + (list.map(row => esc(row.name) + (row.status ? '（' + esc(row.status) + '）' : '')).join('、') || '來源未列傷兵') : ''
        ].filter(Boolean);
        if (lines.length) parts.push(`<p><b>${i ? '主' : '客'}・${teamLabel(game[side])}</b><br>${lines.join('<br>')}</p>`);
      }
    }
    const lineup = game.pregame.lineup;
    if (lineup) parts.push(...['away','home'].map((side,i) => `<p><b>${i ? '主' : '客'}・${teamLabel(game[side])} 先發</b><br>${lineup.value[i].map(esc).join('、')}</p>`));
    if (game.status === 'final' && game.stats) {
      const stats = [['shots','射門'],['onTarget','射正'],['possession','控球']].flatMap(([field,label]) => {
        const values = game.stats.value.map(side => side[field]);
        if (values.every(value => value == null)) return [];
        return `<span>${label} ${values.map(value => value == null ? '—' : value+(field === 'possession' ? '%' : '')).join(' : ')}</span>`;
      });
      if (stats.length) parts.push(`<p class="stats">${stats.join('')}</p>`);
    }
    return parts.length ? `<details class="more${parts.some(part => part.startsWith('<div class="gd"')) ? ' wide' : ''}" ${disclosure(key)}><summary>詳細資料</summary>${parts.join('')}</details>` : '';
  }

  function extras(game, league) {
    const out = [];
    if (!['final','cancelled'].includes(game.status)) {
      const injuries = fmt()?.injurySummary(game);
      if (injuries) {
        out.push(`<span class="warn">缺陣 客 ${injuries.out[0]}・主 ${injuries.out[1]}</span>`);
        if (injuries.doubt[0] + injuries.doubt[1]) out.push(`<span>出賽未定 客 ${injuries.doubt[0]}・主 ${injuries.doubt[1]}</span>`);
      }
      if (game.pregame.lineup) out.push('<span>先發名單已公布</span>');
      else if (game.status === 'scheduled' && Date.parse(game.start) > Date.now() && update?.lineupFailures?.includes(game.id)) out.push('<span>先發 本次未取得</span>');
      const b2b = [0,1].filter(i => (game.backToBack?.[i] ?? game.pregame.sides?.[i]?.backToBack)?.value);
      if (b2b.length) out.push(`<span>背靠背：${b2b.map(i => i ? '主隊' : '客隊').join('、')}</span>`);
    }
    // 盤口：有資料才出現，沒有就完全不留位置。
    const odds = fmt()?.oddsSummary(game);
    if (odds) {
      if (odds.code) out.push(`<span class="code">運彩編號 ${esc(odds.code)}</span>`);
      if (odds.taiwan) out.push('<span>運彩盤</span>');
      if (odds.international) out.push('<span>國際盤（平博）</span>');
    }
    return out;
  }

  function scoreCell(game) {
    if (!game.score) return `<div class="sc">${['live','final'].includes(game.status) ? '<div class="na">尚未取得</div>' : ''}</div>`;
    const [a,b] = game.score;
    const cls = (x,y) => game.status === 'final' && x < y ? ' class="lo"' : '';
    return `<div class="sc" aria-label="客隊 ${a} 比主隊 ${b}"><div${cls(a,b)}>${a}</div><div${cls(b,a)}>${b}</div></div>`;
  }
  const whenCell = game => `<div class="when"><b>${kickoff(game)}</b><span class="st st-${game.status}">${rowStatus[game.status]}</span>${
    game.status === 'live' && game.liveDetail ? `<span class="detail">${esc(game.liveDetail)}</span>` : ''}</div>`;

  function row(game, league) {
    const more = extras(game,league);
    return `<article class="m" data-status="${game.status}" data-game="${esc(game.id)}">${whenCell(game)}
      <div class="tm">${[0,1].map(i => `<div class="t"><span class="n">${shownName(i ? game.home : game.away)}</span><span class="r">${recordText(game,league,i)}</span></div>`).join('')}</div>
      ${scoreCell(game)}
      ${more.length ? `<div class="extra">${more.join('')}</div>` : ''}
      ${gameDetails(game,league)}</article>`;
  }

  function standingsTable(league, limit) {
    const table = league.standings?.value;
    if (!table) return `<p class="muted">${league.sport === 'nba' ? '戰績' : '積分榜'} ${missing}</p>`;
    const grid = (rows, fields, heading) => `${heading ? `<h4>${heading}</h4>` : ''}<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">名次</th><th scope="col">隊伍</th>
      ${fields.map(([,label]) => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${rows.map((item,index) =>
        `<tr><td>${item.rank ?? index+1}</td><th scope="row">${shownName(item.team)}</th>${fields.map(([field]) => `<td>${esc(item[field] ?? '—')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    if (league.sport === 'nba') {
      const optional = limit ? [] : [['home','主場'],['away','客場'],['lastTen','近 10 場']].filter(([field]) => table.some(item => item[field]));
      return [['east','東區'],['west','西區']].map(([group,title]) => {
        const rows = table.filter(item => conference(item) === group).sort(byRank).slice(0,limit || undefined);
        return rows.length ? grid(rows,[['wins','勝'],['losses','負'],...optional],'NBA ' + title + (limit ? '前 ' + limit : '')) : '';
      }).join('');
    }
    const rows = table.toSorted((a,b) => (a.rank ?? Infinity)-(b.rank ?? Infinity)).slice(0,limit || undefined);
    return grid(rows,limit ? [['played','賽'],['points','分']] : [['played','賽'],['wins','勝'],['draws','和'],['losses','負'],['goalsFor','進'],
      ['goalsAgainst','失'],['difference','差'],['points','分']],limit ? league.name + '前 ' + limit : '');
  }

  function side(today) {
    const nba = data.leagues.find(league => league.id === 'nba');
    const football = data.leagues.filter(league => footballIds.includes(league.id));
    const shownFootball = football.find(league => league.id === state.sport) ?? football.find(league => league.games.length) ?? football[0];
    const idle = today.filter(league => !league.matches.length);
    const coded = data.leagues.some(league => league.games.some(game => fmt()?.oddsSummary(game)?.code));
    return `<aside class="side">
      ${coded ? `<div class="card"><h3>找運彩賽事編號</h3><form class="find" id="find"><input inputmode="numeric" placeholder="輸入編號，例如 1014" aria-label="運彩賽事編號"><button>找比賽</button></form><p class="muted" id="find-result"></p></div>` : ''}
      <div class="card" id="standings" tabindex="-1"><h3>積分榜</h3>${nba ? standingsTable(nba,5) : ''}${shownFootball ? standingsTable(shownFootball,5) : ''}
        <button type="button" class="link" data-standings>看完整積分榜 ›</button></div>
      ${idle.length ? `<div class="card"><h3>今天沒有比賽</h3><ul class="idle">${idle.map(league =>
        `<li><b>${esc(league.name)}</b> ${scheduleFor(league).status === 'ok' ? '下一場 ' + (league.next ? when(league.next) : missing) : '賽程' + missing}</li>`).join('')}</ul></div>` : ''}
    </aside>`;
  }

  function leagueOf(sport, league) {
    return sport === 'all' || (sport === 'nba' ? league.id === 'nba' : sport === 'football' ? footballIds.includes(league.id) : league.id === sport);
  }

  function renderHome() {
    const date = state.day === 'today' ? data.date : data.tomorrow;
    const leagues = leagueDays(date);
    const all = leagues.flatMap(league => league.matches);
    const shown = leagues.filter(league => leagueOf(state.sport,league));
    const groups = shown.map(league => ({ ...league, matches:league.matches.filter(game => !state.liveOnly || game.status === 'live').toSorted(compare) }))
      .filter(league => league.matches.length);
    const liveCount = all.filter(game => game.status === 'live').length;
    const count = key => leagues.filter(league => leagueOf(key,league)).reduce((sum,league) => sum + league.matches.length,0);
    const footballActive = state.sport === 'football' || footballIds.includes(state.sport);
    const scheduleGap = shown.some(league => scheduleFor(league).status !== 'ok');
    const empty = state.liveOnly ? '現在沒有進行中的比賽。'
      : scheduleGap ? `部分賽程${missing}` : state.day === 'today' && count('all') === 0 ? '今天沒有比賽。' : '這一天沒有比賽。';
    get('main').innerHTML = `<div class="head"><h1>${state.day === 'today' ? '今日賽程與比分' : '明天賽程'}</h1>
      <div class="controls">
        <div class="days" role="group" aria-label="日期">${[['today',data.date,'今天'],['tomorrow',data.tomorrow,'明天']].map(([key,value,label]) =>
          `<button type="button" class="f day" data-day="${key}" aria-pressed="${state.day === key}">${label} ${monthDay(value)}<span class="wd">（${weekday.format(new Date(value + 'T00:00:00Z'))}）</span></button>`).join('')}</div>
        <div class="filters" role="group" aria-label="聯賽">${[['all','全部'],['nba','NBA'],['football','足球']].map(([key,label]) =>
          `<button type="button" class="f" data-sport="${key}" aria-pressed="${state.sport === key || (key === 'football' && footballActive)}">${label}<small>${count(key)}</small></button>`).join('')}
          <button type="button" class="f" data-live-only aria-pressed="${state.liveOnly}">進行中<small>${liveCount}</small></button></div>
      </div>
      ${footballActive ? `<div class="sub" role="group" aria-label="足球聯賽">${[['football','全部足球'],...footballIds.map(id => [id,data.leagues.find(league => league.id === id)?.name ?? id])].map(([key,label]) =>
        `<button type="button" class="f" data-sport="${key}" aria-pressed="${state.sport === key}">${esc(label)}<small>${count(key)}</small></button>`).join('')}</div>` : ''}
      <p class="fresh" id="fresh-line">資料 ${freshness()}・每 15 分鐘檢查<span id="live-note"${liveState.polling ? '' : ' hidden'}>${liveNote()}</span>・客隊在上、主隊在下</p></div>
      <div class="layout"><div class="games">${groups.map(league => `<section class="group" id="league-${league.id}">
        <div class="g-head"><h2>${esc(league.id === 'nba' ? 'NBA 美國職籃' : league.name)}<small>${league.matches.length} 場</small></h2>
          <button type="button" class="link" data-standings="${league.id}">${league.sport === 'nba' ? '戰績排行' : '積分榜'} ›</button></div>
        ${league.matches.map(game => row(game,league)).join('')}
        ${leagueSources(league,false)}</section>`).join('') || `<p class="empty">${empty}${state.day === 'today' && !state.liveOnly && count('all') === 0 ? ' <button type="button" class="link" data-day="tomorrow">看明天 ›</button>' : ''}</p>`}
        ${groups.length && scheduleGap ? `<p class="empty">部分賽程${missing}</p>` : ''}</div>
      ${side(leagueDays(data.date))}</div>`;
    document.querySelectorAll('[data-nav]').forEach(link => {
      const nav = link.dataset.nav;
      const current = nav === state.sport || (nav === 'football' && footballActive);
      if (current) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    });
    document.querySelectorAll('details.more[open] [data-gd]').forEach(node => loadDetail(node.dataset.gd));
  }

  function liveNote() {
    return '・<b>比分每 30 秒自動更新</b>' + (liveState.at ? '（' + clockSeconds.format(liveState.at) + '）' : '');
  }

  function cardUrl(focus) {
    const query = new URLSearchParams({ theme:document.documentElement.dataset.theme });
    if (focus !== 'daily') query.set('focus',focus);
    const card = new URL('../card/daily-card.html?' + query, feed).href;
    return preview ? 'https://htmlpreview.github.io/?' + card.replace(/^https:\/\/raw\.githubusercontent\.com\/([^/]+\/[^/]+)\//,'https://github.com/$1/blob/') : card;
  }

  function renderDialog(title,html) {
    get('dialog-title').textContent = title;
    get('dialog-content').innerHTML = html;
    get('dialog').showModal();
  }

  function showStandings(id) {
    const leagues = data.leagues.filter(league => !id || league.id === id);
    renderDialog(id ? (leagues[0]?.id === 'nba' ? 'NBA 戰績排行' : (leagues[0]?.name ?? '') + ' 積分榜') : '積分榜',
      leagues.map(league => `<section class="dlg-league"><h3>${esc(league.name)}</h3>${standingsTable(league)}${league.standings?.provenance ? `<p class="league-sources">${source(league.standings.provenance)}</p>` : ''}</section>`).join(''));
  }

  function showSources() {
    const pages = [
      ['NBA 官方傷兵報告','https://official.nba.com/nba-injury-report-2026-27-season/'],
      ['ESPN NBA','https://www.espn.com/nba/scoreboard'],
      ['ESPN 足球','https://www.espn.com/soccer/scoreboard'],
      ['CBS Sports','https://www.cbssports.com/nba/standings/'],
      ['Basketball Reference','https://www.basketball-reference.com/leagues/'],
      ['FotMob','https://www.fotmob.com/leagues']
    ];
    renderDialog('資料說明', `<p>賽程、比分、積分榜、NBA 傷兵與先發，每 15 分鐘檢查一次，有變動才更新；比賽進行中，比分由你的瀏覽器每 30 秒向 ESPN 更新。每個聯賽區塊下方列出本站取得資料的來源與時間。</p>
      <p>「缺陣」只計官方或來源標示為缺陣的球員；出賽待定、出賽機率低等另列「出賽未定」。</p>
      <ul>${pages.map(([name,url]) => `<li><a href="${esc(url)}">${esc(name)}</a></li>`).join('')}</ul>
      <p><a href="${esc(cardUrl('daily'))}">每日圖卡</a>（1080×1350，可截圖分享）</p>`);
  }

  function findCode(value) {
    const code = String(value).trim();
    const hit = code && data.leagues.flatMap(league => league.games.map(game => ({game,league}))).find(({game}) => fmt()?.oddsSummary(game)?.code === code);
    if (!hit) return void (get('find-result').textContent = code ? '找不到這個編號（只限今天、明天）。' : '');
    state.day = localDay(hit.game.start) === data.tomorrow ? 'tomorrow' : 'today';
    state.sport = 'all'; state.liveOnly = false;
    renderHome();
    const node = document.querySelector(`.m[data-game="${CSS.escape(hit.game.id)}"]`);
    node?.scrollIntoView({block:'center'}); node?.classList.add('hit');
  }

  function setupHome() {
    renderHome();
    document.addEventListener('toggle', event => {
      const node = event.target;
      if (node?.dataset?.disclosure) detailPreferences.set(node.dataset.disclosure,node.open);
      if (node?.open && node.matches?.('details.more')) {
        const holder = node.querySelector('[data-gd]');
        if (holder) loadDetail(holder.dataset.gd,true);
      }
    },true);
    document.addEventListener('submit', event => {
      if (event.target.id !== 'find') return;
      event.preventDefault();
      findCode(event.target.querySelector('input').value);
    });
    document.addEventListener('click', event => {
      const nav = event.target.closest('[data-nav]');
      if (nav) {
        event.preventDefault();
        document.querySelector('details.settings')?.removeAttribute('open');
        if (nav.dataset.nav === 'standings') { get('standings')?.scrollIntoView({block:'start'}); get('standings')?.focus({preventScroll:true}); return; }
        state.sport = nav.dataset.nav; state.liveOnly = false;
        renderHome(); window.scrollTo({top:0}); return;
      }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.dataset.themeChoice) {
        saveSetting('theme',button.dataset.themeChoice);
        applyTheme();
      } else if (button.dataset.names) {
        saveSetting('names',button.dataset.names);
        document.querySelectorAll('[data-names]').forEach(item => item.setAttribute('aria-pressed',String(item === button)));
        renderHome();
      } else if (button.dataset.day) {
        state.day = button.dataset.day; renderHome();
      } else if (button.dataset.sport) {
        state.sport = button.dataset.sport; renderHome();
      } else if (button.hasAttribute('data-live-only')) {
        state.liveOnly = !state.liveOnly; renderHome();
      } else if (button.hasAttribute('data-standings')) {
        showStandings(button.dataset.standings);
      } else if (button.hasAttribute('data-info')) {
        showSources();
      }
    });
    document.querySelectorAll('[data-names]').forEach(item => item.setAttribute('aria-pressed',String(item.dataset.names === (readSetting('names') === 'hk' ? 'hk' : 'tw'))));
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

  // 變動的比分短暫亮起（背景色約 2 秒內淡出）；減少動態偏好時改成靜態亮底，同樣 2 秒後移除。
  function flash(nodes) {
    for (const node of nodes) {
      node.classList.remove('hit');
      void node.offsetWidth;
      node.classList.add('hit');
      setTimeout(() => node.classList.remove('hit'),2000);
    }
  }

  // 只有比分或比賽進度變動時，只換那一列的時間欄與比分欄，不影響展開中的區塊。
  // changed：賽事編號 → [客隊比分是否變動, 主隊比分是否變動]。
  function patchRows(changed) {
    for (const [id,hits] of changed) {
      const league = data.leagues.find(item => item.games.some(game => game.id === id));
      const game = league && effective(league.games.find(item => item.id === id));
      if (!game) continue;
      const holder = document.createElement('div');
      holder.innerHTML = whenCell(game) + scoreCell(game);
      document.querySelectorAll(`.m[data-game="${CSS.escape(id)}"]`).forEach(node => {
        node.querySelector('.when')?.replaceWith(holder.children[0].cloneNode(true));
        const score = holder.children[1].cloneNode(true);
        node.querySelector('.sc')?.replaceWith(score);
        flash([...score.children].filter((item,i) => hits[i]));
      });
    }
  }

  // ---- 單場數據 ----
  // 展開「詳細資料」才會向 ESPN 要單場資料；進行中的場次每 30 秒更新一次，分頁在背景時暫停，
  // 比賽結束後只再補查最後一次，之後不再發出請求。查不到就保留上一次的畫面。
  function paintDetail(id, hits = [false,false]) {
    const node = document.querySelector(`[data-gd="${CSS.escape(id)}"]`);
    const league = data.leagues.find(item => item.games.some(game => game.id === id));
    const game = league?.games.find(item => item.id === id);
    if (!node || !game) return;
    node.innerHTML = detailHtml(effective(game),league);
    hits.forEach((hit,i) => hit && flash(node.querySelectorAll(`[data-score-side="${i ? 'home' : 'away'}"]`)));
  }

  async function loadDetail(id, force = false) {
    if (!live || !detailApi || !data || feed.protocol === 'file:') return;
    const league = data.leagues.find(item => item.games.some(game => game.id === id));
    const game = league?.games.find(item => item.id === id);
    const address = game && detailApi.url(game,league);
    if (!address || !['live','final'].includes(effective(game).status)) return;
    const entry = detailCache.get(id) ?? { model:null, at:null, final:false, failures:0, busy:false };
    detailCache.set(id,entry);
    if (entry.busy || entry.final || (entry.failures >= 3 && !force)) return;
    if (entry.at && Date.now() - entry.at < 20000) return;
    entry.busy = true;
    try {
      const model = detailApi.parse(await fetchScoreboard(address),league.sport === 'nba' ? 'nba' : 'football');
      if (!detailApi.matches(game,model)) throw new Error('隊伍對不上');
      const hits = live.changedSides(entry.model?.scores,model.scores);
      Object.assign(entry,{ model, at:new Date(), final:model.state === 'final', failures:0 });
      paintDetail(id,hits);
    } catch {
      entry.failures++;
      if (!entry.model) paintDetail(id);
    } finally { entry.busy = false; }
  }

  function detailTick() {
    if (document.hidden) return;
    document.querySelectorAll('details.more[open] [data-gd]').forEach(node => loadDetail(node.dataset.gd));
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
      const changed = new Map();
      for (const league of data.leagues) for (const game of league.games) {
        const next = live.overlay(game,events.get(game.id));
        if (!next) continue;
        const before = effective(game);
        const prior = overrides.get(game.id);
        overrides.set(game.id,next);
        const after = effective(game);
        if (after.status !== before.status) reorder = true;
        else if (after.status === 'live' && (JSON.stringify(after.score) !== JSON.stringify(before.score) || after.liveDetail !== before.liveDetail)) changed.set(game.id,live.changedSides(prior?.score,next.score));
      }
      // 有比賽換了狀態（開打、結束）時，整頁重排。
      if (reorder) renderHome();
      else patchRows(changed);
      showLiveNote(true);
    } catch { /* 靜默維持靜態資料 */ }
    finally { liveState.busy = false; }
  }

  function startLive() {
    if (!live || liveState.started) return;
    liveState.started = true;
    const start = () => {
      if (liveState.timer) return;
      liveState.timer = setInterval(liveTick,live.interval); liveTick();
      liveState.detailTimer = setInterval(detailTick,live.interval); detailTick();
    };
    const stop = () => { clearInterval(liveState.timer); clearInterval(liveState.detailTimer); liveState.timer = liveState.detailTimer = null; };
    document.addEventListener('visibilitychange',() => document.hidden ? stop() : start());
    if (!document.hidden) start();
  }

  applyTheme();
  dark.addEventListener('change',applyTheme);
  const root = get('daily-card') || get('main');
  async function refresh(initial = false) {
    const [snapshot,status] = await Promise.all([loadData(),loadUpdate()]);
    data = snapshot;
    if (status?.date === data.date) update = status;
    else if (update?.date !== data.date) update = null;
    if (get('daily-card')) renderExport(root);
    else if (initial) setupHome();
    else renderHome();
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
        // 已切到明天或其他篩選時保留讀者的選擇；重抓後只重畫頁面。
        await refresh(!data);
        if (get('load-error')) get('load-error').hidden = true;
        root.hidden = false;
      } catch {
        if (data && get('fresh-line')) renderHome();
        if (data && get('daily-card')) renderExport(root);
      } finally { setTimeout(poll,5*60000); }
    }
    setTimeout(poll,5*60000);
  });
})();
