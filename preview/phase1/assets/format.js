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
  const signedLine = value => value === 0 ? '0' : (value > 0 ? '+' : '') + String(value);
  function marketLines(game, { football = false, opening = false, compact = false, names } = {}) {
    const score = game?.score;
    const started = ['live','final'].includes(game?.status) && Array.isArray(score) &&
      score.length === 2 && score.every(value => number(value) !== null);
    const awayName = (Array.isArray(names) && names[0]) || game?.away?.name || '客隊';
    const homeName = (Array.isArray(names) && names[1]) || game?.home?.name || '主隊';
    return ['taiwan','international'].map(key => {
      const market = game?.odds?.[key];
      const total = number(market?.total), spread = number(market?.spread);
      const open = opening ? market?.open ?? (key === 'international' ? game.internationalOpen : null) : null;
      // 開盤與最新相同就不重複寫。
      const openingLine = (field, format = value => value) =>
        number(open?.[field]) === null || number(open[field]) === number(market?.[field]) ? '' : `（開盤 ${format(open[field])}）`;
      const money = value => [['home','主'],['away','客'],...(football ? [['draw','和']] : [])]
        .flatMap(([side,name]) => number(value?.[side]) === null ? [] : [`${name} ${Number(value[side]).toFixed(2)}`]).join(' ');
      const moneyline = compact ? '' : money(market?.moneyline);
      const openMoney = money(open?.moneyline) === moneyline ? '' : money(open?.moneyline);
      if (total === null && spread === null && !moneyline) return null;
      const parts = [];
      if (spread !== null) {
        // 國際格式：寫出隊名與該隊盤口，例如「快艇 +4.5 目前過盤」「黃蜂 +12.5 過盤」。不寫 50%。
        // 運彩四分之一盤（只在足球）仍用「贏半／輸半」。走盤不指定隊名。
        if (!started) {
          parts.push((spread === 0 ? `${homeName} 平手盤` : `${homeName} ${signedLine(spread)}`) + openingLine('spread', signedLine));
        } else {
          const margin = Number(score[1]) - Number(score[0]) + spread;
          const result = football ? asianOutcome(margin) : asianOutcome(Math.sign(margin));
          const live = game.status === 'live';
          if (result === 'push') parts.push(live ? '目前走盤' : '走盤');
          else {
            const homeCovers = result === 'win' || result === 'halfWin';
            const verb = (result === 'halfWin' || result === 'halfLoss') ? (live ? '目前贏半' : '贏半') : (live ? '目前過盤' : '過盤');
            parts.push(`${homeCovers ? homeName : awayName} ${signedLine(homeCovers ? spread : -spread)} ${verb}` + openingLine('spread', signedLine));
          }
        }
      }
      if (total !== null) {
        // 進行中寫目前總分（「大小 220.5｜目前 123 分」）；完賽改開大／開小，打平寫「走」。不用「距門檻」。
        const text = `大小 ${total}` + openingLine('total');
        if (!started) parts.push(text);
        else if (game.status === 'final') {
          const points = Number(score[0]) + Number(score[1]);
          parts.push(`${text}｜${points > total ? '開大' : points < total ? '開小' : '走'}`);
        } else {
          const points = Number(score[0]) + Number(score[1]);
          parts.push(`${text}｜目前 ${points} ${football ? '球' : '分'}`);
        }
      }
      if (moneyline) parts.push(`不讓分 ${moneyline}${openMoney ? '（開盤 ' + openMoney + '）' : ''}`);
      return parts.join('｜');
    });
  }

  function lineProgress(game, { opening = false, withCode = opening, ...options } = {}) {
    const rows = marketLines(game,{ ...options,opening });
    if (rows.every(row => row === null)) return [];
    const code = withCode && rows[0] && game.odds.taiwan.code ? ' #' + game.odds.taiwan.code : '';
    return ['運彩' + code + ' ' + (rows[0] ?? '尚無資料'),'國際 ' + (rows[1] ?? '尚無資料')];
  }

  const format = { injurySummary, oddsSummary, marketLines, lineProgress, asianOutcome };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else globalThis.Phase1Format = format;
})();
