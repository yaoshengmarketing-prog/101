/* 首頁用的小工具：只做資料判斷，不碰網頁。由 app.js 使用，scripts/test-format.mjs 單獨測試。 */
(() => {
  'use strict';

  const list = side => Array.isArray(side?.injuries?.value) ? side.injuries.value : null;

  // 傷兵摘要：只有狀態「缺陣」算缺陣；出賽待定、出賽機率低、可能出賽、待確認等另算「出賽未定」。
  // 兩隊都沒有傷兵資料時回傳 null（不顯示）。
  function injurySummary(game) {
    const sides = game?.pregame?.sides;
    if (!Array.isArray(sides)) return null;
    const lists = [0,1].map(i => list(sides[i]));
    if (lists.every(rows => rows === null)) return null;
    const count = (rows, out) => (rows ?? []).filter(row => (row?.status === '缺陣') === out).length;
    return { out:lists.map(rows => count(rows,true)), doubt:lists.map(rows => count(rows,false)) };
  }

  // 盤口摘要：資料裡真的有盤口才回傳，否則 null（頁面完全不留空格）。
  // 預定格式：game.odds = { taiwan:{ code:'1014', ... }, international:{ source:'平博', ... } }
  function oddsSummary(game) {
    const odds = game?.odds;
    if (!odds || typeof odds !== 'object') return null;
    const code = odds.taiwan?.code;
    const taiwan = odds.taiwan && Object.keys(odds.taiwan).some(key => key !== 'code' && odds.taiwan[key] != null);
    const international = odds.international && Object.values(odds.international).some(value => value != null);
    if (code == null && !taiwan && !international) return null;
    return { code:code == null ? null : String(code), taiwan:!!taiwan, international:!!international };
  }

  // 盤口進度：目前比分離盤口多遠。只有盤口資料真的存在（有數字）才回傳文字，沒有就回傳空陣列，頁面不留位置、不放假數字。
  // 預定格式：game.odds.taiwan / game.odds.international 之下的 total（大小分）、spread（主隊讓分，負數＝主隊讓分、正數＝主隊受讓）。
  // 只是顯示「目前離盤口多遠」，不計算輸贏機率。
  const number = value => value !== '' && value != null && Number.isFinite(Number(value)) ? Number(value) : null;
  const trim = value => String(Math.round(value * 10) / 10);
  function lineProgress(game) {
    const odds = game?.odds;
    const pick = key => number(odds?.taiwan?.[key]) ?? number(odds?.international?.[key]);
    const total = pick('total'), spread = pick('spread');
    const score = Array.isArray(game?.score) && game.score.every(value => number(value) !== null) ? game.score.map(Number) : null;
    const started = score && ['live','final'].includes(game.status);
    const lines = [];
    if (total !== null) {
      const sum = started ? score[0] + score[1] : null;
      lines.push(sum === null ? `大小 ${trim(total)}` : sum <= total ? `大小 ${trim(total)}｜目前 ${sum}，差 ${trim(total - sum)}` : `大小 ${trim(total)}｜目前 ${sum}，已超過 ${trim(sum - total)}`);
    }
    if (spread !== null) {
      const name = spread === 0 ? '平手盤' : spread < 0 ? `主讓 ${trim(-spread)}` : `主受讓 ${trim(spread)}`;
      const lead = started ? score[1] - score[0] : null;
      lines.push(lead === null ? name : `${name}｜${lead > 0 ? '目前領先 ' + lead : lead < 0 ? '目前落後 ' + -lead : '目前平手'}`);
    }
    return lines;
  }

  globalThis.Phase1Format = { injurySummary, oddsSummary, lineProgress };
})();
