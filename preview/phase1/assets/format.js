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
  function asianOutcome(margin) {
    if (margin === 0.25) return 'halfWin';
    if (margin === -0.25) return 'halfLoss';
    return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'push';
  }
  const marketTime = new Intl.DateTimeFormat('zh-TW', {
    timeZone:'Asia/Taipei', month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23'
  });

  function lineProgress(game, { football = false } = {}) {
    const line = football ? String : trim;
    const score = game?.score;
    const started = ['live','final'].includes(game?.status) && Array.isArray(score) &&
      score.length === 2 && score.every(value => number(value) !== null);
    const rows = [['taiwan','運彩'],['international','國際']].map(([key,label]) => {
      const market = game?.odds?.[key];
      const total = number(market?.total), spread = number(market?.spread);
      if (total === null && spread === null) return null;
      const parts = [];
      if (spread !== null) {
        parts.push(spread === 0 ? '平手盤' : spread < 0 ? `主讓 ${line(-spread)}` : `主受讓 ${line(spread)}`);
        if (started) {
          const margin = Number(score[1]) - Number(score[0]) + spread;
          const result = football ? asianOutcome(margin) : asianOutcome(Math.sign(margin));
          parts.push({ win:'已過盤', loss:'未過盤', push:'剛好到盤', halfWin:'贏半', halfLoss:'輸半' }[result]);
        }
      }
      if (total !== null) {
        parts.push(`大小 ${line(total)}`);
        if (started) {
          const margin = Number(score[0]) + Number(score[1]) - total;
          parts.push(`距門檻 ${line(Math.abs(margin))} ${football ? '球' : '分'}`);
          if (football && Math.abs(margin) === 0.25) parts.push(margin > 0 ? '大球贏半' : '大球輸半');
        }
      }
      if (!football) {
        const at = Date.parse(market.updatedAt ?? market.provenance?.updatedAt);
        parts.push(Number.isFinite(at) ? `更新於 ${marketTime.format(at)}` : '更新時間尚無資料');
      }
      return parts.join('｜');
    });
    if (rows.every(row => row === null)) return [];
    return rows.map((row,i) => `${i === 0 ? '運彩' : '國際'} ${row ?? '尚無資料'}`);
  }

  const format = { injurySummary, oddsSummary, lineProgress, asianOutcome };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else globalThis.Phase1Format = format;
})();
