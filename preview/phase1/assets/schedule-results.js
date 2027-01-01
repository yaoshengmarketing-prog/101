(() => {
  'use strict';

  const { Phase1Format:format, Phase1Detail:detail, Phase1Hockey:hockey } = globalThis;
  const sports = {all:'全部', nba:'NBA', football:'足球', nfl:'美式足球', hockey:'冰球'};
  const leagues = {
    nba:'NBA', 'eng.1':'英超', 'esp.1':'西甲', 'ita.1':'義甲', 'ger.1':'德甲', 'fra.1':'法甲',
    'jpn.1':'日本J1', 'aus.1':'澳洲A聯賽', 'uefa.champions':'歐冠', 'uefa.europa':'歐霸',
    nfl:'NFL', nhl:'NHL', khl:'KHL'
  };
  const exceptions = {postponed:'延期', abandoned:'腰斬', cancelled:'取消'};
  const dateFormat = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',dateStyle:'short'});
  const timeFormat = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',timeStyle:'short',hourCycle:'h23'});
  const marketDate = new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const weekday = new Intl.DateTimeFormat('zh-TW',{timeZone:'UTC',weekday:'short'});
  const taipeiDate = value => Number.isFinite(new Date(value ?? NaN).getTime()) ? dateFormat.format(new Date(value)) : '';
  const utcDate = date => new Date(date + 'T00:00:00Z');
  const validDate = date => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') && taipeiDate(utcDate(date)) === date;
  const shift = (date,days) => new Date(+utcDate(date) + days * 86400000).toISOString().slice(0,10);
  const shortDate = date => {
    const [,month,day] = date.split('-');
    return `${month}/${day}（${weekday.format(utcDate(date)).replace('週','')}）`;
  };
  const esc = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const number = value => (typeof value === 'number' || typeof value === 'string' && value.trim()) &&
    Number.isFinite(Number(value)) ? Number(value) : null;
  const pair = value => Array.isArray(value) && value.length === 2 && value.every(n => Number.isInteger(n) && n >= 0);
  const sportOf = id => id === 'nhl' || id === 'khl' ? 'hockey' : id.includes('.') ? 'football' : id;
  const leagueLabel = (id,results) => id === 'nba' && results ? 'NBA 今晨結果' : leagues[id];
  const statusOrder = {scheduled:0, live:1, final:2};
  const hubStatus = status => {
    if (['live','in','進行中','比賽中'].includes(status)) return 'live';
    if (['final','finished','post','已結束','已完賽','完賽'].includes(status)) return 'final';
  };
  const gameKey = (league,id) => `${league}/${league === 'nhl' ? String(id).replace(/^nhl-/,'') : id}`;

  function syncHubGames(games,hubs) {
    const updates = new Map();
    for (const hub of hubs) {
      const groups = [...(hub?.leagues ?? []),...(hub?.tours ?? []),{games:hub?.upcoming}];
      for (const group of groups) {
        for (const row of group.games ?? []) {
          const league = row.leagueId || row.tourId || group.id;
          const status = hubStatus(row.status);
          if (!league || row.id == null || !status) continue;
          const key = gameKey(league,row.id);
          const score = [number(row.awayScore),number(row.homeScore)];
          const previous = updates.get(key);
          if (!previous || statusOrder[status] > statusOrder[previous.status] ||
              status === previous.status && pair(score) && !pair(previous.score)) {
            updates.set(key,{status,score});
          }
        }
      }
    }
    return games.map(game => {
      const update = updates.get(gameKey(game.league,game.id));
      if (!update || !(statusOrder[update.status] > statusOrder[game.status])) return game;
      return {...game,status:update.status,score:pair(update.score) ? update.score : game.score};
    });
  }

  function pollSchedule(getGames,apply,engine,document,catalog = {}) {
    const candidates = () => getGames().filter(game => game.timeValid !== false &&
        (game.status === 'scheduled' || game.status === 'live'))
      .map(game => ({game,id:game.id,espnId:game.espnId,start:game.start,status:game.status,
        sport:game.sport === 'nba' ? 'basketball' : game.sport,leagueId:game.league,
        awayAliases:[game.away?.key,game.away?.id,game.away?.sourceName,game.away?.name],
        homeAliases:[game.home?.key,game.home?.id,game.home?.sourceName,game.home?.name],
        awayScore:game.score?.[0],homeScore:game.score?.[1],updatedAt:game.updatedAt}))
      .filter(game => engine.scoreboardUrls(game).length);
    const refresh = async () => {
      const active = candidates().filter(game => engine.shouldPoll([game]));
      const {updates,failed} = await engine.fetchScoreboards(active,undefined,undefined,catalog);
      const changes = new Map();
      for (const [current,incoming] of updates) {
        const merged = engine.mergeGameSnapshot(current,incoming);
        if (merged === current) continue;
        const score = [merged.awayScore,merged.homeScore];
        changes.set(current.game,{...current.game,status:merged.status,
          score:pair(score) ? score : current.game.score,updatedAt:merged.updatedAt});
      }
      if (changes.size) apply(getGames().map(game => changes.get(game) ?? game));
      return !failed;
    };
    engine.startPolling({games:candidates,refresh,document});
  }

  function teamName(team,league,catalog) {
    const table = catalog[league === 'nhl' ? 'nhl' : sportOf(league)];
    const mapped = table?.[team?.id]?.taiwan ?? table?.[team?.key]?.taiwan;
    if (mapped) return mapped;
    const name = team?.name?.trim().replace(/（[^（）]+）$/, '');
    if (!team?.unmapped && /\p{Script=Han}/u.test(name ?? '')) return name;
    return Object.values(table ?? {}).find(row => [row.english,row.sourceName].includes(name) && name)?.taiwan ?? '隊名尚未對照';
  }

  function hockeyMarkets(source) {
    if (!source || source.availability === 'recorded') return null;
    const {moneyline,spread,total} = source.markets ?? {};
    return {code:source.code, capturedAt:source.updatedAt, moneyline:moneyline?.prices, spread:spread?.line, spreadPrice:spread?.prices,
      total:total?.line, totalPrice:total?.prices};
  }

  function snapshotGames(snapshot,date) {
    return (snapshot?.leagues ?? []).flatMap(league => Object.hasOwn(leagues,league.id) ?
      league.games.filter(game => taipeiDate(game.start) === date)
        .map(game => ({...game, league:league.id, sport:sportOf(league.id)})) : []);
  }

  function hockeyGames(snapshot,history,date) {
    const archived = (history?.games ?? []).filter(row => taipeiDate(row.start) === date).map(row => ({
      id:'nhl-' + row.id, league:'nhl', sport:'hockey', start:row.start, status:'final', score:row.score,
      away:{key:row.teams[0]}, home:{key:row.teams[1]}, hockey:{score:row},
      odds:{taiwan:hockeyMarkets(row.lines?.taiwan),international:hockeyMarkets(row.lines?.international?.regulation)}
    }));
    const current = (snapshot?.games ?? []).filter(game => taipeiDate(game.start) === date).map(game => ({
      ...game, league:game.league === 'khl' ? 'khl' : 'nhl', sport:'hockey',
      odds:{taiwan:hockeyMarkets(game.hockey?.taiwan),international:hockeyMarkets(game.hockey?.international?.regulation)}
    }));
    return [...new Map([...archived,...current].map(game => [game.id,game])).values()];
  }

  function rawMarkets(event, {lotterySide,lotteryPrice,lotteryNumber}) {
    const odds = {code:event.listcode,capturedAt:event.lastObservedAt};
    const teams = {away:event.participantname_away,home:event.participantname_home};
    for (const market of event.markets ?? []) {
      if (!market.ismainline || market.istradable === false || market.is4inrunning) continue;
      const [code,parameter] = String(market.externalreference).split('/');
      const handicap = /^hcp=(\d+):(\d+)$/.exec(parameter);
      const kind = ['1','219'].includes(code) ? 'moneyline' :
        ['14','223'].includes(code) ? 'spread' : ['18','225'].includes(code) ? 'total' : null;
      if (!kind) continue;
      const prices = {};
      for (const selection of market.selections ?? []) {
        if (selection.istradable === false) continue;
        const side = lotterySide(selection,code,kind === 'total',teams);
        const price = lotteryPrice(selection);
        if (side && price !== null) prices[side] = price;
      }
      if (kind === 'moneyline') {
        if (Object.keys(prices).length) odds.moneyline = prices;
      } else {
        const line = handicap ? Number(handicap[1]) - Number(handicap[2]) : lotteryNumber(market.line ?? parameter?.split('=')[1]);
        if (line !== null) {
          odds[kind] = line;
          odds[kind + 'Price'] = prices;
        }
      }
    }
    return odds;
  }

  function rawGames(snapshot,date,parsers) {
    if (!parsers || snapshot?.date !== date) return [];
    const games = new Map();
    for (const event of snapshot.games ?? []) {
      const league = parsers.lotteryLeague(event.tournamentname);
      const away = event.participantname_away?.trim();
      const home = event.participantname_home?.trim();
      if (!Object.hasOwn(leagues,league) || event.istradable !== true ||
          taipeiDate(event.tsstart) !== date || !away || !home || !event.idfoevent) continue;
      const game = {id:event.idfoevent, start:event.tsstart, league, sport:sportOf(league), status:'scheduled',
        away:{name:away}, home:{name:home}, odds:{taiwan:rawMarkets(event,parsers)}};
      // 同一場可能同時有中文與英文快照，保留能提供較多票面中文隊名的那一筆。
      const chineseNames = row => [row.away,row.home].filter(team => /\p{Script=Han}/u.test(team.name)).length;
      const existing = games.get(game.id);
      if (!existing || chineseNames(game) > chineseNames(existing)) games.set(game.id,game);
    }
    return [...games.values()];
  }

  async function nextOpenDay(today,read,parsers) {
    // 日檔連續寫入。略過沒有涵蓋場次的日檔，查到第一個缺檔就停止。
    for (let offset = 2; ; offset += 1) {
      const date = shift(today,offset);
      const snapshot = await read('lottery-raw/' + date + '.json');
      if (!snapshot) return null;
      const count = rawGames(snapshot,date,parsers).length;
      if (count) return {date,count};
    }
  }

  function sections(games,results,sport) {
    const visible = games.filter(game => results ? game.status === 'final' : ['scheduled','live'].includes(game.status));
    const counts = Object.fromEntries(Object.keys(sports).map(key =>
      [key,visible.filter(game => key === 'all' || game.sport === key).length]));
    const selected = game => sport === 'all' || game.sport === sport;
    const groups = Object.keys(leagues).flatMap(id => {
      const rows = visible.filter(game => game.league === id && selected(game))
        .sort((a,b) => Date.parse(a.start) - Date.parse(b.start));
      return rows.length ? [{id,rows}] : [];
    });
    const changes = results ? games.filter(game => selected(game) && Object.hasOwn(exceptions,game.status)) : [];
    return {counts,groups,changes};
  }

  function settlement(game,model) {
    if (game.sport === 'football' && game.extended) return detail.footballRegulation(model);
    if (game.sport === 'hockey') {
      const data = game.hockey?.score;
      return hockey.regulationScore(game) ?? (pair(data?.regulation) ? data.regulation :
        ['overtime','shootout'].includes(data?.finish) ? null : game.score);
    }
    return game.score;
  }

  function taiwanResult(market,score,sport) {
    if (!market || !pair(score)) return '';
    const [away,home] = score;
    const margin = home - away;
    const drawMarket = ['football','hockey'].includes(sport) || number(market.moneyline?.draw) !== null;
    const winner = margin > 0 ? '主勝' : margin < 0 ? '客勝' : drawMarket ? '和局' : '不讓分走';
    const money = ['away','home','draw'].some(side => number(market.moneyline?.[side]) !== null) ? winner : '';
    const spread = number(market.spread);
    const total = number(market.total);
    const spreadResult = spread === null ? '' : ({
      win:'讓分主過', loss:'讓分客過', halfWin:'讓分主半過', halfLoss:'讓分客半過',
      push:number(market.spreadPrice?.draw) !== null || sport === 'football' ? '讓分和過' : '讓分走'
    })[format.asianOutcome(margin + spread)];
    const totalResult = total === null ? '' : away + home > total ? '開大' : away + home < total ? '開小' : '大小走';
    return [money,spreadResult,totalResult].filter(Boolean).join('、');
  }

  function coverage(rows) {
    return Object.fromEntries(['spread','total'].map(kind => [kind,
      rows.filter(game => number(game.odds?.international?.[kind]) !== null).length * 5 >= rows.length * 4]));
  }

  function matchup(names,score) {
    return `<div class="sr-matchup"><span><small>客</small> ${esc(names[0])}</span>
      <strong class="sr-score">${pair(score) ? score.join(' : ') : '對'}</strong>
      <span><small>主</small> ${esc(names[1])}</span></div>`;
  }

  function periods(game,model) {
    let columns;
    if (game.sport === 'hockey') {
      columns = (game.hockey?.score?.periods ?? []).slice(0,3).map((score,i) => [`第${i + 1}節`,score]);
    } else {
      if (game.sport === 'nba') {
        const quarterPairs = game.periodScores?.quarters;
        if (Array.isArray(quarterPairs)) {
          const scores = pair(game.periodScores.overtime) ? [...quarterPairs,game.periodScores.overtime] : quarterPairs;
          model.teams.forEach((team,i) => { team.periods = scores.map(score => score?.[i]); });
        }
      }
      const {headers,cells} = detail.periods(model,true);
      columns = headers.map((label,i) => [label === 'OT' ? '延長' : label,cells.map(row => row[i])]);
      if (game.sport === 'football') columns = columns.filter(([label]) => label === '上半' || label === '下半');
    }
    const complete = columns.filter(([,score]) => pair(score));
    return complete.length ? `<dl class="sr-periods" aria-label="分段比分">${complete.map(([label,score]) =>
      `<div><dt>${label}</dt><dd>${score.join(' : ')}</dd></div>`).join('')}</dl>` : '';
  }

  function nflOddsNotice(game,status) {
    return game.sport === 'nfl' && format.nflOddsStale?.(game,status) ? '<small class="sr-odds-stale">資料可能過期</small>' : '';
  }

  function resultCard(game,names,show,corners,nflOddsStatus) {
    const model = detail.fromGame(game,game.sport);
    const score = settlement(game,model);
    const goals = ['hockey','football'].includes(game.sport);
    const scope = game.sport === 'football' ? '90 分鐘' : game.sport === 'hockey' ? '60 分鐘' : '終場';
    const international = format.marketDetails({...game,score,regulationScore:score},{football:game.sport === 'football',names})[1];
    const spread = international?.spread;
    const total = international?.total;
    const spreadMark = spread?.result && spread.result !== '暫停' ? spread.result : '';
    const totalMark = {'開大':'大','開小':'小','走':'走'}[total?.result];
    const verified = game.sport !== 'nfl' || game.scoreCheck === 'verified';
    const taiwan = verified ? taiwanResult(game.odds?.taiwan,score,game.sport) : '';
    const margin = pair(score) ? score[1] - score[0] : 0;
    const difference = margin === 0 ? '平手' : `${esc(names[margin > 0 ? 1 : 0])}${goals ? '淨勝' : '贏'} ${Math.abs(margin)} ${goals ? '球' : '分'}`;
    const kicks = model.periodScores?.shootout;
    const extra = game.sport === 'hockey' ? hockey.extraScore(game) : game.sport === 'football' ?
      pair(kicks) && !pair(model.periodScores?.extraTime) ? `<small class="score-extra">（點球 ${kicks.join(':')}）</small>` :
        detail.footballExtraScore(model) : '';
    const corner = corners?.[game.league + '/' + (game.espnId ?? game.id)];
    const cornerMatch = game.sport === 'football' && pair(corner?.full) && Date.parse(corner.start) === Date.parse(game.start) &&
      corner.teams?.[0] === String(game.home?.id) && corner.teams?.[1] === String(game.away?.id);
    return `<article class="sr-card sr-result"><header>${scope}結算比分</header>
      ${pair(score) ? matchup(names,score) : matchup(names) + '<p>結算比分待確認</p>'}
      ${show.spread && spreadMark ? `<p>國際盤讓分：${esc([spread.team, spreadLine(spread.line)].filter(Boolean).join(' '))} ${spreadMark}</p>` : ''}
      ${show.total && totalMark ? `<p>國際盤大小：${esc(total.line)} ${totalMark}</p>` : ''}
      ${pair(score) ? `<p class="sr-total">${goals ? '總進球' : '總分'} ${score[0]+score[1]}・${difference}</p>` : ''}
      ${periods(game,model)}
      ${extra}
      ${cornerMatch ? `<p>角球（客／主）：${[...corner.full].reverse().join(' : ')}</p>` : ''}
      ${taiwan ? `<p class="sr-local">運彩盤：${taiwan} ${nflOddsNotice(game,nflOddsStatus)}</p>` : ''}
    </article>`;
  }

  // 標籤與賠率之間用不換行空白，窄螢幕只在各組之間換行。
  const tight = text => String(text).replace(/(客|和|主|大|小) (?=\d)/g,'$1\u00a0');
  const spreadLine = line => number(line) === 0 ? '平手盤' : line;

  function marketTable(game,names,nflOddsStatus) {
    const rows = format.marketDetails({...game,status:'scheduled'},{
      names,showPrices:true,awayFirst:true
    });
    if (rows.every(row => !row)) return '';
    const capturedAt = game.odds?.taiwan?.capturedAt;
    const observation = Number.isFinite(Date.parse(capturedAt)) ?
      `<small><time datetime="${esc(capturedAt)}">${marketDate.format(new Date(capturedAt))}</time> 擷取</small>` : '';
    const cell = (market,value) => market ? `<td>${esc(value)}${
      market.result ? ` <span>${esc(market.result)}</span>` : ''}${
      market.prices ? `<small>${esc(tight(market.prices))}</small>` : ''}</td>` : '<td>–</td>';
    return `<table class="sr-markets" aria-label="盤口">
      <thead><tr><th scope="col">盤別</th><th scope="col">讓分</th><th scope="col">大小</th><th scope="col">不讓分</th></tr></thead>
      <tbody>${rows.map((row,index) => {
        if (!row) return '';
        const {spread,total,moneyline} = row;
        return `<tr><th scope="row">${index === 0 ? '運彩盤' + observation + nflOddsNotice(game,nflOddsStatus) : '國際盤'}</th>
          ${cell(spread,spread && [spread.team, spreadLine(spread.line)].filter(Boolean).join(' '))}
          ${cell(total,total?.line)}<td>${esc(moneyline ? tight(moneyline) : '–')}</td></tr>`;
      }).join('')}</tbody>
    </table>`;
  }

  function scheduleCard(game,names,nflOddsStatus) {
    const code = game.odds?.taiwan?.code;
    const kickoff = game.timeValid === false ? '時間待定' : `<time datetime="${esc(game.start)}">${timeFormat.format(new Date(game.start))}</time>`;
    const label = game.status === 'live' ? '進行中' : '未開賽';
    const notes = game.sport === 'nba' ? Object.values(format.nbaCardNotes(game,names)).filter(Boolean) : [];
    return `<article class="sr-card sr-schedule"><header>${kickoff}・${leagues[game.league]}・${label}${code ? '・運彩編號 ' + esc(code) : ''}</header>
      ${matchup(names,game.status === 'live' ? game.score : null)}
      ${marketTable(game,names,nflOddsStatus)}${notes.length ? '<div class="nba-card-notes">'+
        notes.map(note => '<p>'+esc(note)+'</p>').join('')+'</div>' : ''}
    </article>`;
  }

  function renderGames(view,{results,catalog = {},corners,tomorrowLink = '',nflOddsStatus}) {
    const groups = view.groups.map(({id,rows}) => {
      const show = results ? coverage(rows) : null;
      return `<details class="sr-league" open><summary>${leagueLabel(id,results)} <span>${rows.length} 場</span></summary>
        <div class="sr-grid">${rows.map(game => {
          const names = [game.away,game.home].map(team => teamName(team,id,catalog));
          return results ? resultCard(game,names,show,corners,nflOddsStatus) : scheduleCard(game,names,nflOddsStatus);
        }).join('')}</div></details>`;
    });
    const changes = view.changes.length ? `<section class="sr-changes"><h2>延期、腰斬與取消</h2><ul>${view.changes.map(game =>
      `<li>${leagues[game.league]}・${esc(teamName(game.away,game.league,catalog))} 對 ${esc(teamName(game.home,game.league,catalog))}・${exceptions[game.status]}</li>`
    ).join('')}</ul></section>` : '';
    return (groups.join('') || `<p class="sr-empty">${results ? '當日沒有完賽場次' : '當日沒有未開賽或進行中的場次'}${tomorrowLink}</p>`) + changes;
  }

  const pageUrl = (path,date,sport) => path + '?' + new URLSearchParams({date,...(sport !== 'all' ? {sport} : {})});
  const link = (href,label,selected) => `<a href="${esc(href)}"${selected ? ' aria-current="page"' : ''}>${label}</a>`;

  function dateLinks(path,today,date,sport,results,next) {
    const tomorrow = shift(today,1);
    const yesterday = shift(today,-1);
    const days = [[today,'今天'],results ? [yesterday,'昨天'] : [tomorrow,'明天']];
    if (!results && next) days.push([next.date,'下一個有開賣的日子',next.count]);
    return days.map(([value,label,count]) => link(pageUrl(path,value,sport),
      `${label} ${shortDate(value)}${count ? '・已開 ' + count + ' 場' : ''}`,value === date)).join('');
  }

  async function start() {
    const root = document.querySelector('[data-sr]');
    if (!root) return;
    const results = root.dataset.sr === 'results';
    const card = root.hasAttribute('data-card');
    const body = root.querySelector('#sr-games');
    const base = new URL(card ? '../' : './',location.href);
    const data = new URL('data/',base);
    const params = new URLSearchParams(location.search);
    const today = taipeiDate(Date.now());
    const tomorrow = shift(today,1);
    const requestedDate = params.get('date');
    const date = validDate(requestedDate) ? requestedDate : today;
    const sport = Object.hasOwn(sports,params.get('sport')) ? params.get('sport') : 'all';
    const path = location.pathname.split('/').pop();
    const requests = new Map();
    function read(file,signal) {
      if (!requests.has(file)) {
        requests.set(file,fetch(new URL(file,data),{cache:'no-store',signal})
          .then(response => response.ok ? response.json() : null).catch(() => null));
      }
      return requests.get(file);
    }
    async function readToday() {
      const snapshot = data.protocol !== 'file:' ? await read('today.json') : null;
      if (snapshot?.schema === 1) return snapshot;
      return new Promise(resolve => {
        const script = document.createElement('script');
        script.src = new URL('today.js',data);
        script.onload = () => { script.remove(); resolve(globalThis.__PHASE1__); };
        script.onerror = () => { script.remove(); resolve(null); };
        document.head.append(script);
      });
    }

    const dateNav = root.querySelector('#sr-dates');
    const input = root.querySelector('#sr-date');
    const dateNote = root.querySelector('#sr-date-note');
    root.querySelector('#sr-heading-date').textContent = shortDate(date) + '・台灣時間';
    const related = root.querySelector('#sr-related');
    const filename = results ? 'results' : 'schedule';
    related.href = new URL(pageUrl(card ? filename + '.html' : 'card/' + filename + '-card.html',date,sport),base);
    dateNav.innerHTML = dateLinks(path,today,date,sport,results);
    input.value = date;
    if (results) input.max = today;
    input.addEventListener('change',async () => {
      const chosen = input.value;
      if (!validDate(chosen)) return;
      if (results && chosen !== today) {
        const file = await read('daily/' + chosen + '.json');
        if (input.value !== chosen) return;
        if (file?.date !== chosen) {
          dateNote.textContent = '這天沒有可選的賽果快照。';
          input.value = date;
          return;
        }
      }
      location.assign(pageUrl(path,chosen,sport));
    });

    const rawParsers = !results && data.protocol !== 'file:' ? Promise.all([
      import(new URL('scripts/lottery-leagues.mjs',base)),
      import(new URL('scripts/lottery-markets.mjs',base))
    ]).then(([league,markets]) => ({...league,...markets})).catch(() => null) : Promise.resolve(null);
    if (!results) rawParsers.then(async parsers => {
      if (!parsers) return;
      const next = await nextOpenDay(today,read,parsers);
      dateNav.innerHTML = dateLinks(path,today,date,sport,results,next);
    });

    const season = Number(date.slice(0,4)) - Number(Number(date.slice(5,7)) < 7);
    const [catalog,snapshot,ice,history,raw,corners,hubs,nflOddsStatus] = await Promise.all([
      read('team-names.json'),
      date < today ? read('daily/' + date + '.json') : date <= tomorrow ? readToday() : null,
      date >= today && date <= tomorrow ? read('hockey.json') : null,
      results && date < today ? read('hockey-history.json') : null,
      !results && date > tomorrow ? rawParsers.then(async parsers =>
        rawGames(await read('lottery-raw/' + date + '.json'),date,parsers)) : [],
      results ? read('football-corners/' + season + '.json') : null,
      results ? [] : Promise.all(['hockey','basketball','football','tennis'].map(sport => read(sport + '-v2/hub.json'))),
      data.protocol !== 'file:' && (sport === 'all' || sport === 'nfl')
        ? read('nfl-odds-status.json',globalThis.AbortSignal?.timeout(5000)) : null
    ]);
    let games = [...snapshotGames(snapshot,date),...hockeyGames(ice,history,date),...raw];
    if (!results) games = syncHubGames(games,hubs);
    function paint() {
      const view = sections(games,results,sport);
      let tomorrowLink = '';
      if (!results && !validDate(requestedDate) && view.counts.all === 0) {
        const upcoming = syncHubGames([...snapshotGames(snapshot,tomorrow),...hockeyGames(ice,null,tomorrow)],hubs);
        const count = sections(upcoming,false,'all').counts.all;
        tomorrowLink = link(pageUrl(path,tomorrow,'all'),`看明天賽程（${count} 場）`);
      }
      root.querySelector('#sr-sports').innerHTML = Object.entries(sports).map(([key,label]) =>
        link(pageUrl(path,date,key),`${label} <span>${view.counts[key]}</span>`,key === sport)).join('');
      body.innerHTML = renderGames(view,{results,catalog:catalog ?? {},corners:corners?.matches,tomorrowLink,nflOddsStatus});
    }
    paint();
    body.removeAttribute('aria-busy');
    if (!results && date >= today && globalThis.V2LiveEngine) {
      pollSchedule(() => games, next => {
        const changed = next.some((game,i) => game.status !== games[i].status ||
          game.score?.[0] !== games[i].score?.[0] || game.score?.[1] !== games[i].score?.[1]);
        games = next;
        if (changed) paint();
      },globalThis.V2LiveEngine,document,catalog ?? {});
    }
  }

  globalThis.Phase1ScheduleResults = {taipeiDate,rawGames,nextOpenDay,sections,renderGames,dateLinks,hockeyGames,snapshotGames,syncHubGames,pollSchedule};
  if (typeof document !== 'undefined') start();
})();
