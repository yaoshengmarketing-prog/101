(() => {
  'use strict';

  // 用 htmlpreview.github.io 預覽分支時，資料改從 GitHub 原始檔讀取（正式網站不受影響）。
  const preview = location.hostname === 'htmlpreview.github.io' && /^\?https:\/\/github\.com\/[^/]+\/[^/]+\/blob\//.test(location.search);
  const base = preview ? location.search.slice(1).replace('https://github.com/','https://raw.githubusercontent.com/').replace('/blob/','/') : location.href;
  const feed = new URL(document.currentScript?.dataset.feed ?? document.querySelector('meta[name="phase1-feed"]')?.content ?? './data/today.json', base);
  const appSource = document.currentScript?.src;
  const defaultTitle = document.title;
  const params = new URLSearchParams(location.search);
  // 只在指定的單場預覽覆寫開局提示，供截圖重現。
  const jumperAlert = game => game?.id === '401937101' && params.get('game') === game.id
    ? new Map([['out','缺陣'],['questionable','出賽待定']]).get(params.get('testJumperAlert')) : undefined;
  // raw.githack 的原始檔網址只能用頁內片段帶冰球場次，查詢參數會交給預覽服務本身。
  function hockeyLocation() {
    const match = /^#hockey(?:\/(tomorrow|nhl-\d+))?(?:\/(tab-[a-z]+))?$/.exec(location.hash);
    if (!match) return null;
    return {game:match[1]?.startsWith('nhl-') ? match[1] : null, day:match[1] === 'tomorrow' ? 'tomorrow' : 'today',
      tab:match[2] ? '#' + match[2] : ''};
  }
  const hockeyHash = (game,tab = '') => '#hockey' + (game ? '/' + game : '') + (tab ? '/' + tab.slice(1) : '');
  const hockeyTab = () => hockeyLocation()?.tab ?? location.hash;
  const snapshotDate = /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '') ? params.get('date') : null;
  const get = id => document.getElementById(id);
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const desktop = matchMedia('(min-width:1024px)');
  const time = new Intl.DateTimeFormat('en-GB', { timeZone:'Asia/Taipei', hour:'2-digit', minute:'2-digit', hourCycle:'h23' });
  const weekday = new Intl.DateTimeFormat('zh-Hant-TW', { timeZone:'UTC', weekday:'narrow' });
  const statuses = { live:'進行中', scheduled:'未開賽', final:'已結束', postponed:'延期', cancelled:'取消', abandoned:'中止', unknown:'尚未取得' };
  const rowStatus = { live:'● 進行中', scheduled:'未開賽', final:'完賽', postponed:'延期', cancelled:'取消', abandoned:'中止', unknown:'尚未取得' };
  const rank = { live:0, scheduled:1, postponed:2, cancelled:2, abandoned:2, unknown:2, final:3 };
  const cardTitles = { daily:'每日賽事總覽', nba:'NBA 賽事', football:'足球賽事' };
  const missing = '<span class="market-missing">尚未取得</span>';
  const mark = '<span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>';
  let data;
  let update;
  let nflOddsStatus;
  let nflTeamNames;
  let coverRates = {};
  let pageGameId = params.get('game') ?? hockeyLocation()?.game;
  let nbaSeasonData;
  let nbaTabsLoading;
  let nbaNoticeTimer;
  const detailPreferences = new Map();
  const state = { day:'upcoming', sport:'all', liveOnly:false, view:'list' };   // view：list 賽程比分、board 我的看板、standings 積分榜
  const boards = new Map();          // 賽事編號 → 賽程原始欄位（各節比分、球隊數據、足球進球與牌）
  const alerts = new Map();          // 賽事編號 → 方塊提示文字
  const monitorSeen = new Set();     // 看板監看區：這個頁面看過進行中的場次（結束後留在原位）
  const attempts = new Map();        // 賽程網址 → 補查次數
  const boardRequests = new Set();   // 正在查詢的賽程網址
  let picks = new Map();             // 賽事編號 → 釘選快照
  const live = globalThis.Phase1Live;
  const flashscore = live?.createFlashscore?.(document.querySelector('meta[name="phase1-flashscore-proxy"]')?.content);
  const footballIds = live?.footballIds ?? [];
  const extraLeague = id => !!live?.extraFootball && Object.hasOwn(live.extraFootball,id);
  const europe = id => id === 'uefa.champions' || id === 'uefa.europa';
  const requestedLeague = params.get('league');
  const requestedView = params.get('view');
  if (['nba','football','nfl',...footballIds].includes(requestedLeague)) state.sport = requestedLeague;
  if (['board','standings'].includes(requestedView)) state.view = requestedView;
  if (snapshotDate) state.day = 'today';
  if (['today','tomorrow','dayAfter','upcoming'].includes(params.get('day'))) state.day = params.get('day');
  const footballStandings = globalThis.Phase1FootballStandings;
  const standingOptions = new Map();
  const standingModels = new Map();
  let standingArchive;
  let standingRequest;
  let standingYear;
  const detailApi = globalThis.Phase1Detail;
  const pregamePage = globalThis.Phase1Pregame;
  const pregameFiles = new Map();
  let singleGameData;
  let archivedGame;
  let pregameKickoffTimer;
  let appliedPregameHash;

  async function loadPregameFile(id, reload = false) {
    if (!pregamePage || !/^(?:fotmob-)?\d+$/.test(id ?? '') || feed.protocol === 'file:') return null;
    if (!pregameFiles.has(id) || reload) {
      const result = await loadFeedFile('pregame-analysis/' + id + '.json');
      pregameFiles.set(id,result?.id === id && [1,2,3,4].includes(result.schema) ? result : null);
    }
    return pregameFiles.get(id);
  }
  let cornerPreview;
  let cornerRequest;
  let cornerRequestDate;

  function loadCornerPreview(reload = false) {
    if (snapshotDate || feed.protocol === 'file:' || !data?.date) return Promise.resolve();
    const date = data.date;
    if (cornerRequest && !reload && date === cornerRequestDate) return cornerRequest;
    cornerRequestDate = date;
    cornerRequest = loadFeedFile('football-preview/' + date + '.json').then(snapshot => {
      if (snapshot?.date === data.date) cornerPreview = snapshot;
      else if (cornerPreview?.date !== data.date) cornerPreview = null;
    });
    return cornerRequest;
  }
  const hockey = globalThis.Phase1Hockey;
  const hockeyLabel = '冰球';
  if (hockey && (hockeyLocation() || requestedLeague === 'hockey')) {
    state.sport = 'hockey';
    if ((hockeyLocation()?.day ?? params.get('day')) === 'tomorrow') state.day = 'tomorrow';
  }
  const detailCache = new Map();
  const overrides = new Map();
  const scoreTimes = new Map();
  const liveState = { warning:false, warningTimer:null, retry:false, timer:null, detailTimer:null, busy:false, failures:0, skipped:0, started:false };

  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const localDay = date => new Date(Date.parse(date) + 8 * 3600000).toISOString().slice(0,10);
  const hm = date => time.format(new Date(date));
  const monthDay = date => date.slice(5).replace('-', '/');
  const shortDate = date => `${monthDay(date)}（${weekday.format(new Date(date + 'T00:00:00Z'))}）`;
  const teamName = team => !team?.unmapped && /\p{Script=Han}/u.test(team?.name ?? '') ? team.name : '隊名尚未對照';
  // 舊快照可能仍有括號內的別名。
  const displayName = team => teamName(team).replace(/（[^（）]+）$/, '');
  const shownName = team => esc(displayName(team));
  const nflShortName = team => team?.short || nflTeamNames?.[team?.key]?.short || displayName(team);

  const kickoff = game => game.timeValid === false ? '待定' : hm(game.start);
  const kickoffHtml = game => game.timeValid === false ? '<span class="kickoff-pending">待定</span>' :
    `<time datetime="${esc(game.start)}">${kickoff(game)}</time>`;
  const recordSample = value => /^\d+-\d+(?:-\d+)?$/.test(value ?? '') ?
    value.split('-').reduce((total,part) => total+Number(part),0) : null;
  const displayRecord = value => recordSample(value) === null ? '' : recordSample(value) < 5 ? '累積中' : value;
  const when = game => shortDate(localDay(game.start)) + ' ' + kickoff(game);
  const scheduleFor = league => update?.schedule?.[league.id] ?? league.schedule ?? {status:'missing',sources:[]};
  const allFinished = leagues => {
    const games = leagues.flatMap(league => league.matches);
    return games.some(game => game.status === 'final') &&
      games.every(game => ['final','cancelled'].includes(game.status)) &&
      leagues.every(league => scheduleFor(league).status === 'ok');
  };

  function updateNotice() {
    return Date.now() - Date.parse(update?.lastSuccessAt) > 2 * 3600000 ? '<p class="stale" role="status">資料更新異常</p>' : '';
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
        const response = await fetch(snapshotDate ? new URL('football-preview/' + snapshotDate + '.json',feed) : feed, {cache:'no-store'});
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const result = await response.json();
        if (result.schema !== 1) throw new Error('資料版本無效');
        if (snapshotDate && result.cornersOnly) {
          const daily = await loadFeedFile('daily/' + snapshotDate + '.json');
          if (daily?.date !== snapshotDate) throw new Error('指定日期資料尚未取得');
          return {...daily,snapshotAt:result.snapshotAt,corners:result.corners};
        }
        return result;
      } catch { /* Try the adjacent script. */ }
      if (snapshotDate && pageGameId && pregamePage) {
        const daily = await loadFeedFile('daily/' + snapshotDate + '.json');
        if (daily?.schema === 1 && daily.date === snapshotDate) return daily;
      }
    }
    if (snapshotDate) throw new Error('指定日期資料尚未取得');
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

  async function loadFeedFile(path, signal) {
    try {
      const response = await fetch(new URL(path,feed),{cache:'no-store',signal});
      return response.ok ? await response.json() : null;
    } catch { return null; }
  }

  async function loadSingleGameData(game,league,analysis) {
    if (feed.protocol === 'file:' || !['nba','football'].includes(league.sport)) return;
    const nba = league.sport === 'nba';
    const football = league.sport === 'football';
    const seasonOf = start => {
      const [year,month] = localDay(start).split('-').map(Number);
      return year - Number(month < 7);
    };
    const season = analysis?.season ?? seasonOf(game.start);
    if (!Number.isInteger(season)) return;
    const read = path => loadFeedFile(path,globalThis.AbortSignal?.timeout(5000));
    const historySeasons = football ? new Set([season,...(analysis?.sides ?? []).flatMap(side =>
      (side.games ?? []).filter(row => Number.isFinite(Date.parse(row.start))).map(row => seasonOf(row.start)))]) : [];
    const matches = async dir => Object.assign({},...await Promise.all([...historySeasons].map(async year =>
      (await read(`${dir}/${year}.json`))?.matches)));
    const previewDate = analysis?.fixtureDate && archivedGame ? analysis.fixtureDate : data.date;
    const [cover,changes,preview,cards,corners] = await Promise.all([
      nba && read('cover-rates/nba-games.json'),
      nba && read('nba-changes.json'),
      football && !data.corners && read(`football-preview/${previewDate}.json`),
      football && matches('football-cards'),
      football && matches('football-corners'),
    ]);
    const savedCorner = (data.corners ?? preview?.corners)?.[league.id+'/'+game.id];
    const cornerPreview = Date.parse(savedCorner?.start) === Date.parse(game.start) &&
      savedCorner?.teams?.[0] === String(game.home.id) && savedCorner?.teams?.[1] === String(game.away.id) ? savedCorner : null;
    const players = nba ? [...(Array.isArray(changes) ? changes : []),...(data.nbaChanges ?? [])] : [];
    const nbaChanges = [game.away,game.home].map(team => {
      const seen = new Set();
      return players.filter(row => {
        if (row.gameId !== game.id || row.team !== team.key || row.kind !== 'injury' || !row.player ||
          !(Date.parse(row.at) <= Date.parse(game.start))) return false;
        const key = JSON.stringify([row.player,row.from,row.to,Date.parse(row.at)]);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }).sort((a,b) => Date.parse(b.at) - Date.parse(a.at));
    });
    const international = new Set([undefined,null,'pinnacle','isportsbetting-pinnacle','espn-draftkings','international']);
    const nbaLines = new Map((cover?.games ?? []).map(row => [String(row.id),{
      ...row,spread:international.has(row.spread?.source) ? row.spread : null,
      total:international.has(row.total?.source) ? row.total : null,
    }]));
    singleGameData = {id:game.id,start:game.start,nbaLines,changes:nbaChanges,cornerPreview,cards,corners};
  }

  async function loadCoverRates() {
    if (feed.protocol === 'file:') {
      await new Promise(resolve => {
        const script = document.createElement('script');
        script.src = new URL('cover-rates/snapshot.js',feed);
        script.onload = script.onerror = () => { script.remove(); resolve(); };
        document.head.append(script);
      });
      coverRates = window.__PHASE1_COVER_RATES__ ?? {};
      return;
    }
    const snapshot = await loadFeedFile('cover-rates/nfl.json',globalThis.AbortSignal?.timeout(5000));
    if (snapshot?.schema === 1 && snapshot.teams) coverRates.nfl = snapshot;
  }

  async function loadGameTabs() {
    if (!globalThis.Phase1NbaTabs && appSource) {
      nbaTabsLoading ??= new Promise(resolve => {
        const script = document.createElement('script');
        script.src = new URL('nba-tabs.js',appSource);
        script.onload = script.onerror = () => { script.remove(); resolve(); };
        document.head.append(script);
      });
      await nbaTabsLoading;
    }
  }

  async function loadNbaTabs(game) {
    await loadGameTabs();
    if (feed.protocol === 'file:' || !globalThis.Phase1NbaTabs) return;
    const season = globalThis.Phase1NbaTabs.seasonOf(game.start);
    const signal = globalThis.AbortSignal?.timeout(5000);
    const [archive,teams,players,totals] = await Promise.all([
      loadFeedFile(`nba-tipoff/${season}.json`,signal),
      nbaSeasonData?.teams ?? loadFeedFile('team-names.json',signal).then(value => value?.nba),
      nbaSeasonData?.players ?? loadFeedFile('nba-tipoff/player-names.json',signal),
      loadFeedFile(`nba-line-snapshots/${season}-totals.json`,signal),
    ]);
    const prior = nbaSeasonData?.season === season ? nbaSeasonData.archive : null;
    nbaSeasonData = {season,archive:archive ?? prior,teams,players,
      playerLabel:globalThis.Phase1NbaTabs.localizePlayer(archive ?? prior,players),
      totals:totals?.schema === 1 && totals.season === season ? totals.games : nbaSeasonData?.season === season ? nbaSeasonData.totals : null};
  }

  // 即時資料覆蓋比分、狀態與比賽進度，隊名等其他欄位沿用靜態資料。
  const effective = game => live ? live.effective(game,overrides.get(game.id)) : game;
  function leagueDays(date) {
    return data.leagues.map(league => {
      const games = league.games.map(effective);
      return { ...league, games, matches:games.filter(game => localDay(game.start) === date) };
    });
  }

  // ---- 每日圖卡（1080×1350） ----
  function exportScoreHtml(game, sport) {
    if (!['live','final'].includes(game.status)) return 'VS';
    const score = game.score?.join(' : ') ?? '–';
    if (game.status !== 'final' || !['hockey','football'].includes(sport) ||
        game.score?.length !== 2 || !game.score.every(value => Number.isInteger(value) && value >= 0)) return esc(score);

    const ice = sport === 'hockey';
    const model = ice ? null : detailApi.fromGame(game,sport);
    const regulation = ice ? hockey.regulationScore(game) : detailApi.footballRegulation(model);
    if (!regulation) return '<small>終場比分</small>' + esc(score);

    const extra = ice ? hockey.extraScore(game) : detailApi.footballExtraScore(model);
    return '<small>' + (ice ? '60 分鐘' : '90 分鐘') + '</small>' + esc(regulation.join(' : ')) + extra;
  }
  function renderExport(root) {
    const focus = params.get('focus');
    const filtered = date => leagueDays(date).filter(league => !['nba','football'].includes(focus) || league.sport === focus);
    const finished = allFinished(filtered(data.date));
    const upcoming = finished || !filtered(data.date).some(league => league.matches.length) &&
      filtered(data.tomorrow).some(league => league.matches.length);
    const listingDate = upcoming ? data.tomorrow : data.date;
    const allGames = filtered(listingDate).flatMap(league => league.matches.map(game => ({game,league})))
      .sort((a,b) => compare(a.game,b.game));
    const pageSize = 5;
    const pageCount = Math.max(1,Math.ceil(allGames.length/pageSize));
    const page = Math.max(1,Math.min(pageCount,Math.trunc(Number(params.get('page'))) || 1));
    const games = allGames.slice((page-1)*pageSize,page*pageSize);
    const title = games.some(({game,league}) => league.sport === 'nfl' && ['scheduled','live','postponed'].includes(game.status))
      ? '賽況快照' : (upcoming ? '明天賽程' : '今日賽事') + (['nba','football'].includes(focus) ? ' · ' + cardTitles[focus] : '');
    const pageLink = (number,label) => {
      const query = new URLSearchParams(params);
      query.set('page',number);
      return `<a href="?${esc(query)}">${label}</a>`;
    };
    const rows = games.map(({game,league}) => {
      const football = league.sport === 'football';
      const context = league.sport === 'nba' ? fmt()?.nbaCardContext?.(game) : null;
      const labels = context?.labels.map(label => `<small class="export-side">${esc(label)}</small>`).join('') ?? '';
      return `<article class="export-row" data-status="${game.status}">
        <div class="export-kick">${leagueBadge(league)}${kickoffHtml(game)}${labels}</div>
        <div class="export-match">
          <div class="export-away"><span class="team-name">${shownName(game.away)}</span>${context?.neutral ? '' : '<small class="export-side">客</small>'}</div>
          <div class="export-score">${exportScoreHtml(game,league.sport)}</div>
          <div><span class="team-name">${shownName(game.home)}</span>${context?.neutral ? '' : '<small class="export-side">主</small>'}</div>
        </div>
        ${marketTable(game,football,{always:true,includeMoneyline:extraLeague(league.id),hideMissing:extraLeague(league.id)})}
        ${league.sport === 'nfl' ? nflOddsNotice(game) : ''}
        ${status(game)}
      </article>`;
    }).join('');
    root.innerHTML = `<div class="export-brand"><div class="brand">${mark}<span>運彩 <b>101</b></span></div></div>
      <p class="date-line">${shortDate(listingDate)} · 台灣時間</p>
      ${updateNotice()}<h1>${title}</h1>
      <div class="export-pagination"><strong>${upcoming ? '明天' : '今天'}共 ${allGames.length} 場</strong><span>本張 ${games.length} 場</span>
          ${pageCount > 1 ? `<span>第 ${page}／${pageCount} 張</span>
            ${page > 1 ? pageLink(page-1,'上一張') : ''}${page < pageCount ? pageLink(page+1,'下一張') : ''}` : ''}
          </div><section class="export-rows">${rows || '<p class="empty">此日賽程尚未列出，請查看首頁賽程狀態。</p>'}</section>
      <footer><p>運彩 101 免費整理公開的賽事數據</p></footer>`;
  }

  // ---- 首頁 ----
  const fmt = () => globalThis.Phase1Format;
  const east = new Set('ATL BOS BKN CHA CHI CLE DET IND MIA MIL NY ORL PHI TOR WSH'.split(' '));
  const conference = row => row.conference ?? (east.has(row.team.key) ? 'east' : 'west');
  const byRank = (a,b) => (a.rank ?? Infinity)-(b.rank ?? Infinity) || b.wins/(b.wins+b.losses || 1) - a.wins/(a.wins+a.losses || 1);

  function recordText(game, league, i) {
    if (league.sport === 'hockey') {
      const value = game.hockey?.standings?.[i]?.overall;
      return hockey.record(value,5,true);
    }
    if (league.sport === 'nfl') return displayRecord(game.pregame?.sides?.[i]?.record?.overall ?? game.currentRecords?.[i]?.overall ?? game.records?.[i]);
    if (league.sport === 'nba') {
      const record = (game.pregame?.sides?.[i]?.record ?? game.currentRecords?.[i])?.value;
      if (!record?.every(Number.isInteger) || record.length !== 2) return '';
      return record[0]+record[1] < 5 ? '累積中' : `${record[0]}勝${record[1]}敗`;
    }
    const team = i ? game.home : game.away;
    const row = league.standings?.value?.find(item => item.team?.key === team.key || (item.team?.id != null && item.team.id === team.id));
    return row ? `第 ${row.rank} 名・${row.points} 分` : '';
  }

  const hasPendingTeam = game => game.away?.pending || game.home?.pending;
  const gameKey = (game, league) => hasPendingTeam(game) ? [league.id,game.id].join('/') :
    [league.id,localDay(game.start),game.away.key,game.home.key].join('/');
  const sportOf = league => league.sport;
  const nflLabel = '美式足球';
  const leagueLabel = league => league.id === 'nfl' ? nflLabel : league.id === 'nba' ? 'NBA' : league.name;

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
      const snapshot = { day:localDay(game.start), game, league:{ id:league.id, name:leagueLabel(league), sport:league.sport }, endedAt };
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

  const scoreGamesHasId = id => data.leagues.some(league => league.games.some(game => game.id === id));

  function findGame(id) {
    for (const {game,league} of scoreGames()) if (game.id === id) {
      const cached = picks.get(id)?.game;
      const current = cached && ['live','final'].includes(cached.status) &&
        (game.status === 'scheduled' || cached.status === 'final' && game.status === 'live') ? cached : game;
      return { game:effective(current), league };
    }
    return archivedGame?.game.id === id ? archivedGame : null;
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

  function currentStoredScore(game, league) {
    const stored = league.games?.find(row => row.id === game.id) ?? game;
    return stored.status === game.status && !live.changedSides(stored.score,game.score).some(Boolean);
  }

  // 列表與抽屜共用比分模型，足球各節優先使用單場資料。
  function cardModel(game, league) {
    const sport = sportOf(league);
    if (sport === 'nfl' || sport === 'hockey') return detailApi.fromGame(game,sport);
    const flashScore = sport === 'football' && overrides.get(game.id)?.flashscore;
    let model = null;
    const source = boards.get(game.id);
    if (source) { try { model = detailApi.fromScoreboard(source,sport); } catch { model = null; } }
    const summary = detailCache.get(game.id)?.model;
    if (model && sport === 'football' && game.periodScores) {
      const periods = currentStoredScore(game,league) ? [game.periodScores,model.periodScores] : [model.periodScores,game.periodScores];
      model.periodScores = live.mergeFootballScores(...periods);
    }
    if (!model && summary) model = sport === 'football'
      ? { ...summary, periodScores:live.mergeFootballScores(summary.periodScores,game.periodScores) } : summary;
    else if (model && summary && (sport === 'nba' || model.state === summary.state &&
      !live.changedSides(model.scores,summary.scores).some(Boolean))) model = detailApi.merge(model,summary);
    if (flashScore && model?.state !== game.status) model = null;
    if (model && (!model.scores || flashScore) && game.score?.length === 2 && game.score.every(score => score != null)) {
      const regulationScore = sport === 'football' && live.changedSides(model.scores,game.score).some(Boolean)
        ? null : model.regulationScore;
      model = { ...model, regulationScore, scores:game.score, teams:model.teams.map((team,i) => ({ ...team, score:game.score[i] })) };
    }
    if (sport === 'football' && model?.state === 'final' && game.status === 'final' && game.extended &&
        model.scores && game.score && !live.changedSides(model.scores,game.score).some(Boolean)) {
      const boardRegulation = model.extended ? model.regulationScore : null;
      model = {...model,extended:true,regulationScore:boardRegulation ?? game.regulationScore};
    }
    return model ?? detailApi.fromGame(game,sport);
  }

  const venueRates = [['all','全部'],['home','主場'],['away','客場']];
  const spreadRates = [...venueRates,['favorite','當讓分'],['underdog','當受讓']];

  function rateText(record) {
    if (!record || !(record.wins + record.losses + record.pushes)) return '—';
    return `${esc(record.wins)}勝${esc(record.losses)}負${record.pushes ? esc(record.pushes) + '走' : ''}${
      record.percent == null ? '' : ' ' + esc(record.percent) + '%'}`;
  }

  function nflMarketData(game,names) {
    const history = names.map((_,i) => game.pregame?.sides?.[i]?.markets);
    const touchdownHistory = names.map((_,i) => game.pregame?.sides?.[i]?.touchdowns);
    if (![...history,...touchdownHistory].some(Array.isArray)) return '';
    const rows = history.map(value => value ?? []);
    const sum = pair => pair[0] + pair[1];
    const samples = rows => ['樣本（場）',...rows.map(team => team.length >= 5 ? team.length : '累積中')];
    const sample = samples(rows);
    const metric = (label,read,history = rows) => [label,...history.map((team,i) => team.length >= 5 ? read(team,i) : '累積中')];
    const tally = (scores,test) => scores.filter(test).length;
    const compare = (scores,line) => [n => n > line,n => n === line,n => n < line]
      .map(test => tally(scores,test)).join('／');
    const group = (title,values,note = '') => `<section><h3>${title}</h3>${note ? `<p>${esc(note)}</p>` : ''}<table class="nba-data-table">
      <thead><tr><th scope="col">歷史紀錄</th>${names.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
      <tbody>${values.map(([label,...cells]) => `<tr><th scope="row">${label}</th>${cells.map(value => `<td>${esc(value)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></section>`;
    const avg = values => (values.reduce((total,n) => total + n,0) / values.length).toFixed(1);
    const period = (title,key) => {
      const score = row => sum(row[key]);
      const margin = row => row[key][0] - row[key][1];
      const parity = key === 'half' ? [metric('總分單／雙（場）',team => {
        const odd = tally(team,row => score(row) % 2 !== 0);
        return odd + '／' + (team.length - odd);
      })] : [];
      return group(title,[
        ...(key === 'half' ? [sample] : []),metric('平均總分',team => avg(team.map(score))),
        metric('場均得分／失分',team => [0,1].map(i => avg(team.map(row => row[key][i]))).join('／')),
        metric('勝／和／負（場）',team => compare(team.map(margin),0)),
        metric('平均分差（本隊減對手）',team => avg(team.map(margin))),...parity,
      ]);
    };
    const touchdownGroup = () => {
      if (!touchdownHistory.some(Array.isArray)) return '';
      const teams = touchdownHistory.map(value => value ?? []);
      const totalMetric = (label,test) => metric(label,team => tally(team,row => test(sum(row))),teams);
      const note = '歷史場次包含延長賽。';
      return `<div class="nfl-touchdown-data">${group('達陣數大小',[
        samples(teams),metric('兩隊合計場均達陣',team => avg(team.map(sum)),teams),
        metric('場均達陣／被達陣',team => [0,1].map(i => avg(team.map(row => row[i]))).join('／'),teams),
        totalMetric('總達陣數 3 次以下（場）',n => n <= 3),
        ...[4,5,6].map(n => totalMetric(`總達陣數 ${n} 次（場）`,total => total === n)),
        totalMetric('總達陣數 7 次以上（場）',n => n >= 7),
      ],note)}</div>`;
    };
    return `<div class="nfl-market-data"><p>截至開球前的近 8 週例行賽。每隊滿 5 場顯示。</p>
      ${period('上半場比分與單雙','half')}
      ${period('第1節比分','first')}
      ${group('單隊全場得失分（含延長）',[
        metric('場均得分／失分',team => avg(team.map(row => row.points))+'／'+
          (team.every(row => Number.isFinite(row.allowed)) ? avg(team.map(row => row.allowed)) : '累積中')),
      ])}${touchdownGroup()}</div>`;
  }

  function nflPregame(game, names, key, full = false) {
    const recordFields = [['home','主場'],['away','客場'],['division','同分區'],['conference','同聯會']];
    const teams = [game.away,game.home];
    const seasonRates = coverRates.nfl;
    const rates = seasonRates && seasonRates.season === game.season ? teams.map(team => seasonRates.teams?.[team.key]) : [];
    const nflRate = values => values?.percent != null && values.wins + values.losses >= fmt()?.coverMinimum ?
      rateText(values) : '累積中';
    const rateSides = names.map((name,index) => {
      const row = rates[index]?.international;
      const spread = spreadRates.filter(([field]) => row?.coverage?.spread?.[field]).map(([field,label]) =>
        `<div><dt>${label}</dt><dd>${nflRate(row.spread[field])}</dd></div>`).join('');
      const total = row?.coverage?.total?.all ? `<p>大分開出率 ${nflRate(row.total.all)}</p>` : '';
      return spread || total ? `<div><h5>${name}</h5>${spread ? `<p>讓分過盤率</p><dl class="cover-records">${spread}</dl>` : ''}${total}</div>` : '';
    }).join('');
    const rateTable = rateSides ? `<section><h3>本季過盤率</h3><h4>國際盤</h4><div class="nfl-sides">${rateSides}</div></section>` : '';
    const sides = names.map((name,i) => {
      const data = game.pregame?.sides?.[i];
      const record = data?.record ?? game.currentRecords?.[i];
      const injuryRows = data?.injuries?.value;
      const injuryList = rows => rows.map(row => `<li>${esc(row.name)} ${esc(row.position)} ${esc(row.bodyPart)} ${row.status === '長期傷兵名單' ? '' : esc(row.status)}</li>`).join('');
      const active = injuryList((injuryRows ?? []).filter(row => row.status !== '長期傷兵名單'));
      const reserve = injuryList((injuryRows ?? []).filter(row => row.status === '長期傷兵名單'));
      const streak = /^([WLT])(\d+)$/i.exec(record?.streak ?? '');
      const recent = (data?.recent ?? []).map(row => `<li>${monthDay(row.date)}・${row.home ? '主' : '客'}・${shownName(row.opponent)}
        ${row.score[0] > row.score[1] ? '勝' : row.score[0] < row.score[1] ? '敗' : '和'} ${esc(row.score.join('–'))}${row.overtime ? '（延長）' : ''}</li>`).join('');
      return `<section><h4>${name}</h4><dl class="cover-records">${recordFields.map(([field,label]) =>
        `<div><dt>${label}</dt><dd>${esc(displayRecord(record?.[field]) || '–')}</dd></div>`).join('')}</dl>
        ${streak && recordSample(record.overall) >= 5 ? `<p>${esc(streak[2])} 連${({W:'勝',L:'敗',T:'和'})[streak[1].toUpperCase()]}</p>` : ''}
        ${recordSample(record?.overall) >= 5 && record?.pointsFor != null && record.pointsAgainst != null ?
          `<p>本季場均得分 ${esc(record.pointsFor)}・場均失分 ${esc(record.pointsAgainst)}</p>` : ''}
        ${!full && data?.rest ? `<p>休息 ${esc(data.rest.days)} 天${data.rest.shortWeek ? '・短週' : ''}</p>` : ''}
        ${recent ? '<h5>近 5 場</h5><ul>' + recent + '</ul>' : ''}
        ${active ? '<h5>傷兵</h5><ul>' + active + '</ul>' : ''}
        ${reserve ? '<h5>長期傷兵名單</h5><ul>' + reserve + '</ul>' : ''}</section>`;
    }).join('');
    const body = `<div class="nfl-sides">${sides}</div>${nflMarketData(game,names)}${rateTable}`;
    if (full && pregamePage) {
      return '<section class="nfl-pregame"><h2>賽前分析</h2>'+
        pregamePage.bottomDetail(body,'nfl-pregame',disclosure('nfl-pregame/' + key))+'</section>';
    }
    return `<details class="more nfl-pregame" ${disclosure('nfl-pregame/' + key)}><summary>賽前分析</summary>
      ${nflWeatherHtml(game)}${body}</details>`;
  }

  function nflWeatherHtml(game) {
    const weather = game.weather ?? {};
    if (weather.indoor) return '<section class="block" id="weather"><h2>開賽天氣</h2><p>室內</p></section>';
    const cells = [];
    const hasForecast = Number.isFinite(weather.tempC) || Number.isFinite(weather.rainMm) || Number.isFinite(weather.windKmh);
    if (!hasForecast) {
      const bits = [weather.condition, Number.isFinite(weather.celsius) && '攝氏 '+weather.celsius+' 度'].filter(Boolean);
      return bits.length ? '<p>天氣 '+esc(bits.join('・'))+'</p>' : '';
    }
    const temp = Number.isFinite(weather.tempC) ? weather.tempC : weather.celsius;
    if (Number.isFinite(temp)) cells.push('<span class="stat-cell"><span class="stat-label">氣溫</span><strong class="stat-value">'+esc(temp)+' 度</strong></span>');
    if (Number.isFinite(weather.rainMm)) cells.push('<span class="stat-cell"><span class="stat-label">降雨</span><strong class="stat-value">'+esc(weather.rainMm)+' 毫米</strong></span>');
    if (Number.isFinite(weather.windKmh)) cells.push('<span class="stat-cell"><span class="stat-label">風速</span><strong class="stat-value">'+esc(weather.windKmh)+' 公里／小時</strong></span>');
    if (!cells.length) {
      const bits = [weather.condition, Number.isFinite(weather.celsius) && '攝氏 '+weather.celsius+' 度'].filter(Boolean);
      return bits.length ? '<p>天氣 '+esc(bits.join('・'))+'</p>' : '';
    }
    return '<section class="block" id="weather"><h2>開賽天氣</h2><span class="stat-scope">開賽時</span><span class="stat-grid">'+cells.join('')+'</span></section>';
  }

  function nflRestHtml(game,names) {
    const rest = names.map((_,i) => game.pregame?.sides?.[i]?.rest ?? game.rest?.teams?.[i] ?? game.rest?.[i]);
    const days = rest.map(row => Number.isInteger(row?.days) && row.days >= 0 ? row.days : null);
    const labels = rest.map((row,i) => [
      days[i] != null && '休息 '+days[i]+' 天',row?.shortWeek === true && '短週',
      (row?.afterBye === true || row?.byeWeek === true) && '輪空週歸隊',
    ].filter(Boolean).join('・'));
    if (!labels.some(Boolean)) return '';
    const difference = days.every(day => day != null) ? days[1]-days[0] : null;
    return `<section class="nfl-rest"><h2>休息與賽程</h2><div class="nfl-sides">${names.map((name,i) =>
      `<div><h3>${name}</h3><p>${labels[i] || '—'}</p></div>`).join('')}</div>${
      difference != null ? `<p>兩隊休息差 ${Math.abs(difference)} 天${difference ? '（'+names[difference > 0 ? 1 : 0]+'多休）' : ''}</p>` : ''}</section>`;
  }

  function gameDetails(game, league) {
    if (hasPendingTeam(game)) return '';
    const key = gameKey(game,league);
    const parts = [];
    if (game.status === 'final' && game.stats && !boards.has(game.id)) {
      const stats = [['shots','射門'],['onTarget','射正'],['possession','控球']].flatMap(([field,label]) => {
        const values = game.stats.value.map(side => side[field]);
        if (values.every(value => value == null)) return [];
        return `<span>${label} ${values.map(value => value == null ? '—' : value+(field === 'possession' ? '%' : '')).join(' : ')}</span>`;
      });
      if (stats.length) parts.push(`<p class="stats">${stats.join('')}</p>`);
    }
    if (league.sport === 'football' && pregamePage && get('peek')) {
      const path = '?game=' + encodeURIComponent(game.id) + (snapshotDate ? '&amp;date=' + esc(snapshotDate) : '');
      return '<a class="nba-detail-link" href="' + path + '">查看單場資料</a>' +
        '<details class="football-pregame pa-peek" ' + disclosure('pregame/' + key) + '><summary>賽前分析</summary>' +
        newPregame(game,league,true) + '</details>';
    }
    if (league.sport !== 'nba') return parts.join('') + footballPregame(game,league.id,key);
    return nbaInjuriesHtml(game,key);
  }

  function nbaInjuriesHtml(game,key,playerLabel = name => name) {
    const parts = [];
    for (const [i,side] of ['away','home'].entries()) {
      const list = game.pregame?.sides?.[i]?.injuries?.value;
      if (!Array.isArray(list)) continue;
      const text = list.length ? list.map(row => esc(playerLabel(row.name)) + (row.status ? '（' + esc(row.status) + '）' : '')).join('、') : '無列名傷兵';
      parts.push(`<p><b>${i ? '主' : '客'}・${shownName(game[side])}</b><br>${text}</p>`);
    }
    return parts.length ? `<details class="more" ${disclosure('more/' + key)}><summary>傷兵名單</summary>${parts.join('')}</details>` : '';
  }

  const nbaTeams = ['away','home'];
  const nbaRecentMs = 60 * 60000;
  const nbaKeepMs = 24 * nbaRecentMs;
  const nbaTeamTitle = (game, i) => `${i ? '主隊' : '客隊'}・${shownName(game[nbaTeams[i]])}`;

  function restBadge(game, i) {
    const rest = game.rest?.teams?.[i];
    const legacy = game.backToBack?.[i] ?? game.pregame?.sides?.[i]?.backToBack;
    const days = rest?.days ?? (!Object.hasOwn(game,'rest') && legacy?.value ? 0 : null);
    const text = days === null ? '' : days === 0 ? '背靠背' : ['','休1天','休2天','休3天以上'][Math.min(days,3)];
    return text ? `<small class="nba-rest-badge">${text}</small>` : '';
  }

  function nbaRestHtml(game) {
    if (!game.rest?.teams?.some(Boolean)) return '';
    const teams = game.rest.teams.map((rest,i) => `<div><h3>${nbaTeamTitle(game,i)}</h3>${rest ? `<div class="nba-rest-items">
      ${restBadge(game,i)}${rest.threeInFour ? '<span>四天三戰</span>' : ''}${rest.fourInFive ? '<span>五天四戰</span>' : ''}
      ${rest.streak ? `<span>連${i ? '主' : '客'}第 ${rest.streak} 場</span>` : ''}</div>` : '<p>尚未取得</p>'}</div>`).join('');
    const diff = game.rest.difference;
    return `<section class="nba-section nba-schedule"><h2>休息與賽程</h2><div class="nba-sides">${teams}</div>
      ${diff ? `<p class="nba-rest-diff">兩隊休息差 ${Math.abs(diff)} 天（${diff > 0 ? '主' : '客'}隊多休）</p>` : ''}</section>`;
  }

  function nbaLineupHtml(game,playerLabel) {
    if (hasPendingTeam(game)) return '';
    const lineup = game.pregame?.lineup?.teams;
    const teams = lineup?.some(Boolean) ? `<div class="nba-sides">${nbaTeams.map((_,i) => {
      const row = lineup[i];
      if (!row && playerLabel) return '';
      return `<div><h3>${nbaTeamTitle(game,i)}</h3>${row ? `<div class="nba-lineup-status"><b>${row.confirmed ? '確認' : '預計'}</b></div>
        <ul>${row.players.map(player => `<li>${esc(playerLabel?.(player) ?? player)}</li>`).join('')}</ul>` : '<p>尚未公布</p>'}</div>`;
    }).join('')}</div>` : '<p>尚未公布</p>';
    return `<section class="nba-section nba-lineup"><h2>先發陣容</h2>${teams}</section>`;
  }

  function changesFor(game) {
    const now = Date.now();
    if (game.status !== 'scheduled' || game.timeValid === false || game.pregame?.locked || Date.parse(game.start) <= now) return [];
    return (data?.nbaChanges ?? []).filter(row => row.gameId === game.id && (row.team === game.away.key || row.team === game.home.key) &&
      Date.parse(row.at) <= now && Date.parse(row.at) > now - nbaKeepMs);
  }

  const recentlyChanged = row => Date.now() - Date.parse(row.at) < nbaRecentMs;
  const nbaChangeBadge = game => changesFor(game).some(recentlyChanged) ? '<span class="nba-changed-badge">陣容剛更新</span>' : '';
  const injuryStatus = (value, empty) => ({'缺陣':'確定缺陣','出賽待定':'出賽存疑'})[value] ?? value ?? empty;
  function nbaChangesHtml(game,playerLabel = name => name) {
    const changes = changesFor(game);
    if (!changes.length) return '';
    const rows = changes.toReversed().map(row => {
      const team = [game.away,game.home].find(side => side.key === row.team);
      const change = row.kind === 'lineup' ? `先發 ${esc(row.from.map(playerLabel).join('、'))} → ${esc(row.to.map(playerLabel).join('、'))}` :
        `${esc(playerLabel(row.player))}：${esc(injuryStatus(row.from,'未列名'))} → ${esc(injuryStatus(row.to,'移出傷兵名單'))}`;
      return `<li><span><b>${shownName(team)}</b>・${change}</span><span class="nba-detected">
        ${recentlyChanged(row) ? '<span class="nba-changed-badge">剛更新</span>' : ''}</span></li>`;
    }).join('');
    return `<section class="nba-section nba-changes"><h2>賽前陣容更新</h2><ul>${rows}</ul></section>`;
  }

  function scheduleNbaNoticeExpiry() {
    if (nbaNoticeTimer) clearTimeout(nbaNoticeTimer);
    const now = Date.now();
    const stops = (data.nbaChanges ?? []).flatMap(row => {
      const game = findGame(row.gameId)?.game;
      if (!game || !changesFor(game).length) return [];
      const at = Date.parse(row.at);
      return [at,at + nbaRecentMs,at + nbaKeepMs,Date.parse(game.start)];
    }).filter(time => time > now);
    if (!stops.length) return;
    nbaNoticeTimer = setTimeout(() => {
      if (pageGameId) renderGamePage(); else renderView();
      scheduleNbaNoticeExpiry();
    },Math.min(...stops) - now);
  }

  function footballMarketHistory(forms,group,pending) {
    const histories = forms.map(form => form?.history);
    if (!pending && !histories.some(Boolean)) return '';
    const minimum = 5;
    const cells = (key,render) => histories.map((history,i) => {
      const row = history?.[key];
      if (!(row?.count >= minimum)) return '累積中';
      const value = render(row,i);
      return Array.isArray(value) ? value.map(esc).join('<br>') : esc(value);
    });
    const sample = key => ['樣本（場）',...histories.map(history => history?.[key]?.count >= minimum ?
      history[key].count : '累積中')];
    const percent = (value,count) => [`${Math.round(100 * value / count)}%`,`${value}／${count} 場`];
    const distribution = (key,labels,asPercent = false) => [sample(key),...labels.map((label,index) =>
      [label,...cells(key,({values,count}) => asPercent ? percent(values[index],count) : values[index])])];
    const teamTotals = (goals,line) => {
      const higher = goals.filter(value => value > line).length;
      const equal = goals.filter(value => value === line).length;
      return `${higher}／${equal}／${goals.length - higher - equal}`;
    };
    const teamRows = [0.5,1.5,2.5].map(line => [line+' 球',
      ...cells('teamGoals',({values}) => teamTotals(values,line))]);
    const againstRows = [0.5,1.5,2.5].map(line => [line+' 球',
      ...cells('againstGoals',({values}) => teamTotals(values,line))]);
    return `<div class="football-market-history">
      ${group('兩隊是否都進球',[['雙方都進球',...cells('bothScore',({values,count}) => percent(values[0],count))],
        ...[['主場','bothHome'],['客場','bothAway']].map(([label,key]) =>
          [label,...cells(key,({values,count}) => percent(values[0],count))])])}
      ${group('半／全場',distribution('halfFull',['勝勝','勝和','勝負','和勝','和和','和負','負勝','負和','負負']),
        '以各隊角度計算上半場與全場結果，數字為場數。')}
      ${group('第1球',distribution('firstGoal',['本隊先進球','對手先進球','雙方都沒進球'],true))}
      ${group('進球數對照',[sample('teamGoals'),...teamRows],'依序為高於、等於、低於的場數。')}
      ${group('失球數對照',[sample('againstGoals'),...againstRows])}
      ${group('總進球數',distribution('totalGoals',['0 球','1 球','2 球','3 球','4 球以上']),
        '兩隊全場進球合計，數字為場數。')}
      ${group('得分較高半場',[
        ...distribution('highHalf',['上半場較多','下半場較多','兩半場相同']),
        ...distribution('highTeamHalf',['本隊上半場進球較多','本隊下半場進球較多','本隊兩半場進球相同']).slice(1),
        ...distribution('highAgainstHalf',['本隊上半場失球較多','本隊下半場失球較多','本隊兩半場失球相同']).slice(1),
      ],'比較上、下半場進球數，數字為場數。前三種結果以兩隊合計。')}
      ${group('單雙',[
        ...distribution('oddEven',['總進球・單','總進球・雙'],true),
        ...distribution('teamOddEven',['本隊進球・單','本隊進球・雙'],true).slice(1),
        ...distribution('againstOddEven',['本隊失球・單','本隊失球・雙'],true).slice(1),
      ])}
      ${group('上半場單雙',distribution('halfOddEven',['總進球・單','總進球・雙'],true))}
    </div>`;
  }

  function footballMarketData(sides,names,pending = false) {
    const forms = names.map((_,i) => sides?.[i]?.markets);
    const existing = forms.some(Boolean);
    if (!existing && !pending) return '';
    const pair = (label,read,half) => [label,...forms.map(form => {
      const row = half === undefined ? form : form?.halves?.[half];
      const count = half === undefined ? row?.totals?.length : row?.count;
      if (count >= 5) {
        const value = read(row);
        return Array.isArray(value) ? value.map(esc).join('<br>') : esc(value);
      }
      return '累積中';
    })];
    const group = (title,rows,description) => `<section><h3>${title}</h3>${description ? `<p>${description}</p>` : ''}<table class="nba-data-table">
      <thead><tr><th scope="col">歷史紀錄</th>${names.map(name => `<th scope="col">${name}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(([label,...values]) => `<tr><th scope="row">${label}</th>${values.map(value => `<td>${value}</td>`).join('')}</tr>`).join('')}</tbody>
      </table></section>`;
    const sample = ['樣本（場）',...forms.map(form => form?.totals?.length >= 5 ? form.totals.length : '累積中')];
    const totals = [
      pair('0–1 球（場）',row => row.totals.filter(n => n <= 1).length),
      pair('2–3 球（場）',row => row.totals.filter(n => n >= 2 && n <= 3).length),
      pair('至少 4 球（場）',row => row.totals.filter(n => n >= 4).length),
    ];
    const halves = ['上半場','下半場'].map((title,i) => group(title,[
      ['樣本（場）',...forms.map(form => form?.halves?.[i]?.count >= 5 ? form.halves[i].count : '累積中')],
      pair('場均進球',row => row.mean[0],i),pair('場均失球',row => row.mean[1],i),
      pair('勝／和／負（場）',row => row.result.join('／'),i),
    ]));
    const existingGroups = existing ? `${group('全場總進球',[
        sample,pair('平均總進球',row => (row.totals.reduce((a,b) => a + b,0) / row.totals.length).toFixed(2)),...totals])}
      ${group('正確比分對照',[pair('常見比分（進：失）',row => row.frequent.map(([score,count]) => `${score}　${count} 場`))])}
      ${halves.join('')}` : '';
    return `<div class="football-market-data"><p>本季同聯賽、開球前完賽。只計正規時間與補時，各項滿 5 場顯示。</p>
      ${existingGroups}
      ${footballMarketHistory(forms,group,pending)}</div>`;
  }

  function footballPregame(game, leagueId, key) {
    const { sides, meetings, xg } = game.pregame?.football ?? {};
    const lineup = game.pregame?.lineup;
    const expanded = extraLeague(leagueId);
    const euro = europe(leagueId);
    const pendingHistory = euro && game.status === 'scheduled' && game.timeValid !== false &&
      !game.pregame?.locked && Date.parse(game.start) > Date.now();
    const nameFor = shownName;
    const md = date => date.split('-').slice(1).map(Number).join('/');
    const list = items => `<ul>${items.map(item => `<li>${item}</li>`).join('')}</ul>`;
    const section = (title,content) => content ? `<section><h3>${title}</h3>${content}</section>` : '';
    const byTeam = render => [1,0].map(index => {
      const name = nameFor(index ? game.home : game.away);
      const content = render(sides?.[index],index);
      return content ? `<div class="fp-team"><b>${index ? '主' : '客'}・${name}</b>${content}</div>` : '';
    }).join('');
    const lines = fmt()?.lineProgress(game,{football:true,opening:true,hideMissing:expanded,showPrices:expanded,names:[nameFor(game.away),nameFor(game.home)]}) ?? [];
    const starters = byTeam((side,index) => {
      const players = lineup?.value?.[index]?.filter(name => !euro || !/[A-Za-z]/.test(name));
      const formation = lineup?.formations?.[index];
      const injured = !euro && side?.injuries?.map(row => `${esc(row.name)}（${esc(row.status)}${
        row.chance != null ? '，出賽機率 ' + esc(row.chance) + '%' : ''}${
        row.returnDate && row.returnDate > localDay(game.start) ? '，預計 ' + esc(md(row.returnDate)) + ' 回歸' : ''}）`);
      return (players?.length ? `<p>先發${formation ? '・' + esc(formation) : ''}<br>${players.map(esc).join('、')}</p>` : '') +
        (injured?.length ? `<p>傷停與停賽</p>${list(injured)}` : '');
    });
    const expectedGoals = (_side,index) => {
      const row = xg?.[index];
      return [['本季',row?.season],[index ? '主場' : '客場',row?.venue],['近',row?.recent]]
        .map(([label,value]) => {
          if (!value || !Number.isInteger(value.played) ||
              ![value.xg,value.xga].every(number => Number.isFinite(number) && number >= 0.005)) return '';
          if (value.played < 5) return `<p>${label} 累積中</p>`;
          return fmt().statGrid([["場次", `${value.played} 場`], ["場均預期進球", value.xg.toFixed(2)], ["場均預期失球", value.xga.toFixed(2)]], label);
        }).join('');
    };
    const cornerId = 'corners-' + game.id;
    const previewCorners = cornerPreview?.date === data?.date ? cornerPreview?.corners : null;
    const savedCorners = (data?.corners ?? previewCorners)?.[leagueId + '/' + game.id];
    const cornerData = savedCorners && Date.parse(savedCorners.start) === Date.parse(game.start) &&
      savedCorners.teams?.[0] === String(game.home.id) && savedCorners.teams?.[1] === String(game.away.id) ? savedCorners : null;
    const corners = detailApi?.footballCorners?.(cornerData,{
      id:cornerId,names:[displayName(game.home),displayName(game.away)],disclosure,
    }) ?? '';
    const history = meetings?.length ? `<details class="fp-history" ${disclosure('meetings/' + key)}>
      <summary>對賽往績</summary>${list(meetings.map(row =>
        `${esc(row.date.split('-').map(Number).join('/'))}・主 ${nameFor(row.home)} ${esc(row.homeGoals)}–${esc(row.awayGoals)} ${nameFor(row.away)} 客`))}
      </details>` : '';
    return `<details class="football-pregame" ${disclosure('pregame/' + key,location.hash === '#' + cornerId)}><summary>${euro ? '賽前資料' : '賽前分析'}</summary>
      ${corners ? `<nav class="football-market-tabs" aria-label="玩法"><a href="#${esc(cornerId)}">角球</a></nav>` : ''}
      ${section('盤口對照',lines.map(line => `<p>${esc(line)}</p>`).join(''))}
      ${footballMarketData(sides,[nameFor(game.away),nameFor(game.home)],pendingHistory)}
      ${corners}
      ${section(euro ? '先發陣容' : '先發和傷兵',(lineup || expanded && game.status === 'final' ? '' : '<p>先發尚未公布</p>') + starters)}
      ${section('近 5 場',byTeam(side => side?.recent ? list(side.recent.map(row =>
        `${esc(md(row.date))}・${row.home ? '主' : '客'}・${row.opponent ? nameFor(row.opponent) + ' ' : ''}${esc(row.scored)}–${esc(row.conceded)} ${esc(row.result)}`)) : ''))}
      ${!euro ? section('主客場戰績與場均進失球',byTeam((side,index) => {
        const row = side?.record;
        if (!row) return '';
        return row.played >= 5 ? fmt().statGrid([["場次", row.played], ["勝", row.wins], ["和", row.draws],
          ["負", row.losses], ["場均進球", row.goalsFor], ["場均失球", row.goalsAgainst]], index ? "主場" : "客場") : '<p>累積中</p>';
      })) : ''}
      ${!euro ? section('休息天數',byTeam(side => side?.rest ? fmt().statGrid([
        ["距上一場", `${side.rest.days} 天`], ["近 7 天", `${side.rest.week} 場`]]) : '')) : ''}
      ${section('進球習慣',byTeam(side => {
        const labels = [['firstHalf','上半場有進球'],['bothScore','兩隊皆進球'],['cleanSheet','零失球'],['noGoal','未進球'],['draw','和局']];
        const values = labels.flatMap(([key,label]) =>
          side?.habits?.[key] == null || key === 'bothScore' && side.markets?.history
            ? [] : [[label, `${side.habits[key]}%`]]);
        return values.length ? fmt().statGrid(values) : '';
      }))}
      ${section(euro ? '預期進球' : '預期進球（xG）',byTeam(expectedGoals))}
      ${history}
    </details>`;
  }

  function newPregame(game,league,compact = false) {
    const saved = pregameFiles.get(game.id);
    const matchup = [game.away,game.home];
    const teams = (saved?.schema === 1 ? matchup.toReversed() : matchup)
      .map(team => String(league.id === 'nba' ? team.key ?? '' : team.id ?? ''));
    const metrics = saved?.league === league.id && Date.parse(saved.kickoff) === Date.parse(game.start) &&
      saved.teams?.length === teams.length && saved.teams.every((team,i) => String(team ?? '') === teams[i]) ? saved : null;
    const names = matchup.map(team => team.unmapped ? null : displayName(team));
    const tabs = globalThis.Phase1NbaTabs;
    const archive = league.sport === 'nba' && tabs && !hasPendingTeam(game) && nbaSeasonData?.season === tabs.seasonOf(game.start) ?
      nbaSeasonData.archive : null;
    const nbaSections = tabs && ((names,stacked) => tabs.stackedSections(
      game,archive,nbaSeasonData?.teams ?? {},nbaSeasonData?.players,names,{
        stacked,totals:archive ? nbaSeasonData.totals : null,disclosure,
      }));
    const model = !compact && league.sport === 'football' ? cardModel(game,league) : null;
    const supplements = !compact && singleGameData?.id === game.id && singleGameData.start === game.start ? singleGameData : {};
    const nba = league.sport === 'nba';
    const playerLabel = nbaSeasonData?.playerLabel ?? (name => name);
    const changes = nba ? supplements.changes?.map(rows => rows.map(row => ({...row,player:playerLabel(row.player)}))) : null;
    const fallback = nba && !metrics ? {teams,sides:teams.map((team,i) => {
      const rows = [...(supplements.nbaLines?.values() ?? [])].filter(row =>
        Date.parse(row.start) < Date.parse(game.start) && (row.away === team || row.home === team))
        .sort((a,b) => Date.parse(b.start) - Date.parse(a.start)).slice(0,10);
      return {games:rows.map(row => {
        const home = row.home === team;
        return {...row,side:Number(!home),score:row.score?.toReversed(),
          opponent:nbaSeasonData?.teams?.[home ? row.away : row.home]?.taiwan ?? '對手'};
      }),injuries:{rows:game.pregame?.sides?.[i]?.injuries?.value?.map(row => ({...row,name:playerLabel(row.name)}))}};
    })} : null;
    return pregamePage.render(game,league,metrics ?? fallback,{
      ...supplements,changes,compact,names,nbaSections,model,venue:game.europe?.venue?.name ?? game.venue?.name,
    });
  }

  function openPregameHash(force = false) {
    const hash = location.hash;
    if (!hash || !force && hash === appliedPregameHash) return;
    const target = get(hash.slice(1));
    if (!target?.closest('.pa-layout')) return;
    for (let node = target.parentElement; node; node = node.parentElement) {
      if (node.tagName === 'DETAILS') node.open = true;
    }
    if (target.id === 'tab-players') {
      const playerList = target.querySelector('details');
      if (playerList) playerList.open = true;
    }
    target.scrollIntoView({block:'start'});
    appliedPregameHash = hash;
  }

  async function loadArchivedGame(id,analysis) {
    if (!analysis?.fixtureDate) return null;
    const source = await loadFeedFile(analysis.fixtureSource + '/' + analysis.fixtureDate + '.json');
    const league = source?.leagues?.find(row => row.id === analysis.league);
    const game = league?.games.find(row => row.id === id && Date.parse(row.start) === Date.parse(analysis.kickoff));
    if (!game) return null;
    return {game,league};
  }

  function extras(game) {
    const out = [];
    if (!['final','cancelled'].includes(game.status)) {
      const injuries = fmt()?.injurySummary(game);
      if (injuries) {
        out.push(`<span class="warn">缺陣 客 ${injuries.out[0] ?? '—'}・主 ${injuries.out[1] ?? '—'}</span>`);
        if (injuries.doubt.some(Boolean)) out.push(`<span>出賽未定 客 ${injuries.doubt[0] ?? '—'}・主 ${injuries.doubt[1] ?? '—'}</span>`);
      }
    }
    // 盤口：有資料才出現，沒有就完全不留位置。
    const code = oddsCode(game);
    if (code) out.push(code);
    return out;
  }

  function oddsCode(game) {
    if (game.sport === 'hockey') return hockey.codeHtml(game);
    const code = fmt()?.oddsSummary(game)?.code;
    return code ? `<span class="code">運彩編號 ${esc(code)}</span>` : '';
  }

  const pinText = picked => picked ? '取消釘選' : '＋ 釘選';
  const alertHtml = id => alerts.has(id) ? `<span class="gt-reason"><i class="gt-dot" aria-hidden="true"></i>${esc(alerts.get(id).reason)}</span>` : '';
  const scorePendingHtml = id => overrides.get(id)?.scorePending ? '<span class="score-pending">比分待確認</span>' : '';
  const lineHtml = (game, detail = false) => {
    const options = {names:[shownName(game.away),shownName(game.home)]};
    const lines = (detail ? fmt()?.marketLines(game,options).flatMap((row,i) =>
      row ? [['運彩盤','國際盤'][i] + ' ' + row] : []) : fmt()?.lineProgress(game,options)) ?? [];
    return lines.length ? `<div class="gt-line">${lines.map(line => `<span>${esc(line)}</span>`).join('')}</div>` : '';
  };

  function leagueBadge(league,label = leagueLabel(league)) {
    if (sportOf(league) === 'nfl') return nflBadge();
    if (sportOf(league) === 'hockey') return `<span class="league-badge">${hockeyLabel}</span>`;
    const seams = sportOf(league) === 'nba'
      ? '<path d="M2 12h20M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/>'
      : '<path d="m12 7 4.5 3.3-1.7 5.2H9.2L7.5 10.3zM12 2v5M2.5 9.5l5 .8m14-.8-5 .8M6 21l3.2-5.5m8.8 5.5-3.2-5.5"/>';
    return `<span class="league-badge"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/>${seams}</svg>${esc(label)}</span>`;
  }

  function injuryReport(game, football) {
    if (game.sport === 'nfl') {
      const sides = [0,1].map(i => game.pregame?.sides?.[i]?.injuries?.value);
      const out = sides.some(Array.isArray) ? sides.map(rows => rows?.filter(row => row.status === '缺陣').length ?? '–') : null;
      return { out };
    }
    const footballSides = football ? [0,1].map(i => game.pregame?.football?.sides?.[i]?.injuries) : [];
    if (footballSides.some(Array.isArray)) {
      return {sides:footballSides.map(rows => rows ?? []),
        out:footballSides.map(rows => rows?.filter(row => ['缺陣','停賽'].includes(row.status)).length ?? null)};
    }
    const sides = [0,1].map(i => game.pregame?.sides?.[i]?.injuries?.value ?? []);
    return {sides,out:fmt()?.injurySummary(game)?.out};
  }

  function scoreboardInjuries(game, football) {
    const {sides,out} = injuryReport(game,football);
    if (!out) return '';
    const names = sides.flatMap((list,i) => list.length ? [`${i ? '主' : '客'}：${list.map(row =>
      [row.name,row.status].filter(Boolean).map(esc).join(' ')).join('、')}`] : []);
    return `<p class="scoreboard-injuries"><b>缺陣 客 ${out[0] ?? '—'}・主 ${out[1] ?? '—'}</b>${names.length ? '　' + names.join('　') : ''}</p>`;
  }

  function nflOddsNotice(game) {
    const failed = ['來源拒絕存取','本次未取得'].includes(nflOddsStatus?.status);
    const at = Date.parse(game.odds?.taiwan?.capturedAt ?? nflOddsStatus?.checkedAt);
    return failed || Date.now() - at > 12 * 3600000 ? '<small class="stale">資料可能過期</small>' : '';
  }

  function nflStatus(game, model) {
    if (game.status === 'scheduled') return '未開賽';
    if (game.status === 'postponed') return '延賽';
    if (game.status === 'abandoned') return '中止';
    if (['live','final'].includes(game.status)) return detailApi.middle(model)[0] || statuses[game.status];
    return rowStatus[game.status] ?? '';
  }

  function nflStateNotes(game, names) {
    if (game.status === 'final' && game.scoreCheck !== 'verified') return '<small class="nfl-score-check">比分待確認</small>';
    if (game.status !== 'live') return '';
    const { possession, down, redZone } = game.nflSituation ?? {};
    const notes = [names[possession] ? names[possession] + '持球' : '', down ? '第' + esc(down) + '檔' : '', redZone ? '紅區' : ''].filter(Boolean);
    return notes.length ? `<small class="nfl-situation">${notes.join('・')}</small>` : '';
  }

  const nflSides = ['客','主'];
  const nflScoreSides = ['away','home'];
  const nflBadge = () => `<span class="league-badge nfl-badge"><svg aria-hidden="true" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <ellipse cx="12" cy="12" rx="9" ry="6" transform="rotate(45 12 12)"/><path d="m8.5 8.5 7 7m-7-3.5L12 8.5m0 7 3.5-3.5"/>
    </svg>${nflLabel}</span>`;
  const nflKickoff = game => `<time class="nfl-kickoff" datetime="${esc(game.start)}">${kickoff(game)}</time>`;
  const nflHasScore = game => ['live','final'].includes(game.status);
  const nflLiveClock = label => `<span class="nfl-live-clock">${esc(label.replace(/剩 /,'').replace(/^第(\d+)節(?= )/,'第 $1 節'))}</span>`;
  const nflPin = (game,variant) => `<button type="button" class="${variant === 'peek' ? 'pk-pin' : 'gt-pin'}" data-pick="${esc(game.id)}"
    data-variant="${variant}" aria-pressed="${picks.has(game.id)}">${pinText(picks.has(game.id))}</button>`;
  const nflGameLink = (game,names) => `<button type="button" class="gt-hit" data-peek="${esc(game.id)}"
    aria-label="查看 ${names[0]} 對 ${names[1]} 詳細資料"></button>`;

  function nflTile(game, league, variant) {
    const model = cardModel(game,league);
    const names = [game.away,game.home].map(desktop.matches ? teamName : nflShortName);
    const labels = names.map(esc);
    const status = nflStatus(game,model);
    const started = nflHasScore(game);
    const injuries = !['final','cancelled'].includes(game.status) ? injuryReport(game,false).out : null;
    return `<article class="gt gt-${variant} gt-nfl nfl-tile" data-game="${esc(game.id)}" data-status="${game.status}" data-variant="${variant}">
      <div class="nfl-tile-top">${nflBadge()}${game.status === 'live' ? nflLiveClock(status) : nflKickoff(game)}</div>
      <div class="nfl-tile-teams">${labels.map((name,i) => `<div class="nfl-tile-team"><small class="side-tag">${nflSides[i]}</small><span class="nfl-tile-name">${name}</span>${
        started ? `<b class="nfl-tile-score" data-score-side="${nflScoreSides[i]}">${model.teams[i].score ?? '–'}</b>`
          : `<span class="nfl-tile-record">${esc(recordText(game,league,i))}</span>`
      }</div>`).join('')}</div>
      <div class="nfl-tile-status">${esc(game.status === 'live' ? statuses.live : status)}${nflStateNotes(game,labels)}</div>
      ${alertHtml(game.id)}${started && variant === 'focus' ? detailApi.nflPeriodTable(model,labels) : ''}
      ${detailApi.nflMiniOdds(game,names)}${nflOddsNotice(game)}
      ${injuries ? `<p class="gt-inj">缺陣 客 ${injuries[0]}・主 ${injuries[1]}</p>` : ''}
      <div class="nfl-tile-actions">${oddsCode(game)}${nflPin(game,variant)}</div>
      ${nflGameLink(game,labels)}
    </article>`;
  }

  function nflDesktopRow(game, league) {
    const model = cardModel(game,league);
    const names = [teamName(game.away),teamName(game.home)];
    const labels = names.map(esc);
    const status = nflStatus(game,model);
    const started = nflHasScore(game);
    const code = fmt()?.oddsSummary(game)?.code;
    return `<article class="gt gt-desktop gt-nfl nfl-desktop" data-game="${esc(game.id)}" data-status="${game.status}" data-variant="desktop">
      <div class="nfl-desktop-time">${nflBadge()}${nflKickoff(game)}<small>週${weekday.format(new Date(localDay(game.start) + 'T00:00:00Z'))}</small>
        ${game.status === 'live' ? nflLiveClock(status) : `<span>${esc(status)}</span>`}${nflStateNotes(game,labels)}${alertHtml(game.id)}</div>
      <div class="nfl-desktop-teams">${labels.map((name,i) => `<div class="nfl-desktop-team">
        <small>${nflSides[i]}</small><span class="nfl-desktop-name">${name}</span>
        ${started ? `<b class="nfl-desktop-score" data-score-side="${nflScoreSides[i]}">${model.teams[i].score ?? '–'}</b>` : ''}
        </div>${!started && i === 0 ? '<b class="nfl-desktop-score">—</b>' : ''}`).join('')}</div>
      ${detailApi.nflPeriodTable(model,labels,true)}
      <div class="nfl-desktop-markets">${detailApi.nflMiniOdds(game,names)}${nflOddsNotice(game)}</div>
      <div class="nfl-desktop-actions">${code ? `<span aria-label="運彩編號 ${esc(code)}">${esc(code)}</span>` : ''}
        ${nflGameLink(game,labels)}${nflPin(game,'desktop')}</div>
    </article>`;
  }

  function nflRankRecord(game, league, i) {
    const team = i ? game.home : game.away;
    const standings = league.standings?.value ?? [];
    const row = standings.find(entry => entry.team?.key === team.key);
    const record = recordText(game,league,i) || displayRecord(row?.overall ?? (row ? [row.wins,row.losses,row.ties ?? 0].join('-') : ''));
    const [wins,losses,ties = 0] = /^\d+-\d+(?:-\d+)?$/.test(record) ? record.split('-').map(Number) : [];
    const winRate = ({wins,losses,ties = 0}) => (wins + ties / 2) / (wins + losses + ties);
    const rate = row && winRate(row);
    const rank = game.pregame?.sides?.[i]?.record?.rank ?? game.currentRecords?.[i]?.rank ?? row?.rank ??
      (Number.isFinite(rate) ? 1 + standings.filter(entry => winRate(entry) > rate).length : null);
    const recordLabel = wins === undefined ? record : `${wins} 勝 ${losses} 負${ties ? ' ' + ties + ' 和' : ''}`;
    return [rank == null ? '' : `第 ${rank} 名`,recordLabel].filter(Boolean).join('・') || '–';
  }

  function nflMatch(game, league, full = false) {
    const key = gameKey(game,league);
    const model = cardModel(game,league);
    const names = [teamName(game.away),teamName(game.home)];
    const labels = names.map(esc);
    const started = nflHasScore(game);
    const status = nflStatus(game,model);
    const side = i => `<div class="nfl-peek-team"><small>${nflSides[i]}</small><strong>${labels[i]}</strong>
      <span>${esc(nflRankRecord(game,league,i))}</span></div>`;
    const score = started ? model.teams.map((team,i) =>
      `<b data-score-side="${nflScoreSides[i]}" aria-label="${nflSides[i]}隊 ${team.score ?? '–'} 分">${team.score ?? '–'}</b>`).join('<span aria-hidden="true">–</span>') : full ? '<b>對</b>' : '<b>VS</b>';
    const controls = full ? '' : `<div class="pk-head nfl-peek-head">${nflBadge()}<h2>${when(game)}</h2>${nflPin(game,'peek')}
      <button type="button" class="pk-close" data-peek-close aria-label="關閉">×</button></div>`;
    const bottomDetail = pregamePage && (body => pregamePage.bottomDetail(body,'nfl-markets',disclosure('nfl-markets/' + key)));
    return `${controls}
      <div class="pk-body gd nfl-peek-body" data-peek-game="${esc(game.id)}">
        <div class="nfl-peek-matchup">${side(0)}<div class="nfl-peek-score">${score}</div>${side(1)}</div>
        ${started || game.status !== 'scheduled' ? `<p class="nfl-peek-status">${game.status === 'live' ? nflLiveClock(status) : esc(status)}</p>` : ''}
        ${nflStateNotes(game,labels)}${game.neutralSite ? '<p class="muted">中立場地</p>' : ''}
        ${full ? nflWeatherHtml(game)+nflRestHtml(game,labels) : ''}
        ${detailApi.nflOdds(game,names,{
          disclosure:disclosure('nfl-markets/' + key), notice:nflOddsNotice(game), firstRecordHome:nflShortName(game.home),full,bottomDetail,
        })}
        ${started ? detailApi.nflPeriodTable(model,labels) : ''}
        ${oddsCode(game)}${nflPregame(game,labels,key,full)}${game.status === 'final' ? detailApi.nflPostgame(game,labels) : ''}
        ${full ? '' : `<a class="nba-detail-link" href="?game=${encodeURIComponent(game.id)}">查看單場資料</a>`}
      </div>`;
  }

  function marketTable(game, football, {always = false, includeMoneyline = false, hideMissing = false} = {}) {
    if (hasPendingTeam(game)) return '';
    const options = {football,names:[displayName(game.away),displayName(game.home)]};
    const markets = fmt()?.marketDetails(game,{...options,compact:true}) ?? [null,null];
    const full = includeMoneyline && (hideMissing || markets.includes(null)) ? fmt()?.marketDetails(game,options) ?? markets : markets;
    if ((!always || hideMissing) && full.every(row => row === null)) return '';
    const spreadColumn = !hideMissing || full.some(row => row?.spread);
    const totalColumn = !hideMissing || full.some(row => row?.total);
    const marketColumns = Number(spreadColumn) + Number(totalColumn);
    const spreadNotes = [];
    const value = (market, spreadCell = false) => {
      if (!market) return '<span class="market-empty">–</span>';
      const note = spreadCell && market.result && market.result !== '暫停' ? market.result : '';
      if (note) spreadNotes.push(note);
      const inline = market.result ? ` <span class="market-result">${esc(market.result)}</span>` : '';
      return `<span class="market-value">${market.team ? `<span class="market-team">${esc(market.team)}</span> ` : ''}<b>${esc(market.line)}</b></span>${inline}`;
    };
    const rows = ['運彩','國際'].map((label,i) => {
      const row = hideMissing ? full[i] : markets[i] ?? full[i];
      if (!row && hideMissing) return '';
      if (hideMissing) label += '盤';
      if (!marketColumns) return `<tr class="market-moneyline"><th scope="row">${label}</th><td>${esc(row.moneyline)}</td></tr>`;
      const spread = !row && !always ? '<span class="market-empty">尚無資料</span>' : value(row?.spread, true);
      return `<tr class="market-row"><th scope="row">${label}</th>${spreadColumn ? `<td>${spread}</td>` : ''}${
        totalColumn ? `<td class="market-total">${value(row?.total)}</td>` : ''}</tr>${
        row?.moneyline ? `<tr class="market-moneyline"><td></td><td colspan="${marketColumns}">不讓分 ${esc(row.moneyline)}</td></tr>` : ''}`;
    });
    const notes = [...new Set(spreadNotes)];
    return `<div class="market-box${notes.length ? ' has-cover-note' : ''}"><table class="market-table" aria-label="盤口"><thead><tr>
      <th scope="col">盤別</th>${spreadColumn ? '<th scope="col">讓分</th>' : ''}${
        totalColumn ? '<th scope="col" class="market-total">大小</th>' : ''}${!marketColumns ? '<th scope="col">不讓分</th>' : ''}
      </tr></thead><tbody>${rows.join('')}</tbody></table>${notes.length ? `<p class="market-cover-note">${notes.map(note => esc(note)).join(' ')}</p>` : ''}</div>`;
  }

  const hockeyLink = (game,names) => `<a class="gt-hit" href="${hockeyHash(game.id)}" aria-label="查看 ${names[0]} 對 ${names[1]} 詳細資料"></a>`;

  function primaryScore(game,model) {
    return (model.sport === 'hockey' ? hockey.regulationScore(game) : detailApi.footballRegulation(model))
      ?? model.teams.map(team => team.score);
  }

  function nbaCardNotesHtml(notes) {
    const {meetings,out} = notes ?? {};
    return meetings || out ? '<div class="nba-card-notes">'+
      [meetings,out].filter(Boolean).map(note => '<p>'+esc(note)+'</p>').join('')+'</div>' : '';
  }

  function desktopRow(game, league) {
    if (game.sport === 'nfl') return nflDesktopRow(game,league);
    const sport = sportOf(league);
    const model = cardModel(game,league);
    const names = [shownName(game.away),shownName(game.home)];
    const expanded = extraLeague(league.id);
    const {headers,cells} = sport === 'hockey' ? {} : detailApi.periods(model,expanded);
    const id = esc(game.id);
    const picked = picks.has(game.id);
    const label = game.status === 'scheduled' ? rowStatus.scheduled : statuses[game.status];
    const scores = primaryScore(game,model);
    const hockeyScoreTags = sport === 'hockey' && game.score ? hockey.finishTag(game.hockey?.score?.finish) : '';
    return `<article class="gt gt-desktop gt-${sport}" data-game="${id}" data-status="${game.status}" data-variant="desktop">
      <div class="scoreboard-status">${leagueBadge(league)}<span class="scoreboard-state">${label ?? ''}</span>${kickoffHtml(game)}</div>
      <div class="scoreboard-teams">${scores.map((score,i) => `<div class="scoreboard-team"><span><small class="side-tag">${i ? '主' : '客'}</small>${names[i]}${sport === 'nba' ? restBadge(game,i) : ''}</span><b data-score-side="${i ? 'home' : 'away'}">${esc(score ?? (sport === 'hockey' ? recordText(game,league,i) : '–'))}</b>${i === 1 ? hockeyScoreTags : ''}</div>`).join('')}${sport === 'hockey' ? hockey.extraScore(game) : detailApi.footballExtraScore(model)}${scorePendingHtml(game.id)}</div>
      <div class="scoreboard-periods">${sport === 'hockey' ? hockey.periods(game,names,true) : expanded && !headers.length ? '' : `<table aria-label="各節比分"><thead><tr>${headers.map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead>
        <tbody>${cells.map((row,i) => `<tr aria-label="${names[i]}">${row.map(value => `<td>${esc(value ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table>`}${sport === 'hockey' ? '' : detailApi.tieScore(model,names,{showRegulation:false})}${detailApi.footballRegulation(model) ? detailApi.scoreSummary(model,names) : ''}</div>
      <div class="scoreboard-markets">${sport === 'hockey' ? hockey.marketDetail(game,true) : marketTable(game,sport === 'football',{always:true,includeMoneyline:true,hideMissing:expanded}) + (sport === 'nba' ?
        nbaCardNotesHtml(fmt()?.nbaCardNotes?.(game,[game.away,game.home].map(displayName))) : scoreboardInjuries(game,sport === 'football'))}</div>
      <div class="scoreboard-actions">${sport === 'nba' ? nbaChangeBadge(game) : ''}${oddsCode(game)}
        ${sport === 'hockey' ? hockeyLink(game,names) : `<button type="button" class="gt-hit" data-peek="${id}" aria-label="查看 ${names[0]} 對 ${names[1]} 詳細資料"></button>`}
        <button type="button" class="gt-pin" data-pick="${id}" data-variant="desktop" aria-pressed="${picked}">${pinText(picked)}</button>
      </div>
    </article>`;
  }

  // 小方塊（列表與看板釘選區）：大比分、狀態，進行中與已結束時在卡片上畫各節橫表；更完整的數據仍在點開的抽屜。
  // variant：'list' 賽程比分、'focus' 看板釘選區。籃球與足球的版型不同。
  function tileHtml(game, league, variant) {
    if (game.sport === 'nfl') return nflTile(game,league,variant);
    const sport = sportOf(league);
    const model = cardModel(game,league);
    const names = [shownName(game.away),shownName(game.home)];
    const picked = picks.has(game.id);
    const body = ['live','final'].includes(game.status);
    const p = sport === 'hockey' ? {tie:'',table:hockey.periods(game,names,true),recent:''} :
      detailApi.parts(model,{ awayHtml:names[0], homeHtml:names[1], disclosure:'', eventsDisclosure:'', showRegulation:false, hideMissingPeriods:extraLeague(league.id) });
    const [top,bottom] = body ? sport === 'hockey' ? [kickoff(game),''] : detailApi.middle(model) : game.status === 'scheduled' ? [kickoff(game),'未開賽'] : [rowStatus[game.status] ?? '',''];
    const scores = primaryScore(game,model);
    const hockeyScoreTags = sport === 'hockey' && game.score ? hockey.finishTag(game.hockey?.score?.finish) : '';
    const row = i => {
      const score = body ? scores[i] : null;
      const rec = recordText(game,league,i);
      const name = `<small class="side-tag">${i ? '主' : '客'}</small><span class="gt-n">${names[i]}</span>`;
      const team = sport === 'nba' ? `<span class="nba-tile-team">${name}${restBadge(game,i)}</span>` : name;
      return `<div class="gt-row">${team}${
        score !== null ? `<span class="gt-sc" data-score-side="${i ? 'home' : 'away'}">${score}</span>${i === 1 ? hockeyScoreTags : ''}` : `<span class="gt-rec">${esc(rec)}</span>`}</div>`;
    };
    const compactLayout = !desktop.matches;
    const notes = sport === 'nba' ? fmt()?.nbaCardNotes?.(game,[game.away,game.home].map(displayName)) : null;
    const injuries = !notes?.out && sport !== 'hockey' && !['final','cancelled'].includes(game.status)
      ? injuryReport(game,sport === 'football' && compactLayout).out : null;
    const note = sport === 'nba' ? p.playText : variant === 'focus' ? '' : p.playText;
    const matchup = sport === 'football' && p.table;
    const hasScore = body && scores.some(score => score != null);
    const teams = matchup ? `<div class="gt-rows gt-matchup">
      <span class="gt-n"><small class="side-tag">客</small>${names[0]}</span>
      <div class="gt-matchup-score">${hasScore ? scores.map((score,i) =>
        `<span class="gt-sc" data-score-side="${i ? 'home' : 'away'}">${score ?? '–'}</span>`).join(' : ')
        : `<span class="gt-matchup-time">${game.status === 'scheduled' ? esc(top || '對') : '對'}</span>`}</div>
      <span class="gt-n"><small class="side-tag">主</small>${names[1]}</span>
    </div>` : `<div class="gt-rows">${row(0)}${row(1)}</div>`;
    return `<article class="gt gt-${variant} gt-${sport}${extraLeague(league.id) ? ' gt-expanded-league' : ''}" data-game="${esc(game.id)}" data-status="${game.status}" data-variant="${variant}">
      <div class="gt-top">${leagueBadge(league)}<span class="gt-t">${body ? kickoff(game) : ''}</span>${game.status === 'live' ? '<span class="gt-live">● 進行中</span>' : ''}
        <button type="button" class="gt-pin" data-pick="${esc(game.id)}" data-variant="${variant}" aria-pressed="${picked}">${pinText(picked)}</button></div>
      ${teams}${sport === 'hockey' ? hockey.extraScore(game) : detailApi.footballExtraScore(model)}${scorePendingHtml(game.id)}
      <div class="gt-status"><b>${game.status === 'final' ? '已結束' : esc(top)}</b>${sport === 'hockey' && game.status === 'final' ? '・' + kickoffHtml(game) : ''}${bottom ? ' ' + esc(bottom) : ''} ${sport === 'nba' ? nbaChangeBadge(game) : ''} ${oddsCode(game)}</div>
      ${p.tie}${body ? p.table : ''}
      ${alertHtml(game.id)}${note ? `<p class="gt-play">${note}</p>` : ''}${variant === 'focus' && sport !== 'nba' ? p.recent : ''}${sport === 'hockey' ? hockey.marketDetail(game,true) : marketTable(game,sport === 'football',{always:variant === 'focus',includeMoneyline:extraLeague(league.id),hideMissing:extraLeague(league.id)})}${notes ? nbaCardNotesHtml(notes) : ''}
      ${injuries ? `<p class="gt-inj">缺陣 客 ${injuries[0]}・主 ${injuries[1]}</p>` : ''}
      ${sport === 'hockey' ? hockeyLink(game,names) : `<button type="button" class="gt-hit" data-peek="${esc(game.id)}" aria-label="查看 ${shownName(game.away)} 對 ${shownName(game.home)} 詳細資料"></button>`}
    </article>`;
  }

  // 監看小方塊：只有隊名、比分、節數與時間。
  function monitorTile({ game, league }) {
    const model = cardModel(game,league);
    const names = [game.away,game.home].map(game.sport === 'nfl' && !desktop.matches ? team => esc(nflShortName(team)) : shownName);
    const [top,bottom] = detailApi.middle(model);
    const scores = primaryScore(game,model);
    const hockeyScoreTags = game.sport === 'hockey' && game.score ? hockey.finishTag(game.hockey?.score?.finish) : '';
    const row = i => `<span class="gm-r"><span class="gm-n">${names[i]}</span>${league.sport === 'nba' ? restBadge(game,i) : ''}<b class="gm-sc" data-score-side="${i ? 'home' : 'away'}">${scores[i] ?? '–'}</b>${i === 1 ? hockeyScoreTags : ''}</span>`;
    return `<button type="button" class="gm gm-${sportOf(league)}" data-peek="${esc(game.id)}" data-game="${esc(game.id)}" data-status="${game.status}" data-variant="monitor" aria-label="快速查看 ${shownName(game.away)} 對 ${shownName(game.home)}">
      ${row(0)}${row(1)}${game.sport === 'hockey' ? hockey.extraScore(game) : detailApi.footballExtraScore(model)}${scorePendingHtml(game.id)}<span class="gm-st">${esc(top)}${bottom ? ' ' + esc(bottom) : ''}</span>${sportOf(league) === 'nfl' ? nflStateNotes(game,names) : ''}${alertHtml(game.id)}</button>`;
  }

  function gameBody(game, league, full = false, simulatedInjury) {
    const key = gameKey(game,league);
    const original = cardModel(game,league);
    const model = europe(league.id) ? {...original,events:original.events?.map(event => ({
      ...event,player:/[A-Za-z]/.test(event.player ?? '') ? '' : event.player,
    }))} : original;
    const names = [game.away,game.home].map(shownName);
    const body = ['live','final'].includes(game.status);
    const nba = league.sport === 'nba';
    const more = extras(game);
    const playName = full && model.play?.athleteId ? nbaSeasonData?.players?.[model.play.athleteId] : null;
    const p = detailApi.parts(model,{ awayHtml:names[0], homeHtml:names[1], middle:body ? undefined : game.status === 'scheduled' ? [kickoff(game),'未開賽'] : [rowStatus[game.status] ?? '',''],
      localized:nba && full, playName, badges:nba && !full ? [0,1].map(i => restBadge(game,i)) : undefined, records:[0,1].map(i => esc(recordText(game,league,i))),
      disclosure:disclosure('stats/' + key,false), eventsDisclosure:disclosure('events/' + key,false), hideMissingPeriods:extraLeague(league.id) });
    if (nba && full && globalThis.Phase1NbaTabs) {
      const tabs = globalThis.Phase1NbaTabs;
      const playerLabel = nbaSeasonData?.playerLabel ?? tabs.localizePlayer();
      const lineup = hasPendingTeam(game) ? '' :
        (game.pregame?.lineup?.teams?.some(Boolean) ? nbaLineupHtml(game,playerLabel) : '') +
        nbaRestHtml(game) + nbaInjuriesHtml(game,key,playerLabel);
      const current = body ? p.play + p.table + p.stats : '';
      const archive = nbaSeasonData?.season === tabs.seasonOf(game.start) && !hasPendingTeam(game) ? nbaSeasonData.archive : null;
      const panels = tabs.content(game,archive,nbaSeasonData?.teams ?? {},nbaSeasonData?.players,names,{
        line:lineHtml(game,true),trailing:game.status === 'final' ? current : '',
        simulatedInjury,totals:archive ? nbaSeasonData.totals : null,disclosure,
      });
      return `<div class="pk-body gd" data-peek-game="${esc(game.id)}">
        ${p.lead}${p.board}
        ${more.length ? `<div class="extra">${more.join('')}</div>` : ''}
        ${tabs.layout({...panels,lineup:nbaChangesHtml(game,playerLabel) + lineup,live:game.status === 'live' ? current : ''},location.hash)}
      </div>`;
    }
    return `<div class="pk-body gd" data-peek-game="${esc(game.id)}">
      ${nba ? nbaChangesHtml(game) : ''}${p.lead}${p.board}${scorePendingHtml(game.id)}${game.europe?.tie && !(model.state === 'final' && model.extended) ? '' : p.tie}${p.play}${nba ? lineHtml(game) : ''}${body ? p.table : ''}
      ${more.length ? `<div class="extra">${more.join('')}</div>` : ''}
      ${nba ? nbaLineupHtml(game) : ''}${full ? nbaRestHtml(game) : nba && !hasPendingTeam(game) ? `<a class="nba-detail-link" href="?game=${encodeURIComponent(game.id)}">${game.rest ? '查看休息與賽程' : '查看單場資料'}</a>` : ''}
      ${europe(league.id) && !pregamePage ? (full ? europeMatchPanels(game,league) :
        `<a class="nba-detail-link" href="?game=${encodeURIComponent(game.id)}${snapshotDate ? '&amp;date=' + esc(snapshotDate) : ''}">查看單場資料</a>` + europeMatchPanels(game,league)) : ''}
      ${p.stats}${p.events}${gameDetails(game,league)}
    </div>`;
  }

  // 快速查看：桌機右側抽屜，手機底部面板。
  function peekHtml(game, league) {
    if (sportOf(league) === 'nfl') return nflMatch(game,league);
    const picked = picks.has(game.id);
    return `<div class="pk-head"><h2>${esc(leagueLabel(league))}・${esc(shortDate(localDay(game.start)))} ${kickoff(game)}</h2>
      <button type="button" class="pk-pin" data-pick="${esc(game.id)}" data-variant="peek" aria-label="釘選到我的看板" aria-pressed="${picked}">
        ${picked ? '取消釘選' : '＋ 釘選<span class="pk-pin-full">到我的看板</span>'}</button>
      <button type="button" class="pk-close" data-peek-close aria-label="關閉">✕</button></div>
      ${gameBody(game,league)}`;
  }

  function renderGamePage() {
    if (pregameKickoffTimer !== undefined) {
      clearTimeout(pregameKickoffTimer);
      pregameKickoffTimer = undefined;
    }
    const root = get('main');
    const found = findGame(pageGameId);
    const back = `<a class="nba-detail-link" href="./index.html${snapshotDate ? '?date=' + esc(snapshotDate) : ''}">返回賽程比分</a>`;
    const simulatedInjury = jumperAlert(found?.game);
    if (pregamePage && !simulatedInjury && ['football','nba'].includes(found?.league.sport)) {
      const {game,league} = found;
      const untilKickoff = Date.parse(game.start) - Date.now();
      if (game.status === 'scheduled' && game.timeValid !== false && untilKickoff > 0) {
        pregameKickoffTimer = setTimeout(() => {
          if (pageGameId === game.id) renderGamePage();
        },Math.min(untilKickoff,2**31-1));
      }
      const opened = new Map([...root.querySelectorAll('[data-pa-detail]')].map(node => [node.dataset.paDetail,node.open]));
      const layout = root.querySelector('.pa-layout');
      const navScroll = layout?.querySelector('.pa-nav')?.scrollLeft ?? 0;
      root.innerHTML = '<article class="pa-page">'+back+newPregame(game,league)+'</article>';
      for (const node of root.querySelectorAll('[data-pa-detail]')) {
        if (opened.has(node.dataset.paDetail)) node.open = opened.get(node.dataset.paDetail);
      }
      const nav = root.querySelector('.pa-nav');
      pregamePage.watchShortcuts(nav);
      if (nav) nav.scrollLeft = navScroll;
      openPregameHash();
      return;
    }
    if (found?.league.sport === 'football') {
      const {game,league} = found;
      const nameFor = shownName;
      root.innerHTML = `<article class="nba-game-page eu-game">${back}
        <header><p>${esc(when(game))}・${esc(leagueLabel(league))}</p>
        <h1>${nameFor(game.away)} 對 ${nameFor(game.home)}</h1></header>
        ${gameBody(game,league,true)}</article>`;
      return;
    }
    if (found?.league.sport === 'hockey') {
      const {game,league} = found;
      const names = [teamName(game.away),teamName(game.home)];
      const bottomDetail = pregamePage && ((body,key) =>
        pregamePage.bottomDetail(body,key,disclosure(game.id+'/'+key)));
      const panels = hockey.panels(game,names,league.standings,bottomDetail);
      const shared = globalThis.Phase1NbaTabs;
      const body = shared ? shared.layout(panels,hockeyTab(),hockey.tabs) : Object.values(panels).join('');
      const activeTab = root.querySelector('[role=tab]:focus');
      root.innerHTML = `<article class="nba-game-page hockey-game-page">
        <a class="nba-detail-link" href="${hockeyHash(localDay(game.start) === data.tomorrow ? 'tomorrow' : null)}">返回冰球賽程</a>
        <header><p>國家冰球聯盟・${statuses[game.status]}</p><h1>${esc(names[0])} 對 ${esc(names[1])}</h1></header>
        ${body}</article>`;
      shared?.bind(root,{current:hockeyTab,url:tab => hockeyHash(game.id,tab)});
      if (activeTab) root.querySelector('[aria-selected=true]')?.focus({preventScroll:true});
      return;
    }
    if (found?.league.sport === 'nfl') {
      const {game,league} = found;
      root.innerHTML = `<article class="nba-game-page nfl-game-page">${back}
        <header><p>${esc(when(game))}・美式足球</p><h1>${esc(teamName(game.away))} 對 ${esc(teamName(game.home))}</h1></header>
        ${nflMatch(game,league,true)}</article>`;
      return;
    }
    if (found?.league.sport !== 'nba') {
      root.innerHTML = `${back}<p>找不到這場比賽。</p>`;
      return;
    }
    const {game,league} = found;
    const focused = root.querySelector('.nba-tab-list')?.contains(document.activeElement);
    const scrollLeft = root.querySelector('.nba-tab-list')?.scrollLeft ?? 0;
    root.innerHTML = `<article class="nba-game-page">${back}
      <header><p>${esc(when(game))}・美國職籃</p><h1>${shownName(game.away)} 對 ${shownName(game.home)}</h1></header>
      ${gameBody(game,league,true,simulatedInjury)}</article>`;
    const list = root.querySelector('.nba-tab-list');
    if (list) list.scrollLeft = scrollLeft;
    globalThis.Phase1NbaTabs?.bind(root);
    if (focused) list?.querySelector('[aria-selected=true]')?.focus({preventScroll:true});
  }

  const europeBox = (key,title,body) => `<section class="eu-box" data-europe="${key}"><h2>${title}</h2>${body}</section>`;
  const europeRank = (rank,tied) => Number.isInteger(rank) ? `第 ${rank} 名${tied ? '並列' : ''}` : '排名累積中';
  const pointsGap = value => Number.isInteger(value) ? `${value > 0 ? '+' : ''}${value}` : '累積中';
  const europePair = value => value?.every(Number.isInteger) ? value.join('–') : '';

  function situationTeam(row, team = row?.team, caption = () => '') {
    return `<div class="eu-team"><h3>${shownName(team)}</h3>${row ? `
      <p>${europeRank(row.rank,row.tied)}・<b>${esc(row.status)}</b></p>
      <dl><div><dt>剩餘場次</dt><dd>${row.remaining ?? '累積中'}${row.remaining != null ? ' 場' : ''}</dd></div>
      <div><dt>與第 8 名積分差</dt><dd>${pointsGap(row.topEight)}</dd></div>
      <div><dt>與第 24 名積分差</dt><dd>${pointsGap(row.topTwentyFour)}</dd></div></dl>
      ${row.opponents?.length ? `<h4>剩餘對手</h4>${caption('看接下來對上哪隊、對手目前排第幾。')}<ul>${row.opponents.map(({team,rank,tied}) =>
        `<li>${shownName(team)}・${europeRank(rank,tied)}</li>`).join('')}</ul>` :
        row.remaining > 0 ? '<p>剩餘對手資料尚未取得</p>' : ''}
      ` : '<p>累積中</p>'}</div>`;
  }

  function europeTie(tie,caption = () => '') {
    const leg = (row,index) => {
      const title = index ? '次回合' : '首回合';
      const description = caption('看'+title+'各階段的比分。');
      if (!row) return `<div class="eu-team"><h3>${title}</h3>${description}<p>賽程尚未確認</p></div>`;
      const scores = [['90 分鐘',row.regulation],['延長賽後',row.extra],['點球',row.penalties]]
        .filter(([,score]) => europePair(score));
      const unknown = row.status === 'final' && (!row.regulation || row.penalties && !row.extra);
      const lines = scores.map(([label,score]) => `<li>${label} ${europePair(score)}</li>`).join('');
      return `<div class="eu-team"><h3>${title}</h3>${description}
        ${lines ? `<ul>${lines}</ul>` : !unknown ? '<p>比分累積中</p>' : ''}
        ${unknown ? `<p>${row.score && !row.regulation ? '終場比分 ' + europePair(row.score) + '・' : ''}階段待確認</p>` : ''}</div>`;
    };
    return europeBox('tie','兩回合比分',`${caption('看兩回合各場比分，以及兩場合起來的比分。')}<p>${tie.teams.map(shownName).join(' 對 ')}</p>
      <div class="eu-grid">${tie.legs.map(leg).join('')}</div>
      <p><b>兩回合總比分 ${europePair(tie.aggregate) || '累積中'}</b></p><p>已無客場進球優先規則</p>`);
  }

  function europeMatchPanels(game,league,{hideRecords = false,caption = () => ''} = {}) {
    const info = game.europe ?? {};
    const teams = [game.away,game.home];
    const byTeam = render => `<div class="eu-grid">${teams.map((team,i) => render(team,i)).join('')}</div>`;
    const teamBlock = (team,content) => `<div class="eu-team"><h3>${shownName(team)}</h3>${content}</div>`;
    const records = europeBox('records','本季歐戰主客場戰績',`<p>聯賽階段起計，排除資格賽與明列的中立場</p>${byTeam((team,i) =>
      teamBlock(team, (league.europe?.records?.[team.id] ?? info.records?.[i] ?? [null,null]).map((row,j) => `<div class="eu-record"><h4>${j ? '客場' : '主場'}</h4>
        ${row?.played >= 5 ? fmt().statGrid([["已賽", `${row.played} 場`], ["勝", row.wins], ["和", row.draws],
          ["負", row.losses], ["進球", row.goalsFor], ["失球", row.goalsAgainst]]) : '<p>累積中</p>'}</div>`).join('')))}`);
    const calendar = (label,row) => row ? `<p>${label} ${esc(monthDay(row.date))}・相隔 ${row.days} 個日曆日${label === '前一場' && row.scheduled ? '・未開賽' : row.live ? '・進行中' : ''}</p>` : '';
    const rotation = europeBox('rotation','輪換背景',caption('看兩隊前一場、下一場和本場各隔幾天。')+byTeam((team,i) => {
      const row = info.rotation?.[i];
      return teamBlock(team,(calendar('前一場',row?.previous) + calendar('下一場',row?.next) +
        (row?.nextDomestic ? `<p>下一場國內聯賽 ${esc(monthDay(row.nextDomestic.date))}・${shownName(row.nextDomestic.team)}・
          ${europeRank(row.nextDomestic.rank,false)}</p>` : '')) || '<p>賽程資料尚未取得</p>');
    }));
    const venue = info.venue;
    const offset = venue?.timeDifference;
    const zone = Number.isInteger(offset) ? `<p>時差・比賽地較客隊主場${offset ? `${offset > 0 ? '快' : '慢'}
      ${Math.floor(Math.abs(offset)/60)} 小時${offset % 60 ? ` ${Math.abs(offset)%60} 分鐘` : ''}` : '相同'}</p>` : '';
    const place = venue && europeBox('venue','比賽地點',`${caption('看本場在哪踢、離客隊主場多遠、差幾小時。')}<p>${[venue.city,venue.name].filter(Boolean).map(esc).join('・')}</p>
      ${Number.isInteger(venue.distance) ? `<p>直線距離・客隊主場至比賽球場 ${venue.distance} 公里</p>` : ''}${zone}`);
    const situation = game.stage === 'league-phase' && europeBox('situation','聯賽階段處境',
      caption('看兩隊排第幾、積分差多少、還有幾場要踢。')+byTeam(team =>
      situationTeam(league.europe?.situation?.find(row => row.team.id === team.id),team,caption)));
    const europaGaps = league.id === 'uefa.europa' ? [
      game.odds?.taiwan ? '' : '運彩盤口尚未取得',
      game.pregame?.football?.xg?.some(row => (row?.season?.played ?? 0) >= 5) ? '' : '預期進球資料尚未取得',
    ].filter(Boolean) : [];
    return `<div class="eu-panels">${info.simultaneous ?
      '<p class="eu-round" data-europe="round">末輪・同時開球</p>' : ''}${situation || ''}
      ${info.tie ? europeTie(info.tie) : ''}${hideRecords ? '' : records}${rotation}${place || ''}
      ${europaGaps.length ? `<p class="muted" data-europe="gaps">${europaGaps.join('｜')}</p>` : ''}</div>`;
  }

  function europeLeagueSituation(info) {
    const rows = info?.situation;
    if (!rows?.length) return '';
    const counts = ['已確定前8','已確定前24','已出局','暫列'].map(label =>
      `${label} ${rows.filter(row => row.status === label).length} 隊`).join('｜');
    return europeBox('situation','聯賽階段處境',`<p>${counts}</p>
      <details><summary>各隊剩餘場次與對手</summary><div class="eu-grid">${rows.map(row => situationTeam(row)).join('')}</div></details>`);
  }

  function europeDraw(draw) {
    if (!draw) return '';
    return europeBox('draw','附加賽籤位',`<p>${draw.finished ? '' : '暫列・'}第 9–16 名為種子，原則上次回合主場</p>
      <div class="eu-grid">${draw.brackets.map(row => `<div class="eu-team">
        <h3>第 ${row.seed}／${row.seed+1} 名 對 第 ${row.other}／${row.other+1} 名</h3>
        ${row.matches.length ? row.matches.map(tie => `<p>${tie.teams.map(shownName).join(' 對 ')}${tie.secondHome ?
          '・次回合主隊 ' + shownName(tie.secondHome) : ''}</p>`).join('') :
          `<p>種子・${row.seeded.map(shownName).join('、') || '待確認'}</p>
          <p>非種子・${row.unseeded.map(shownName).join('、') || '待確認'}</p>`}</div>`).join('')}</div>`);
  }

  function standingsYear() {
    const [year,month] = (data?.snapshotAt ? localDay(data.snapshotAt) : data?.date ?? snapshotDate ?? '').split('-').map(Number);
    return month < 7 ? year - 1 : year;
  }

  function loadStandingArchive(refresh = false) {
    const year = standingsYear();
    if (!footballStandings || !Number.isInteger(year) || feed.protocol === 'file:' ||
        standingRequest === year || !refresh && standingYear === year) return;
    standingRequest = year;
    loadFeedFile('football-history/' + year + '.json',globalThis.AbortSignal?.timeout(5000)).then(archive => {
      if (standingRequest !== year) return;
      standingRequest = null;
      const first = standingYear !== year;
      standingYear = year;
      if (archive || first) standingArchive = archive;
      if ((archive || first) && state.view === 'standings' && standingsYear() === year) renderView();
    });
  }

  function footballStandingsHtml(league) {
    if (!footballStandings) return '<p class="muted">積分榜累積中</p>';
    const id = league.id;
    const updatedAt = snapshotDate ? data?.standingsUpdatedAt?.[id] ?? data?.snapshotAt :
      update?.standings?.[id]?.updatedAt ?? update?.sources?.[league.standings?.provenance?.url];
    const model = footballStandings.summarize(id,league.standings?.value,standingArchive,updatedAt ?? data?.snapshotAt,!!snapshotDate,
      league.europe?.situation);
    const options = {season:standingsYear(),scope:'all',mode:'ranking',...standingOptions.get(id),
      title:footballStandings.leagueName(league),name:displayName};
    standingModels.set(id,{model,options});
    const info = league.europe;
    return footballStandings.render(league,model,options) + (europe(id) ? `
      ${info?.simultaneous ? `<p class="eu-round" data-europe="round">末輪・同時開球・
        ${monthDay(localDay(info.simultaneous.start))} ${hm(info.simultaneous.start)}</p>` : ''}
      ${europeLeagueSituation(info)}${europeDraw(info?.draw)}` : '');
  }

  function standingsTable(league) {
    if (league.sport === 'football') return footballStandingsHtml(league);
    const table = league.standings?.value;
    if (!table) return `<p class="muted">${league.sport === 'nba' ? '戰績' : '積分榜'} ${missing}</p>`;
    const cutoffs = {6:'以上直接進入季後賽',10:'以上進入附加賽區（第 7–10）'};
    const grid = (rows, fields, heading) => {
      const body = rows.map((item,index) => {
        const rank = item.rank ?? index+1;
        const note = league.sport === 'nba' && heading && cutoffs[rank];
        return `<tr${index % 2 ? ' class="stand-alt"' : ''}><td>${esc(rank)}</td><th scope="row">${shownName(item.team)}</th>${fields.map(([field]) => `<td>${esc(item[field] ?? '—')}</td>`).join('')}</tr>
          ${note ? `<tr class="stand-cutoff"><td colspan="${fields.length+2}"><span>${note}</span></td></tr>` : ''}`;
      }).join('');
      return `${heading ? `<h4>${heading}</h4>` : ''}<div class="table-wrap"><table class="tbl"><thead><tr><th scope="col">名次</th><th scope="col">隊伍</th>
        ${fields.map(([,label]) => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table></div>`;
    };
    if (league.sport === 'nba') {
      const fields = [['wins','勝'],['losses','負'],['home','主場'],['away','客場'],['lastTen','近 10 場']];
      return [['east','東區'],['west','西區']].map(([group,title]) => {
        const rows = table.filter(item => conference(item) === group).sort(byRank);
        return rows.length ? grid(rows,fields,title) : '';
      }).join('');
    }
    if (league.sport === 'hockey') {
      const fields = [['played','賽'],['wins','含加時勝'],['losses','正規負'],['otLosses','加時或點球負'],['points','積分']];
      return [['East','東區'],['West','西區']].map(([group,title]) => {
        const rows = table.filter(item => item.conference === group).sort(byRank);
        return rows.length ? grid(rows,fields,title) : '';
      }).join('');
    }
    if (league.sport === 'nfl') return grid(table,[['wins','勝'],['losses','負'],['ties','和'],['pointsFor','得分'],['pointsAgainst','失分']]);
    return '';
  }

  function leagueOf(sport, league) {
    return sport === 'all' || (sport === 'nba' ? league.id === 'nba' : sport === 'football' ? footballIds.includes(league.id) : league.id === sport);
  }

  const groupOf = game => game.status === 'live' || game.status === 'final' ? game.status
    : game.status === 'scheduled' ? 'upcoming' : 'postponed';
  const groupNames = { live:'進行中', upcoming:'未開賽', postponed:'延期／取消', final:'已結束' };
  const startOrder = (a,b) => Date.parse(a.start) - Date.parse(b.start) || Number(a.id) - Number(b.id);

  // 多選下拉：列出今天與明天的全部比賽，勾選就釘選到「我的看板」。
  function pickerHtml() {
    const days = [['今天',data.date],['明天',data.tomorrow]].map(([label,date]) => {
      const games = leagueDays(date).flatMap(league => league.matches.map(game => ({ game, league }))).sort((a,b) => startOrder(a.game,b.game));
      return games.length ? `<p class="pk-day">${label} ${monthDay(date)}</p>${games.map(({game,league}) => `<label class="pk"><input type="checkbox" data-pick-box="${esc(game.id)}"${picks.has(game.id) ? ' checked' : ''}>
        <span class="pk-t">${kickoff(game)}</span><span class="pk-n">${shownName(game.away)} <small>對</small> ${shownName(game.home)}</span><span class="pk-s">${esc(leagueLabel(league))}・${esc(league.sport === 'nfl' ? nflStatus(game,cardModel(game,league)) : rowStatus[game.status])}</span></label>`).join('')}` : '';
    }).join('');
    return `<details class="picker" ${disclosure('picker')}><summary class="f">＋ 選擇釘選比賽<small data-pick-count>${picks.size}</small></summary>
      <div class="picker-panel"><p class="picker-hint">勾選想盯的比賽，「我的看板」就會把它們放大擺在最前面。</p>${days || '<p class="empty">今天、明天都沒有比賽。</p>'}</div></details>`;
  }


  // ---- 即將開打（預設畫面）：今天未開賽 → 明天 → 後天，已結束退到最下方 ----
  let siteSnapshot = null;
  const dashDay = value => String(value || '').replace(/\//g, '-');
  const shiftDay = (value, days) => new Date(Date.parse(dashDay(value) + 'T00:00:00Z') + days * 86400000).toISOString().slice(0, 10);
  const dayAfterDate = () => dashDay(siteSnapshot?.dates?.dayAfter) || shiftDay(data.tomorrow, 1);
  const slashDay = value => dashDay(value).replace(/-/g, '/');
  const relativeDayLabel = date => {
    const day = dashDay(date);
    const tag = day === data.date ? '今天' : day === data.tomorrow ? '明天' : day === dayAfterDate() ? '後天' : '';
    return monthDay(day) + (tag ? '（' + tag + '）' : '');
  };
  const feedGameFor = row => {
    const ids = [row.id, row.fileId, row.espnId].filter(Boolean).map(String);
    for (const league of data.leagues) {
      const game = league.games.find(item => ids.includes(String(item.id)) || ids.includes(String(item.espnId ?? '')));
      if (game) return { game: effective(game), league };
    }
    return null;
  };
  const rowMatchesSport = row => {
    if (state.sport === 'all') return true;
    if (state.sport === 'nba') return row.leagueId === 'nba';
    if (state.sport === 'football' || footballIds.includes(state.sport)) {
      if (row.sport !== 'football') return false;
      if (state.sport === 'football') return true;
      const league = data.leagues.find(item => item.id === state.sport);
      return !!league && (row.league === league.name || row.leagueId === state.sport);
    }
    if (state.sport === 'hockey') return row.sport === 'hockey';
    return row.sport === state.sport;
  };

  function upcomingCard(row) {
    const found = row.sport === 'tennis' ? null : feedGameFor(row);
    if (found) {
      const render = desktop.matches ? desktopRow : (game, league) => tileHtml(game, league, 'list');
      return render(found.game, found.league);
    }
    const tennis = row.sport === 'tennis';
    const tags = tennis ? ['甲', '乙'] : ['客', '主'];
    return '<a class="up-card" href="' + esc(row.href) + '" data-upcoming-game="' + esc(row.id || '') + '">' +
      '<span class="up-meta"><span class="league-badge">' + esc(row.league || row.sportLabel || '') + '</span><span>' + relativeDayLabel(row.taiwanDate) + ' ' + esc(row.taiwanTime || '') + '</span><span>未開賽</span></span>' +
      '<span class="up-teams"><span><small class="side-tag">' + tags[0] + '</small>' + esc(row.away) + '</span><span><small class="side-tag">' + tags[1] + '</small>' + esc(row.home) + '</span></span>' +
      '<span class="up-link">看賽前數據 ›</span></a>';
  }

  function upcomingEntries() {
    const rows = Array.isArray(siteSnapshot?.upcoming) ? siteSnapshot.upcoming : [];
    const window = [data.date, data.tomorrow, dayAfterDate()];
    const stillOpen = row => {
      if (['進行中','已結束','已完賽','完賽'].includes(row.status)) return false;
      const found = row.sport === 'tennis' ? null : feedGameFor(row);
      return !found || !['live','final'].includes(found.game.status);
    };
    const list = rows.filter(row => window.includes(dashDay(row.taiwanDate)) && rowMatchesSport(row) && stillOpen(row));
    if (!rows.length) {
      for (const league of data.leagues.filter(league => leagueOf(state.sport, league))) for (const raw of league.games) {
        const game = effective(raw);
        const day = localDay(game.start);
        if (game.status === 'scheduled' && window.includes(day)) list.push({ id: game.id, sport: league.sport, leagueId: league.id, league: leagueLabel(league), taiwanDate: slashDay(day), taiwanTime: kickoff(game), away: displayName(game.away), home: displayName(game.home), href: '?game=' + game.id });
      }
    }
    return list.sort((a, b) => (dashDay(a.taiwanDate) + ' ' + (a.taiwanTime || '')).localeCompare(dashDay(b.taiwanDate) + ' ' + (b.taiwanTime || '')));
  }

  function dayGames(date) {
    return leagueDays(date).filter(league => leagueOf(state.sport, league))
      .flatMap(league => league.matches.map(game => ({ game, league })));
  }

  function upcomingListHtml() {
    const render = desktop.matches ? desktopRow : (game, league) => tileHtml(game, league, 'list');
    const entries = upcomingEntries();
    const window = [data.date, data.tomorrow, dayAfterDate()];
    const sections = window.map(day => {
      const items = entries.filter(row => dashDay(row.taiwanDate) === day);
      if (!items.length) return '';
      const title = day === data.date ? '今天未開賽 ' + relativeDayLabel(day) : '即將開打 ' + relativeDayLabel(day);
      return '<section class="gsec" data-group="upcoming" data-upcoming-day="' + day + '"><h2>' + title + '<small>' + items.length + ' 場</small></h2><div class="tiles">' + items.map(upcomingCard).join('') + '</div></section>';
    }).join('');
    const liveItems = dayGames(data.date).filter(({ game }) => game.status === 'live').sort((a, b) => startOrder(a.game, b.game));
    const liveSection = liveItems.length ? '<section class="gsec" data-group="live"><h2>進行中<small>' + liveItems.length + ' 場</small></h2><div class="tiles">' + liveItems.map(({ game, league }) => render(game, league)).join('') + '</div></section>' : '';
    const finished = dayGames(data.date).filter(({ game }) => game.status === 'final').sort((a, b) => startOrder(a.game, b.game));
    const finishedSection = finished.length ? '<details class="gsec gsec-finished" data-group="final"><summary><h2>今天已結束<small>' + finished.length + ' 場</small></h2></summary><div class="tiles">' + finished.map(({ game, league }) => render(game, league)).join('') + '</div></details>' : '';
    const empty = sections || liveSection ? '' : '<p class="empty">今天到後天目前沒有未開賽的比賽。</p>';
    return sections + liveSection + empty + finishedSection;
  }

  function dayAfterListHtml() {
    const day = dayAfterDate();
    const items = upcomingEntries().filter(row => dashDay(row.taiwanDate) === day);
    return items.length
      ? '<section class="gsec" data-group="upcoming" data-upcoming-day="' + day + '"><h2>即將開打 ' + relativeDayLabel(day) + '<small>' + items.length + ' 場</small></h2><div class="tiles">' + items.map(upcomingCard).join('') + '</div></section>'
      : '<p class="empty">後天目前沒有已公布的比賽。</p>';
  }

  function listHtml(date, leagues) {
    const shown = leagues.filter(league => leagueOf(state.sport,league));
    const cards = shown.flatMap(league => league.matches.filter(game => !state.liveOnly || game.status === 'live').map(game => ({ game, league })));
    const all = leagues.flatMap(league => league.matches);
    const scheduleGap = shown.some(league => scheduleFor(league).status !== 'ok');
    const empty = !shown.length && state.sport !== 'all' ? '賽程尚未公布。'
      : state.liveOnly ? '現在沒有進行中的比賽。'
      : scheduleGap ? `部分賽程${missing}` : state.day === 'today' && !all.length ? '今天沒有比賽。' : '這一天沒有比賽。';
    const render = desktop.matches ? desktopRow : (game,league) => tileHtml(game,league,'list');
    const sectionsFor = (entries, prefix = '') => Object.entries(groupNames).map(([group,label]) => {
      const items = entries.filter(({game}) => groupOf(game) === group).sort((a,b) => startOrder(a.game,b.game));
      return items.length ? `<section class="gsec" data-group="${group}"><h2>${prefix}${label}<small>${items.length} 場</small></h2><div class="tiles">${items.map(({game,league}) => render(game,league)).join('')}</div></section>` : '';
    }).join('');
    const sections = state.sport === 'all' && hockey ?
      sectionsFor(cards.filter(({game}) => game.sport !== 'hockey')) +
      sectionsFor(cards.filter(({game}) => game.sport === 'hockey'),'冰球・') : sectionsFor(cards);
    const idle = leagues.filter(league => !league.matches.length);
    return `${sections || `<p class="empty">${empty}${state.day === 'today' && !state.liveOnly && !all.length ? ' <button type="button" class="link" data-day="tomorrow">看明天 ›</button>' : ''}</p>`}
      ${cards.length && scheduleGap ? `<p class="empty">部分賽程${missing}</p>` : ''}
      ${idle.length && state.day === 'today' ? `<ul class="idle idle-line">${idle.map(league => {
        const schedule = scheduleFor(league);
        const text = schedule.status === 'ok'
          ? (league.next ? '今天沒有比賽，下一場 ' + when(league.next) : '今天沒有比賽')
          : '賽程尚未取得';
        return `<li><b>${esc(leagueLabel(league))}</b> ${text}</li>`;
      }).join('')}</ul>` : ''}`;
  }

  // 我的看板：釘選區（大方塊）＋監看區（其他進行中比賽，固定位置的小方塊）。
  const monitorState = { collapsed:false, all:false, scrollY:0, lockY:null, holdUntil:0 };
  // 手動展開後：版面變高會讓瀏覽器自己調整捲動位置，這段時間的捲動不算使用者往下捲，之後要再往下捲 40px 才會再縮。
  const holdMonitor = () => { monitorState.holdUntil = Date.now() + 700; monitorState.lockY = window.scrollY; };

  function compactScoreHtml({game,league}) {
    const model = cardModel(game,league);
    const extra = model.sport === 'hockey' ? hockey.extraScore(game) : detailApi.footballExtraScore(model);
    const scores = primaryScore(game,model).map(score => esc(score ?? '–')).join(extra ? ' : ' : '–');
    return scores + extra + scorePendingHtml(game.id);
  }

  function boardHtml() {
    const pinned = pickedGames();
    const monitor = monitorGames();
    const unavailable = [...picks].filter(([id]) => !findGame(id)).map(([id,{day}]) =>
      `<article class="board-empty">賽事 ${esc(id)}・${esc(day)}・資料尚未取得 <button type="button" class="f" data-pick="${esc(id)}">取消釘選</button></article>`).join('');
    const focus = pinned.length || unavailable
      ? `<section class="bd-focus" data-n="${Math.min(pinned.length,3)}" aria-label="釘選的比賽">${pinned.map(({game,league}) => tileHtml(game,league,'focus')).join('')}${unavailable}</section>`
      : `<section class="bd-focus board-empty"><h2>還沒有釘選比賽</h2>
          <p>「我的看板」把你挑的比賽放大擺在這裡，一次盯好幾場；其他進行中的比賽縮成右邊（手機在上面）的小方塊，位置固定不亂跳。</p>
          <ol><li>到「賽程比分」，在想看的比賽按「＋ 釘選」。</li><li>或按上方「＋ 選擇釘選比賽」，一次勾選多場。</li><li>有其他進行中的比賽時，可點監看區的小方塊快速查看，再按「釘選」放大。</li></ol>
          <p class="muted">釘選只存在這台裝置的瀏覽器裡，不用登入；完賽三小時後會自動移除。</p>
          <button type="button" class="f" data-nav="all">去挑比賽</button></section>`;
    const watch = monitor.length
      ? `<aside class="bd-monitor" data-collapsed="${monitorState.collapsed}" data-all="${monitorState.all}" aria-label="其他進行中的比賽"><h2>其他進行中<small>${monitor.length}</small></h2>
        <button type="button" class="f bd-compact" data-monitor-expand aria-label="展開監看區" aria-controls="monitor-grid" aria-expanded="false">${monitor.slice(0,4).map(item => {
          const label = [item.game.away,item.game.home].map(displayName).join(' 對 ');
          return `<span aria-label="${esc(label)}">${compactScoreHtml(item)}</span>`;
        }).join('')}<span aria-hidden="true">⌄</span></button>
        <div class="bd-mgrid" id="monitor-grid">${monitor.map(monitorTile).join('')}</div>
        ${monitor.length > 4 ? `<button type="button" class="f bd-more" data-monitor-all aria-controls="monitor-grid" aria-expanded="${monitorState.all}">${monitorState.all ? '收合場次' : '展開全部'}</button>` : ''}</aside>` : '';
    return `<div class="bd">${watch}${focus}</div>`;
  }

  function standingsPage() {
    const selected = footballIds.includes(state.sport) ? state.sport : null;
    standingModels.clear();
    const sections = data.leagues.filter(league => selected ? league.id === selected : league.sport === 'football' || league.standings?.value)
      .map(league => {
        if (league.sport === 'football' && footballStandings) {
          const label = footballStandings.leagueName(league);
          return `<section class="card fs-card${europe(league.id) ? ' stand-europe' : ''}" data-football-standings="${esc(league.id)}">
            <h2>${esc(label)} ${europe(league.id) ? '聯賽階段積分榜' : '積分榜'}</h2>${standingsTable(league)}</section>`;
        }
        return `<section class="card"><h2>${leagueBadge(league,league.id === 'nba' ? '美國職籃' : undefined)} ${league.id === 'nba' ? '戰績排行' :
          league.sport === 'hockey' ? '國家冰球聯盟積分榜' : '積分榜'}</h2>${standingsTable(league)}</section>`;
      });
    return `<div class="stand-grid${selected ? ' stand-single' : ''}">${sections.join('') || `<p class="empty">積分榜${missing}</p>`}</div>`;
  }

  // 主要區塊：依 state.view 畫賽程比分、我的看板或積分榜。
  function renderView() {
    if (pageGameId) { renderGamePage(); return; }
    const view = get('view');
    if (!view) return;
    const date = state.day === 'today' ? data.date : data.tomorrow;
    view.innerHTML = state.view === 'board' ? boardHtml() : state.view === 'standings' ? standingsPage()
      : state.day === 'upcoming' ? upcomingListHtml() : state.day === 'dayAfter' ? dayAfterListHtml() : listHtml(date,leagueDays(date));
    refreshPeek();
    if (state.view === 'standings') loadStandingArchive();
  }

  function renderHome() {
    const localized = pageGameId || state.sport === 'hockey' || state.view === 'standings';
    if (defaultTitle) document.title = state.view === 'standings' ? '運彩 101｜積分榜' : defaultTitle;
    const basketball = localized ? '美國職籃' : 'NBA';
    for (const node of document.querySelectorAll('.main-nav [data-nav="nba"],.tabbar [data-nav="nba"]')) {
      if (node.textContent !== basketball) node.textContent = basketball;
    }
    const previewBar = document.querySelector('[data-phase1-caption]');
    if (previewBar) {
      const caption = `預覽版・${basketball}、美式足球與足球九聯賽${hockey ? '、冰球' : ''}`;
      if (previewBar.textContent !== caption) previewBar.textContent = caption;
    }
    if (pageGameId) { renderGamePage(); return; }
    const date = state.day === 'today' ? data.date : data.tomorrow;
    const leagues = leagueDays(date);
    const all = leagues.flatMap(league => league.matches);
    const liveCount = all.filter(game => game.status === 'live').length;
    const count = key => leagues.filter(league => leagueOf(key,league)).reduce((sum,league) => sum + league.matches.length,0);
    const footballActive = state.sport === 'football' || footballIds.includes(state.sport);
    const coded = data.leagues.some(league => league.games.some(game => hockey?.code(game) || fmt()?.oddsSummary(game)?.code));
    const notices = `${state.sport === 'hockey' ? '' : updateNotice()}<p class="live-warning" id="live-warning" role="status"${liveState.warning ? '' : ' hidden'}>資料更新異常，顯示的是最後取得的比分</p>`;
    let head;
    if (state.view === 'board') {
      head = `<div class="head head-board"><div class="bd-bar"><h1>我的看板</h1>${pickerHtml()}</div></div>`;
    } else if (state.view === 'standings') {
      const leagueLinks = footballStandings ? data.leagues.filter(league => league.sport === 'football').map(league => {
        const query = new URLSearchParams({league:league.id,view:'standings'});
        if (snapshotDate) query.set('date',snapshotDate);
        return `<a class="f" href="?${esc(query.toString())}"${state.sport === league.id ? ' aria-current="page"' : ''}>${esc(footballStandings.leagueName(league))}</a>`;
      }).join('') : '';
      const leaguePage = data.leagues.find(league => league.id === state.sport && league.sport === 'football');
      const scheduleQuery = new URLSearchParams({league:state.sport});
      if (snapshotDate) scheduleQuery.set('date',snapshotDate);
      head = `<div class="head"><div class="fs-page-heading"><h1>積分榜</h1>
        ${leaguePage ? `<a class="fs-schedule" href="?${esc(scheduleQuery.toString())}">回賽程比分</a>` : ''}</div>
        ${leagueLinks ? `<nav class="fs-leagues" aria-label="足球聯賽">${leagueLinks}</nav>` : ''}</div>`;
    } else {
      const standingsParams = new URLSearchParams(params);
      standingsParams.delete('day');
      standingsParams.set('league',state.sport);
      standingsParams.set('view','standings');
      head = `<div class="head head-list"><div class="update-notices">${notices}</div><h1>${
        snapshotDate ? monthDay(date) + ' 賽程與比分' : state.day === 'upcoming' ? '即將開打：今天未開賽、明天與後天' : state.day === 'dayAfter' ? '後天賽程' : state.day === 'today' ? '今日賽程與比分' : '明天賽程'}</h1>
      ${get('schedule-results-links')?.innerHTML ?? ''}
      <div class="controls">
        <div class="days" role="group" aria-label="日期">${snapshotDate ? '' : `<button type="button" class="f day" data-day="upcoming" aria-pressed="${state.day === 'upcoming'}">即將開打</button>`}${[['today',data.date,'今天'],['tomorrow',data.tomorrow,'明天'],...(snapshotDate ? [] : [['dayAfter',dayAfterDate(),'後天']])].map(([key,value,label]) =>
          `<button type="button" class="f day" data-day="${key}" aria-pressed="${state.day === key}">${snapshotDate ? '' : label + ' '}${monthDay(value)}<span class="wd">（${weekday.format(new Date(value + 'T00:00:00Z'))}）</span></button>`).join('')}</div>
        <div class="filters filters-nfl" role="group" aria-label="聯賽">${[['all','全部'],['nba',basketball],['football','足球'],['nfl',nflLabel]].map(([key,label]) =>
          `<button type="button" class="f" data-sport="${key}" aria-pressed="${state.sport === key || (key === 'football' && footballActive)}">${label}<small>${count(key)}</small></button>`).join('')}
          <button type="button" class="f" data-live-only aria-pressed="${state.liveOnly}">進行中<small>${liveCount}</small></button>
          ${hockey ? `<button type="button" class="f" data-sport="hockey" aria-pressed="${state.sport === 'hockey'}">${hockeyLabel}<small>${count('hockey')}</small></button>` : ''}</div>
        ${pickerHtml()}
        ${coded ? `<form class="find" id="find"><input inputmode="numeric" placeholder="運彩編號，例如 1014" aria-label="運彩賽事編號"><button>找比賽</button><span class="muted" id="find-result"></span></form>` : ''}
      </div>
      ${footballActive ? `<div class="sub" role="group" aria-label="足球聯賽">${[['football','全部足球'],...footballIds.map(id => [id,data.leagues.find(league => league.id === id)?.name ?? live.footballLabels[id]])].map(([key,label]) =>
        `<button type="button" class="f" data-sport="${key}" aria-pressed="${state.sport === key}">${esc(label)}<small>${count(key)}</small></button>`).join('')}${
          footballIds.includes(state.sport) ? `<a class="f stand-link" href="?${esc(standingsParams.toString())}">${europe(state.sport) ? '聯賽階段積分榜' : '積分榜與聯賽摘要'}</a>` : ''}</div>` : ''}
      ${snapshotDate ? '' : `<a class="daily-card-entry" href="${esc(get('daily-card-link')?.getAttribute('href') || 'card/daily-card.html')}">
        <strong>每日圖卡</strong><span>${basketball} 今晨結果</span>
      </a>`}
      </div>`;
    }
    get('main').innerHTML = `${state.view === 'list' || state.view === 'standings' && footballIds.includes(state.sport) ? '' : notices}${head}<div id="view" class="view view-${state.view}"></div>`;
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

  function findCode(value) {
    const code = String(value).trim();
    const hit = code && data.leagues.flatMap(league => league.games.map(game => ({game,league}))).find(({game}) => (hockey?.code(game) ?? fmt()?.oddsSummary(game)?.code) === code);
    if (!hit) return void (get('find-result').textContent = code ? '找不到這個編號（只限今天、明天）。' : '');
    state.day = localDay(hit.game.start) === data.tomorrow ? 'tomorrow' : 'today';
    state.sport = 'all'; state.liveOnly = false; state.view = 'list';
    renderHome();
    const pageGame = pageGameId && findGame(pageGameId);
    if (pageGame?.league.sport === 'nba') ensureBoard(pageGame.game);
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
    const focusedControl = box.querySelector('.pk-head button:focus')?.className;
    const scroll = box.querySelector('.pk-scroll');
    const top = scroll?.scrollTop ?? 0;
    box.querySelector('.pk-content').innerHTML = peekHtml(found.game,found.league);
    const next = box.querySelector('.pk-scroll');
    if (next) next.scrollTop = top;
    if (focusedControl) box.querySelector('.' + focusedControl)?.focus({preventScroll:true});
    loadVisibleDetails();
  }
  function showPeek(id, opener) {
    const found = findGame(id);
    if (!found || !get('peek')) return;
    if (found.league.sport === 'hockey') {
      location.hash = hockeyHash(id);
      return;
    }
    peekId = id; peekOpener = opener ?? null;
    clearAlert(id);
    get('peek').hidden = false;
    document.body.classList.add('peek-open');
    refreshPeek();
    if (found.league.sport === 'football') {
      const ready = pregamePage ? loadPregameFile(id) : loadCornerPreview();
      ready.then(() => { if (peekId === id) refreshPeek(); });
    }
    get('peek').querySelector('.pk-close')?.focus({preventScroll:true});
    ensureBoard(found.game).then(() => {
      if (sportOf(found.league) === 'football' && peekId === id) return loadDetail(id);
    });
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
  function setAlert(id, reason, expire) {
    const alert = { reason };
    alerts.set(id,alert);
    if (expire) setTimeout(() => {
      if (alerts.get(id) === alert) clearAlert(id);
    },3000);
  }

  function clearAlert(id) {
    if (!alerts.delete(id)) return;
    document.querySelectorAll(`[data-game="${CSS.escape(id)}"] .gt-reason`).forEach(node => node.remove());
  }

  function setupHome() {
    loadPicks();
    prunePicks();
    renderHome();
    desktop.addEventListener('change',() => { if (state.view !== 'standings') renderView(); });
    window.addEventListener('hashchange',async () => {
      const route = hockey && hockeyLocation();
      if (route || pageGameId?.startsWith('nhl-')) {
        if (route?.game && pageGameId === route.game) {
          globalThis.Phase1NbaTabs?.select(get('main'),hockeyTab());
          return;
        }
        pageGameId = route?.game;
        state.view = 'list';
        state.sport = route ? 'hockey' : 'all';
        state.day = route?.day ?? 'today';
        closePeek();
        if (pageGameId) await loadGameTabs();
        renderHome();
        window.scrollTo({top:0});
        return;
      }
      if (pregamePage) openPregameHash(true);
      if (pageGameId) globalThis.Phase1NbaTabs?.select(get('main'),location.hash);
    });
    document.addEventListener('toggle', event => {
      const node = event.target;
      if (node?.dataset?.disclosure) detailPreferences.set(node.dataset.disclosure,node.open);
      if (node.matches?.('details.pa-detail')) {
        node.querySelector(':scope > summary').setAttribute('aria-expanded',String(node.open));
      }
      if (node?.open && node.matches?.(':is(#peek,.nba-game-page,.pa-page) .gd-stats:not(.gd-timeline)')) loadVisibleDetails({force:true});
      if (event.oldState === 'open' && !node.open && node.matches('.pa-page .pa-detail') &&
          !node.parentElement.closest('details:not([open])')) {
        const heading = node.closest('.pa-detail-group, .pa-section');
        const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
        heading.scrollIntoView({block:'start',behavior:reducedMotion ? 'instant' : 'smooth'});
      }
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
        if (pageGameId || hockeyLocation()) {
          pageGameId = null;
          const url = new URL(location.href);
          url.searchParams.delete('game');
          if (pregamePage || /^#tab-/.test(url.hash) || hockeyLocation()) url.hash = '';
          history.replaceState(null,'',url);
        }
        document.querySelector('details.settings')?.removeAttribute('open');
        const target = nav.dataset.nav;
        state.liveOnly = false;
        if (target === 'board' || target === 'standings') {
          state.view = target;
          if (target === 'standings' && params.get('view') === 'standings') state.sport = 'all';
        }
        else { state.view = 'list'; state.sport = target; }
        closePeek(); renderHome(); window.scrollTo({top:0});
        if (state.view === 'board') liveTick();
        return;
      }
      const peek = event.target.closest('[data-peek]');
      if (peek) { showPeek(peek.dataset.peek,peek); return; }
      const button = event.target.closest('button');
      if (!button) return;
      if (button.matches('[data-stand-scope], [data-stand-view]')) {
        const section = button.closest('[data-football-standings]');
        const id = section.dataset.footballStandings;
        const item = standingModels.get(id);
        if (!item || button.getAttribute('aria-pressed') === 'true') return;
        const byScope = button.hasAttribute('data-stand-scope');
        const {standScope = item.options.scope, standView = item.options.mode} = button.dataset;
        const selection = {scope:standScope,mode:standView};
        standingOptions.set(id,selection);
        Object.assign(item.options,selection);
        section.querySelectorAll(byScope ? '[data-stand-scope]' : '[data-stand-view]').forEach(control =>
          control.setAttribute('aria-pressed',String(control === button)));
        const container = section.querySelector('[data-football-table]');
        const offset = byScope ? container.querySelector('.fs-table-wrap')?.scrollLeft ?? 0 : 0;
        container.innerHTML = footballStandings.table(id,item.model,item.options);
        if (offset) container.querySelector('.fs-table-wrap').scrollLeft = offset;
      } else if (button.hasAttribute('data-monitor-expand')) {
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
      } else if (button.dataset.day) {
        state.day = button.dataset.day;
        if (state.sport === 'hockey') history.replaceState(null,'',hockeyHash(state.day === 'tomorrow' ? 'tomorrow' : null));
        renderHome();
      } else if (button.dataset.sport) {
        state.sport = button.dataset.sport;
        if (state.sport === 'hockey') history.replaceState(null,'',hockeyHash(state.day === 'tomorrow' ? 'tomorrow' : null));
        else if (hockeyLocation()) history.replaceState(null,'',location.pathname + location.search);
        renderHome();
      } else if (button.hasAttribute('data-live-only')) {
        state.liveOnly = !state.liveOnly; renderHome();
      }
    });
  }

  // ---- 即時比分 ----
  // 每 5 秒查一次進行中與即將開打的場次。足球預覽可同時向 Flashscore 取得總分。
  // 看板模式只查釘選與監看的比賽。抓不到時保留最後比分。
  async function fetchEspn(url) {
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
  function flash(nodes, className) {
    for (const node of nodes) {
      node.classList.remove(className);
      void node.offsetWidth;
      node.classList.add(className);
      setTimeout(() => node.classList.remove(className),900);
    }
  }

  // 比分變動後的提示：一般得分只讓變動的數字短暫變色；
  // 強提示會在整張方塊顯示原因，足球的提示會保留到開啟詳細資料。
  function showChange(id, result) {
    if (result.level === 'none') return;
    const scope = [...document.querySelectorAll(`.gt[data-game="${CSS.escape(id)}"],.gm[data-game="${CSS.escape(id)}"],#peek [data-peek-game="${CSS.escape(id)}"]`)];
    const numbers = side => scope.flatMap(node => [...node.querySelectorAll(`[data-score-side="${side}"]`)]);
    result.sides.forEach((hit,i) => { if (hit) flash(numbers(i ? 'home' : 'away'),result.level === 'strong' ? 'hit' : 'hit-soft'); });
    if (result.level === 'strong') flash(scope.filter(node => node.matches('.gt,.gm')),'strong');
  }

  const scoreHistory = new Map();   // 賽事編號 → [{ t, score }]（這個頁面累積，用來偵測連續得分）
  const boardSignature = new Map();

  function patchGame(id) {
    const found = findGame(id);
    if (!found) return;
    document.querySelectorAll(`.gt[data-game="${CSS.escape(id)}"],.gm[data-game="${CSS.escape(id)}"]`).forEach(node => {
      const {variant} = node.dataset;
      const html = variant === 'monitor' ? monitorTile(found) : variant === 'desktop'
        ? desktopRow(found.game,found.league) : tileHtml(found.game,found.league,variant);
      const holder = document.createElement('div');
      holder.innerHTML = html.trim();
      const next = holder.firstElementChild;
      if (variant !== 'desktop') { node.replaceWith(next); return; }
      const scores = next.querySelectorAll('[data-score-side]');
      node.querySelectorAll('[data-score-side]').forEach((score,i) => {
        if (score.textContent !== scores[i].textContent) score.textContent = scores[i].textContent;
      });
      const sport = sportOf(found.league);
      if (sport === 'football') {
        const pending = node.querySelector('.score-pending');
        const updatedPending = next.querySelector('.score-pending');
        const teams = node.querySelector('.scoreboard-teams');
        const extra = teams.querySelector('.score-extra');
        const updatedExtra = next.querySelector('.score-extra');
        if (extra && !updatedExtra) extra.remove();
        else if (extra && !extra.isEqualNode(updatedExtra)) extra.replaceWith(updatedExtra);
        else if (!extra && updatedExtra) teams.insertBefore(updatedExtra,pending);
        if (updatedPending && !pending) teams.append(updatedPending);
        else if (!updatedPending) pending?.remove();
      }
      const selectors = sport === 'nfl' ? ['.nfl-periods','.nfl-desktop-markets','.nfl-desktop-time']
        : ['.scoreboard-periods','.scoreboard-markets'];
      for (const selector of selectors) {
        const current = node.querySelector(selector);
        const updated = next.querySelector(selector);
        if (!current.isEqualNode(updated)) current.replaceWith(updated);
      }
    });
    if (peekId === id) refreshPeek();
    if (pageGameId === id) renderGamePage();
  }

  function patchCompactScores() {
    const compact = document.querySelector('.bd-compact');
    if (!compact) return;
    const games = monitorGames().slice(0,4);
    compact.querySelectorAll('span[aria-label]').forEach((node,i) => { node.innerHTML = compactScoreHtml(games[i]); });
  }

  function announceScoreDisagreement(id, since) {
    const remaining = since + live.disagreementGrace - Date.now();
    setTimeout(() => {
      const score = overrides.get(id);
      if (score?.disagreement?.since !== since || score.scorePending) return;
      score.scorePending = true;
      patchGame(id);
      if (state.view === 'board') patchCompactScores();
    },remaining);
  }

  // 把查到的賽程資料套用到頁面：更新狀態與比分、必要時換版、只重畫有變的方塊並提示。
  function applyEvents(events, flashScores) {
    let reorder = false;
    const changes = [];
    const matched = new Set();
    for (const {game,league} of scoreGames()) {
      if (!events.has(game.id)) continue;
      const prior = overrides.get(game.id);
      const event = events.get(game.id);
      const next = live.overlay(game,flashScores
        ? live.selectFlashscore(game,event,flashScores.get(game.id),prior,Date.now()) : event);
      if (!next) {
        if (prior?.disagreement) {
          overrides.set(game.id,{ ...prior, disagreement:null, scorePending:false });
          if (prior.scorePending) changes.push({ id:game.id, result:{level:'none'} });
        }
        continue;
      }
      if (next.score && ['live','final'].includes(next.status)) matched.add(game.id);
      const before = effective(game);
      if ((before.status === 'final' || picks.get(game.id)?.game?.status === 'final') && next.status !== 'final') continue;
      const hadBoard = boards.has(game.id);
      const scoreboard = { ...next, score:next.score ?? prior?.score, endedAt:next.endedAt ?? prior?.endedAt, observedAt:Date.now() };
      if (flashScores || prior?.comparedFootballScore) scoreboard.comparedFootballScore = true;
      overrides.set(game.id,scoreboard);
      if (next.disagreement && !next.scorePending && prior?.disagreement?.since !== next.disagreement.since) {
        announceScoreDisagreement(game.id,next.disagreement.since);
      }
      if (next.source && (next.score || !before.score || !hadBoard && ['live','final'].includes(next.status))) boards.set(game.id,next.source);
      const after = effective(game);
      if (after.status !== before.status) reorder = true;
      const history = scoreHistory.get(game.id) ?? [];
      if (next.score) history.push({ t:Date.now(), score:next.score });
      scoreHistory.set(game.id,history.slice(-8));
      const sport = sportOf(league);
      const snapshot = { ...next, reds:live.redCards(next.source), period:next.source?.status?.period, clock:next.source?.status?.displayClock };
      let previous = null;
      if (prior) previous = { score:prior.score, reds:live.redCards(prior.source) };
      else if (next.disagreement && before.score) previous = { score:before.score, reds:snapshot.reds };
      else if (sport === 'nfl' && game.status === 'final' && live.changedSides(game.score,next.score).some(Boolean)) {
        previous = {score:game.score};
      }
      const result = live.classify(sport,previous,snapshot,history);
      if (result.level === 'strong') {
        const source = next.flashscore && result.kind === 'goal' &&
          (!event?.score || live.changedSides(event.score,next.score).some(Boolean))
          ? null : snapshot.source;
        const reason = live.changeReason(result,{ ...snapshot, source, previousSource:prior?.source },[game.away,game.home].map(team =>
          displayName(team)));
        setAlert(game.id,reason,sport !== 'football');
      }
      const signature = JSON.stringify(next.source ?? null);
      const moved = signature !== boardSignature.get(game.id) || JSON.stringify(after.score) !== JSON.stringify(before.score) ||
        Boolean(next.scorePending) !== Boolean(prior?.scorePending);
      boardSignature.set(game.id,signature);
      if (!hadBoard || moved || result.level !== 'none') changes.push({ id:game.id, result });
    }
    if (picks.size) {
      const count = picks.size;
      prunePicks();
      if (picks.size !== count) { reorder = true; updatePickCounts(); }
    }
    if (reorder) renderView();
    if (state.view === 'board' && changes.length && !reorder) patchCompactScores();
    for (const { id, result } of changes) {
      if (!reorder) patchGame(id);
      showChange(id,result);
    }
    return matched;
  }

  async function fetchBoards(urls) {
    for (const url of urls) boardRequests.add(url);
    const results = await Promise.allSettled(urls.map(async url =>
      live.parse(await fetchEspn(url),url.includes('/basketball/') ? 'nba' : url.includes('/football/nfl/') ? 'nfl' : 'football')));
    for (const url of urls) boardRequests.delete(url);
    const events = new Map();
    for (const result of results) if (result.status === 'fulfilled') for (const [id,event] of result.value) events.set(id,event);
    return events;
  }

  function snapshotUrls(games) {
    const urls = live.snapshotTargets(games,boards).filter(url => !boardRequests.has(url) && (attempts.get(url) ?? 0) < 2);
    for (const url of urls) attempts.set(url,(attempts.get(url) ?? 0) + 1);
    return urls;
  }

  // 打開快速查看時，如果這場還沒有各節比分（例如已結束的場次），補查一次賽程。
  async function ensureBoard(game) {
    if (!live || feed.protocol === 'file:' || boards.has(game.id)) return;
    const urls = snapshotUrls([game]);
    if (!urls.length) return;
    try { applyEvents(await fetchBoards(urls)); } catch { /* 沒有就維持簡版 */ }
  }

  // ---- 單場數據 ----
  // NBA 展開「數據」才查。足球各節缺資料時，列表與抽屜共用單場查詢結果。
  async function loadDetail(id, {force = false, polling = false} = {}) {
    if (!live || !detailApi || !data || feed.protocol === 'file:') return;
    const found = findGame(id);
    if (!found || hasPendingTeam(found.game) || !['live','final'].includes(found.game.status)) return;
    const {game,league} = found;
    const sport = sportOf(league);
    const address = sport === 'nba' ? detailApi.url(game,league) : live.summaryUrl(game,league);
    if (!address) return;
    if (sport === 'football') {
      const board = boards.get(id);
      const complete = periods => periods?.firstHalf?.every(score => score != null) &&
        (periods.secondHalf?.every(score => score != null) || game.status === 'live' && live.isFirstHalf(board?.status));
      const result = live.footballResult(board);
      const needsTieDetail = (game.tie || result.tie) &&
        (!(game.tie?.aggregate || result.tie?.aggregate) ||
         (game.extended || result.extended) && !(game.regulationScore || result.regulationScore));
      if (!needsTieDetail && ((currentStoredScore(game,league) && complete(game.periodScores)) ||
          complete(live.footballLineScores(board)))) return;
    }
    const entry = detailCache.get(id) ?? { model:null, at:null, final:false, failures:0, busy:false };
    detailCache.set(id,entry);
    if (entry.busy || entry.final || (entry.failures >= 3 && !force)) return;
    // 展開中的 NBA 即時數據跟著計時器更新，重畫抽屜時仍可用快取。
    const liveNbaPoll = polling && sport === 'nba' && game.status === 'live';
    if (!liveNbaPoll && entry.at && Date.now() - entry.at < 20000 && !(sport === 'football' && game.status === 'final')) return;
    entry.busy = true;
    try {
      const payload = await fetchEspn(address);
      if (sport === 'football') live.summaryCompetition(payload,game.espnId);
      const model = detailApi.parse(payload,sport);
      if (!detailApi.matches(game,model)) throw new Error('隊伍對不上');
      if (sport === 'football' && game.status === 'final' && model.state !== 'final') throw new Error('單場資料尚未更新為完賽');
      Object.assign(entry,{ model, at:new Date(), final:model.state === 'final', failures:0 });
    } catch { entry.failures++; }
    finally { entry.busy = false; }
    if (entry.failures === 0) patchGame(id);
    else if (peekId === id) refreshPeek();
  }

  // 目前看得到、且展開了「數據」的那一場。
  function loadVisibleDetails(options) {
    if (pageGameId && document.querySelector(':is(.nba-game-page,.pa-page) .gd-stats[open]:not([hidden] .gd-stats)')) { loadDetail(pageGameId,options); return; }
    if (peekId === null || get('peek')?.hidden) return;
    if (get('peek')?.querySelector('.gd-stats:not(.gd-timeline)[open]')) loadDetail(peekId,options);
  }

  function detailTick() { if (!document.hidden) loadVisibleDetails({polling:true}); }

  function loadFootballDetails(games) {
    return Promise.all(games.filter(game => ['live','final'].includes(game.status)).map(game => {
      const found = findGame(game.id);
      if (found && sportOf(found.league) === 'football') return loadDetail(game.id);
    }));
  }

  // 看板模式只查釘選與監看的比賽；其他頁面查全部。
  const watchedGames = () => pregamePage && pageGameId ?
    [findGame(pageGameId)?.game].filter(Boolean) : state.view === 'board' ? [...pickedGames(),...monitorGames()].map(item => item.game)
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

  async function liveTick(force = false, initial = false) {
    if (!live || !data || document.hidden) return;
    if (liveState.busy) { if (force) liveState.retry = true; return; }
    const count = picks.size;
    prunePicks();
    if (picks.size !== count) { updatePickCounts(); renderView(); }
    const games = watchedGames();
    // ESPN 確認完賽後仍比對尚未同步的總分，直到兩邊一致或只剩一邊可用。
    const pollingGames = games.map(game => game.status === 'final' && overrides.get(game.id)?.disagreement
      ? { ...game, status:'live' } : game);
    const polling = live.targets(pollingGames,Date.now()).filter(url => !boardRequests.has(url));
    // 開頁時將補查與第一次輪詢併在一起，同一聯賽日期只查一次。
    const snapshotGames = initial && !(pregamePage && pageGameId) ?
      [...data.leagues.flatMap(league => league.games.map(effective)),...pickedGames().map(({game}) => game)] : [];
    const snapshots = snapshotUrls(snapshotGames);
    const urls = [...new Set([...polling,...snapshots])];
    const active = pollingGames.filter(game => live.due(game,Date.now()));
    updateScoreWarning(games);
    if (!urls.length) return loadFootballDetails([...snapshotGames,...active]);
    if (!force && liveState.failures >= 5 && ++liveState.skipped < 120000 / live.interval) return;
    liveState.skipped = 0;
    liveState.busy = true;
    try {
      const football = flashscore ? active.filter(game => polling.includes(game.provenance.url) &&
        flashscore.supports(game)) : [];
      const comparison = football.length ? flashscore.scores(football).catch(() => new Map()) : null;
      const espn = await fetchBoards(urls);
      const pending = new Map();
      for (const game of football) {
        pending.set(game.id,espn.get(game.id));
        espn.delete(game.id);
      }
      const matched = applyEvents(espn);
      const espnUpdated = Date.now();
      const firstMatched = new Set(matched);
      if (comparison) for (const id of applyEvents(pending,await comparison)) {
        matched.add(id);
      }
      if (!polling.length) return;
      if (!games.some(game => matched.has(game.id) && polling.includes(game.provenance?.url))) { liveState.failures++; return; }
      liveState.failures = 0;
      const updated = Date.now();
      for (const id of matched) scoreTimes.set(id,firstMatched.has(id) ? espnUpdated : updated);
    } catch { if (polling.length) liveState.failures++; }
    finally {
      liveState.busy = false;
      updateScoreWarning(watchedGames());
      if (liveState.retry) { liveState.retry = false; liveTick(true); }
      await loadFootballDetails([...snapshotGames,...active].map(effective));
    }
  }

  function startLive() {
    if (!live || liveState.started || feed.protocol === 'file:') return;
    liveState.started = true;
    let initial = true;
    const start = () => {
      if (liveState.timer) return;
      liveState.timer = setInterval(liveTick,live.interval); liveTick(true,initial);
      initial = false;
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
    const dailyCard = get('daily-card');
    const includeOtherSports = !dailyCard || !['nba','football'].includes(params.get('focus'));
    const [snapshot,status,nflOdds,hockeyData] = await Promise.all([
      loadData(),feed.protocol === 'file:' ? null : loadFeedFile('status.json'),
      feed.protocol === 'file:' || !includeOtherSports ? null : loadFeedFile('nfl-odds-status.json',globalThis.AbortSignal?.timeout(5000)),
      hockey && feed.protocol !== 'file:' && includeOtherSports && !snapshotDate
        ? loadFeedFile('hockey.json',globalThis.AbortSignal?.timeout(5000)) : null,
      get('daily-card') ? null : loadCoverRates(),
    ]);
    nflOddsStatus = {...nflOddsStatus,...nflOdds,
      checkedAt:nflOdds?.checkedAt ?? snapshot.nflOddsCheckedAt ?? nflOddsStatus?.checkedAt};
    const corrections = [];
    const oldNfl = data?.leagues.find(league => league.id === 'nfl')?.games;
    const nfl = snapshot.leagues.find(league => league.id === 'nfl');
    // 舊版賽程還沒有 short，沿用同一份隊名對照。
    if (!nflTeamNames && feed.protocol !== 'file:' && nfl?.games.some(game =>
      [game.away,game.home].some(team => team?.key && !team.unmapped && !team.short))) {
      nflTeamNames = (await loadFeedFile('team-names.json',globalThis.AbortSignal?.timeout(5000)))?.nfl;
    }
    for (const game of nfl?.games ?? []) {
      if (game.status !== 'final') continue;
      const prior = overrides.get(game.id);
      const before = oldNfl?.find(row => row.id === game.id);
      const previous = before && effective(before);
      if (prior && Date.parse(status?.attemptedAt) >= prior.observedAt) overrides.delete(game.id);
      const next = effective(game);
      const sides = live.changedSides(previous?.score,next.score);
      if (previous?.status === 'final' && sides.some(Boolean)) {
        setAlert(game.id,'比分已修正',true);
        corrections.push([game.id,{ sides, level:'strong' }]);
      }
    }
    if (feed.protocol !== 'file:' && !snapshotDate && !get('daily-card')) {
      const site = await loadFeedFile('phase1-site.json', globalThis.AbortSignal?.timeout(8000));
      if (site?.schema === 1) siteSnapshot = site;
    }
    const savedHockey = hockeyData?.schema === 1 && Array.isArray(hockeyData.games) ? hockeyData : null;
    if (savedHockey && (savedHockey.date === snapshot.date || pageGameId?.startsWith('nhl-') || state.sport === 'hockey')) {
      const league = {id:'hockey',sport:'hockey',name:'國家冰球聯盟',schedule:{status:'ok'},games:savedHockey.games,standings:savedHockey.standings,updatedAt:savedHockey.updatedAt};
      data = {...snapshot,leagues:[...snapshot.leagues,league]};
    } else {
      data = snapshot;
    }
    const nflLater = Array.isArray(siteSnapshot?.nflDayAfter) ? siteSnapshot.nflDayAfter : [];
    const nflLeague = data.leagues.find(league => league.id === 'nfl');
    if (nflLeague && nflLater.length) {
      const known = new Set(nflLeague.games.map(game => String(game.id)));
      nflLeague.games = [...nflLeague.games, ...nflLater.filter(game => game?.id && !known.has(String(game.id)))];
    }
    if (get('daily-card') === null && picks.size) prunePicks();
    if (pageGameId && pregamePage) {
      const analysis = await loadPregameFile(pageGameId,true);
      archivedGame = scoreGamesHasId(pageGameId) ? null : await loadArchivedGame(pageGameId,analysis);
    }
    const selected = pageGameId && findGame(pageGameId);
    if (selected && pregamePage && !get('daily-card')) {
      await loadSingleGameData(selected.game,selected.league,pregameFiles.get(pageGameId)).catch(() => {
        // 補充資料讀不到時仍顯示單場頁。
      });
    }
    if (selected?.league.sport === 'nba' && !get('daily-card')) {
      await loadNbaTabs(selected.game).catch(() => { /* 資料缺漏時仍顯示單場頁 */ });
    }
    if (selected?.league.sport === 'hockey') await loadGameTabs();
    if (selected?.league.sport === 'football' && !archivedGame && !pregamePage) await loadCornerPreview(true);
    if (status?.date === data.date || snapshotDate && status?.footballPreviews?.[snapshotDate]) update = status;
    else if (update?.date !== data.date) update = null;
    if (get('daily-card')) renderExport(root);
    else {
      if (initial) setupHome();
      else {
        renderHome();
        if (state.view === 'standings') loadStandingArchive(true);
      }
      for (const [id,change] of corrections) showChange(id,change);
      scheduleNbaNoticeExpiry();
      startLive();
      // 5 分鐘重抓 today.json 後，補查尚未掛上 boards 的已結束場次（每 5 秒的輪詢只查進行中與即將開打的場次）。
      if (!initial) liveTick(true, true);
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
    async function poll() {
      try {
        // 已切到明天或其他篩選時保留讀者的選擇；重抓後只重畫頁面。
        await refresh(!data);
        if (get('load-error')) get('load-error').hidden = true;
        root.hidden = false;
      } catch {
        if (data && get('main') && !pageGameId) renderHome();
        if (data && get('daily-card')) renderExport(root);
      } finally { setTimeout(poll,5*60000); }
    }
    setTimeout(poll,5*60000);
  });
})();
