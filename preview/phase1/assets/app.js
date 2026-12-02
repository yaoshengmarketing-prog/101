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
  const state = { day:'today', sport:'all', liveOnly:false, view:'list' };   // view：list 賽程比分、board 我的看板、standings 積分榜
  const boards = new Map();          // 賽事編號 → 賽程原始欄位（各節比分、球隊數據、足球進球與牌）
  const alerts = new Map();          // 賽事編號 → 方塊提示文字
  const monitorSeen = new Set();     // 看板監看區：這個頁面看過進行中的場次（結束後留在原位）
  const attempts = new Map();        // 賽程網址 → 補查次數
  let picks = new Map();             // 賽事編號 → 釘選快照
  const live = globalThis.Phase1Live;
  const detailApi = globalThis.Phase1Detail;
  const detailCache = new Map();
  const overrides = new Map();
  const scoreTimes = new Map();
  const liveState = { warning:false, warningTimer:null, retry:false, timer:null, detailTimer:null, busy:false, failures:0, skipped:0, polling:false, at:null, started:false };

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
  const sportOf = league => league.sport === 'nba' ? 'nba' : 'football';
  const leagueLabel = league => league.id === 'nba' ? 'NBA' : league.name;

  // ---- 我的看板：釘選的比賽只存在這台裝置的瀏覽器（localStorage），沒有登入，也不經過任何伺服器 ----
  function loadPicks() {
    try {
      const raw = JSON.parse(readSetting('board') || '{}');
      picks = new Map(Object.entries(raw).filter(([id,entry]) => /^\d+$/.test(id) && entry)
        .map(([id,entry]) => [id,typeof entry === 'string' ? { day:entry } : entry]));
    } catch { picks = new Map(); }
  }
  const savePicks = () => saveSetting('board',JSON.stringify(Object.fromEntries(picks)));

  function prunePicks(now = Date.now()) {
    let changed = false;
    for (const [id,entry] of picks) {
      const found = findGame(id);
      if (!found) continue;
      const {game,league} = found;
      const end = Date.parse(game.endedAt);
      // 資料未提供完賽時間時，從首次確認完賽起算。
      const endedAt = game.status === 'final' ? (Number.isFinite(end) ? end : entry.endedAt ?? now) : null;
      if (live.pinExpired(game,endedAt,now)) { picks.delete(id); changed = true; continue; }
      const snapshot = { day:localDay(game.start), game, league:{ id:league.id, name:league.name, sport:league.sport }, endedAt };
      if (JSON.stringify(snapshot) !== JSON.stringify(entry)) { picks.set(id,snapshot); changed = true; }
    }
    if (changed) savePicks();
  }

  // 跨日後賽程可能已移出首頁，仍用釘選時儲存的場次查比分。
  function* scoreGames() {
    const seen = new Set();
    for (const league of data.leagues) for (const game of league.games) {
      seen.add(game.id);
      yield { game, league };
    }
    for (const [id,{game,league}] of picks) if (game && !seen.has(id)) yield { game, league };
  }

  function findGame(id) {
    for (const {game,league} of scoreGames()) if (game.id === id) {
      const cached = picks.get(id)?.game;
      const current = cached && ['live','final'].includes(cached.status) &&
        (game.status === 'scheduled' || cached.status === 'final' && game.status === 'live') ? cached : game;
      return { game:effective(current), league };
    }
    return null;
  }
  const byStart = (a,b) => Date.parse(a.game.start) - Date.parse(b.game.start) || Number(a.game.id) - Number(b.game.id);
  const pickedGames = () => [...picks.keys()].map(findGame).filter(Boolean).sort(byStart);

  // 監看區：沒釘選、而且進行中的比賽，位置固定（依開賽時間、編號排，不因比分或事件重排）。
  // 這個頁面看過進行中的比賽，結束後仍留在原位（變淡），直到重新整理頁面，其他比賽的位置不會因此位移。
  function monitorGames() {
    const out = [];
    for (const league of data.leagues) for (const raw of league.games) {
      const game = effective(raw);
      if (picks.has(game.id)) continue;
      if (game.status === 'live') monitorSeen.add(game.id);
      if (monitorSeen.has(game.id)) out.push({ game, league });
    }
    return out.sort(byStart);
  }

  // 卡片資料：賽程資料（各節比分、數據）為主；展開數據後取得的單場資料補上完整數據與最新一球；都沒有就用靜態比分。
  function cardModel(game, league) {
    const sport = sportOf(league);
    let model = null;
    const source = boards.get(game.id);
    if (source) { try { model = detailApi.fromScoreboard(source,sport); } catch { model = null; } }
    const summary = detailCache.get(game.id)?.model;
    if (!model && summary) model = summary;
    else if (model && summary) model = detailApi.merge(model,summary);
    return model ?? detailApi.fromGame(game,sport);
  }

  function gameDetails(game, league) {
    const key = gameKey(game,league);
    const parts = [];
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
    const lineup = league.sport === 'nba' && game.pregame.lineup;
    if (lineup) parts.push(...['away','home'].map((side,i) => `<p><b>${i ? '主' : '客'}・${teamLabel(game[side])} 先發</b><br>${lineup.value[i].map(esc).join('、')}</p>`));
    if (game.status === 'final' && game.stats && !boards.has(game.id)) {
      const stats = [['shots','射門'],['onTarget','射正'],['possession','控球']].flatMap(([field,label]) => {
        const values = game.stats.value.map(side => side[field]);
        if (values.every(value => value == null)) return [];
        return `<span>${label} ${values.map(value => value == null ? '—' : value+(field === 'possession' ? '%' : '')).join(' : ')}</span>`;
      });
      if (stats.length) parts.push(`<p class="stats">${stats.join('')}</p>`);
    }
    if (league.sport !== 'nba') return parts.join('') + footballPregame(game,key);
    return parts.length ? `<details class="more" ${disclosure('more/' + key)}><summary>傷兵與先發名單</summary>${parts.join('')}</details>` : '';
  }

  function footballPregame(game, key) {
    const { sides, meetings, xg } = game.pregame?.football ?? {};
    const lineup = game.pregame?.lineup;
    const md = date => date.split('-').slice(1).map(Number).join('/');
    const list = items => `<ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>`;
    const section = (title,content) => content ? `<section><h3>${title}</h3>${content}</section>` : '';
    const byTeam = render => [1,0].map(index => {
      const name = shownName(index ? game.home : game.away);
      const content = render(sides?.[index],index);
      return content ? `<div class="fp-team"><b>${index ? '主' : '客'}・${name}</b>${content}</div>` : '';
    }).join('');
    const lines = fmt()?.lineProgress(game,{football:true}) ?? [];
    const starters = byTeam((side,index) => {
      const players = lineup?.value?.[index];
      const formation = lineup?.formations?.[index];
      const injured = side?.injuries?.map(row => `${esc(row.name)}（${esc(row.status)}${
        row.chance != null ? '，出賽機率 ' + esc(row.chance) + '%' : ''}${
        row.returnDate && row.returnDate > localDay(game.start) ? '，預計 ' + esc(md(row.returnDate)) + ' 回歸' : ''}）`);
      return (players?.length ? `<p>先發${formation ? '・' + esc(formation) : ''}<br>${players.map(esc).join('、')}</p>` : '') +
        (injured?.length ? `<p>傷停與停賽</p>${list(injured)}` : '');
    });
    const finalRate = (label,value) => value ? `${label} ${value.accumulating ? '累積中' : esc(value.percent) + '%'}` : '';
    const markets = side => [['運彩',side?.taiwan,'大球開出率'],['國際',side?.international,'大 2.5 開出率']]
      .map(([label,market,total]) => {
        const values = [finalRate('讓球過盤率',market?.spread),finalRate(total,market?.over)].filter(Boolean);
        return values.length ? `<p>${label}・${values.join('｜')}</p>` : '';
      }).join('');
    const expectedGoals = (_side,index) => {
      const row = xg?.[index];
      return [['本季',row?.season,5],[index ? '主場' : '客場',row?.venue,3],['近',row?.recent,5]]
        .map(([label,value,minimum]) => {
          if (!value || !Number.isInteger(value.played) || value.played < minimum ||
              ![value.xg,value.xga].every(number => Number.isFinite(number) && number >= 0.005)) return '';
          return `<p>${label} ${value.played} 場・場均預期進球 ${value.xg.toFixed(2)}｜場均預期失球 ${value.xga.toFixed(2)}</p>`;
        }).join('');
    };
    const history = meetings?.length ? `<details class="fp-history" ${disclosure('meetings/' + key)}>
      <summary>對賽往績</summary>${list(meetings.map(row =>
        `${esc(row.date.split('-').map(Number).join('/'))}・主 ${shownName(row.home)} ${esc(row.homeGoals)}–${esc(row.awayGoals)} ${shownName(row.away)} 客`))}
      </details>` : '';
    return `<details class="football-pregame" ${disclosure('pregame/' + key)}><summary>賽前分析</summary>
      ${section('盤口對照',lines.map(line => `<p>${esc(line)}</p>`).join(''))}
      ${section('先發和傷兵',(lineup ? '' : '<p>先發尚未公布</p>') + starters)}
      ${section('近 5 場',byTeam(side => side?.recent ? list(side.recent.map(row =>
        `${esc(md(row.date))}・${row.home ? '主' : '客'}・${shownName(row.opponent)} ${esc(row.scored)}–${esc(row.conceded)} ${esc(row.result)}`)) : ''))}
      ${section('主客場戰績與場均進失球',byTeam((side,index) => {
        const row = side?.record;
        return row ? `<p>${index ? '主場' : '客場'} ${esc(row.played)} 場・${esc(row.wins)} 勝 ${esc(row.draws)} 和 ${esc(row.losses)} 負</p>
          <p>場均進球 ${esc(row.goalsFor)}・場均失球 ${esc(row.goalsAgainst)}</p>` : '';
      }))}
      ${section('休息天數',byTeam(side => side?.rest ? `<p>距上一場 ${esc(side.rest.days)} 天・近 7 天 ${esc(side.rest.week)} 場</p>` : ''))}
      ${section('進球習慣',byTeam(side => {
        const labels = [['firstHalf','上半場有進球'],['bothScore','兩隊皆進球'],['cleanSheet','零失球'],['noGoal','未進球'],['draw','和局']];
        const values = labels.flatMap(([key,label]) => side?.habits?.[key] == null ? [] : [`${label} ${esc(side.habits[key])}%`]);
        return values.length ? `<p>${values.join('｜')}</p>` : '';
      }))}
      ${section('讓球過盤率／大小球開出率',byTeam(markets))}
      ${section('預期進球（xG）',byTeam(expectedGoals))}
      ${history}
    </details>`;
  }

  function extras(game, league) {
    const out = [];
    if (!['final','cancelled'].includes(game.status)) {
      const injuries = fmt()?.injurySummary(game);
      if (injuries) {
        out.push(`<span class="warn">缺陣 客 ${injuries.out[0]}・主 ${injuries.out[1]}</span>`);
        if (injuries.doubt[0] + injuries.doubt[1]) out.push(`<span>出賽未定 客 ${injuries.doubt[0]}・主 ${injuries.doubt[1]}</span>`);
      }
      if (league.sport === 'nba') {
        if (game.pregame.lineup) out.push('<span>先發名單已公布</span>');
        else if (game.status === 'scheduled' && Date.parse(game.start) > Date.now() && update?.lineupFailures?.includes(game.id)) out.push('<span>先發 本次未取得</span>');
      }
      const b2b = [0,1].filter(i => (game.backToBack?.[i] ?? game.pregame.sides?.[i]?.backToBack)?.value);
      if (b2b.length) out.push(`<span>背靠背：${b2b.map(i => i ? '主隊' : '客隊').join('、')}</span>`);
    }
    // 盤口：有資料才出現，沒有就完全不留位置。
    const code = fmt()?.oddsSummary(game)?.code;
    if (code) out.push(`<span class="code">運彩編號 ${esc(code)}</span>`);
    return out;
  }

  const pinText = picked => picked ? '取消釘選' : '＋ 釘選';
  const alertHtml = id => alerts.has(id) ? `<span class="gt-reason"><i class="gt-dot" aria-hidden="true"></i>${esc(alerts.get(id).reason)}</span>` : '';
  const lineHtml = (game, football = false) => {
    const lines = fmt()?.lineProgress?.(game,{football}) ?? [];
    return lines.length ? `<div class="gt-line">${lines.map(line => `<span>${esc(line)}</span>`).join('')}</div>` : '';
  };

  // 小方塊（列表與看板釘選區）：大比分、小標籤、固定正方形；各節比分表與數據收在點開的詳細資料裡。
  // variant：'list' 賽程比分、'focus' 看板釘選區。籃球與足球的版型不同。
  function tileHtml(game, league, variant) {
    const sport = sportOf(league);
    const model = cardModel(game,league);
    const names = [shownName(game.away),shownName(game.home)];
    const picked = picks.has(game.id);
    const body = ['live','final'].includes(game.status);
    const p = detailApi.parts(model,{ awayHtml:names[0], homeHtml:names[1], disclosure:'', eventsDisclosure:'' });
    const [top,bottom] = body ? detailApi.middle(model) : game.status === 'scheduled' ? [kickoff(game),'未開賽'] : [rowStatus[game.status] ?? '',''];
    const cells = sport === 'nba' && variant === 'focus' && body && model.teams.some(team => team.periods.length);
    const row = i => {
      const score = body && model.teams[i].score != null ? model.teams[i].score : null;
      const rec = recordText(game,league,i);
      return `<div class="gt-row"><span class="gt-n">${names[i]}</span>${cells ? `<span class="gt-qs">${detailApi.quarterCells(model.teams[i]).map(cell => `<i>${cell ?? ''}</i>`).join('')}</span>` : ''}${
        score !== null ? `<span class="gt-sc" data-score-side="${i ? 'home' : 'away'}">${score}</span>` : `<span class="gt-rec">${esc(rec)}</span>`}</div>`;
    };
    const injuries = !['final','cancelled'].includes(game.status) ? fmt()?.injurySummary(game) : null;
    const note = sport === 'nba' ? p.playText : variant === 'focus' ? '' : p.playText;
    return `<article class="gt gt-${variant} gt-${sport}" data-game="${esc(game.id)}" data-status="${game.status}" data-variant="${variant}">
      <div class="gt-top"><span class="gt-lg">${esc(leagueLabel(league))}</span><span class="gt-t">${body ? kickoff(game) : ''}</span>${game.status === 'live' ? '<span class="gt-live">● 進行中</span>' : ''}
        <button type="button" class="gt-pin" data-pick="${esc(game.id)}" data-variant="${variant}" aria-pressed="${picked}">${pinText(picked)}</button></div>
      <div class="gt-rows">${row(0)}${row(1)}</div>
      <div class="gt-status"><b>${game.status === 'final' ? '已結束' : esc(top)}</b>${bottom ? ' ' + esc(bottom) : ''}${p.half && sport !== 'nba' ? `<span class="gt-half">${esc(p.half)}</span>` : ''}</div>
      ${alertHtml(game.id)}${note ? `<p class="gt-play">${note}</p>` : ''}${variant === 'focus' && sport !== 'nba' ? p.recent : ''}${lineHtml(game,sport !== 'nba')}
      ${injuries ? `<p class="gt-inj">缺陣 客 ${injuries.out[0]}・主 ${injuries.out[1]}</p>` : ''}
      <button type="button" class="gt-hit" data-peek="${esc(game.id)}" aria-label="查看 ${esc(game.away.name ?? '')} 對 ${esc(game.home.name ?? '')} 詳細資料"></button>
    </article>`;
  }

  // 監看小方塊：只有隊名、比分、節數與時間。
  function monitorTile({ game, league }) {
    const model = cardModel(game,league);
    const names = [shownName(game.away),shownName(game.home)];
    const [top,bottom] = detailApi.middle(model);
    const row = i => `<span class="gm-r"><span class="gm-n">${names[i]}</span><b class="gm-sc" data-score-side="${i ? 'home' : 'away'}">${model.teams[i].score ?? '–'}</b></span>`;
    return `<button type="button" class="gm gm-${sportOf(league)}" data-peek="${esc(game.id)}" data-game="${esc(game.id)}" data-status="${game.status}" data-variant="monitor" aria-label="快速查看 ${esc(game.away.name ?? '')} 對 ${esc(game.home.name ?? '')}">
      ${row(0)}${row(1)}<span class="gm-st">${esc(top)}${bottom ? ' ' + esc(bottom) : ''}</span>${alertHtml(game.id)}</button>`;
  }

  // 快速查看：由右側抽屜（手機是底部面板）顯示各節比分、最新一球、數據；有「釘選」按鈕，不會直接換位。
  function peekHtml(game, league) {
    const key = gameKey(game,league);
    const model = cardModel(game,league);
    const names = [shownName(game.away),shownName(game.home)];
    const body = ['live','final'].includes(game.status);
    const p = detailApi.parts(model,{ awayHtml:names[0], homeHtml:names[1], middle:body ? undefined : game.status === 'scheduled' ? [kickoff(game),'未開賽'] : [rowStatus[game.status] ?? '',''],
      records:[0,1].map(i => esc(recordText(game,league,i))), disclosure:disclosure('stats/' + key,false), eventsDisclosure:disclosure('events/' + key,false) });
    const more = extras(game,league);
    const picked = picks.has(game.id);
    return `<div class="pk-head"><h2>${esc(leagueLabel(league))}・${esc(shortDate(localDay(game.start)))} ${kickoff(game)}</h2><button type="button" class="pk-close" data-peek-close aria-label="關閉">✕</button></div>
      <div class="pk-body gd" data-peek-game="${esc(game.id)}">
        <button type="button" class="pk-pin" data-pick="${esc(game.id)}" data-variant="peek" aria-pressed="${picked}">${picked ? '取消釘選' : '＋ 釘選到我的看板'}</button>
        ${p.lead}${p.board}${p.half ? `<p class="gd-half">${esc(p.half)}</p>` : ''}${p.play}${league.sport === 'nba' ? lineHtml(game) : ''}${p.table}
        ${more.length ? `<div class="extra">${more.join('')}</div>` : ''}${p.stats}${p.events}${gameDetails(game,league)}
      </div>`;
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

  function leagueOf(sport, league) {
    return sport === 'all' || (sport === 'nba' ? league.id === 'nba' : sport === 'football' ? footballIds.includes(league.id) : league.id === sport);
  }

  const groupOf = game => game.status === 'live' ? 'live' : game.status === 'final' ? 'final' : 'upcoming';
  const groupNames = { live:'進行中', upcoming:'未開賽', final:'已結束' };
  const startOrder = (a,b) => Date.parse(a.start) - Date.parse(b.start) || Number(a.id) - Number(b.id);

  // 多選下拉：列出今天與明天的全部比賽，勾選就釘選到「我的看板」。
  function pickerHtml() {
    const days = [['今天',data.date],['明天',data.tomorrow]].map(([label,date]) => {
      const games = leagueDays(date).flatMap(league => league.matches.map(game => ({ game, league }))).sort((a,b) => startOrder(a.game,b.game));
      return games.length ? `<p class="pk-day">${label} ${monthDay(date)}</p>${games.map(({game,league}) => `<label class="pk"><input type="checkbox" data-pick-box="${esc(game.id)}"${picks.has(game.id) ? ' checked' : ''}>
        <span class="pk-t">${kickoff(game)}</span><span class="pk-n">${shownName(game.away)} <small>對</small> ${shownName(game.home)}</span><span class="pk-s">${esc(leagueLabel(league))}・${rowStatus[game.status]}</span></label>`).join('')}` : '';
    }).join('');
    return `<details class="picker" ${disclosure('picker')}><summary class="f">＋ 選擇釘選比賽<small data-pick-count>${picks.size}</small></summary>
      <div class="picker-panel"><p class="picker-hint">勾選想盯的比賽，「我的看板」就會把它們放大擺在最前面。</p>${days || '<p class="empty">今天、明天都沒有比賽。</p>'}</div></details>`;
  }

  function listHtml(date, leagues) {
    const shown = leagues.filter(league => leagueOf(state.sport,league));
    const cards = shown.flatMap(league => league.matches.filter(game => !state.liveOnly || game.status === 'live').map(game => ({ game, league })));
    const all = leagues.flatMap(league => league.matches);
    const scheduleGap = shown.some(league => scheduleFor(league).status !== 'ok');
    const empty = state.liveOnly ? '現在沒有進行中的比賽。'
      : scheduleGap ? `部分賽程${missing}` : state.day === 'today' && !all.length ? '今天沒有比賽。' : '這一天沒有比賽。';
    const sections = Object.entries(groupNames).map(([group,label]) => {
      const items = cards.filter(({game}) => groupOf(game) === group).sort((a,b) => startOrder(a.game,b.game));
      return items.length ? `<section class="gsec" data-group="${group}"><h2>${label}<small>${items.length} 場</small></h2><div class="tiles">${items.map(({game,league}) => tileHtml(game,league,'list')).join('')}</div></section>` : '';
    }).join('');
    const idle = leagues.filter(league => !league.matches.length);
    const sourceLines = shown.filter(league => league.matches.length).map(league => `<div><strong>${esc(league.name)}</strong>${leagueSources(league,false)}</div>`).join('');
    return `${sections || `<p class="empty">${empty}${state.day === 'today' && !state.liveOnly && !all.length ? ' <button type="button" class="link" data-day="tomorrow">看明天 ›</button>' : ''}</p>`}
      ${cards.length && scheduleGap ? `<p class="empty">部分賽程${missing}</p>` : ''}
      ${idle.length && state.day === 'today' ? `<ul class="idle idle-line">${idle.map(league => `<li><b>${esc(league.name)}</b> 今天沒有比賽，${scheduleFor(league).status === 'ok' ? '下一場 ' + (league.next ? when(league.next) : missing) : '賽程' + missing}</li>`).join('')}</ul>` : ''}
      ${sourceLines ? `<section class="sources"><h3>資料來源</h3>${sourceLines}</section>` : ''}`;
  }

  // 我的看板：釘選區（大方塊）＋監看區（其他進行中比賽，固定位置的小方塊）。
  const monitorState = { collapsed:false, all:false, scrollY:0, lockY:null, holdUntil:0 };
  // 手動展開後：版面變高會讓瀏覽器自己調整捲動位置，這段時間的捲動不算使用者往下捲，之後要再往下捲 40px 才會再縮。
  const holdMonitor = () => { monitorState.holdUntil = Date.now() + 700; monitorState.lockY = window.scrollY; };

  function boardHtml() {
    const pinned = pickedGames();
    const monitor = monitorGames();
    const unavailable = [...picks].filter(([id]) => !findGame(id)).map(([id,{day}]) =>
      `<article class="board-empty">賽事 ${esc(id)}・${esc(day)}・資料尚未取得 <button type="button" class="f" data-pick="${esc(id)}">取消釘選</button></article>`).join('');
    const focus = pinned.length || unavailable
      ? `<section class="bd-focus" data-n="${Math.min(pinned.length,3)}" aria-label="釘選的比賽">${pinned.map(({game,league}) => tileHtml(game,league,'focus')).join('')}${unavailable}</section>`
      : `<section class="bd-focus board-empty"><h2>還沒有釘選比賽</h2>
          <p>「我的看板」把你挑的比賽放大擺在這裡，一次盯好幾場；其他進行中的比賽縮成右邊（手機在上面）的小方塊，位置固定不亂跳。</p>
          <ol><li>到「賽程比分」，在想看的比賽按「＋ 釘選」；</li><li>或按上方「＋ 選擇釘選比賽」，一次勾選多場；</li><li>在右邊的小方塊點一下可以快速查看，再按「釘選」放大。</li></ol>
          <p class="muted">釘選只存在這台裝置的瀏覽器裡，不用登入；完賽三小時後會自動移除。</p>
          <button type="button" class="f" data-nav="all">去挑比賽</button></section>`;
    return `<div class="bd"><aside class="bd-monitor" data-collapsed="${monitorState.collapsed}" data-all="${monitorState.all}" aria-label="其他進行中的比賽"><h2>其他進行中<small>${monitor.length}</small></h2>${monitor.length
        ? `<button type="button" class="f bd-compact" data-monitor-expand aria-label="展開監看區" aria-controls="monitor-grid" aria-expanded="false">${monitor.slice(0,4).map(({game,league}) => {
          const model = cardModel(game,league);
          const label = [game.away.name,game.home.name].join(' 對 ');
          return `<span aria-label="${esc(label)}">${model.teams.map(team => team.score ?? '–').join('–')}</span>`;
        }).join('')}<span aria-hidden="true">⌄</span></button>
        <div class="bd-mgrid" id="monitor-grid">${monitor.map(monitorTile).join('')}</div>
        ${monitor.length > 4 ? `<button type="button" class="f bd-more" data-monitor-all aria-controls="monitor-grid" aria-expanded="${monitorState.all}">${monitorState.all ? '收合場次' : '展開全部'}</button>` : ''}` : '<p class="muted">目前沒有其他進行中的比賽。</p>'}</aside>${focus}</div>`;
  }

  function standingsPage() {
    const sections = data.leagues.filter(league => league.standings?.value).map(league => `<section class="card"><h2>${esc(league.id === 'nba' ? 'NBA 戰績排行' : league.name + ' 積分榜')}</h2>${standingsTable(league)}${league.standings?.provenance ? `<p class="league-sources">${source(league.standings.provenance)}</p>` : ''}</section>`);
    return `<div class="stand-grid">${sections.join('') || `<p class="empty">積分榜${missing}</p>`}</div>`;
  }

  // 主要區塊：依 state.view 畫賽程比分、我的看板或積分榜。
  function renderView() {
    const view = get('view');
    if (!view) return;
    const date = state.day === 'today' ? data.date : data.tomorrow;
    view.innerHTML = state.view === 'board' ? boardHtml() : state.view === 'standings' ? standingsPage() : listHtml(date,leagueDays(date));
    refreshPeek();
  }

  function renderHome() {
    const date = state.day === 'today' ? data.date : data.tomorrow;
    const leagues = leagueDays(date);
    const all = leagues.flatMap(league => league.matches);
    const liveCount = all.filter(game => game.status === 'live').length;
    const count = key => leagues.filter(league => leagueOf(key,league)).reduce((sum,league) => sum + league.matches.length,0);
    const footballActive = state.sport === 'football' || footballIds.includes(state.sport);
    const coded = data.leagues.some(league => league.games.some(game => fmt()?.oddsSummary(game)?.code));
    const fresh = `<p class="fresh" id="fresh-line">資料 ${freshness()}・每 15 分鐘檢查<span id="live-note"${liveState.polling ? '' : ' hidden'}>${liveNote()}</span>・客隊在上、主隊在下</p><p class="live-warning" id="live-warning" role="status"${liveState.warning ? '' : ' hidden'}>資料更新異常，顯示的是最後取得的比分</p>`;
    let head;
    if (state.view === 'board') {
      head = `<div class="head head-board"><div class="bd-bar"><h1>我的看板</h1>${pickerHtml()}</div>${fresh}</div>`;
    } else if (state.view === 'standings') {
      head = `<div class="head"><h1>積分榜</h1></div>`;
    } else {
      head = `<div class="head"><h1>${state.day === 'today' ? '今日賽程與比分' : '明天賽程'}</h1>
      <div class="controls">
        <div class="days" role="group" aria-label="日期">${[['today',data.date,'今天'],['tomorrow',data.tomorrow,'明天']].map(([key,value,label]) =>
          `<button type="button" class="f day" data-day="${key}" aria-pressed="${state.day === key}">${label} ${monthDay(value)}<span class="wd">（${weekday.format(new Date(value + 'T00:00:00Z'))}）</span></button>`).join('')}</div>
        <div class="filters" role="group" aria-label="聯賽">${[['all','全部'],['nba','NBA'],['football','足球']].map(([key,label]) =>
          `<button type="button" class="f" data-sport="${key}" aria-pressed="${state.sport === key || (key === 'football' && footballActive)}">${label}<small>${count(key)}</small></button>`).join('')}
          <button type="button" class="f" data-live-only aria-pressed="${state.liveOnly}">進行中<small>${liveCount}</small></button></div>
        ${pickerHtml()}
        ${coded ? `<form class="find" id="find"><input inputmode="numeric" placeholder="運彩編號，例如 1014" aria-label="運彩賽事編號"><button>找比賽</button><span class="muted" id="find-result"></span></form>` : ''}
      </div>
      ${footballActive ? `<div class="sub" role="group" aria-label="足球聯賽">${[['football','全部足球'],...footballIds.map(id => [id,data.leagues.find(league => league.id === id)?.name ?? id])].map(([key,label]) =>
        `<button type="button" class="f" data-sport="${key}" aria-pressed="${state.sport === key}">${esc(label)}<small>${count(key)}</small></button>`).join('')}</div>` : ''}
      ${fresh}</div>`;
    }
    get('main').innerHTML = `${head}<div id="view" class="view view-${state.view}"></div>`;
    document.querySelectorAll('[data-nav]').forEach(link => {
      const nav = link.dataset.nav;
      const current = state.view === 'board' ? nav === 'board' : state.view === 'standings' ? nav === 'standings'
        : nav === state.sport || (nav === 'football' && footballActive);
      if (current) link.setAttribute('aria-current','page'); else link.removeAttribute('aria-current');
    });
    updatePickCounts();
    renderView();
  }

  function updatePickCounts() {
    document.querySelectorAll('[data-pick-count]').forEach(node => { node.textContent = picks.size; });
    document.querySelectorAll('[data-board-count]').forEach(node => { node.textContent = picks.size ? picks.size : ''; });
  }

  // 每 30 秒轉一圈的小圓環與最近一次更新時間（每次更新成功就重畫，圓環重新開始）。
  function liveNote() {
    const ring = '<svg class="ring" viewBox="0 0 20 20" aria-hidden="true"><circle class="ring-bg" cx="10" cy="10" r="8"/><circle class="ring-fg" cx="10" cy="10" r="8" pathLength="100"/></svg>';
    return `・<span class="refresh">${ring}<b>比分每 30 秒自動更新</b>${liveState.at ? '・更新於 ' + clockSeconds.format(liveState.at) : ''}</span>`;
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
    state.sport = 'all'; state.liveOnly = false; state.view = 'list';
    renderHome();
    const node = document.querySelector(`.gt[data-game="${CSS.escape(hit.game.id)}"]`);
    node?.scrollIntoView({block:'center'}); node?.classList.add('hit-tile');
  }

  // ---- 釘選、快速查看 ----
  function togglePin(id) {
    if (picks.has(id)) picks.delete(id);
    else {
      const found = findGame(id);
      if (!found) return;
      picks.set(id,{ day:localDay(found.game.start) });
      prunePicks();
    }
    savePicks();
    updatePickCounts();
    document.querySelectorAll(`[data-pick-box="${CSS.escape(id)}"]`).forEach(box => { box.checked = picks.has(id); });
    if (state.view === 'board') renderView();
    else document.querySelectorAll(`.gt-pin[data-pick="${CSS.escape(id)}"]`).forEach(button => {
      button.setAttribute('aria-pressed',String(picks.has(id)));
      button.textContent = pinText(picks.has(id));
    });
    refreshPeek();
  }

  let peekId = null;
  let peekOpener = null;
  function refreshPeek() {
    const box = get('peek');
    if (!box || peekId === null) return;
    const found = findGame(peekId);
    if (!found) { closePeek(); return; }
    const scroll = box.querySelector('.pk-scroll');
    const top = scroll?.scrollTop ?? 0;
    box.querySelector('.pk-content').innerHTML = peekHtml(found.game,found.league);
    const next = box.querySelector('.pk-scroll');
    if (next) next.scrollTop = top;
    loadVisibleDetails();
  }
  function showPeek(id, opener) {
    const found = findGame(id);
    if (!found || !get('peek')) return;
    peekId = id; peekOpener = opener ?? null;
    clearAlert(id);
    get('peek').hidden = false;
    document.body.classList.add('peek-open');
    refreshPeek();
    get('peek').querySelector('.pk-close')?.focus({preventScroll:true});
    ensureBoard(found.game);
  }
  function closePeek() {
    if (!get('peek')) return;
    get('peek').hidden = true;
    document.body.classList.remove('peek-open');
    get('peek').querySelector('.pk-content').innerHTML = '';
    peekId = null;
    peekOpener?.focus?.({preventScroll:true});
    peekOpener = null;
  }
  function clearAlert(id) {
    if (!alerts.delete(id)) return;
    document.querySelectorAll(`[data-game="${CSS.escape(id)}"] .gt-reason`).forEach(node => node.remove());
  }

  function setupHome() {
    loadPicks();
    prunePicks();
    renderHome();
    document.addEventListener('toggle', event => {
      const node = event.target;
      if (node?.dataset?.disclosure) detailPreferences.set(node.dataset.disclosure,node.open);
      if (node?.open && node.matches?.('#peek .gd-stats:not(.gd-timeline)')) loadVisibleDetails(true);
    },true);
    document.addEventListener('submit', event => {
      if (event.target.id !== 'find') return;
      event.preventDefault();
      findCode(event.target.querySelector('input').value);
    });
    document.addEventListener('change', event => {
      const id = event.target?.dataset?.pickBox;
      if (id) togglePin(id);
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && peekId !== null) closePeek();
    });
    window.addEventListener('scroll', () => {
      const y = window.scrollY;
      const down = y > monitorState.scrollY;
      monitorState.scrollY = y;
      const monitor = document.querySelector('.bd-monitor');
      if (!monitor || !matchMedia('(max-width:599px)').matches) return;
      if (Date.now() < monitorState.holdUntil) { monitorState.lockY = y; return; }
      if (y === 0) monitorState.lockY = null;
      if (y === 0 || down && y > 60 && monitor.getBoundingClientRect().top <= 0 && (monitorState.lockY === null || y > monitorState.lockY + 40)) {
        monitorState.collapsed = y !== 0;
        monitor.dataset.collapsed = String(monitorState.collapsed);
      }
    }, { passive:true });
    document.addEventListener('click', event => {
      const picker = document.querySelector('details.picker[open]');
      if (picker && !picker.contains(event.target)) { picker.removeAttribute('open'); detailPreferences.set('picker',false); }
      const nav = event.target.closest('[data-nav]');
      if (nav) {
        event.preventDefault();
        document.querySelector('details.settings')?.removeAttribute('open');
        const target = nav.dataset.nav;
        state.liveOnly = false;
        if (target === 'board' || target === 'standings') state.view = target;
        else { state.view = 'list'; state.sport = target; }
        closePeek(); renderHome(); window.scrollTo({top:0});
        if (state.view === 'board') liveTick();
        return;
      }
      const peek = event.target.closest('[data-peek]');
      if (peek) { showPeek(peek.dataset.peek,peek); return; }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.hasAttribute('data-monitor-expand')) {
        holdMonitor();
        monitorState.collapsed = false;
        button.closest('.bd-monitor').dataset.collapsed = 'false';
        button.closest('.bd-monitor').querySelector('.gm')?.focus({preventScroll:true});
      } else if (button.hasAttribute('data-monitor-all')) {
        const monitor = button.closest('.bd-monitor');
        holdMonitor();
        monitorState.all = monitorState.collapsed || !monitorState.all;
        monitorState.collapsed = false;
        monitor.dataset.collapsed = 'false';
        monitor.dataset.all = String(monitorState.all);
        button.setAttribute('aria-expanded',String(monitorState.all));
        button.textContent = monitorState.all ? '收合場次' : '展開全部';
      } else if (button.hasAttribute('data-peek-close')) {
        closePeek();
      } else if (button.dataset.pick) {
        togglePin(button.dataset.pick);
      } else if (button.dataset.themeChoice) {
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
      } else if (button.hasAttribute('data-info')) {
        showSources();
      }
    });
    document.querySelectorAll('[data-names]').forEach(item => item.setAttribute('aria-pressed',String(item.dataset.names === (readSetting('names') === 'hk' ? 'hk' : 'tw'))));
    get('dialog').addEventListener('close',() => { get('dialog-content').textContent = ''; });
  }

  // ---- 即時比分 ----
  // 比分、節數與各節比分都來自 ESPN 公開賽程（每個聯賽一次請求就含所有場次），不必逐場查。
  // 只在有比賽進行中、或 15 分鐘內開打時，每 30 秒查一次；分頁在背景、或比賽都結束時不發任何請求。
  // 看板模式只查釘選與監看的比賽。抓不到時保留最後比分。
  async function fetchScoreboard(url) {
    const control = new AbortController();
    const timer = setTimeout(() => control.abort(),10000);
    try {
      const response = await fetch(url,{signal:control.signal,credentials:'omit',referrerPolicy:'no-referrer'});
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  // 提示：flash 在指定節點加上樣式 class，期限到了移除；永遠只播放一次，不會持續閃爍。
  // 減少動態偏好時，樣式本身沒有動畫（靜態亮底），一樣到期移除。
  function flash(nodes, className, ms) {
    for (const node of nodes) {
      node.classList.remove(className);
      void node.offsetWidth;
      node.classList.add(className);
      setTimeout(() => node.classList.remove(className),ms);
    }
  }

  // 比分變動後的提示：一般得分只讓那個數字淡淡變色約 2 秒；
  // 強提示會在整張方塊顯示原因，足球的提示會保留到開啟詳細資料。
  function showChange(id, result) {
    if (result.level === 'none') return;
    const scope = [...document.querySelectorAll(`.gt[data-game="${CSS.escape(id)}"],.gm[data-game="${CSS.escape(id)}"],#peek [data-peek-game="${CSS.escape(id)}"]`)];
    const numbers = side => scope.flatMap(node => [...node.querySelectorAll(`[data-score-side="${side}"]`)]);
    result.sides.forEach((hit,i) => { if (hit) flash(numbers(i ? 'home' : 'away'),result.level === 'strong' ? 'hit' : 'hit-soft',result.level === 'strong' ? 3000 : 2000); });
    if (result.level === 'strong') flash(scope.filter(node => node.matches('.gt,.gm')),'strong',result.kind === 'goal' || result.kind === 'red' ? 5000 : 3000);
  }

  const scoreHistory = new Map();   // 賽事編號 → [{ t, score }]（這個頁面累積，用來偵測連續得分）
  const boardSignature = new Map();

  function patchGame(id) {
    const found = findGame(id);
    if (!found) return;
    document.querySelectorAll(`.gt[data-game="${CSS.escape(id)}"],.gm[data-game="${CSS.escape(id)}"]`).forEach(node => {
      const html = node.dataset.variant === 'monitor' ? monitorTile(found) : tileHtml(found.game,found.league,node.dataset.variant);
      const holder = document.createElement('div');
      holder.innerHTML = html.trim();
      node.replaceWith(holder.firstElementChild);
    });
    if (peekId === id) refreshPeek();
  }

  // 把查到的賽程資料套用到頁面：更新狀態與比分、必要時換版、只重畫有變的方塊並提示。
  function applyEvents(events) {
    let reorder = false;
    const changes = [];
    const matched = new Set();
    for (const {game,league} of scoreGames()) {
      const next = live.overlay(game,events.get(game.id));
      if (!next) continue;
      if (next.score && ['live','final'].includes(next.status)) matched.add(game.id);
      const before = effective(game);
      const prior = overrides.get(game.id);
      if ((before.status === 'final' || picks.get(game.id)?.game?.status === 'final') && next.status !== 'final') continue;
      const hadBoard = boards.has(game.id);
      const scoreboard = { ...next, score:next.score ?? prior?.score, endedAt:next.endedAt ?? prior?.endedAt };
      overrides.set(game.id,scoreboard);
      if (next.source && (next.score || !before.score)) boards.set(game.id,next.source);
      const after = effective(game);
      if (after.status !== before.status) reorder = true;
      const history = scoreHistory.get(game.id) ?? [];
      if (next.score) history.push({ t:Date.now(), score:next.score });
      scoreHistory.set(game.id,history.slice(-8));
      const sport = sportOf(league);
      const snapshot = { ...next, reds:live.redCards(next.source), period:next.source?.status?.period, clock:next.source?.status?.displayClock };
      const result = live.classify(sport,prior ? { score:prior.score, reds:live.redCards(prior.source) } : null,snapshot,history);
      if (result.level === 'strong') {
        const reason = live.changeReason(result,{ ...snapshot, previousSource:prior?.source },[game.away,game.home].map(team =>
          !team.unmapped && /\p{Script=Han}/u.test(team.name ?? '') ? team.name : '隊名尚未對照'));
        const alert = { reason };
        alerts.set(game.id,alert);
        if (sport === 'nba') setTimeout(() => {
          if (alerts.get(game.id) === alert) clearAlert(game.id);
        },3000);
      }
      const signature = JSON.stringify(next.source ?? null);
      const moved = signature !== boardSignature.get(game.id) || JSON.stringify(after.score) !== JSON.stringify(before.score);
      boardSignature.set(game.id,signature);
      if (!hadBoard || moved || result.level !== 'none') changes.push({ id:game.id, result });
    }
    if (picks.size) {
      const count = picks.size;
      prunePicks();
      if (picks.size !== count) { reorder = true; updatePickCounts(); }
    }
    if (reorder) renderView();
    if (state.view === 'board' && changes.length && !reorder) {
      const compact = document.querySelector('.bd-compact');
      const scores = monitorGames().slice(0,4).map(({ game,league }) => cardModel(game,league).teams.map(team => team.score ?? '–').join('–'));
      compact?.querySelectorAll('span[aria-label]').forEach((node,i) => { node.textContent = scores[i]; });
    }
    for (const { id, result } of changes) {
      if (!reorder) patchGame(id);
      showChange(id,result);
    }
    return matched;
  }

  async function fetchBoards(urls) {
    const results = await Promise.allSettled(urls.map(async url =>
      live.parse(await fetchScoreboard(url),url.includes('/basketball/') ? 'nba' : 'football')));
    const events = new Map();
    for (const result of results) if (result.status === 'fulfilled') for (const [id,event] of result.value) events.set(id,event);
    return events;
  }

  // 打開快速查看時，如果這場還沒有各節比分（例如已結束的場次），補查一次賽程。
  async function ensureBoard(game) {
    if (!live || feed.protocol === 'file:' || boards.has(game.id)) return;
    const urls = live.snapshotTargets([game],boards).filter(url => (attempts.get(url) ?? 0) < 2);
    if (!urls.length) return;
    for (const url of urls) attempts.set(url,(attempts.get(url) ?? 0) + 1);
    try { applyEvents(await fetchBoards(urls)); } catch { /* 沒有就維持簡版 */ }
  }

  // ---- 單場數據（只有展開「數據」才查）----
  // 籃球的進攻籃板、失誤、抄截、阻攻，與完整的最新一球，要向 ESPN 單場資料查；進行中每 30 秒更新，結束後只補查最後一次。
  async function loadDetail(id, force = false) {
    if (!live || !detailApi || !data || feed.protocol === 'file:') return;
    const league = data.leagues.find(item => item.games.some(game => game.id === id));
    const game = league?.games.find(item => item.id === id);
    const address = game && detailApi.url(game,league);
    if (!address || !['live','final'].includes(effective(game).status)) return;
    if (league.sport !== 'nba' && boards.has(id)) return;   // 足球的數據賽程資料就有
    const entry = detailCache.get(id) ?? { model:null, at:null, final:false, failures:0, busy:false };
    detailCache.set(id,entry);
    if (entry.busy || entry.final || (entry.failures >= 3 && !force)) return;
    if (entry.at && Date.now() - entry.at < 20000) return;
    entry.busy = true;
    try {
      const model = detailApi.parse(await fetchScoreboard(address),league.sport === 'nba' ? 'nba' : 'football');
      if (!detailApi.matches(game,model)) throw new Error('隊伍對不上');
      Object.assign(entry,{ model, at:new Date(), final:model.state === 'final', failures:0 });
    } catch { entry.failures++; }
    finally { entry.busy = false; }
    if (peekId === id) refreshPeek();
  }

  // 目前看得到、且展開了「數據」的那一場。
  function loadVisibleDetails(force = false) {
    if (peekId === null || get('peek')?.hidden) return;
    if (get('peek')?.querySelector('.gd-stats:not(.gd-timeline)[open]')) loadDetail(peekId,force);
  }

  function detailTick() { if (!document.hidden) loadVisibleDetails(); }

  function showLiveNote(show) {
    liveState.polling = show;
    const note = get('live-note');
    if (note) { note.hidden = !show; note.innerHTML = liveNote(); }
  }

  // 看板模式只查釘選與監看的比賽；其他頁面查全部。
  const watchedGames = () => state.view === 'board' ? [...pickedGames(),...monitorGames()].map(item => item.game)
    : data.leagues.flatMap(league => league.games.map(effective));

  function updateScoreWarning(games, now = Date.now()) {
    const active = new Set(games.filter(game => game.status === 'live' && live.due(game,now)).map(game => game.id));
    for (const id of scoreTimes.keys()) if (!active.has(id)) scoreTimes.delete(id);
    for (const id of active) if (!scoreTimes.has(id)) scoreTimes.set(id,now);
    const oldest = Math.min(...scoreTimes.values());
    liveState.warning = live.scoreIsStale(oldest,now);
    const warning = get('live-warning');
    if (warning) warning.hidden = !liveState.warning;
    clearTimeout(liveState.warningTimer);
    if (Number.isFinite(oldest) && !liveState.warning && !document.hidden) {
      liveState.warningTimer = setTimeout(() => updateScoreWarning(watchedGames()),oldest + live.scoreStaleAfter + 1 - now);
    }
  }

  async function liveTick(force = false) {
    if (!live || !data || document.hidden) return;
    if (liveState.busy) { if (force) liveState.retry = true; return; }
    const count = picks.size;
    prunePicks();
    if (picks.size !== count) { updatePickCounts(); renderView(); }
    const games = watchedGames();
    const urls = live.targets(games,Date.now());
    updateScoreWarning(games);
    if (!urls.length) { showLiveNote(false); return; }
    if (!force && liveState.failures >= 5 && ++liveState.skipped < 4) return;
    liveState.skipped = 0;
    liveState.busy = true;
    try {
      const matched = applyEvents(await fetchBoards(urls));
      if (!matched.size) { liveState.failures++; return; }
      liveState.failures = 0;
      liveState.at = new Date();
      for (const id of matched) scoreTimes.set(id,liveState.at.getTime());
      showLiveNote(true);
    } catch { liveState.failures++; }
    finally {
      liveState.busy = false;
      updateScoreWarning(watchedGames());
      if (liveState.retry) { liveState.retry = false; liveTick(true); }
    }
  }

  function startLive() {
    if (!live || liveState.started) return;
    liveState.started = true;
    const start = () => {
      if (liveState.timer) return;
      liveState.timer = setInterval(liveTick,live.interval); liveTick(true);
      liveState.detailTimer = setInterval(detailTick,live.interval); detailTick();
    };
    const stop = () => { clearInterval(liveState.timer); clearInterval(liveState.detailTimer); clearTimeout(liveState.warningTimer); liveState.timer = liveState.detailTimer = null; };
    document.addEventListener('visibilitychange',() => document.hidden ? stop() : start());
    if (!document.hidden) start();
  }

  applyTheme();
  dark.addEventListener('change',applyTheme);
  const root = get('daily-card') || get('main');
  async function refresh(initial = false) {
    const [snapshot,status] = await Promise.all([loadData(),loadUpdate()]);
    data = snapshot;
    if (get('daily-card') === null && picks.size) prunePicks();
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
