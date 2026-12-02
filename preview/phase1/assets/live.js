/* 即時比分：只做資料判斷，不碰網頁。由 app.js 呼叫，scripts/test-live.mjs 也會單獨測試。
   資料直接由訪客的瀏覽器向 ESPN 公開賽程取得，不經過本站伺服器，不需要金鑰。 */
(() => {
  'use strict';

  const interval = 30000;          // 每 30 秒一次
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
        score: ['live','final'].includes(status) && scores.every(value => value !== null) ? scores : null,
        detail: status === 'live' ? detail(sport, competition?.status ?? event.status) : '',
        teams: sides.map(side => ({ id:String(side.team.id), abbreviation:side.team.abbreviation ?? null }))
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
    return { status:event.status, score:event.score, detail:event.detail };
  }

  // 靜態資料與即時資料取較新的：狀態只會往前走（未開打 → 進行中 → 已結束）。
  function effective(game, override) {
    if (!override || order[override.status] < order[game.status] ||
        (override.status === game.status && game.status !== 'live') || override.status === 'scheduled') return game;
    return { ...game, status:override.status, score:override.score ?? game.score, liveDetail:override.detail };
  }

  // 與上一次「已取得的即時比分」相比，哪一邊的比分變了（[客, 主]）。
  // 沒有上一次（剛載入頁面、第一次取得）時一律不算變動，所以不會閃。
  function changedSides(before, after) {
    const ok = value => Array.isArray(value) && value.length === 2 && value.every(item => finite(item));
    if (!ok(before) || !ok(after)) return [false, false];
    return [Number(before[0]) !== Number(after[0]), Number(before[1]) !== Number(after[1])];
  }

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

  const api = { interval, parse, overlay, effective, due, targets, detail, statusOf, changedSides };
  if (typeof globalThis !== 'undefined') globalThis.Phase1Live = api;
})();
