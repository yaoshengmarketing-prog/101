/* 單場詳細數據：只做資料判斷與組出 HTML 字串，不碰網頁。由 app.js 呼叫，scripts/test-detail.mjs 離線測試。
   資料由訪客的瀏覽器直接向 ESPN 公開的單場資料取得，不經過本站伺服器，不需要金鑰。 */
(() => {
  'use strict';

  const footballLeagues = ['eng.1','esp.1','ita.1','ger.1','fra.1'];
  const finite = value => value !== '' && value != null && Number.isFinite(Number(value));
  const num = value => finite(value) ? Number(value) : null;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const sides = ['away','home'];

  // 只允許向 ESPN 公開的單場資料查詢（NBA 與五大聯賽）。
  const allowed = /^https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/(?:basketball\/nba|soccer\/(?:eng|esp|ita|ger|fra)\.1)\/summary\?event=\d+$/;

  function url(game, league) {
    if (!game || !/^\d+$/.test(String(game.espnId ?? ''))) return null;
    const path = league?.sport === 'nba' || league?.id === 'nba' ? 'basketball/nba' : footballLeagues.includes(league?.id) ? 'soccer/' + league.id : null;
    return path ? `https://site.api.espn.com/apis/site/v2/sports/${path}/summary?event=${game.espnId}` : null;
  }

  const stateOf = type => type?.state === 'in' ? 'live' : type?.state === 'post' ? 'final' : type?.state === 'pre' ? 'scheduled' : 'unknown';

  function periodScores(lines = []) {
    const periods = [];
    lines.forEach((line, index) => {
      const period = num(line?.period);
      periods[Number.isInteger(period) && period > 0 ? period - 1 : index] = num(line?.displayValue) ?? num(line?.value);
    });
    return periods;
  }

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
      player:surname(names.get(String(play.participants?.[0]?.athlete?.id))),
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
    const events = [];
    for (const event of json.keyEvents ?? []) {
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

  function soccerPeriods(model, goals) {
    const isShootout = goal => goal.shootout || /shootout/i.test(goal.type?.type ?? '');
    const minutes = model.teams.map(team => goals.filter(goal => goal.team?.id != null && String(goal.team.id) === team.id &&
      goal.scoringPlay && !isShootout(goal)).map(goal => {
      // 用顯示分鐘區分 45'+ 與 90'+ 補時，秒數只在沒有分鐘字樣時使用。
      const minute = String(goal.clock?.displayValue ?? '').match(/^(\d+)'/);
      const seconds = num(goal.clock?.value);
      return minute ? Number(minute[1]) : seconds == null ? null : Math.ceil(seconds / 60);
    }));
    const complete = model.teams.map((team, i) => minutes[i].length === team.score && minutes[i].every(minute => minute != null));
    const extraTime = /EXTRA/i.test(model.statusName) || [3,4].includes(model.period) ||
      model.teams.some(team => team.periods.slice(2,4).some(value => value > 0)) ||
      minutes.some(list => list.some(minute => minute > 90));
    const shootout = /SHOOTOUT|_PEN(?:ALTIES)?(?:_|$)/i.test(model.statusName) ||
      model.teams.some(team => team.shootoutScore > 0 || team.periods[4] > 0) || goals.some(isShootout);
    const pastFirst = model.period >= 2 || model.state === 'final' || extraTime || shootout ||
      /HALFTIME|SECOND/i.test(model.statusName);
    if (pastFirst) model.half = model.teams.map((team, i) =>
      team.periods[0] ?? (complete[i] ? minutes[i].filter(minute => minute <= 45).length : null));
    if (extraTime) model.extra = model.teams.map((team, i) => {
      const periods = team.periods.slice(2,4).filter(value => value != null);
      return periods.length ? periods.reduce((sum, value) => sum + value, 0)
        : complete[i] ? minutes[i].filter(minute => minute > 90).length : null;
    });
    if (shootout) model.shootout = model.teams.map(team => {
      const kicks = goals.filter(goal => isShootout(goal) && String(goal.team?.id) === team.id);
      return team.shootoutScore ?? team.periods[4] ?? (kicks.length ? kicks.filter(goal => goal.scoringPlay).length : null);
    });
  }

  // ESPN 單場 JSON → 簡表。格式不對時丟出錯誤，由呼叫端靜默保留舊畫面。
  function parse(json, sport) {
    const competition = json?.header?.competitions?.[0];
    const competitors = sides.map(side => competition?.competitors?.find(team => team.homeAway === side));
    if (!competition || competitors.some(team => !team?.team?.id) || !Array.isArray(json.boxscore?.teams)) throw new Error('找不到 ESPN 單場資料');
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
        periods:periodScores(team.linescores), shootoutScore:num(team.shootoutScore)
      })),
      scores:null
    };
    model.scores = model.teams.every(team => team.score !== null) ? model.teams.map(team => team.score) : null;
    if (sport === 'nba') {
      model.stats = nbaStats(json.boxscore.teams);
      model.play = nbaPlay(json, ids);
    } else {
      model.stats = soccerStats(json.boxscore.teams);
      model.events = soccerEvents(json, ids);
      soccerPeriods(model, json.keyEvents ?? []);
    }
    return model;
  }

  // ---- ESPN 賽程（scoreboard）→ 同一種簡表 ----
  // 賽程資料已經有各節比分、球隊命中數據、足球的進球與牌，所以列表卡片不必逐場查單場資料。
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
    return { side:side < 0 ? null : side, period:num(last.period?.number), clock:String(last.clock?.displayValue ?? fallbackClock ?? ''), player:surname(name), points, text };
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
        score:num(team.score), periods:periodScores(team.linescores), shootoutScore:num(team.shootoutScore) })),
      scores:null, stats:null, play:null, events:[], half:null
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
      model.events = soccerEvents({ keyEvents:(source.details ?? []).filter(item => !item.shootout).map(item => ({
        type:{ type:item.redCard ? 'red-card' : item.yellowCard ? 'yellow-card' : item.ownGoal ? 'own-goal' : item.penaltyKick ? 'penalty' : 'goal' },
        scoringPlay:item.scoringPlay, clock:item.clock, text:'', team:item.team, participants:item.athletesInvolved?.[0] ? [{ athlete:item.athletesInvolved[0] }] : []
      })) }, ids);
      soccerPeriods(model, source.details ?? []);
      const cards = (index, label) => model.events.filter(event => event.side === index && event.label === label).length;
      model.stats = competitors.map((team, index) => {
        const list = team.statistics ?? [];
        return { possession:named(list, 'possessionPct'), shots:named(list, 'totalShots'), onTarget:named(list, 'shotsOnTarget'), corners:named(list, 'wonCorners'),
          fouls:named(list, 'foulsCommitted'), yellow:cards(index, 'yellow'), red:cards(index, 'red') };
      });
    }
    return model;
  }

  // 還沒取得賽程資料時，用頁面既有的靜態比分湊出最簡版本（沒有各節比分與數據）。
  function fromGame(game, sport) {
    const state = game.status === 'live' ? 'live' : game.status === 'final' ? 'final' : 'scheduled';
    const teams = sides.map((side, i) => ({ id:game[side]?.id != null ? String(game[side].id) : null, abbreviation:game[side]?.abbreviation ?? null, score:game.score?.[i] ?? null, periods:[] }));
    return { sport, state, statusName:'', period:null, clock:'', detail:'', midText:game.liveDetail ?? '', teams, scores:teams.every(team => team.score !== null) ? teams.map(team => team.score) : null, stats:null, play:null, events:[] };
  }

  // 賽程資料負責比分與節數；展開數據後取得的單場資料補上完整數據與最新一球。
  function merge(base, summary) {
    if (!summary || summary.sport !== base.sport || summary.teams.some((team, i) => base.teams[i].abbreviation && team.abbreviation !== base.teams[i].abbreviation)) return base;
    const fill = (current, fallback) => Array.from({ length:Math.max(current.length, fallback.length) },
      (_, i) => current[i] ?? fallback[i] ?? null);
    const result = { ...base, teams:base.teams.map((team, i) =>
      ({ ...team, periods:fill(team.periods, summary.teams[i].periods) })) };
    if (base.sport === 'nba') {
      if (summary.stats) result.stats = summary.stats;
      result.play = summary.play ?? base.play;
    } else {
      if ((summary.events?.length ?? 0) > (base.events?.length ?? 0)) result.events = summary.events;
      if (!base.stats && summary.stats) result.stats = summary.stats;
      for (const field of ['half','extra','shootout']) {
        if (summary[field]) result[field] = fill(base[field] ?? [], summary[field]);
      }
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
    if (!model.scores) return null;
    const [away, home] = model.scores;
    const [awayKicks, homeKicks] = model.shootout ?? [];
    if (away === home && model.state === 'final' && awayKicks != null && homeKicks != null) return awayKicks - homeKicks;
    return away - home;
  }

  function leader(model, names) {
    const difference = scoreDifference(model);
    if (difference == null) return '';
    const final = model.state === 'final';
    if (difference === 0) return final ? (model.sport === 'nba' ? '雙方同分' : '和局') : '目前平手';
    return `${names[difference > 0 ? 0 : 1]}<small>${final ? '獲勝' : '領先'}</small>`;
  }

  function scoreTable(model, names, headers, cells, unit = '') {
    const [a, b] = model.scores ?? [];
    const difference = scoreDifference(model);
    const diff = difference == null ? '–' : difference === 0 ? '平手' : `${names[difference > 0 ? 0 : 1]}${model.state === 'final' ? '贏' : '領先'} ${Math.abs(difference)}${unit}`;
    const row = (team, i) => `<tr><th scope="row">${names[i]}</th><td class="gd-total" data-score-side="${sides[i]}">${team.score ?? '–'}</td>${
      cells[i].map(value => `<td>${value ?? '–'}</td>`).join('')}</tr>`;
    return `<div class="gd-periods"><table class="gd-table"><thead><tr>${
      ['隊名','總分',...headers].map(label => `<th scope="col">${label}</th>`).join('')
    }</tr></thead><tbody>${model.teams.map(row).join('')}</tbody></table>
      <p class="gd-sum">加總 ${a == null ? '–' : a + b}｜${diff}</p></div>`;
  }

  function quarterCells(team, model) {
    const periods = model.state === 'live' && model.period >= 1 ? team.periods.slice(0,model.period) : team.periods;
    // 所有加時合計為單一 OT 欄，保留手機上完整的七欄。
    const overtime = periods.slice(4).filter(value => value != null);
    return [periods[0], periods[1], periods[2], periods[3], overtime.length ? overtime.reduce((sum, value) => sum + value, 0) : null];
  }

  function nbaTable(model, names) {
    const cells = model.teams.map(team => quarterCells(team, model));
    return cells.some(row => row.some(value => value != null))
      ? scoreTable(model, names, ['第一節','第二節','第三節','第四節','OT'], cells) : '';
  }

  function soccerTable(model, names) {
    const firstHalf = !model.half && (model.period === 1 || /FIRST_HALF/i.test(model.statusName));
    const headers = ['上半','下半'];
    if (model.extra) headers.push('延長');
    if (model.shootout) headers.push('點球');
    const cells = model.teams.map((team, i) => {
      const first = model.half?.[i] ?? team.periods[0] ?? (firstHalf ? team.score : null);
      const extra = model.extra ? model.extra[i] : 0;
      const second = team.score != null && first != null && extra != null ? team.score - first - extra : null;
      const row = [first, firstHalf ? null : team.periods[1] ?? (model.half && second >= 0 ? second : null)];
      if (model.extra) row.push(model.extra[i]);
      if (model.shootout) row.push(model.shootout[i]);
      return row;
    });
    return scoreTable(model, names, headers, cells, ' 球');
  }

  function nbaPlayLine(model, names) {
    const play = model.play;
    if (!play) return '';
    const action = play.points === 3 ? '三分球進球' : play.points === 1 ? '罰球命中' : '進球';
    const when = model.state === 'final' && play.period ? periodLabel(play.period) + ' ' + play.clock : play.clock;
    return `<p class="gd-play"><span class="gd-tag">最新一球</span> ${esc(when)} ${play.side == null ? '' : names[play.side] + ' '}${esc(play.player)} ${action}</p>`;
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

  function statsBox(rows, disclosure) {
    const body = rows.join('');
    return body.trim() ? `<details class="gd-stats" ${disclosure}><summary>數據</summary>${body}</details>` : '';
  }

  function nbaStatsHtml(model, disclosure) {
    if (!model.stats) return '';
    const [a, b] = model.stats;
    const pick = key => [a[key], b[key]];
    return statsBox([shootingRow('兩分球', pick('two')), shootingRow('三分球', pick('three')), shootingRow('罰球', pick('ft')),
      numberRow('籃板', pick('rebounds'), { plain:true }), numberRow('進攻籃板', pick('offRebounds'), { plain:true }), numberRow('失誤', pick('turnovers'), { plain:true }),
      numberRow('助攻', pick('assists'), { plain:true }), numberRow('抄截', pick('steals'), { plain:true }), numberRow('阻攻', pick('blocks'), { plain:true })], disclosure);
  }

  function soccerStatsHtml(model, disclosure) {
    if (!model.stats) return '';
    const [a, b] = model.stats;
    const pick = key => [a[key], b[key]];
    return statsBox([numberRow('控球率', pick('possession').map(value => value == null ? null : Math.round(value)), { percent:true }),
      numberRow('射門', pick('shots')), numberRow('射正', pick('onTarget')), numberRow('角球', pick('corners')),
      numberRow('犯規', pick('fouls'), { plain:true }), numberRow('黃牌', pick('yellow'), { plain:true }), numberRow('紅牌', pick('red'), { plain:true })], disclosure);
  }

  const eventText = { goal:'進球', penalty:'點球進球', own:'烏龍球', yellow:'黃牌', red:'紅牌' };
  function timeline(model, names, disclosure) {
    const rows = (model.events ?? []).map(event => `<li class="gd-ev gd-ev-${sides[event.side]}"><span class="gd-min">${esc(event.minute)}</span><span>${names[event.side]} ${esc(event.player)} ${eventText[event.label]}</span></li>`);
    if (model.state === 'scheduled') return '';
    const goals = (model.events ?? []).filter(event => ['goal','penalty','own'].includes(event.label)).length;
    const body = rows.length ? `<ol class="gd-events">${rows.join('')}</ol>` : '<p class="gd-none">目前沒有進球或紅黃牌紀錄</p>';
    return disclosure ? `<details class="gd-stats gd-timeline" ${disclosure}><summary>進球與牌（${goals} 球）</summary>${body}</details>` : body;
  }

  /* 各區塊分開輸出，列表卡片與「我的看板」面板自行組版。
     options：awayHtml／homeHtml 是已經跳脫過的中文隊名；disclosure／eventsDisclosure 是 <details> 的屬性字串（含展開狀態）；
     records 是兩隊戰績文字（已跳脫，可省略）。 */
  function parts(model, options) {
    const names = [options.awayHtml, options.homeHtml];
    const [middleTop, middleBottom] = options.middle ?? middle(model);
    const scheduled = model.state === 'scheduled';
    const score = i => model.teams[i].score == null ? '–' : model.teams[i].score;
    const record = i => options.records?.[i] ? `<small class="gd-rec">${options.records[i]}</small>` : '';
    const side = i => `<div class="gd-side gd-${sides[i]}"><div class="gd-name">${names[i]}${record(i)}</div>${scheduled ? '' : `<div class="gd-score" data-score-side="${sides[i]}" aria-label="${i ? '主隊' : '客隊'} ${score(i)} 分">${score(i)}</div>`}</div>`;
    const lead = leader(model, names);
    const nba = model.sport === 'nba';
    return {
      lead:lead && !scheduled ? `<p class="gd-lead">${lead}</p>` : '',
      board:`<div class="gd-board">${side(0)}<div class="gd-mid"><b>${esc(middleTop)}</b><span>${esc(middleBottom)}</span></div>${side(1)}</div>`,
      play:nba ? nbaPlayLine(model, names) : (playText(model, names) ? `<p class="gd-play"><span class="gd-tag">最新進球</span> ${playText(model, names)}</p>` : ''),
      playText:playText(model, names),
      recent:model.sport === 'nba' ? '' : recentEvents(model, names),
      table:scheduled ? '' : nba ? nbaTable(model, names) : soccerTable(model, names),
      stats:nba ? nbaStatsHtml(model, options.disclosure) : soccerStatsHtml(model, options.disclosure),
      events:nba ? '' : timeline(model, names, options.eventsDisclosure ?? '')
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
    return `${p.lead}\n      ${p.board}\n      ${body}`;
  }

  const api = { allowed, url, parse, fromScoreboard, fromGame, merge, matches, parts, render, surname, middle };
  if (typeof globalThis !== 'undefined') globalThis.Phase1Detail = api;
})();
