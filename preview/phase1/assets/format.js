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
  function marketDetails(game, { football = false, opening = false, compact = false, names, showPrices = false } = {}) {
    const score = football && game?.extended ? game.regulationScore : game?.score;
    const started = ['live','final'].includes(game?.status) && Array.isArray(score) &&
      score.length === 2 && score.every(value => number(value) !== null);
    const awayName = (Array.isArray(names) && names[0]) || game?.away?.name || '客隊';
    const homeName = (Array.isArray(names) && names[1]) || game?.home?.name || '主隊';
    return ['taiwan','international'].map(key => {
      const market = game?.odds?.[key];
      const total = number(market?.total), spread = number(market?.spread);
      const open = opening ? market?.open ?? (key === 'international' ? game?.internationalOpen : null) : null;
      // 開盤與最新相同就不重複寫。
      const openingLine = (field, format = value => value) =>
        number(open?.[field]) === null || number(open[field]) === number(market?.[field]) ? '' : `（開盤 ${format(open[field])}）`;
      const money = value => [['home','主'],['away','客'],...(football ? [['draw','和']] : [])]
        .flatMap(([side,name]) => number(value?.[side]) === null ? [] : [`${name} ${Number(value[side]).toFixed(2)}`]).join(' ');
      const price = (value, sides) => sides.flatMap(([side,label]) =>
        number(value?.[side]) === null ? [] : [label + ' ' + Number(value[side]).toFixed(2)]).join(' ');
      const paused = kind => market?.suspended?.includes(kind) ? '暫停' : '';
      const moneyline = compact ? '' : [money(market?.moneyline),paused('moneyline')].filter(Boolean).join(' ');
      const openMoney = money(open?.moneyline) === moneyline ? '' : money(open?.moneyline);
      if (total === null && spread === null && !moneyline) return null;
      const row = { spread:null, total:null, moneyline:moneyline ? moneyline + (openMoney ? '（開盤 ' + openMoney + '）' : '') : '' };
      if (spread !== null) {
        // 國際格式：寫出隊名與該隊盤口，例如「快艇 +4.5 目前過盤」「黃蜂 +12.5 過盤」。不寫 50%。
        row.spread = { team:homeName, line:spread === 0 && !started ? '平手盤' : signedLine(spread),
          opening:openingLine('spread', signedLine), result:'', push:false };
        if (started) {
          const margin = Number(score[1]) - Number(score[0]) + spread;
          const threeWay = football && key === 'taiwan' && number(market?.spreadPrice?.draw) !== null;
          const result = football ? asianOutcome(margin) : asianOutcome(Math.sign(margin));
          const prefix = game.status === 'live' ? '目前' : '';
          row.spread.push = result === 'push';
          row.spread.result = prefix + (result === 'push' ? '走盤' : ['halfWin','halfLoss'].includes(result) ? '贏半' : '過盤');
          if (['loss','halfLoss'].includes(result)) {
            row.spread.team = awayName;
            row.spread.line = signedLine(-spread);
          }
          if (threeWay && result === 'push') {
            row.spread.team = '';
            row.spread.result = prefix + '讓分和局';
          }
        }
        if (showPrices) row.spread.prices = price(market?.spreadPrice,[['away','客'],['draw','和'],['home','主']]);
        if (paused('spread')) row.spread.result = paused('spread');
      }
      if (total !== null) {
        row.total = { line:String(total), opening:openingLine('total'), result:'' };
        if (started) {
          const points = Number(score[0]) + Number(score[1]);
          row.total.result = game.status === 'live' ? `目前 ${points} ${football ? '球' : '分'}`
            : points > total ? '開大' : points < total ? '開小' : '走';
        }
        if (showPrices) row.total.prices = price(market?.totalPrice,[['over','大'],['under','小']]);
        if (paused('total')) row.total.result = paused('total');
      }
      return row;
    });
  }

  function marketLines(game, options) {
    return marketDetails(game,options).map(row => {
      if (!row) return null;
      const {spread,total,moneyline} = row;
      const parts = [];
      if (spread) {
        const result = spread.result ? ' ' + spread.result : '';
        parts.push(spread.push ? spread.result : `${spread.team} ${spread.line}${result}${spread.opening}`,
          ...(spread.prices ? [spread.prices] : []));
      }
      if (total) parts.push(`大小 ${total.line}${total.opening}`, ...(total.result ? [total.result] : []),
        ...(total.prices ? [total.prices] : []));
      if (moneyline) parts.push(`不讓分 ${moneyline}`);
      return parts.join('｜');
    });
  }

  function lineProgress(game, { opening = false, withCode = opening, hideMissing = false, ...options } = {}) {
    const rows = marketLines(game,{ ...options,opening });
    if (rows.every(row => row === null)) return [];
    const code = withCode && rows[0] && game.odds.taiwan.code ? ' #' + game.odds.taiwan.code : '';
    if (hideMissing) return rows.flatMap((row,i) => row ? [`${i ? '國際盤' : '運彩盤' + code} ${row}`] : []);
    return ['運彩' + code + ' ' + (rows[0] ?? '尚無資料'),'國際 ' + (rows[1] ?? '尚無資料')];
  }

  // 抽樣誤差約 ±50/√n 個百分點。10 場約 ±15.8，8 場約 ±17.7，20 場約 ±11。
  // 近 10 場是常用門檻，能兼顧單場結果的影響與球季中可顯示的時間。
  const coverMinimum = 10;
  const format = { injurySummary, oddsSummary, marketDetails, marketLines, lineProgress, asianOutcome, coverMinimum };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else globalThis.Phase1Format = format;
})();
