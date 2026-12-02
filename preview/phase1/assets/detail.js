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
        periods:(team.linescores ?? []).map(line => num(line.displayValue))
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
    }
    return model;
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
    if (model.sport === 'nba') {
      if (!(model.period >= 1)) return ['', ''];
      if (/END_PERIOD/i.test(model.statusName)) return [periodLabel(model.period) + '結束', ''];
      return [periodLabel(model.period), padClock(model.clock)];
    }
    return [/EXTRA/i.test(model.statusName) ? '加時' : '', model.clock && model.clock !== "0'" ? model.clock : ''];
  }

  function leader(model, names) {
    const [a, b] = model.scores ?? [];
    if (a == null) return '';
    const final = model.state === 'final';
    if (a === b) return final ? (model.sport === 'nba' ? '雙方同分' : '和局') : '目前平手';
    return `${a > b ? names[0] : names[1]}<small>${final ? '獲勝' : '領先'}</small>`;
  }

  function nbaTable(model, names) {
    const regulation = [0,1,2,3];
    const cell = (team, i) => {
      const value = team.periods[i];
      return `<td>${value == null ? '–' : value}</td>`;
    };
    const overtime = team => {
      const rest = team.periods.slice(4);
      return rest.length ? `<td>${rest.reduce((sum, value) => sum + (value ?? 0), 0)}</td>` : '<td>–</td>';
    };
    const [a, b] = model.scores ?? [];
    const diff = a == null ? '' : a === b ? '平手' : `${a > b ? '客' : '主'}${model.state === 'final' ? '贏' : '領先'} ${Math.abs(a - b)}`;
    const row = (team, i) => `<tr><th scope="row">${names[i]}</th><td class="gd-total" data-score-side="${sides[i]}">${team.score ?? '–'}</td>${
      regulation.map(index => cell(team, index)).join('')}${overtime(team)}${i === 0 ? `<td rowspan="2" class="gd-merge">${a == null ? '–' : a + b}</td><td rowspan="2" class="gd-merge gd-diff">${diff || '–'}</td>` : ''}</tr>`;
    return `<div class="gd-scroll"><table class="gd-table"><thead><tr><th scope="col"><span class="sr">隊伍</span></th><th scope="col">總分</th>${
      regulation.map(index => `<th scope="col">${index + 1}</th>`).join('')}<th scope="col">OT</th><th scope="col">加總</th><th scope="col">分差</th></tr></thead><tbody>${
      model.teams.map(row).join('')}</tbody></table></div>`;
  }

  function nbaPlayLine(model, names) {
    const play = model.play;
    if (!play) return '';
    const action = play.points === 3 ? '三分球進球' : play.points === 1 ? '罰球命中' : '進球';
    const when = model.state === 'final' && play.period ? periodLabel(play.period) + ' ' + play.clock : play.clock;
    return `<p class="gd-play"><span class="gd-tag">最新一球</span> ${esc(when)} ${play.side == null ? '' : names[play.side] + ' '}${esc(play.player)} ${action}</p>`;
  }

  const pct = (made, attempted) => attempted > 0 ? Math.round(made / attempted * 100) : null;
  const bar = (percent, strong, side) => `<span class="gd-bar gd-bar-${side}${strong ? ' strong' : ''}" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, percent ?? 0))}%"></i></span>`;

  // 命中型數據：命中／出手 ＋ 命中率與長條（長條向中間長，較高的一方用主色）。
  function shootingRow(label, values) {
    const percents = values.map(value => value ? pct(value.made, value.attempted) : null);
    return `<div class="gd-row"><div class="gd-label">${label}</div>${sides.map((side, i) => {
      const value = values[i];
      const strong = percents[i] != null && percents[i] >= Math.max(...percents.map(item => item ?? -1));
      return value ? `<div class="gd-cell gd-${side}"><span class="gd-num">${value.made}/${value.attempted}<b>${percents[i] == null ? '–' : percents[i] + '%'}</b></span>${bar(percents[i], strong, side)}</div>`
        : `<div class="gd-cell gd-${side}"><span class="gd-num">–</span></div>`;
    }).join('')}</div>`;
  }

  // 一般數字：左右各一個數字；plain 時一行呈現（左數字、中間名稱、右數字），其餘附比例長條。
  function numberRow(label, values, options = {}) {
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

  function nbaStatsHtml(model, disclosure) {
    const [a, b] = model.stats;
    const pick = key => [a[key], b[key]];
    return `<details class="gd-stats" ${disclosure}><summary>數據</summary>
      ${shootingRow('兩分球', pick('two'))}${shootingRow('三分球', pick('three'))}${shootingRow('罰球', pick('ft'))}
      ${numberRow('籃板', pick('rebounds'), { plain:true })}${numberRow('進攻籃板', pick('offRebounds'), { plain:true })}${numberRow('失誤', pick('turnovers'), { plain:true })}
      ${numberRow('助攻', pick('assists'), { plain:true })}${numberRow('抄截', pick('steals'), { plain:true })}${numberRow('阻攻', pick('blocks'), { plain:true })}</details>`;
  }

  function soccerStatsHtml(model, disclosure) {
    const [a, b] = model.stats;
    const pick = key => [a[key], b[key]];
    const possession = pick('possession');
    return `<details class="gd-stats" ${disclosure}><summary>數據</summary>
      ${numberRow('控球率', possession.map(value => value == null ? null : Math.round(value)), { percent:true })}
      ${numberRow('射門', pick('shots'))}${numberRow('射正', pick('onTarget'))}${numberRow('角球', pick('corners'))}
      ${numberRow('犯規', pick('fouls'), { plain:true })}${numberRow('黃牌', pick('yellow'), { plain:true })}${numberRow('紅牌', pick('red'), { plain:true })}</details>`;
  }

  const eventText = { goal:'進球', penalty:'點球進球', own:'烏龍球', yellow:'黃牌', red:'紅牌' };
  function timeline(model, names) {
    const rows = (model.events ?? []).map(event => `<li class="gd-ev gd-ev-${sides[event.side]}"><span class="gd-min">${esc(event.minute)}</span><span>${names[event.side]} ${esc(event.player)} ${eventText[event.label]}</span></li>`);
    if (!rows.length) return model.state === 'scheduled' ? '' : '<p class="gd-none">目前沒有進球或紅黃牌紀錄</p>';
    return `<ol class="gd-events">${rows.join('')}</ol>`;
  }

  /* options：awayHtml／homeHtml 是已經跳脫過的中文隊名；disclosure 是 <details> 的屬性字串（含展開狀態）。 */
  function render(model, options) {
    const names = [options.awayHtml, options.homeHtml];
    const [middleTop, middleBottom] = middle(model);
    const score = i => model.teams[i].score == null ? '–' : model.teams[i].score;
    const side = i => `<div class="gd-side gd-${sides[i]}"><div class="gd-name">${names[i]}</div><div class="gd-score" data-score-side="${sides[i]}" aria-label="${i ? '主隊' : '客隊'} ${score(i)} 分">${score(i)}</div></div>`;
    const lead = leader(model, names);
    return `${lead ? `<p class="gd-lead">${lead}</p>` : ''}
      <div class="gd-board">${side(0)}<div class="gd-mid"><b>${esc(middleTop)}</b><span>${esc(middleBottom)}</span></div>${side(1)}</div>
      ${model.sport === 'nba' ? nbaPlayLine(model, names) + nbaTable(model, names) + nbaStatsHtml(model, options.disclosure) : timeline(model, names) + soccerStatsHtml(model, options.disclosure)}
      <p class="gd-source">資料來源 ESPN${options.at ? ' · 本機更新 ' + esc(options.at) : ''}${model.state === 'live' ? ' · 進行中每 30 秒更新' : ''}</p>`;
  }

  const api = { allowed, url, parse, matches, render, surname };
  if (typeof globalThis !== 'undefined') globalThis.Phase1Detail = api;
})();
