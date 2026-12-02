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
  function asianOutcome(margin) {
    if (margin === 0.25) return 'halfWin';
    if (margin === -0.25) return 'halfLoss';
    return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'push';
  }
  function lineProgress(game, { football = false, opening = false, compact = false, withCode = opening } = {}) {
    const score = game?.score;
    const started = ['live','final'].includes(game?.status) && Array.isArray(score) &&
      score.length === 2 && score.every(value => number(value) !== null);
    const rows = [['taiwan','運彩'],['international','國際']].map(([key,label]) => {
      const market = game?.odds?.[key];
      const total = number(market?.total), spread = number(market?.spread);
      const open = opening ? market?.open ?? (key === 'international' ? game.internationalOpen : null) : null;
      // 開盤與最新相同就不重複寫。
      const openingLine = field => number(open?.[field]) === null || number(open[field]) === number(market?.[field]) ? '' : `（開盤 ${open[field]}）`;
      const money = value => [['home','主'],['away','客'],...(football ? [['draw','和']] : [])]
        .flatMap(([side,name]) => number(value?.[side]) === null ? [] : [`${name} ${Number(value[side]).toFixed(2)}`]).join(' ');
      const moneyline = compact ? '' : money(market?.moneyline);
      const openMoney = money(open?.moneyline) === moneyline ? '' : money(open?.moneyline);
      if (total === null && spread === null && !moneyline) return null;
      const parts = [];
      if (spread !== null) {
        parts.push((spread === 0 ? '平手盤' : spread < 0 ? `主讓 ${-spread}` : `主受讓 ${spread}`) + openingLine('spread'));
        if (started) {
          const margin = Number(score[1]) - Number(score[0]) + spread;
          const result = football ? asianOutcome(margin) : asianOutcome(Math.sign(margin));
          parts.push({ win:'已過盤', loss:'未過盤', push:'剛好到盤', halfWin:'贏半', halfLoss:'輸半' }[result]);
        }
      }
      if (total !== null) {
        parts.push(`大小 ${total}` + openingLine('total'));
        if (started) {
          const margin = Number(score[0]) + Number(score[1]) - total;
          parts.push(`距門檻 ${Math.abs(margin)} ${football ? '球' : '分'}`);
          if (football && Math.abs(margin) === 0.25) parts.push(margin > 0 ? '大球贏半' : '大球輸半');
        }
      }
      if (moneyline) parts.push(`不讓分 ${moneyline}${openMoney ? '（開盤 ' + openMoney + '）' : ''}`);
      const code = withCode && key === 'taiwan' && market?.code ? ' #' + market.code : '';
      return label + code + ' ' + parts.join('｜');
    });
    if (rows.every(row => row === null)) return [];
    return [rows[0] ?? '運彩 尚無資料',rows[1] ?? '國際 尚無資料'];
  }

  const format = { injurySummary, oddsSummary, lineProgress, asianOutcome };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else globalThis.Phase1Format = format;
})();
