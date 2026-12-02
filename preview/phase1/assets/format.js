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

  const number = value => (typeof value === 'number' || typeof value === 'string' && value.trim()) &&
    Number.isFinite(Number(value)) ? Number(value) : null;
  const trim = value => String(Math.round(value * 10) / 10);
  const marketTime = new Intl.DateTimeFormat('zh-TW', {
    timeZone:'Asia/Taipei', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  });

  function lineProgress(game) {
    const score = game?.score;
    const started = ['live','final'].includes(game?.status) && Array.isArray(score) &&
      score.length === 2 && score.every(value => number(value) !== null);
    const rows = [['taiwan','運彩'],['international','國際']].map(([key,label]) => {
      const market = game?.odds?.[key];
      const total = number(market?.total), spread = number(market?.spread);
      if (total === null && spread === null) return null;
      const parts = [];
      if (spread !== null) {
        parts.push(spread === 0 ? '平手盤' : spread < 0 ? `主讓 ${trim(-spread)}` : `主受讓 ${trim(spread)}`);
        if (started) {
          const margin = Number(score[1]) - Number(score[0]) + spread;
          parts.push(margin > 0 ? '已過盤' : margin < 0 ? '未過盤' : '剛好到盤');
        }
      }
      if (total !== null) {
        parts.push(`大小 ${trim(total)}`);
        if (started) parts.push(`距門檻 ${trim(Math.abs(total - Number(score[0]) - Number(score[1])))} 分`);
      }
      const at = Date.parse(market.updatedAt ?? market.provenance?.updatedAt);
      parts.push(Number.isFinite(at) ? `更新於 ${marketTime.format(at)}` : '更新時間尚無資料');
      return parts.join('｜');
    });
    if (rows.every(row => row === null)) return [];
    return rows.map((row,i) => `${i === 0 ? '運彩' : '國際'} ${row ?? '尚無資料'}`);
  }

  globalThis.Phase1Format = { injurySummary, oddsSummary, lineProgress };
})();
