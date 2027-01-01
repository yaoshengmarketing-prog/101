/* 單場詳細數據：只做資料判斷與組出 HTML 字串，不碰網頁。由 app.js 呼叫，scripts/test-detail.mjs 離線測試。
   資料由訪客的瀏覽器直接向 ESPN 公開的單場資料取得，不經過本站伺服器，不需要金鑰。 */
(() => {
  'use strict';

  const finite = value => (typeof value === 'number' || typeof value === 'string' && value.trim()) && Number.isFinite(Number(value));
  const num = value => finite(value) ? Number(value) : null;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const sides = ['away','home'];
  const live = globalThis.Phase1Live;

  // 只允許向白名單上的聯賽查詢單場資料。
  const nbaSummary = /^https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/basketball\/nba\/summary\?event=\d+$/;
  const allowed = { test:value => nbaSummary.test(value) || /\/summary\?event=\d+$/.test(value) && live.allowed(value) };

  function url(game, league) {
    if (!game || !/^\d+$/.test(String(game.espnId ?? ''))) return null;
    return league?.sport === 'nba' || league?.id === 'nba'
      ? `https://site.api.espn.com/apis/site/v2/sports/basketball/nba/summary?event=${game.espnId}`
      : live.summaryUrl(game,league);
  }

  const stateOf = type => type?.state === 'in' ? 'live' : type?.state === 'post' ? 'final' : type?.state === 'pre' ? 'scheduled' : 'unknown';

  function statMap(team) {
    const map = {};
    for (const stat of team?.statistics ?? []) map[stat.name] = stat.displayValue;
    return map;
  }
  const pair = value => {
    const [made, attempted] = String(value ?? '').split('-').map(Number);
    return Number.isFinite(made) && Number.isFinite(attempted) ? { made, attempted } : null;
  };

  // 取姓氏（去掉 Jr./Sr./II/III），與常見中文球評寫法一致。
  function surname(name) {
    const parts = String(name ?? '').trim().split(/\s+/).filter(part => !/^(jr\.?|sr\.?|ii|iii|iv|v)$/i.test(part));
    return parts.at(-1) ?? '';
  }

  function nbaStats(teams) {
    return sides.map(side => {
      const raw = statMap(teams.find(team => team.homeAway === side));
      const fg = pair(raw['fieldGoalsMade-fieldGoalsAttempted']);
      const three = pair(raw['threePointFieldGoalsMade-threePointFieldGoalsAttempted']);
      const ft = pair(raw['freeThrowsMade-freeThrowsAttempted']);
      // 兩分球 = 總投籃 − 三分球
      const two = fg && three ? { made:fg.made - three.made, attempted:fg.attempted - three.attempted } : null;
      return {
        two, three, ft,
        rebounds:num(raw.totalRebounds), offRebounds:num(raw.offensiveRebounds),
        turnovers:num(raw.totalTurnovers ?? raw.turnovers),
        assists:num(raw.assists), steals:num(raw.steals), blocks:num(raw.blocks)
      };
    });
  }

  function nbaPlay(json, ids) {
    const names = new Map();
    for (const team of json.boxscore?.players ?? [])
      for (const group of team.statistics ?? [])
        for (const row of group.athletes ?? []) if (row.athlete?.id) names.set(String(row.athlete.id), row.athlete.displayName);
    const play = [...(json.plays ?? [])].reverse().find(item => item.scoringPlay && [1,2,3].includes(Number(item.scoreValue)));
    if (!play) return null;
    const side = ids.indexOf(String(play.team?.id));
    return {
      side:side < 0 ? null : side,
      period:num(play.period?.number),
      clock:String(play.clock?.displayValue ?? ''),
      player:surname(names.get(String(play.participants?.[0]?.athlete?.id))), athleteId:play.participants?.[0]?.athlete?.id,
      points:Number(play.scoreValue),
      text:String(play.text ?? '')
    };
  }

  function soccerStats(teams) {
    return sides.map(side => {
      const raw = statMap(teams.find(team => team.homeAway === side));
      return {
        possession:num(raw.possessionPct), shots:num(raw.totalShots), onTarget:num(raw.shotsOnTarget),
        corners:num(raw.wonCorners), fouls:num(raw.foulsCommitted), yellow:num(raw.yellowCards), red:num(raw.redCards)
      };
    });
  }

  function soccerEvents(json, ids) {
    if (!Array.isArray(json.keyEvents)) return null;
    const events = [];
    for (const event of json.keyEvents) {
      if (event.shootout || Number(event.period?.number ?? event.period) === 5 ||
          /shootout/i.test(event.type?.type ?? '')) continue;
      const kind = String(event.type?.type ?? '');
      const text = String(event.text ?? '');
      const side = ids.indexOf(String(event.team?.id));
      const player = event.participants?.[0]?.athlete?.displayName ?? '';
      let label = null;
      if (event.scoringPlay) label = /own-goal/.test(kind) || /own goal/i.test(text) ? 'own' : /penalty/.test(kind) || /penalty/i.test(text) ? 'penalty' : 'goal';
      else if (/red-card/.test(kind)) label = 'red';
      else if (/yellow-card/.test(kind)) label = 'yellow';
      if (!label || side < 0) continue;
      events.push({ side, label, minute:String(event.clock?.displayValue ?? ''), player });
    }
    return events;
  }

  function soccerResult(model, competition) {
    const {score, periods, tie, extended, regulationScore} = live.footballResult(competition);
    return { ...model, scores:score, teams:model.teams.map((team,i) => ({...team,score:score?.[i] ?? null})),
      periodScores:periods, tie, extended, regulationScore };
  }

  // ESPN 單場 JSON → 簡表。格式不對時丟出錯誤，由呼叫端靜默保留舊畫面。
  function parse(json, sport) {
    const competition = json?.header?.competitions?.[0];
    const competitors = sides.map(side => competition?.competitors?.find(team => team.homeAway === side));
    if (!competition || competitors.some(team => !team?.team?.id) ||
        sport === 'nba' && !Array.isArray(json.boxscore?.teams)) throw new Error('找不到 ESPN 單場資料');
    const status = competition.status ?? {};
    const state = stateOf(status.type);
    if (state === 'unknown') throw new Error('ESPN 單場狀態不明');
    const ids = competitors.map(team => String(team.team.id));
    const model = {
      sport, state,
      statusName:String(status.type?.name ?? ''),
      period:num(status.period),
      clock:String(status.displayClock ?? ''),
      detail:String(status.type?.detail ?? ''),
      teams:competitors.map(team => ({
        id:String(team.team.id), abbreviation:team.team.abbreviation ?? null,
        score:num(team.score),
        periods:sport === 'nba' ? live.lineScores(team.linescores) : []
      })),
      scores:null
    };
    model.scores = model.teams.every(team => team.score !== null) ? model.teams.map(team => team.score) : null;
    if (sport === 'nba') {
      model.stats = nbaStats(json.boxscore.teams);
      model.play = nbaPlay(json, ids);
    } else {
      model.stats = Array.isArray(json.boxscore?.teams) ? soccerStats(json.boxscore.teams) : null;
      model.events = soccerEvents(json, ids);
      return soccerResult(model,competition);
    }
    return model;
  }

  // ---- ESPN 賽程（scoreboard）→ 同一種簡表 ----
  // 賽程有 NBA 各節比分、球隊數據與足球進球、紅黃牌。
  const named = (list, name) => num(list?.find(item => item?.name === name)?.displayValue);
  const madePair = (list, made, attempted) => {
    const m = named(list, made), a = named(list, attempted);
    return m != null && a != null ? { made:m, attempted:a } : null;
  };

  // 賽程上的「最新一球」（situation.lastPlay）只在比賽進行中才可能有；格式不固定，抓不到就回傳 null。
  function playFromSituation(situation, ids, fallbackClock) {
    const last = situation?.lastPlay;
    const text = String(last?.text ?? '');
    if (!last || !text) return null;
    const made = text.match(/^(.+?) makes /i);
    const points = Number(last.scoreValue) > 0 ? Number(last.scoreValue) : made ? (/three point/i.test(text) ? 3 : /free throw/i.test(text) ? 1 : 2) : 0;
    if (!points) return null;
    const name = last.athletesInvolved?.[0]?.displayName ?? last.participants?.[0]?.athlete?.displayName ?? made?.[1];
    const side = ids.indexOf(String(last.team?.id));
    const athleteId = last.athletesInvolved?.[0]?.id ?? last.participants?.[0]?.athlete?.id;
    return { side:side < 0 ? null : side, period:num(last.period?.number), clock:String(last.clock?.displayValue ?? fallbackClock ?? ''), player:surname(name), athleteId, points, text };
  }

  function fromScoreboard(source, sport) {
    const competitors = sides.map(side => source?.competitors?.find(team => team.homeAway === side));
    if (competitors.some(team => !team?.team?.id)) throw new Error('賽程資料缺隊伍');
    const status = source.status ?? {};
    const state = stateOf(status.type);
    if (state === 'unknown') throw new Error('賽程狀態不明');
    const ids = competitors.map(team => String(team.team.id));
    const model = {
      sport, state, statusName:String(status.type?.name ?? ''), period:num(status.period), clock:String(status.displayClock ?? ''),
      detail:String(status.type?.detail ?? ''),
      teams:competitors.map(team => ({ id:String(team.team.id), abbreviation:team.team.abbreviation ?? null,
        score:num(team.score), periods:sport === 'nba' ? live.lineScores(team.linescores) : [] })),
      scores:null, stats:null, play:null, events:[]
    };
    model.scores = model.teams.every(team => team.score !== null) ? model.teams.map(team => team.score) : null;
    if (sport === 'nba') {
      model.stats = competitors.map(team => {
        const list = team.statistics ?? [];
        const fg = madePair(list, 'fieldGoalsMade', 'fieldGoalsAttempted'), three = madePair(list, 'threePointFieldGoalsMade', 'threePointFieldGoalsAttempted');
        return { two:fg && three ? { made:fg.made - three.made, attempted:fg.attempted - three.attempted } : null, three, ft:madePair(list, 'freeThrowsMade', 'freeThrowsAttempted'),
          rebounds:named(list, 'rebounds'), offRebounds:null, turnovers:null, assists:named(list, 'assists'), steals:null, blocks:null };
      });
      if (state === 'live') model.play = playFromSituation(source.situation, ids, model.clock);
    } else {
      model.events = soccerEvents({ keyEvents:Array.isArray(source.details) ? source.details.filter(item => !item.shootout).map(item => ({
        type:{ type:item.redCard ? 'red-card' : item.yellowCard ? 'yellow-card' : item.ownGoal ? 'own-goal' : item.penaltyKick ? 'penalty' : 'goal' },
        scoringPlay:item.scoringPlay, clock:item.clock, text:'',
        team:item.scoringPlay ? { id:ids[live.scoringSide(item,ids)] } : item.team,
        participants:item.athletesInvolved?.[0] ? [{ athlete:item.athletesInvolved[0] }] : []
      })) : null }, ids);
      model.stats = competitors.map(team => {
        const list = team.statistics ?? [];
        return { possession:named(list, 'possessionPct'), shots:named(list, 'totalShots'), onTarget:named(list, 'shotsOnTarget'), corners:named(list, 'wonCorners'),
          fouls:named(list, 'foulsCommitted'), yellow:named(list,'yellowCards'), red:named(list,'redCards') };
      });
      return soccerResult(model,source);
    }
    return model;
  }

  // 還沒取得賽程時，沿用靜態資料的總分及各節比分。
  function fromGame(game, sport) {
    const state = game.status === 'live' ? 'live' : game.status === 'final' ? 'final' : 'scheduled';
    const teams = sides.map((side, i) => ({ id:game[side]?.id != null ? String(game[side].id) : null,
      abbreviation:game[side]?.abbreviation ?? null, score:state === 'scheduled' ? null : num(game.score?.[i]), periods:[] }));
    return { sport, state, statusName:'', period:null, clock:'', detail:'', midText:game.liveDetail ?? '', teams,
      scores:teams.every(team => team.score !== null) ? teams.map(team => team.score) : null, periodScores:game.periodScores ?? null,
      ...(sport === 'nfl' ? { period:game.nflPeriod, nflPeriods:game.nflPeriods, nflSituation:game.nflSituation } : {}),
      tie:game.tie, extended:game.extended, regulationScore:game.regulationScore, stats:null, play:null,
      events:sport === 'football' ? null : [] };
  }

  // 賽程資料負責比分與節數；展開數據後取得的單場資料補上完整數據與最新一球。
  function merge(base, summary) {
    if (!summary || summary.sport !== base.sport || summary.teams.some((team, i) => {
      const known = base.teams[i];
      if (base.sport === 'football' && known.id != null) return team.id !== known.id;
      return known.abbreviation && team.abbreviation !== known.abbreviation;
    })) return base;
    const fill = (current, fallback) => Array.from({ length:Math.max(current.length, fallback.length) },
      (_, i) => current[i] ?? fallback[i] ?? null);
    const result = { ...base, teams:base.teams.map((team, i) =>
      ({ ...team, periods:fill(team.periods, summary.teams[i].periods) })) };
    if (base.sport === 'nba') {
      if (summary.stats) result.stats = summary.stats;
      result.play = summary.play ?? base.play;
    } else {
      if (summary.events && (!base.events || summary.events.length > base.events.length)) result.events = summary.events;
      if (summary.stats) result.stats = base.stats?.map((row,i) => ({...row,
        yellow:row.yellow ?? summary.stats[i].yellow, red:row.red ?? summary.stats[i].red,
      })) ?? summary.stats;
      result.periodScores = live.mergeFootballScores(summary.periodScores, base.periodScores);
      if (summary.tie?.aggregate || !base.tie) result.tie = summary.tie ?? base.tie;
      result.extended = base.extended || summary.extended;
      result.regulationScore = summary.regulationScore ?? base.regulationScore;
    }
    return result;
  }

  // 隊伍必須對得上才採用（與 live.js 同一套規則）。
  function matches(game, model) {
    return sides.every((side, i) => {
      const known = game[side], seen = model.teams[i];
      if (known?.id != null) return String(known.id) === seen.id;
      return known?.abbreviation != null && known.abbreviation === seen.abbreviation;
    });
  }

  // ---- 畫面 ----
  const periodLabel = (period, short) => period > 4 ? (short ? 'OT' + (period > 5 ? period - 4 : '') : '加時' + (period > 5 ? period - 4 : '')) : (short ? String(period) : '第' + period + '節');
  const padClock = clock => /^\d:\d\d$/.test(clock) ? '0' + clock : clock;

  function middle(model) {
    if (model.sport === 'nfl') {
      return [model.state === 'final' ? live.nflFinalLabel(model.scores,model.nflPeriods,model.period) : model.midText ?? '', ''];
    }
    if (model.state === 'final') return ['完賽', ''];
    if (/HALFTIME/i.test(model.statusName)) return ['中場休息', ''];
    if (/DELAY|SUSPEND/i.test(model.statusName)) return ['比賽暫停', ''];
    if (/SHOOTOUT/i.test(model.statusName)) return ['點球大戰', ''];
    if (model.midText) return [model.midText, ''];
    if (model.sport === 'nba') {
      if (!(model.period >= 1)) return ['', ''];
      if (/END_PERIOD/i.test(model.statusName)) return [periodLabel(model.period) + '結束', ''];
      return [periodLabel(model.period), padClock(model.clock)];
    }
    return [/EXTRA/i.test(model.statusName) ? '加時' : '', model.clock && model.clock !== "0'" ? model.clock : ''];
  }

  function scoreDifference(model) {
    if (model.sport === 'football' && model.state === 'final' && model.extended) {
      const regulation = footballRegulation(model);
      return regulation ? regulation[0] - regulation[1] : null;
    }
    if (!model.scores) return null;
    const [away, home] = model.scores;
    const [awayKicks, homeKicks] = model.periodScores?.shootout ?? [];
    if (away === home && model.state === 'final' && awayKicks != null && homeKicks != null) return awayKicks - homeKicks;
    return away - home;
  }

  function leader(model, names) {
    if (model.tie) return '';
    const difference = scoreDifference(model);
    if (difference == null) return '';
    const final = model.state === 'final';
    if (difference === 0) return final ? (model.sport === 'nba' ? '雙方同分' : '和局') : '目前平手';
    return `${names[difference > 0 ? 0 : 1]}<small>${final ? '獲勝' : '領先'}</small>`;
  }

  const completeScore = values => values?.length === 2 &&
    values.every(value => Number.isInteger(value) && value >= 0);

  function footballRegulation(model) {
    return model.sport === 'football' && model.state === 'final' && model.extended &&
      completeScore(model.regulationScore) ? model.regulationScore : null;
  }

  function footballExtraScore(model) {
    if (!footballRegulation(model) || !completeScore(model.scores)) return '';
    const kicks = model.periodScores?.shootout;
    return `<small class="score-extra">（加時 ${model.scores.join(':')}${completeScore(kicks) ? '，點球 ' + kicks.join(':') : ''}）</small>`;
  }

  function tieScore(model, names, {showRegulation = true} = {}) {
    if (model.sport !== 'football' || model.state === 'scheduled' || !model.tie && !model.extended) return '';
    const pair = values => values?.every(value => value != null) ? values.join('–') : '';
    const aggregate = pair(model.tie?.aggregate);
    const shootout = pair(model.periodScores?.shootout);
    const regulation = footballRegulation(model);
    const extendedFinal = model.extended && model.state === 'final';
    const score = pair(model.scores);
    const winner = model.tie?.winner;
    const lines = [
      regulation ? showRegulation && `本場比分 ${regulation.join(' : ')}${footballExtraScore(model)}` :
        score && `本場比分 ${score}${extendedFinal ? '（延長）' : ''}`,
      extendedFinal && !regulation && '階段待確認',
      model.extended && model.state === 'live' && pair(model.regulationScore) && `正規 ${pair(model.regulationScore)}`,
      aggregate && `兩回合總比分 ${aggregate}`,
      !regulation && shootout && `點球 ${shootout}`,
      winner != null && model.state === 'final' && `晉級：${names[winner]}`
    ].filter(Boolean);
    return lines.length ? `<p class="gd-tie">${lines.join('｜')}</p>` : '';
  }

  function scoreSummary(model, names, unit = ' 球', localized = false) {
    const regulation = footballRegulation(model);
    if (model.tie && !regulation) return '';
    const [a, b] = regulation ?? model.scores ?? [];
    const difference = scoreDifference(model);
    const diff = difference == null ? '–' : difference === 0 ? '平手' : `${names[difference > 0 ? 0 : 1]}${model.state === 'final' ? (localized ? '勝分' : '贏') : '領先'} ${Math.abs(difference)}${unit}`;
    return `<p class="gd-sum">加總 ${a == null ? '–' : a + b}｜${diff}</p>`;
  }

  function scoreTable(model, names, headers, cells, unit, localized) {
    const regulation = footballRegulation(model);
    const row = (team, i) => `<tr><th scope="row">${names[i]}</th><td class="gd-total" data-score-side="${sides[i]}">${regulation?.[i] ?? team.score ?? '–'}</td>${
      cells[i].map(value => `<td>${value ?? '–'}</td>`).join('')}</tr>`;
    return `<div class="gd-periods"><table class="gd-table"><thead><tr>${
      ['隊名','總分',...headers].map(label => `<th scope="col">${label}</th>`).join('')
    }</tr></thead><tbody>${model.teams.map(row).join('')}</tbody></table>
      ${scoreSummary(model,names,unit,localized)}</div>`;
  }

  function quarterCells(team, model) {
    const periods = model.state === 'live' && model.period >= 1 ? team.periods.slice(0,model.period) : team.periods;
    // 所有加時合計為單一 OT 欄，保留手機上完整的七欄。
    const overtime = periods.slice(4).filter(value => value != null);
    return [periods[0], periods[1], periods[2], periods[3], overtime.length ? overtime.reduce((sum, value) => sum + value, 0) : null];
  }

  function periods(model, hideMissing = false) {
    if (model.sport === 'nfl') {
      const { quarters, overtime } = model.nflPeriods ?? {};
      const headers = ['第1節','第2節','第3節','第4節'];
      const columns = headers.map((_,i) => quarters?.[i]);
      if (['live','final'].includes(model.state) && (overtime?.some(value => value != null) || model.period > 4)) {
        headers.push('延長');
        columns.push(overtime);
      }
      return { headers, cells:model.teams.map((_,i) => columns.map(score => score?.[i])) };
    }
    if (model.sport === 'nba') return {
      headers:['第一節','第二節','第三節','第四節','OT'],
      cells:model.teams.map(team => quarterCells(team,model))
    };
    const { firstHalf, secondHalf, extraTime, shootout } = model.periodScores ?? {};
    const columns = [['上半',firstHalf],['下半',secondHalf]].filter(([,score]) => !hideMissing || score?.every(value => value != null));
    if (extraTime) columns.push(['延長',extraTime]);
    if (shootout) columns.push(['點球',shootout]);
    return { headers:columns.map(([label]) => label), cells:model.teams.map((_,i) => columns.map(([,scores]) => scores?.[i])) };
  }

  function nflPeriodTable(model, names, desktop = false) {
    if (!desktop && model.state === 'scheduled') return '';
    const { headers,cells } = periods(model);
    const current = index => model.state === 'live' && Math.min(model.period,5) === index ? ' class="nfl-current-period"' : '';
    const columns = headers.map((label,i) => `<th scope="col"${current(i+1)}>${label}</th>`).join('');
    const row = (team,i) => `<tr${desktop ? ' aria-label="' + names[i] + '"' : ''}>${
      desktop ? '' : `<th scope="row">${names[i]}</th><td class="gd-total" data-score-side="${sides[i]}">${team.score ?? '–'}</td>`
    }${cells[i].map((value,j) => `<td${current(j+1)}>${value ?? '–'}</td>`).join('')}</tr>`;
    const rows = model.state === 'scheduled' ? `<tr>${headers.map(() => '<td>–</td>').join('')}</tr>` : model.teams.map(row).join('');
    const firstHalf = globalThis.Phase1Format?.nflPeriodTotal(model.nflPeriods,2);
    return `<div class="nfl-periods${desktop ? ' nfl-periods-row' : ' gd-periods'}"><table class="${desktop ? 'nfl-periods-table' : 'gd-table'}" aria-label="各節比分">
      <thead><tr>${desktop ? '' : '<th scope="col">球隊</th><th scope="col">總分</th>'}${columns}</tr></thead>
      <tbody>${rows}</tbody></table>${desktop ? '' : `<p class="gd-sum">上半場 ${firstHalf?.join('–') ?? '–'}</p>`}</div>`;
  }

  function periodTable(model, names, {hideMissingPeriods, localized}) {
    if (model.sport === 'nfl') return nflPeriodTable(model,names);
    if (model.state === 'scheduled') return '';
    const { headers,cells } = periods(model,hideMissingPeriods);
    if (!headers.length) return '';
    const nba = model.sport === 'nba';
    if (nba && !cells.some(row => row.some(value => value != null))) return '';
    return scoreTable(model,names,localized && nba ? [...headers.slice(0,4),'延長'] : headers,cells,nba ? '' : ' 球',localized);
  }

  function nbaPlayLine(model, names, localized, translatedName) {
    const play = model.play;
    if (!play) return '';
    const action = play.points === 3 ? '三分球進球' : play.points === 1 ? '罰球命中' : '進球';
    const when = model.state === 'final' && play.period ? periodLabel(play.period) + ' ' + play.clock : play.clock;
    const player = localized ? translatedName : play.player;
    return `<p class="gd-play"><span class="gd-tag">最新一球</span> ${esc(when)} ${play.side == null ? '' : names[play.side] + ' '}${player ? esc(player) + ' ' : ''}${action}</p>`;
  }

  // 最新進球／一球的一行文字（不含標籤），列表小方塊也用。足球取最後一個進球。
  function playText(model, names) {
    if (model.sport === 'nba') {
      const play = model.play;
      if (!play) return '';
      const action = play.points === 3 ? '三分球進球' : play.points === 1 ? '罰球命中' : '進球';
      const when = model.state === 'final' && play.period ? periodLabel(play.period) + ' ' + play.clock : play.clock;
      return `${esc(when)} ${play.side == null ? '' : names[play.side] + ' '}${esc(play.player)} ${action}`;
    }
    const goal = [...(model.events ?? [])].reverse().find(event => ['goal','penalty','own'].includes(event.label));
    return goal ? `${esc(goal.minute)} ${names[goal.side]} ${esc(surname(goal.player))} ${eventText[goal.label]}` : '';
  }

  const pct = (made, attempted) => attempted > 0 ? Math.round(made / attempted * 100) : null;
  const bar = (percent, strong, side) => `<span class="gd-bar gd-bar-${side}${strong ? ' strong' : ''}" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, percent ?? 0))}%"></i></span>`;

  // 命中型數據：命中／出手 ＋ 命中率與長條（長條向中間長，較高的一方用主色）。兩邊都沒有資料就整列不出現。
  function shootingRow(label, values) {
    if (values.every(value => !value)) return '';
    const percents = values.map(value => value ? pct(value.made, value.attempted) : null);
    return `<div class="gd-row"><div class="gd-label">${label}</div>${sides.map((side, i) => {
      const value = values[i];
      const strong = percents[i] != null && percents[i] >= Math.max(...percents.map(item => item ?? -1));
      return value ? `<div class="gd-cell gd-${side}"><span class="gd-num">${value.made}/${value.attempted}<b>${percents[i] == null ? '–' : percents[i] + '%'}</b></span>${bar(percents[i], strong, side)}</div>`
        : `<div class="gd-cell gd-${side}"><span class="gd-num">–</span></div>`;
    }).join('')}</div>`;
  }

  // 一般數字：左右各一個數字；plain 時一行呈現（左數字、中間名稱、右數字），其餘附比例長條。兩邊都沒有資料就整列不出現。
  function numberRow(label, values, options = {}) {
    if (values.every(value => value == null)) return '';
    const known = values.every(value => value != null);
    const total = known ? values[0] + values[1] : 0;
    const cells = sides.map((side, i) => {
      const value = values[i];
      const share = known && total > 0 ? value / total * 100 : 0;
      const strong = known && value >= Math.max(...values);
      return `<div class="gd-cell gd-${side}"><span class="gd-num">${value == null ? '–' : value + (options.percent ? '%' : '')}</span>${
        known && !options.plain ? bar(options.percent ? value : share, strong, side) : ''}</div>`;
    });
    const name = `<div class="gd-label">${label}</div>`;
    return options.plain ? `<div class="gd-row gd-plain">${cells[0]}${name}${cells[1]}</div>` : `<div class="gd-row">${name}${cells.join('')}</div>`;
  }

  const standardDetail = (title,caption,body,attributes,className = '') =>
    `<details${className ? ' class="'+className+'"' : ''} ${attributes}><summary>${title}${caption}</summary>${body}</details>`;

  function statsBox(rows, disclosure, caption = '', renderDetail = standardDetail) {
    const body = rows.join('');
    return body.trim() ? renderDetail('數據',caption,body,disclosure,'gd-stats') : '';
  }

  function nbaStatsHtml(model, disclosure, caption, renderDetail) {
    if (!model.stats) return '';
    const [a, b] = model.stats;
    const pick = key => [a[key], b[key]];
    return statsBox([shootingRow('兩分球', pick('two')), shootingRow('三分球', pick('three')), shootingRow('罰球', pick('ft')),
      numberRow('籃板', pick('rebounds'), { plain:true }), numberRow('進攻籃板', pick('offRebounds'), { plain:true }), numberRow('失誤', pick('turnovers'), { plain:true }),
      numberRow('助攻', pick('assists'), { plain:true }), numberRow('抄截', pick('steals'), { plain:true }), numberRow('阻攻', pick('blocks'), { plain:true })],
    disclosure, caption, renderDetail);
  }

  function soccerStatsHtml(model, disclosure, caption, renderDetail) {
    if (!model.stats && !model.events) return '';
    const pick = key => sides.map((_,i) => model.stats?.[i]?.[key]);
    const cards = label => pick(label).map((value,i) => value ?? model.events?.filter(event =>
      event.side === i && event.label === label).length);
    return statsBox([numberRow('控球率', pick('possession').map(value => value == null ? null : Math.round(value)), { percent:true }),
      numberRow('射門', pick('shots')), numberRow('射正', pick('onTarget')), numberRow('角球', pick('corners')),
      numberRow('犯規', pick('fouls'), { plain:true }), numberRow('黃牌', cards('yellow'), { plain:true }), numberRow('紅牌', cards('red'), { plain:true })],
    disclosure, caption, renderDetail);
  }

  const eventText = { goal:'進球', penalty:'點球進球', own:'烏龍球', yellow:'黃牌', red:'紅牌' };
  function timeline(model, names, disclosure, caption = '', renderDetail = standardDetail) {
    if (model.state === 'scheduled' || !model.events?.length) return '';
    const rows = model.events.map(event => `<li class="gd-ev gd-ev-${sides[event.side]}"><span class="gd-min">${esc(event.minute)}</span><span>${names[event.side]} ${esc(event.player)} ${eventText[event.label]}</span></li>`);
    const body = `<ol class="gd-events">${rows.join('')}</ol>`;
    return disclosure ? renderDetail('進球與牌',caption,body,disclosure,'gd-stats gd-timeline') : body;
  }

  /* 各區塊分開輸出，列表卡片與「我的看板」面板自行組版。
     options：awayHtml／homeHtml 是已經跳脫過的中文隊名；disclosure／eventsDisclosure 是 <details> 的屬性字串（含展開狀態）；
     records 是兩隊戰績文字（已跳脫，可省略），有傳入時會顯示客／主。 */
  function parts(model, options) {
    const names = [options.awayHtml, options.homeHtml];
    const [middleTop, middleBottom] = options.middle ?? middle(model);
    const scheduled = model.state === 'scheduled';
    const regulation = footballRegulation(model);
    const score = i => regulation?.[i] ?? model.teams[i].score ?? '–';
    const record = i => options.records?.[i] ? `<small class="gd-rec">${options.records[i]}</small>` : '';
    const side = i => `<div class="gd-side gd-${sides[i]}">
      ${options.records ? `<span class="gd-ha">${i ? '主' : '客'}</span>` : ''}
      <div class="gd-name">${names[i]}</div>${record(i)}${options.badges?.[i] ?? ''}
      ${scheduled ? '' : `<div class="gd-score" data-score-side="${sides[i]}" aria-label="${i ? '主隊' : '客隊'} ${score(i)} 分">${score(i)}</div>`}
      </div>`;
    const lead = leader(model, names);
    const nba = model.sport === 'nba', nfl = model.sport === 'nfl';
    return {
      lead:lead && !scheduled ? `<p class="gd-lead">${lead}</p>` : '',
      board:`<div class="gd-board">${side(0)}<div class="gd-mid"><b>${esc(middleTop)}</b><span>${esc(middleBottom)}</span></div>${side(1)}</div>`,
      play:nba ? nbaPlayLine(model, names, options.localized, options.playName) : (playText(model, names) ? `<p class="gd-play"><span class="gd-tag">最新進球</span> ${playText(model, names)}</p>` : ''),
      playText:playText(model, names),
      recent:nba || nfl ? '' : recentEvents(model, names),
      table:periodTable(model,names,options),
      tie:tieScore(model,names,options),
      stats:nfl ? '' : nba ? nbaStatsHtml(model, options.disclosure, options.statsCaption, options.renderDetail) :
        soccerStatsHtml(model, options.disclosure, options.statsCaption, options.renderDetail),
      events:nba || nfl ? '' : timeline(model, names, options.eventsDisclosure ?? '',options.eventsCaption, options.renderDetail)
    };
  }

  // 足球：最近幾筆進球與牌（新的在上），看板大方塊用。
  function recentEvents(model, names, limit = 4) {
    const rows = [...(model.events ?? [])].reverse().slice(0, limit).map(event => `<li class="gd-ev gd-ev-${sides[event.side]}"><span class="gd-min">${esc(event.minute)}</span><span>${names[event.side]} ${esc(surname(event.player))} ${eventText[event.label]}</span></li>`);
    return rows.length ? `<ul class="gt-events">${rows.join('')}</ul>` : '';
  }

  function render(model, options) {
    const p = parts(model, { ...options, eventsDisclosure:options.eventsDisclosure ?? '' });
    const body = model.sport === 'nba' ? p.play + p.table + p.stats : p.table + (p.events || timeline(model, [options.awayHtml, options.homeHtml], '')) + p.stats;
    return `${p.lead}\n      ${p.board}${p.tie}\n      ${body}`;
  }

  const nflStatLabels = {
    totalYards:'總碼數', netPassingYards:'傳球碼', rushingYards:'跑球碼', thirdDownEff:'第3檔成功率',
    fourthDownEff:'第4檔成功率', redZoneAttempts:'紅區攻勢', possessionTime:'控球時間', turnovers:'失誤',
    interceptions:'被抄截', totalPenaltiesYards:'犯規次數－罰碼',
  };
  const nflDash = '–';
  const nflPrice = (prices, fields) => fields.some(([key]) => num(prices?.[key]) !== null) ? fields.map(([key,label]) =>
    `<span class="nfl-price">${label} ${num(prices?.[key]) === null ? nflDash : Number(prices[key]).toFixed(2)}</span>`).join(' ') : nflDash;
  const nflTeamFields = [['away','客'],['home','主']];
  const nflTotalFields = [['over','大'],['under','小']];
  const nflMarketResult = result => result ? `<small class="nfl-market-result">${esc(result)}</small>` : '';
  function nflTable(headers, rows, label) {
    return `<div class="table-wrap"><table class="tbl nfl-table" aria-label="${esc(label)}"><thead><tr>${
      headers.map(header => `<th scope="col">${header}</th>`).join('')
    }</tr></thead><tbody>${rows.map(row =>
      `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  function nflMarketTable(label, headings, rows) {
    return `<table class="nfl-mini-odds" aria-label="${esc(label)}"><thead><tr><td></td>${
      headings.map(heading => `<th scope="col">${heading}</th>`).join('')
    }</tr></thead><tbody>${['運彩','國際'].map((source,i) => `<tr><th scope="row">${source}</th>${
      rows[i].map(value => `<td>${value || nflDash}</td>`).join('')
    }</tr>`).join('')}</tbody></table>`;
  }

  function nflMiniOdds(game, names, includeMoneyline = false) {
    const format = globalThis.Phase1Format;
    const value = (market, result = market?.result) => {
      if (!market) return '';
      return `<span class="nfl-market-value">${market.team ?
        `<span class="nfl-market-team">${esc(market.team)}</span> ` : ''}<b>${esc(market.line)}</b></span>${nflMarketResult(result)}`;
    };
    const rows = format.marketDetails(game,{names,compact:!includeMoneyline}).map((row,i) => [
      value(row?.spread),
      value(row?.total,game.status === 'live' ? '' : row?.total?.result),
      ...(includeMoneyline ? [`<span class="nfl-moneyline-value">${nflPrice(game.odds?.[i ? 'international' : 'taiwan']?.moneyline,nflTeamFields)}</span>`+
        nflMarketResult(row?.moneylineResult)] : []),
    ]);
    return nflMarketTable('全場盤口',['讓分','大小',...(includeMoneyline ? ['不讓分'] : [])],rows);
  }

  function nflFirstOdds(game, home) {
    const market = game.odds?.taiwan;
    const changed = field => {
      const first = num(market?.open?.[field]), current = num(market?.[field]);
      return first !== null && current !== null && first !== current ? first : null;
    };
    const spread = changed('spread'), total = changed('total');
    if (spread === null && total === null) return '';
    const format = globalThis.Phase1Format;
    const lines = [
      spread === null ? '' : esc(home) + ' ' + format.nflSpreadLine(spread),
      total === null ? '' : '大小 ' + format.nflNumber(total),
    ].filter(Boolean);
    return `<p class="nfl-first-odds">運彩首次盤口 ${lines.join('、')}</p>`;
  }

  function nflOdds(game, names, { disclosure, notice, firstRecordHome, full = false, bottomDetail }) {
    const format = globalThis.Phase1Format;
    const groups = format.nflExtraMarkets(game).map(({label,rows}) => {
      const markets = rows.filter(({field}) => field !== 'moneyline');
      const bySource = [0,1].map(source => markets.map(({field,rows}) => rows[source].map(({line,prices,outcome}) => {
        const value = num(line) === null ? '' : field === 'spread'
          ? esc(names[1]) + ' ' + format.nflSpreadLine(line) : format.nflNumber(line);
        const price = nflPrice(prices,field === 'total' ? nflTotalFields : nflTeamFields);
        return value || price !== nflDash ? `<div>${value || nflDash}${
          price === nflDash ? '' : `<small class="nfl-market-price">${price}</small>`
        }${nflMarketResult(outcome)}</div>` : '';
      }).join('')));
      if (!bySource.some(row => row.some(Boolean))) return '';
      return `<section><h4>${label}</h4>${nflMarketTable(label,markets.map(row => row.title),bySource)}</section>`;
    }).join('');
    const heading = '半場與節次盤口';
    const extra = full && bottomDetail ? (groups ? bottomDetail('<h3>'+heading+'</h3>'+groups) : '') :
      `<details ${disclosure}><summary>${heading}</summary>${groups || '<p class="muted">–</p>'}</details>`;
    return `<div class="nfl-detail-odds">${nflMiniOdds(game,names,full)}${nflFirstOdds(game,firstRecordHome)}${notice ?? ''}${extra}</div>`;
  }

  function nflPostgame(game, names) {
    const statValue = (key,value) => {
      if (value == null) return nflDash;
      if (key !== 'thirdDownEff' && key !== 'fourthDownEff') return esc(value);
      const attempts = pair(value);
      return attempts?.attempted > 0 ? `${attempts.made}/${attempts.attempted}（${Math.round(100 * attempts.made / attempts.attempted)}%）` : esc(value);
    };
    const stats = game.nflStats ? nflTable(['數據',...names],Object.entries(nflStatLabels).map(([key,label]) =>
      [label,...game.nflStats.map(team => statValue(key,team[key]))]),'賽後數據') : '';
    const plays = (game.nflScoring ?? []).map(row => `<li><time>${row.period > 4 ? '延長' : '第' + row.period + '節'} ${esc(row.clock)}</time>
      ${names[row.side]} ${esc(row.label)} <b>${esc(row.score.join('–'))}</b></li>`).join('');
    return (stats ? '<section><h3>賽後數據</h3>' + stats + '</section>' : '') +
      (plays ? `<section><h3>得分過程</h3><ol class="nfl-scoring">${plays}</ol></section>` : '');
  }

  const cornerName = value => {
    const name = String(value ?? '').replace(/（[^（）]+）$/, '').trim();
    return /\p{Script=Han}/u.test(name) ? esc(name) : '隊名待確認';
  };
  const cornerHandicap = (value, names) => {
    if (value === 0) return '平手';
    const giver = value < 0 ? names?.[0] : names?.[1];
    return giver ? `${giver} -${Math.abs(value)}` : `主隊${value < 0 ? '讓' : '受讓'} ${Math.abs(value)} 個`;
  };
  function cornerTable(headers,rows,className = '',rowHeader = 0,sides = []) {
    const sideAttr = i => sides[i] ? ` data-pa-side="${sides[i]}"` : '';
    return `<table class="corner-table ${className}">
    <thead><tr>${headers.map((label,i) => `<th scope="col"${sideAttr(i)}>${label}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(row => '<tr>' + row.map((value,i) => i === rowHeader ?
      `<th scope="row">${value}</th>` : `<td${sideAttr(i)}>${value}</td>`).join('') + '</tr>').join('')}</tbody></table>`;
  }
  const cornerBox = (title,html,caption = '') => `<div class="corner-box"><h4>${title}</h4>${caption}${html}</div>`;
  const cornerShort = '累積中';
  const cornerMean = (score,index) => score[0] < 5 ? cornerShort :
    `<b>${score[index + 1].toFixed(2)} 個</b>`;
  const cornerShare = (score,index) => score[0] < 5 ? cornerShort :
    `<b>${Math.round(100 * score[index + 1] / score[0])}%（${score[index + 1]}／${score[0]} 場）</b>`;

  function footballCorners(model, {id, names, disclosure = () => '', heading = true, awayFirst = false, caption = () => '',
    renderDetail = standardDetail}) {
    const wrap = html => `<div class="football-corners" id="${esc(id)}" tabindex="-1">${heading ? '<h3>角球</h3>' : ''}${html}</div>`;
    const caveat = heading ? '<p>角球次數以紀錄為準，少數場次可能與官方略有出入。</p>' : '';
    if (!model) return wrap('<p>角球資料累積中</p>'+caveat);
    const labels = names.map(cornerName).map((name,i) => awayFirst ? name+(i ? '（主）' : '（客）') : name);
    const order = awayFirst ? [1,0] : [0,1];
    const sides = model.sides;
    const compareCorners = (rows,label = '項目') => cornerTable([labels[0],label,labels[1]],rows,'corner-compare',1,
      awayFirst ? ['away',null,'home'] : ['home',null,'away']);
    const columns = (labels,rows,cell) => compareCorners(labels.flatMap((label,i) =>
      label ? [[cell(rows[order[0]],i),label,cell(rows[order[1]],i)]] : []));
    const showMeans = (rows,sample) => cornerTable(['隊伍',heading ? '樣本範圍' : '比較哪些比賽',
      '自己拿到','被對手拿到','兩邊合計'],order.map((place,i) => {
      const row = rows[place];
      return [labels[i],`${sample(place)}${row[0] >= 5 ? ' '+row[0]+' 場' : ''}`,...[0,1,2].map(index => cornerMean(row,index))];
    }),'corner-team-means');
    const showShare = (labels,key) => columns(labels,sides.map(side => side[key]),cornerShare);
    const detail = (key,title,description,html) =>
      renderDetail(title,caption(description),html,disclosure('corners/' + id + '/' + key));
    const grid = (...html) => `<div class="corner-grid">${html.join('')}</div>`;
    const line = model.line;
    const quoted = [['全場',line?.full],['上半場',line?.half]]
      .filter(([,row]) => Number.isFinite(row?.total) || Number.isFinite(row?.spread))
      .map(([label,row]) => [label,Number.isFinite(row.total) ? `${row.total} 個` : '',
        Number.isFinite(row.spread) ? cornerHandicap(row.spread, names) : '']);
    const markets = quoted.length ? grid(cornerBox('國際盤', cornerTable(['時段','角球大小','角球讓分'], quoted))) : '';
    const intro = `<p>本季・全場為正規時間含補時</p>${markets}${caveat}`;
    if (!sides.some(side => side.totals[0])) return wrap(intro + '<p>角球資料累積中</p>');
    const direct = cornerBox('本季主客場場均角球',
      showMeans(sides.map(side => side.venue),place => place ? '客場' : '主場'));
    const formGroups = ['本季全部場地','各隊本季主場','各隊本季客場','近 5 場內','近 10 場內'];
    const form = detail('form','本季主客場與近況','',
      grid(...formGroups.map((label,i) => cornerBox(label,showMeans(sides.map(side => side.forms[i]),() => label)))));
    const baselineColumns = ['主隊場均角球','客隊場均角球','場均總角球'];
    const baselineOrder = awayFirst ? [1,2,0] : [0,1,2];
    const baseline = cornerTable(baselineOrder.map(i => baselineColumns[i]),
      [baselineOrder.map(i => cornerMean(model.baseline,i))],awayFirst ? 'corner-compare' : '',
      awayFirst ? -1 : 0,awayFirst ? ['away',null,'home'] : []);
    const margin = detail('margin','全場角球差與聯賽基準','',
      '<p>角球差為每場主隊角球減客隊角球。'+labels.map((label,i) => label+' '+(order[i] ? '客場' : '主場')).join('／')+'</p>' +
      showShare(['主隊多 2 個以上','主隊多 1 個','兩隊相同','客隊多 1 個','客隊多 2 個以上'],'margin') +
      cornerBox('本季聯賽基準',baseline,caption('')));
    const ranks = detail('ranks','依本場賽前對手排名分組','分開比較對上排名前半或後半球隊的平均角球數。',sides[0].ranks ?
      '<p>取本場開踢前的積分榜。</p>' + grid(...['對積分榜前半','對積分榜後半'].map((label,i) =>
        cornerBox(label,showMeans(sides.map(side => side.ranks[i]),() => label),
          caption('看'+label+'球隊時，平均有幾個角球。')))) : '<p>賽前排名資料累積中</p>');
    const games = detail('games','本季角球逐場明細','',grid(...order.map((place,i) => {
      const side = sides[place];
      return cornerBox(labels[i],side.games.length ? cornerTable(['日期','對手','場地','本隊角球','對手角球','總角球','半場本隊','半場對手'],
        side.games.map(([date,name,venue,earned,allowed,first,second]) =>
          [esc(date),cornerName(name),venue ? '客場' : '主場',earned,allowed,earned + allowed,first ?? '—',second ?? '—']),
        'corner-games') : '<p>累積中</p>');
    })));
    return wrap(intro + direct + cornerBox('本季全部場地・全場總角球',showShare([8.5,9.5,10.5,11.5].map(point => `高於 ${point} 個`),'totals'),
      caption('看本季兩隊總角球超過表列數量的場次比例。')) +
      form + margin +
      ranks + detail('half','上半場角球','',
        '<p>含補時，依可核對的場次計算。</p>' + showMeans(sides.map(side => side.half),() => '本季全部場地')) + games);
  }

  const api = { allowed, url, parse, fromScoreboard, fromGame, merge, matches, parts, render, surname, middle, periods, tieScore, scoreSummary, footballRegulation, footballExtraScore,
    nflMiniOdds, nflOdds, nflPeriodTable, nflPostgame, footballCorners, cornerHandicap };
  if (typeof globalThis !== 'undefined') globalThis.Phase1Detail = api;
})();
