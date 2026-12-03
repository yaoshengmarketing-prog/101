/* 即時比分：只做資料判斷，不碰網頁。由 app.js 呼叫，scripts/test-live.mjs 也會單獨測試。
   資料直接由訪客的瀏覽器向 ESPN 公開賽程取得，不經過本站伺服器，不需要金鑰。 */
(() => {
  'use strict';

  const pinFinalRetention = 3 * 3600000;
  const scoreStaleAfter = 90000;
  const pinExpired = (game, endedAt, now) => game?.status === 'final' && Number.isFinite(endedAt) && now - endedAt >= pinFinalRetention;
  const scoreIsStale = (lastSuccess, now) => now - lastSuccess > scoreStaleAfter;

  const interval = 15000;          // 每 15 秒一次
  const leadTime = 15 * 60000;     // 開賽前 15 分鐘開始查
  const staleAfter = 6 * 3600000;  // 開賽超過 6 小時還沒有結果的場次不再追
  const allowed = /^https:\/\/site\.api\.espn\.com\/apis\/site\/v2\/sports\/(?:basketball\/nba|soccer\/(?:eng|esp|ita|ger|fra)\.1)\/scoreboard\?dates=\d{8}$/;
  const order = { scheduled:0, unknown:0, live:1, final:2, postponed:2, cancelled:2 };

  const finite = value => value !== '' && value != null && Number.isFinite(Number(value));

  function statusOf(type) {
    if (!type) return 'unknown';
    return /POSTPONED/i.test(type.name) ? 'postponed' : /CANCEL/i.test(type.name) ? 'cancelled'
      : type.state === 'post' ? 'final' : type.state === 'in' ? 'live' : type.state === 'pre' ? 'scheduled' : 'unknown';
  }

  function detail(sport, status) {
    const type = status?.type ?? {};
    const name = String(type.name ?? '');
    const clock = String(status?.displayClock ?? '').trim();
    const period = Number(status?.period);
    if (/DELAY|SUSPEND/i.test(name)) return '比賽暫停';
    if (/SHOOTOUT/i.test(name)) return '點球大戰';
    if (/HALFTIME/i.test(name)) return '中場休息';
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
  function sourceOf(competition, event) {
    return {
      status:competition?.status ?? event.status ?? null,
      competitors:(competition?.competitors ?? []).map(team => ({
        homeAway:team.homeAway, score:team.score, shootoutScore:team.shootoutScore,
        linescores:(team.linescores ?? []).map(line => ({ displayValue:line?.displayValue, value:line?.value, period:line?.period })),
        statistics:(team.statistics ?? []).filter(stat => wanted.has(stat.name)).map(stat => ({ name:stat.name, displayValue:stat.displayValue })),
        team:{ id:team.team?.id, abbreviation:team.team?.abbreviation }
      })),
      situation:competition?.situation?.lastPlay ? { lastPlay:competition.situation.lastPlay } : null,
      details:(competition?.details ?? []).map(item => ({ clock:item.clock, team:item.team, scoringPlay:item.scoringPlay, redCard:item.redCard, yellowCard:item.yellowCard,
        penaltyKick:item.penaltyKick, ownGoal:item.ownGoal, shootout:item.shootout, athletesInvolved:(item.athletesInvolved ?? []).slice(0,1).map(athlete => ({ displayName:athlete.displayName })) }))
    };
  }

  // ESPN 賽程 JSON → 以賽事編號為鍵的簡表。格式不對時丟出錯誤，由呼叫端靜默退回靜態資料。
  function parse(json, sport) {
    if (!Array.isArray(json?.events)) throw new Error('找不到 ESPN 賽程列表');
    const events = new Map();
    for (const event of json.events) {
      const competition = event?.competitions?.[0];
      const sides = ['away','home'].map(side => competition?.competitors?.find(team => team.homeAway === side));
      const status = statusOf(competition?.status?.type ?? event.status?.type);
      if (!event.id || sides.some(side => !side?.team?.id) || status === 'unknown') continue;
      const scores = sides.map(side => finite(side.score) ? Number(side.score) : null);
      events.set(String(event.id), {
        status,
        endedAt: competition?.endDate ?? event.endDate ?? null,
        score: ['live','final'].includes(status) && scores.every(value => value !== null) ? scores : null,
        detail: status === 'live' ? detail(sport, competition?.status ?? event.status) : '',
        teams: sides.map(side => ({ id:String(side.team.id), abbreviation:side.team.abbreviation ?? null })),
        source: sourceOf(competition, event)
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
    return { status:event.status, score:event.score, detail:event.detail, source:event.source, endedAt:event.endedAt };
  }

  // 靜態資料與即時資料取較新的：狀態只會往前走（未開打 → 進行中 → 已結束）。
  function effective(game, override) {
    if (!override || order[override.status] < order[game.status] ||
        (override.status === game.status && game.status !== 'live') || override.status === 'scheduled') return game;
    return { ...game, status:override.status, score:override.score ?? game.score, liveDetail:override.detail, endedAt:override.endedAt ?? game.endedAt };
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

  // 連續得分：看這個頁面累積的比分紀錄（約每 15 秒一筆），近 windowMs 內一隊淨得 minPoints 分以上、另一隊 0 分。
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

  // 這場比賽現在需要即時查嗎？進行中，或 15 分鐘內開打（含已過開賽時間但靜態資料還沒更新）。
  function due(game, now) {
    if (!game.espnId || !allowed.test(game.provenance?.url ?? '')) return false;
    const age = now - startTime(game);
    if (!Number.isFinite(age) || age > staleAfter) return false;
    return game.status === 'live' || game.status === 'scheduled' && age >= -leadTime;
  }

  // 需要查的 ESPN 網址（去重）。沒有任何一場需要時回傳空陣列，這時完全不會發出網路請求。
  function targets(games, now) {
    return [...new Set(games.filter(game => due(game,now)).map(game => game.provenance.url))];
  }

  // 第一次載入需要補各節比分的場次：進行中或已結束、尚未取得賽程資料者；回傳要查的網址（去重）。
  function snapshotTargets(games, have) {
    return [...new Set(games.filter(game => game.espnId && (game.status === 'live' || game.status === 'final') && !have?.has(game.id) &&
      allowed.test(game.provenance?.url ?? '')).map(game => game.provenance.url))];
  }

  const api = { interval, pinExpired, scoreIsStale, scoreStaleAfter, changeReason, parse, overlay, effective, due, targets, detail, statusOf, changedSides, snapshotTargets, classify, clutch, leadChange, detectRun, clockSeconds, redCards };
  if (typeof globalThis !== 'undefined') globalThis.Phase1Live = api;
})();
