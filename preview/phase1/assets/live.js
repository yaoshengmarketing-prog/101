/* 即時比分：只做資料判斷，不碰網頁。由 app.js 呼叫，scripts/test-live.mjs 也會單獨測試。
   ESPN 提供賽程與單場數據。足球可透過預覽專用 Worker 比對即時總比分。 */
(() => {
  'use strict';

  const pinFinalRetention = 3 * 3600000;
  const scoreStaleAfter = 90000;
  const pinExpired = (game, endedAt, now) => game?.status === 'final' && Number.isFinite(endedAt) && now - endedAt >= pinFinalRetention;
  const scoreIsStale = (lastSuccess, now) => now - lastSuccess > scoreStaleAfter;

  const interval = 5000;           // 每 5 秒一次
  const leadTime = 15 * 60000;     // 開賽前 15 分鐘開始查
  const staleAfter = 6 * 3600000;  // 開賽超過 6 小時還沒有結果的場次不再追
  const extraFootball = Object.freeze({
    'uefa.champions':'歐冠', 'uefa.europa':'歐霸', 'jpn.1':'日本J1', 'aus.1':'澳洲A聯賽'
  });
  const footballLabels = Object.freeze({
    'eng.1':'英超', 'esp.1':'西甲', 'ita.1':'義甲', 'ger.1':'德甲', 'fra.1':'法甲', ...extraFootball
  });
  const footballIds = Object.freeze(Object.keys(footballLabels));
  const soccer = 'soccer/(?:' + footballIds.map(id => id.replace('.','\\.')).join('|') + ')';
  const root = 'https://site.api.espn.com/apis/site/v2/sports/'.replaceAll('.','\\.');
  const scoreboardAllowed = new RegExp('^' + root + '(?:basketball/nba|football/nfl|' + soccer + ')/scoreboard\\?dates=\\d{8}$');
  const summaryAllowed = new RegExp('^' + root + soccer + '/summary\\?event=\\d+$');
  const allowed = url => scoreboardAllowed.test(url) || summaryAllowed.test(url);
  const order = { scheduled:0, unknown:0, live:1, final:2, postponed:2, cancelled:2, abandoned:2 };

  const finite = value => value !== '' && value != null && Number.isFinite(Number(value));
  const number = value => finite(value) ? Number(value) : null;
  const sides = ['away','home'];
  const footballPeriods = ['firstHalf','secondHalf','extraTime','shootout'];
  const footballLists = new Map([
    ['/football/england/premier-league/','eng.1'], ['/football/spain/laliga/','esp.1'],
    ['/football/italy/serie-a/','ita.1'], ['/football/germany/bundesliga/','ger.1'],
    ['/football/france/ligue-1/','fra.1']
  ]);
  const flashId = /^[A-Za-z0-9]{8}$/;
  const flashListPath = /^\/football\/list\/(?:-1|0|1)$/;
  const flashMatchPath = /^\/football\/match\/[A-Za-z0-9]{8}$/;
  const kickoffTolerance = 10 * 60000;
  const matchListTTL = 10 * 60000;
  const disagreementGrace = 60000;
  const dayMs = 86400000;
  // 隊碼沿用 team-names.json 的 ESPN ID。只列已確認的英文異名，避免模糊比對到另一隊。
  const flashAliases = {
    90:['Dep. A Coruna'], 93:['Ath Bilbao'], 110:['Inter'], 122:['FC Koln','1. FC Koln'],
    124:['Dortmund'], 126:['Freiburg'], 127:['Hamburger SV','Hamburger'], 133:['Schalke'],
    169:['Rennes'], 172:['Auxerre'], 174:['Monaco'],
    244:['Betis'], 268:['B. Monchengladbach'], 331:['Brighton'], 349:['Bournemouth'],
    357:['Leeds'], 361:['Newcastle','Newcastle Utd'], 367:['Tottenham'], 373:['Ipswich'],
    388:['Coventry'], 393:['Nottingham'], 598:['Union Berlin'], 1068:['Atl. Madrid'],
    2950:['Mainz'], 3236:['Le Havre'], 3841:['Augsburg'], 7911:['Hoffenheim'], 10388:['Elversberg']
  };

  const normalizedName = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
  const flashFields = row => new Map(row.split('¬').filter(field => field.includes('÷')).map(field => {
    const separator = field.indexOf('÷');
    return [field.slice(0,separator),field.slice(separator + 1)];
  }));
  const flashTimestamp = value => /^\d{10}$/.test(value) ? Number(value) * 1000 : NaN;
  const flashEnd = /(?:^|[~¬])A1÷[a-f0-9]*¬~$/;

  function parseFlashscoreList(text) {
    if (!text.startsWith('SA÷1¬~') || !flashEnd.test(text)) throw new Error('Flashscore 足球列表格式不符');
    const matches = [];
    let league;
    for (const row of text.split('~')) {
      if (row.startsWith('ZA÷')) league = footballLists.get(flashFields(row).get('ZL'));
      if (!league || !row.startsWith('AA÷')) continue;
      const fields = flashFields(row);
      const id = fields.get('AA');
      const start = flashTimestamp(fields.get('AD'));
      const names = keys => keys.map(key => normalizedName(fields.get(key))).filter(Boolean);
      const home = names(['AE','FH','WU']);
      const away = names(['AF','FK','WV']);
      if (flashId.test(id) && Number.isFinite(start) && home.length && away.length) matches.push({ id,league,start,home,away });
    }
    return matches;
  }

  function parseFlashscoreMatch(text, start) {
    if (!text.startsWith('DA÷') || !flashEnd.test(text)) throw new Error('Flashscore 單場格式不符');
    const fields = flashFields(text.split('~')[0]);
    const stage = fields.get('DB');
    const kickoff = flashTimestamp(fields.get('DC'));
    const scores = ['DF','DE'].map(key => fields.get(key));
    if (!Number.isFinite(kickoff) || !Number.isFinite(start) || Math.abs(kickoff - start) > kickoffTolerance ||
        !['12','13','38','3'].includes(stage) || !scores.every(value => /^\d{1,2}$/.test(value))) {
      throw new Error('Flashscore 單場缺少可用比分');
    }
    return scores.map(Number);
  }

  function flashscoreLeague(game) {
    return game.provenance?.url?.match(/^https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/soccer\/((?:eng|esp|ita|ger|fra)\.1)\/scoreboard\?dates=\d{8}$/)?.[1];
  }

  function matchFlashscore(game, matches) {
    const league = flashscoreLeague(game);
    const start = startTime(game);
    if (!league || !Number.isFinite(start) || hasPendingTeam(game)) return null;
    const names = sides.map(side => {
      const team = game[side];
      return new Set([team?.key,team?.english,team?.sourceName,...String(team?.name ?? '').split(/[（）()]/),
        ...(flashAliases[team?.id] ?? [])].map(normalizedName).filter(Boolean));
    });
    const ids = new Set(matches.filter(match => match.league === league && Math.abs(match.start - start) <= kickoffTolerance &&
      sides.every((side,i) => match[side].some(name => names[i].has(name)))).map(match => match.id));
    return ids.size === 1 ? [...ids][0] : null;
  }

  // 列表以相對日期請求。UTC 與台北日期切換時都查到，重複的同一場 ID 會去重。
  function flashscoreDays(start, now) {
    const offsets = new Set();
    for (const zone of [0,8 * 3600000]) for (const edge of [start - kickoffTolerance,start + kickoffTolerance]) {
      const offset = Math.floor((edge + zone) / dayMs) - Math.floor((now + zone) / dayMs);
      if (Math.abs(offset) <= 1) offsets.add(offset);
    }
    return [...offsets];
  }

  function flashscoreProxy(value) {
    try {
      const url = new URL(value);
      const loopback = url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname);
      if ((url.protocol === 'https:' || loopback) && !url.username && !url.password && url.href === url.origin + '/') return url.origin;
    } catch { /* 空值或無效設定就沿用 ESPN */ }
    return null;
  }

  function createFlashscore(config, request = (...args) => fetch(...args), clock = () => Date.now()) {
    const origin = flashscoreProxy(config);
    if (!origin) return null;
    const lists = new Map();
    async function get(path, signal) {
      if (!flashListPath.test(path) && !flashMatchPath.test(path)) throw new Error('Flashscore 網址不在白名單');
      const response = await request(origin + path,{signal,credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
      if (!response.ok) throw new Error('Flashscore HTTP ' + response.status);
      return response.text();
    }
    async function list(day, now, signal) {
      const key = [0,8 * 3600000].map(zone => Math.floor((now + zone) / dayMs)).join('/');
      const cached = lists.get(day);
      if (cached?.key === key && now - cached.at < matchListTTL) return cached.matches;
      const matches = parseFlashscoreList(await get('/football/list/' + day,signal));
      lists.set(day,{ key,at:now,matches });
      return matches;
    }
    async function scores(games) {
      const now = clock();
      const signal = AbortSignal.timeout(4000);
      const days = new Map();
      const details = new Map();
      const counts = new Map();
      const unique = new Map(games.filter(flashscoreLeague).map(game => [game.id,game]));
      const requested = [...unique.values()].map(game => {
        const offsets = flashscoreDays(startTime(game),now);
        for (const day of offsets) if (!days.has(day)) days.set(day,list(day,now,signal));
        return {game,offsets};
      });
      const results = await Promise.allSettled(requested.map(async ({game,offsets}) => {
        const matches = (await Promise.all(offsets.map(day => days.get(day)))).flat();
        const id = matchFlashscore(game,matches);
        if (!id) return null;
        counts.set(id,(counts.get(id) ?? 0) + 1);
        if (!details.has(id)) details.set(id,get('/football/match/' + id,signal));
        return { id,game,score:parseFlashscoreMatch(await details.get(id),startTime(game)) };
      }));
      return new Map(results.flatMap(result => {
        if (result.status !== 'fulfilled' || !result.value || counts.get(result.value.id) !== 1) return [];
        return [[result.value.game.id,result.value.score]];
      }));
    }
    return { scores, supports:flashscoreLeague };
  }

  const sameScore = (left, right) => left && right && left.every((value,i) => value === right[i]);
  const footballScore = value => (typeof value === 'number' || typeof value === 'string' && /^\d+$/.test(value)) &&
    Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;

  // 落後一方若只是追到一部分，保留已顯示的比分。退到區間外的更正也可先顯示。
  const catchingUp = (score, previous, displayed) => previous && displayed && score.every((value,i) =>
    value >= Math.min(previous[i],displayed[i]) && value <= Math.max(previous[i],displayed[i]));

  function selectFlashscore(game, event, score, prior, now) {
    const espn = event && sameTeams(game,event) ? event : null;
    if (['postponed','cancelled'].includes(espn?.status)) return espn;
    if (!score || sameScore(score,espn?.score)) {
      return espn && !espn.score && prior?.flashscore ? { ...espn, flashscore:true } : espn;
    }
    const metadata = ['live','final'].includes(espn?.status) ? espn : prior ?? game;
    const flashEvent = {
      status:metadata.status === 'final' ? 'final' : 'live', score, flashscore:true, source:metadata.source,
      detail:metadata.detail ?? game.liveDetail ?? '', endedAt:metadata.endedAt,
      teams:sides.map(side => ({ id:String(game[side]?.id), abbreviation:game[side]?.abbreviation }))
    };
    if (!espn?.score) return flashEvent;

    const displayed = prior?.score ?? game.score;
    const previous = prior?.disagreement;
    const lastEspn = previous?.espn ?? displayed;
    const lastFlash = previous?.flash ?? displayed;
    const espnUpdate = !sameScore(espn.score,lastEspn) && !catchingUp(espn.score,lastEspn,displayed);
    const flashUpdate = !sameScore(score,lastFlash) && !catchingUp(score,lastFlash,displayed);
    const useFlash = !espnUpdate && (flashUpdate || prior?.flashscore);

    const since = previous?.since ?? now;
    return { ...(useFlash ? flashEvent : espn), disagreement:{ since, espn:espn.score, flash:score },
      scorePending:now - since >= disagreementGrace };
  }

  function summaryUrl(game, league) {
    const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${league?.id}/summary?event=${game?.espnId}`;
    return allowed(url) ? url : null;
  }

  function summaryCompetition(json, id) {
    const header = json?.header;
    if (!header || String(header.id) !== String(id) || !header.competitions?.[0]) throw new Error('ESPN 單場 ID 或賽事資料不符');
    return header.competitions[0];
  }

  function lineScores(lines) {
    const periods = [];
    (lines ?? []).forEach((line, index) => {
      const period = number(line?.period);
      periods[Number.isInteger(period) && period > 0 ? period - 1 : index] = number(line?.displayValue) ?? number(line?.value);
    });
    return periods;
  }

  const scorePair = values => values.some(value => value != null) ? values : null;
  const isFirstHalf = status => !/HALFTIME/i.test(status?.type?.name ?? '') &&
    (Number(status?.period) === 1 || /FIRST_HALF/i.test(status?.type?.name ?? ''));
  const inShootout = status => Number(status?.period) === 5 ||
    /SHOOTOUT|_PEN(?:ALTIES)?(?:_|$)/i.test(status?.type?.name ?? '');

  function footballLineScores(competition) {
    const teams = sides.map(side => competition?.competitors?.find(team => team.homeAway === side));
    const lines = teams.map(team => lineScores(team?.linescores));
    const isLive = competition?.status?.type?.state === 'in';
    const kicks = lines.map((row,i) => number(teams[i]?.shootoutScore) ?? row[4] ?? null);
    const shootoutPlayed = inShootout(competition?.status) || kicks.some(score => score > 0) ||
      lines.some(row => row[4] != null);
    return {
      firstHalf:scorePair(lines.map(row => row[0] ?? null)),
      secondHalf:isLive && isFirstHalf(competition.status) ? null : scorePair(lines.map(row => row[1] ?? null)),
      extraTime:scorePair(lines.map(row => {
        const extra = row.slice(2,4).filter(value => value != null);
        return extra.length ? extra.reduce((sum,value) => sum + value,0) : null;
      })),
      shootout:shootoutPlayed ? scorePair(kicks) : null
    };
  }

  function nflLineScores(competition) {
    const lines = sides.map(side => lineScores(competition?.competitors?.find(team => team.homeAway === side)?.linescores));
    const quarters = Array.from({length:4}, (_, i) => scorePair(lines.map(row => row[i] ?? null)));
    const overtime = scorePair(lines.map(row => {
      const extra = row.slice(4);
      return extra.length && Array.from(extra).every(value => value != null)
        ? extra.reduce((sum, value) => sum + value, 0) : null;
    }));
    return { quarters, overtime };
  }

  function nflSituation(situation, competitors) {
    const id = situation?.possession?.id ?? situation?.possession;
    const possession = id == null ? -1 : sides.findIndex(side =>
      competitors?.some(team => team.homeAway === side && String(team.team?.id) === String(id)));
    const down = number(situation?.down) ?? number(String(situation?.downDistanceText ?? '').match(/^([1-4])(?:st|nd|rd|th)\b/i)?.[1]);
    return { possession:possession < 0 ? null : possession, down:[1,2,3,4].includes(down) ? down : null, redZone:situation?.isRedZone === true };
  }

  function nflFinalLabel(score, periods, period) {
    if (score?.length === 2 && score[0] != null && score[0] === score[1]) return '終場（和局）';
    return periods?.overtime || period > 4 ? '終場（延長）' : '終場';
  }

  const completeScore = values => values?.length === 2 &&
    values.every(value => Number.isInteger(value) && value >= 0);

  function footballResult(competition) {
    const teams = sides.map(side => competition?.competitors?.find(team => team.homeAway === side));
    const status = competition?.status;
    const periods = mergeFootballScores(footballLineScores(competition),footballDetailScores(competition ?? {}));
    const shown = teams.map(team => footballScore(team?.score));
    const penalty = inShootout(status) || completeScore(periods.shootout);
    const extended = penalty || /EXTRA|_AET(?:_|$)/i.test(status?.type?.name ?? '') ||
      [3,4].includes(Number(status?.period)) || completeScore(periods.extraTime);
    // 有些賽程的第二格是累計比分，只有能與本場總分核對時才換算。
    if (!extended && completeScore(shown) && completeScore(periods.firstHalf) && completeScore(periods.secondHalf)) {
      const consistent = periods.secondHalf.every((value,i) => periods.firstHalf[i] + value === shown[i]);
      if (!consistent) {
        periods.secondHalf = periods.secondHalf.every((value,i) => value === shown[i] && value >= periods.firstHalf[i])
          ? shown.map((value,i) => value - periods.firstHalf[i]) : null;
      }
    }
    const halves = completeScore(periods.firstHalf) && completeScore(periods.secondHalf)
      ? periods.firstHalf.map((value,i) => value + periods.secondHalf[i]) : null;
    if (extended && statusOf(status?.type) === 'final' && !periods.extraTime &&
        halves?.every((value,i) => value === shown[i])) periods.extraTime = [0,0];
    const played = halves && completeScore(periods.extraTime) &&
      halves.map((value,i) => value + periods.extraTime[i]);
    const withKicks = played && penalty && completeScore(periods.shootout) &&
      shown.every((value,i) => value === played[i] + periods.shootout[i]);
    const score = withKicks ? played : completeScore(shown) ? shown : null;
    const regulationScore = extended ? (played && score?.every((value,i) => value === played[i]) ? halves : null) : score;

    const series = Array.isArray(competition?.series) ? competition.series.find(row => Number(row.totalCompetitions) === 2) : competition?.series;
    const leg = Number(competition?.leg?.value ?? competition?.leg ?? series?.leg);
    const second = Number(series?.totalCompetitions) === 2 && (leg === 2 || !leg &&
      competition.notes?.some(note => /^2nd Leg\b/i.test(note.headline ?? note.text ?? '')));
    if (!second) return {score,regulationScore,extended,periods};

    const seriesTeams = teams.map(team => series.competitors?.find(row => String(row.id ?? row.team?.id) === String(team?.team?.id)));
    const totals = seriesTeams.map((row,i) => number(row?.aggregateScore ?? teams[i]?.aggregateScore));
    const aggregate = completeScore(totals) && (!score || totals.every((value,i) => value >= score[i])) ? totals : null;
    const winners = seriesTeams.flatMap((team,i) => team?.winner === true ? [i] : []);
    const winner = statusOf(status?.type) === 'final' && series.completed === true && winners.length === 1 ? winners[0] : null;
    return {score,regulationScore,extended,periods,tie:{aggregate,winner}};
  }

  // ESPN 的 team 可能是烏龍球球員所屬隊，球員的 team 欄位可辨認已記在受益隊的事件。
  function scoringSide(item, ids) {
    const side = ids.indexOf(String(item.team?.id));
    if (side < 0 || !item.ownGoal) return side;
    const athleteTeam = item.athletesInvolved?.[0]?.team?.id;
    return athleteTeam == null || String(athleteTeam) === ids[side] ? 1 - side : side;
  }

  const isShootout = item => item.shootout || Number(item.period?.number ?? item.period) === 5 ||
    /shootout/i.test([item.type?.type,item.type?.text].join(' '));

  function footballDetailScores(competition) {
    const teams = sides.map(side => competition.competitors?.find(team => team.homeAway === side));
    const ids = teams.map(team => String(team?.team?.id));
    const goals = (competition.details ?? []).filter(item => item.scoringPlay && !isShootout(item));
    const minutes = [[],[]];
    for (const goal of goals) {
      const side = scoringSide(goal,ids);
      if (side < 0) return null;
      // 45'+ 與 90'+ 取補時前的分鐘。沒有顯示分鐘時才使用秒數。
      const display = String(goal.clock?.displayValue ?? '').match(/^\s*(\d+)\s*(?=['′’+]|$)/);
      const seconds = number(goal.clock?.value);
      const minute = display ? Number(display[1]) : seconds == null ? null : Math.ceil(seconds / 60);
      const period = Number(goal.period?.number ?? goal.period);
      minutes[side].push([minute, period === 3 || period === 4 || minute > 90]);
    }
    const status = competition.status;
    const name = status?.type?.name ?? '';
    const extra = /EXTRA|_AET(?:_|$)/i.test(name) || [3,4].includes(Number(status?.period)) ||
      minutes.some(list => list.some(([,extraTime]) => extraTime));
    const complete = minutes.map((list,i) => goals.length > 0 && list.length === number(teams[i]?.score) &&
      list.every(([minute,extraTime]) => minute > 0 || extraTime));
    const count = predicate => scorePair(minutes.map((list,i) =>
      complete[i] ? list.filter(([minute,extraTime]) => predicate(minute,extraTime)).length : null));
    const kicks = (competition.details ?? []).filter(isShootout);
    const shootout = scorePair(ids.map(id => {
      const attempts = kicks.filter(item => String(item.team?.id) === id);
      return attempts.length ? attempts.filter(item => item.scoringPlay).length : null;
    }));
    return {
      firstHalf:count((minute,extraTime) => !extraTime && minute <= 45),
      secondHalf:status?.type?.state === 'in' && isFirstHalf(status) ? null : count((minute,extraTime) => !extraTime && minute > 45),
      extraTime:extra ? count((minute,extraTime) => extraTime) : null,
      shootout
    };
  }

  function mergeFootballScores(primary, fallback) {
    return Object.fromEntries(footballPeriods.map(period => [period,scorePair([0,1].map(i =>
      primary?.[period]?.[i] ?? fallback?.[period]?.[i] ?? null))]));
  }

  function statusOf(type) {
    if (!type) return 'unknown';
    return /POSTPONED/i.test(type.name) ? 'postponed' : /CANCEL/i.test(type.name) ? 'cancelled'
      : type.state === 'post' ? 'final' : type.state === 'in' ? 'live' : type.state === 'pre' ? 'scheduled' : 'unknown';
  }

  function nflStatus(type) {
    const name = type?.name ?? '';
    if (/ABANDON|FORFEIT/i.test(name)) return 'abandoned';
    if (/DELAY|SUSPEND/i.test(name) && !type.completed) return 'live';
    if (name === 'STATUS_FINAL') return 'final';
    const state = statusOf(type);
    return state === 'final' ? 'unknown' : state;
  }

  const nflClock = value => /^\d:\d{2}(?:\.\d+)?$/.test(value) ? '0' + value : value;

  function detail(sport, status) {
    const type = status?.type ?? {};
    const name = String(type.name ?? '');
    const clock = String(status?.displayClock ?? '').trim();
    const period = Number(status?.period);
    if (/DELAY|SUSPEND/i.test(name)) return sport === 'nfl' ? '暫停' : '比賽暫停';
    if (/SHOOTOUT/i.test(name)) return '點球大戰';
    if (/HALFTIME/i.test(name)) return '中場休息';
    if (sport === 'nfl') {
      if (period < 1 || !Number.isFinite(period)) return '';
      const label = period > 4 ? '延長' : '第' + period + '節';
      if (/END_(PERIOD|QUARTER)/i.test(name)) return label + '結束';
      return clock ? label + ' 剩 ' + nflClock(clock) : label;
    }
    if (sport === 'nba') {
      const label = period > 4 ? '加時' + (period > 5 ? period - 4 : '') : '第 ' + period + ' 節';
      if (!Number.isFinite(period) || period < 1) return clock;
      return /END_PERIOD/i.test(name) ? label + '結束' : (label + ' ' + clock).trim();
    }
    if (/EXTRA/i.test(name) && clock) return '加時 ' + clock;
    return clock && clock !== "0'" ? clock : '';
  }

  // 卡片需要的原始欄位（各節比分、球隊數據、足球進球與牌、最新一球）：只留用得到的，其餘丟掉以省記憶體。
  const wanted = new Set(['fieldGoalsMade','fieldGoalsAttempted','threePointFieldGoalsMade','threePointFieldGoalsAttempted','freeThrowsMade','freeThrowsAttempted',
    'rebounds','assists','possessionPct','totalShots','shotsOnTarget','wonCorners','foulsCommitted']);
  function sourceOf(competition, event, sport) {
    return {
      status:competition?.status ?? event.status ?? null,
      competitors:(competition?.competitors ?? []).map(team => ({
        homeAway:team.homeAway, score:team.score, shootoutScore:team.shootoutScore, aggregateScore:team.aggregateScore,
        linescores:(team.linescores ?? []).map(line => ({ displayValue:line?.displayValue, value:line?.value, period:line?.period })),
        statistics:(team.statistics ?? []).filter(stat => wanted.has(stat.name)).map(stat => ({ name:stat.name, displayValue:stat.displayValue })),
        team:{ id:team.team?.id, abbreviation:team.team?.abbreviation }
      })),
      ...(sport === 'football' ? {leg:competition?.leg,series:competition?.series,notes:competition?.notes} : {}),
      situation:sport === 'nfl' ? nflSituation(competition?.situation, competition?.competitors) : competition?.situation?.lastPlay ? { lastPlay:competition.situation.lastPlay } : null,
      details:(competition?.details ?? []).map(item => ({ clock:item.clock, team:item.team, period:item.period, scoringPlay:item.scoringPlay, redCard:item.redCard, yellowCard:item.yellowCard,
        penaltyKick:item.penaltyKick, ownGoal:item.ownGoal, shootout:sport === 'football' ? isShootout(item) : item.shootout,
        athletesInvolved:(item.athletesInvolved ?? []).slice(0,1)
          .map(athlete => ({ displayName:athlete.displayName, team:athlete.team })) }))
    };
  }

  // ESPN 賽程 JSON → 以賽事編號為鍵的簡表。格式不對時丟出錯誤，由呼叫端靜默退回靜態資料。
  function parse(json, sport) {
    if (!Array.isArray(json?.events)) throw new Error('找不到 ESPN 賽程列表');
    const events = new Map();
    for (const event of json.events) {
      if (sport === 'nfl' && Number(event?.season?.type) !== 2) continue;
      const competition = event?.competitions?.[0];
      const sides = ['away','home'].map(side => competition?.competitors?.find(team => team.homeAway === side));
      const type = competition?.status?.type ?? event.status?.type;
      const status = sport === 'nfl' ? nflStatus(type) : statusOf(type);
      if (!event.id || sides.some(side => !side?.team?.id) || status === 'unknown') continue;
      const result = sport === 'football' ? footballResult(competition) : null;
      const scores = result ? result.score : sides.map(side => number(side.score));
      events.set(String(event.id), {
        status,
        endedAt: competition?.endDate ?? event.endDate ?? null,
        score: ['live','final'].includes(status) && scores?.every(value => value !== null) ? scores : null,
        ...(result?.extended ? {extended:true,regulationScore:result.regulationScore} : {}),
        ...(result?.tie ? {tie:result.tie} : {}),
        detail: status === 'live' ? detail(sport, competition?.status ?? event.status) : '',
        teams: sides.map(side => ({ id:String(side.team.id), abbreviation:side.team.abbreviation ?? null })),
        source: sourceOf(competition, event, sport)
      });
    }
    return events;
  }

  // 隊伍必須對得上，才採用這筆即時資料；隊名一律沿用頁面上已由 team-names.json 對照好的中文，不用 ESPN 的英文名。
  function sameTeams(game, event) {
    return ['away','home'].every((side,i) => {
      const known = game[side], seen = event.teams[i];
      if (known?.id != null) return String(known.id) === seen.id;
      return known?.abbreviation != null && known.abbreviation === seen.abbreviation;
    });
  }

  // 回傳要覆蓋在靜態資料上的即時狀態；對不上就回傳 null。
  function overlay(game, event) {
    if (!event || !sameTeams(game,event)) return null;
    const result = { status:event.status, score:event.score, detail:event.detail, source:event.source, endedAt:event.endedAt,
      ...(event.tie ? {tie:event.tie} : {}), ...(event.extended ? {extended:true,regulationScore:event.regulationScore} : {}) };
    if (event.flashscore) result.flashscore = true;
    if (event.disagreement) Object.assign(result,{ disagreement:event.disagreement, scorePending:event.scorePending });
    return result;
  }

  // 靜態資料與即時資料取較新的：狀態只會往前走（未開打 → 進行中 → 已結束）。
  function effective(game, override) {
    if (game.sport === 'nfl' && override && order[override.status] >= order[game.status] &&
        ['live','final'].includes(override.status) && override.score) {
      const nflPeriods = nflLineScores(override.source);
      const sameScore = game.status === override.status && JSON.stringify(game.score) === JSON.stringify(override.score);
      const usedPeriods = sameScore ? {
        quarters:nflPeriods.quarters.map((pair,i) => pair?.every(value => value != null) ? pair : game.nflPeriods?.quarters[i] ?? pair),
        overtime:nflPeriods.overtime ?? game.nflPeriods?.overtime ?? null,
      } : nflPeriods;
      const verificationChanged = !sameScore || JSON.stringify(usedPeriods) !== JSON.stringify(game.nflPeriods);
      return { ...game, status:override.status, score:override.score, liveDetail:override.detail,
        endedAt:override.endedAt ?? game.endedAt, nflPeriods:usedPeriods, nflPeriod:override.source?.status?.period ?? game.nflPeriod,
        nflSituation:override.source?.situation, scoreCheck:verificationChanged ? 'pending' : game.scoreCheck,
        nflStats:sameScore ? game.nflStats : null, nflScoring:sameScore ? game.nflScoring : null };
    }
    if (!override || order[override.status] < order[game.status] ||
        (override.status === game.status && game.status !== 'live' && !override.comparedFootballScore) || override.status === 'scheduled') return game;
    return { ...game, status:override.status, score:override.score ?? game.score, liveDetail:override.detail, endedAt:override.endedAt ?? game.endedAt,
      ...(override.tie ? {tie:override.tie} : {}), ...(override.extended ? {extended:true,regulationScore:override.regulationScore} : {}) };
  }

  // 與上一次「已取得的即時比分」相比，哪一邊的比分變了（[客, 主]）。
  // 沒有上一次（剛載入頁面、第一次取得）時一律不算變動，所以不會閃。
  function changedSides(before, after) {
    const ok = value => Array.isArray(value) && value.length === 2 && value.every(item => finite(item));
    if (!ok(before) || !ok(after)) return [false, false];
    return [Number(before[0]) !== Number(after[0]), Number(before[1]) !== Number(after[1])];
  }


  // ---- 比分變動的提示強度 ----
  // 平常的得分只做「數字本身」淡淡變色；領先易主、勝負關鍵時刻、連續得分、足球進球與紅牌才給整張方塊醒目提示。
  const clockSeconds = text => {
    const value = String(text ?? '').trim();
    const colon = value.match(/^(\d+):(\d{2})(?:\.\d+)?$/);
    if (colon) return Number(colon[1]) * 60 + Number(colon[2]);
    return finite(value) ? Number(value) : null;
  };

  // 勝負關鍵時刻：第 4 節或加時、剩 2 分鐘內、分差 5 分以內。
  function clutch(period, clock, score) {
    const seconds = clockSeconds(clock);
    return Number(period) >= 4 && seconds !== null && seconds <= 120 && Array.isArray(score) && Math.abs(score[0] - score[1]) <= 5;
  }

  // 領先易主：上一次有領先者，這一次領先的是另一隊（平手不算）。
  function leadChange(before, after) {
    const sign = score => Math.sign(score[0] - score[1]);
    return Array.isArray(before) && Array.isArray(after) && sign(before) !== 0 && sign(after) !== 0 && sign(before) !== sign(after);
  }

  // 連續得分：看這個頁面累積的比分紀錄（約每 5 秒一筆），近 windowMs 內一隊淨得 minPoints 分以上、另一隊 0 分。
  // 只能偵測到「跨越更新間隔仍然成立」的連續得分，抓不到就不提示。
  function detectRun(history, windowMs = 150000, minPoints = 8) {
    if (!Array.isArray(history) || history.length < 2) return null;
    const last = history.at(-1);
    const recent = history.filter(item => last.t - item.t <= windowMs);
    const first = recent[0];
    if (!first || first === last) return null;
    const gain = [last.score[0] - first.score[0], last.score[1] - first.score[1]];
    if (gain[0] >= minPoints && gain[1] === 0) return 0;
    if (gain[1] >= minPoints && gain[0] === 0) return 1;
    return null;
  }

  // prev／next：{ score, reds }；next 另帶 status、period、clock；history：頁面累積的比分紀錄（已含本次）。
  // 回傳 { sides:[客,主] 哪邊比分變了, level:'none'|'soft'|'strong', kind }。
  function classify(sport, prev, next, history) {
    const sides = changedSides(prev?.score, next?.score);
    const reds = Number(next?.reds ?? 0) > Number(prev?.reds ?? 0) && prev != null;
    if (sides.some((changed,i) => changed && Number(next.score[i]) < Number(prev.score[i]))) {
      return { sides, level:'strong', kind:'correction' };
    }
    if (sport === 'nfl') {
      if (!sides.some(Boolean)) return { sides, level:'none', kind:null };
      if (leadChange(prev.score,next.score)) return { sides, level:'strong', kind:'lead' };
      const gain = Math.max(...next.score.map((value,i) => value - prev.score[i]));
      if (gain >= 6) return { sides, level:'strong', kind:'touchdown' };
      const seconds = clockSeconds(next.clock);
      if (Number(next.period) >= 4 && seconds !== null && seconds <= 120 && Math.abs(next.score[0] - next.score[1]) <= 8) {
        return { sides, level:'strong', kind:'nfl-clutch' };
      }
      return { sides, level:'soft', kind:gain === 3 ? 'field-goal' : gain === 1 ? 'extra-point' : 'nfl-score' };
    }
    if (sport !== 'nba') {
      if (sides.some(Boolean)) return { sides, level:'strong', kind:'goal' };
      if (reds) return { sides, level:'strong', kind:'red' };
      return { sides, level:'none', kind:null };
    }
    if (!sides.some(Boolean)) return { sides, level:'none', kind:null };
    if (leadChange(prev.score, next.score)) return { sides, level:'strong', kind:'lead' };
    if (clutch(next.period, next.clock, next.score)) return { sides, level:'strong', kind:'clutch' };
    if (detectRun(history) !== null) return { sides, level:'strong', kind:'run' };
    return { sides, level:'soft', kind:'score' };
  }

  function changeReason(result, next, names) {
    const gap = () => Math.abs(next.score[0] - next.score[1]);
    switch (result.kind) {
      case 'correction': return '比分已修正';
      case 'lead': return `反超！${names[next.score[0] > next.score[1] ? 0 : 1]}領先 ${gap()} 分`;
      case 'clutch': {
        const period = Number(next.period) === 4 ? 'Q4' : `延長第 ${next.period - 4} 節`;
        const clock = /^\d:\d{2}/.test(next.clock) ? '0' + next.clock : next.clock;
        return `${period} ${clock}｜分差 ${gap()} 分`;
      }
      case 'nfl-clutch': return `${Number(next.period) === 4 ? '第4節' : '延長'} ${nflClock(String(next.clock))}｜分差 ${gap()} 分`;
      case 'touchdown': return '達陣';
      case 'field-goal': return '射門得分';
      case 'extra-point': return '加分';
      case 'nfl-score': return '得分';
      case 'run': return '分差快速變動';
      case 'goal':
      case 'red': {
        const field = result.kind === 'goal' ? 'scoringPlay' : 'redCard';
        const events = source => (source?.details ?? []).filter(item => item[field] && !item.shootout);
        const prior = events(next.previousSource).map(item => JSON.stringify(item));
        const newest = events(next.source).filter(item => !prior.includes(JSON.stringify(item)))
          .sort((a,b) => Number(b.clock?.value ?? 0) - Number(a.clock?.value ?? 0))[0];
        const minute = newest?.clock?.displayValue;
        const label = result.kind === 'goal' ? '進球' : '紅牌';
        return minute ? `${minute.replace(/'/g,'′')} ${label}` : label;
      }
      default: return '';
    }
  }

  // 足球賽程資料裡的紅牌張數。
  const redCards = source => (source?.details ?? []).filter(item => item.redCard && !item.shootout).length;

  const startTime = game => Date.parse(game.start);
  const hasPendingTeam = game => game.away?.pending || game.home?.pending;

  // 這場比賽現在需要即時查嗎？進行中，或 15 分鐘內開打（含已過開賽時間但靜態資料還沒更新）。
  function due(game, now) {
    if (!game.espnId || hasPendingTeam(game) || !scoreboardAllowed.test(game.provenance?.url ?? '')) return false;
    const age = now - startTime(game);
    if (!Number.isFinite(age) || age > staleAfter) return false;
    return game.status === 'live' || game.status === 'scheduled' && game.timeValid !== false && age >= -leadTime;
  }

  // 需要查的 ESPN 網址（去重）。沒有任何一場需要時回傳空陣列，這時完全不會發出網路請求。
  function targets(games, now) {
    return [...new Set(games.filter(game => due(game,now)).map(game => game.provenance.url))];
  }

  // 第一次載入需要補各節比分的場次：進行中或已結束、尚未取得賽程資料者；回傳要查的網址（去重）。
  function snapshotTargets(games, have) {
    return [...new Set(games.filter(game => game.espnId && !hasPendingTeam(game) &&
      (game.status === 'live' || game.status === 'final' && game.sport !== 'nfl') && !have?.has(game.id) &&
      scoreboardAllowed.test(game.provenance?.url ?? '')).map(game => game.provenance.url))];
  }

  const api = { interval, pinExpired, scoreIsStale, scoreStaleAfter, changeReason, parse, overlay, effective, due, targets, detail, statusOf, changedSides, snapshotTargets, classify, clutch, leadChange, detectRun, clockSeconds, redCards,
    allowed, summaryUrl, summaryCompetition, footballIds, footballLabels, extraFootball, lineScores,
    nflLineScores, nflSituation, nflStatus, nflFinalLabel, footballLineScores,
    footballDetailScores, footballResult, mergeFootballScores, scoringSide, isFirstHalf,
    createFlashscore, matchFlashscore, parseFlashscoreList, parseFlashscoreMatch, selectFlashscore, disagreementGrace };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.Phase1Live = api;
})();
