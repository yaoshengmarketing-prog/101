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
    const count = (rows, out) => rows?.filter(row => (row?.status === '缺陣') === out).length ?? null;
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

  function nflOddsStale(game, status) {
    if (['來源拒絕存取','本次未取得'].includes(status?.status)) return true;
    const at = Date.parse(game.odds?.taiwan?.capturedAt ?? status?.checkedAt);
    return Date.now() - at > 12 * 3600000;
  }

  const number = value => (typeof value === 'number' || typeof value === 'string' && value.trim()) &&
    Number.isFinite(Number(value)) ? Number(value) : null;

  function footballTeamTotalLine(market, teams) {
    if (market?.istradable === false) return null;
    const label = String(market?.play ?? market?.name ?? '').normalize('NFKC').trim();
    const match = /^(?:\[([^\]]+)\]|(.+?))\s*大小\s*(\d+(?:\.\d+)?)?$/.exec(label);
    if (!match) return null;
    const team = (match[1] ?? match[2]).trim();
    const side = ['away','home'].filter(key => (key === 'away' ? '客隊' : '主隊') === team ||
      teams?.[key]?.some(name => typeof name === 'string' && name.normalize('NFKC').trim() === team));
    const lines = [market.threshold,market.line,match[3]].map(number).filter(value => value !== null);
    return side.length === 1 && lines[0] >= 0 && lines.every(line => line === lines[0])
      ? {side:side[0],line:lines[0]} : null;
  }
  function asianOutcome(margin) {
    if (margin === 0.25) return 'halfWin';
    if (margin === -0.25) return 'halfLoss';
    return margin > 0 ? 'win' : margin < 0 ? 'loss' : 'push';
  }
  const signedLine = value => value === 0 ? '0' : (value > 0 ? '+' : '') + String(value);
  function marketDetails(game, { football = false, opening = false, compact = false, names, showPrices = false, awayFirst = false, nfl = game?.sport === 'nfl' } = {}) {
    if (nfl) football = false;
    const score = football && game?.extended ? game.regulationScore : game?.score;
    const pending = nfl && game?.status === 'final' && game.scoreCheck !== 'verified';
    const started = !pending && ['live','final'].includes(game?.status) && Array.isArray(score) &&
      score.length === 2 && score.every(value => number(value) !== null);
    const signed = nfl ? nflSpreadLine : signedLine;
    const line = nfl ? nflNumber : String;
    const awayName = (Array.isArray(names) && names[0]) || game?.away?.name || '客隊';
    const homeName = (Array.isArray(names) && names[1]) || game?.home?.name || '主隊';
    return ['taiwan','international'].map(key => {
      const market = game?.odds?.[key];
      const settle = key === 'international' && started;
      const total = number(market?.total), spread = number(market?.spread);
      const open = opening ? market?.open ?? (!nfl && key === 'international' ? game?.internationalOpen : null) : null;
      const openingLine = (field, format = line) =>
        number(open?.[field]) === null || !nfl && number(open[field]) === number(market?.[field]) ? '' :
          `（${nfl ? '本站首次記錄' : '開盤'} ${format(open[field])}）`;
      const orderedSides = [['away','客'],['draw','和'],['home','主']];
      const money = value => (awayFirst ? orderedSides : [...(nfl ? [['away','客'],['home','主']] : [['home','主'],['away','客']]),...(football ? [['draw','和']] : [])])
        .flatMap(([side,name]) => number(value?.[side]) === null ? [] : [`${name} ${Number(value[side]).toFixed(2)}`]).join(' ');
      const price = (value, sides) => sides.flatMap(([side,label]) =>
        number(value?.[side]) === null ? [] : [label + ' ' + Number(value[side]).toFixed(2)]).join(' ');
      const paused = kind => market?.suspended?.includes(kind) ? '暫停' : '';
      const moneyline = compact ? '' : [money(market?.moneyline),paused('moneyline')].filter(Boolean).join(' ');
      const openMoney = nfl || money(open?.moneyline) === moneyline ? '' : money(open?.moneyline);
      if (total === null && spread === null && !moneyline) return null;
      const row = { spread:null, total:null, ...(pending ? { pending:true } : {}), moneyline:moneyline ? moneyline + (openMoney ? '（開盤 ' + openMoney + '）' : '') : '' };
      if (spread !== null) {
        // 讓分一律以「讓分方」呈現，運彩與國際兩列寫同一隊，例如「馬刺 -9」。平手盤寫「平手」。
        // 完賽後不改寫成過盤方，只在括號補「誰過盤」，例如「溜馬 -2（魔術過盤）」。
        const favoriteAway = spread > 0;
        const favoriteLine = spread === 0 ? '平手' : '-' + String(Math.abs(spread));
        row.spread = { team:spread === 0 ? '' : favoriteAway ? awayName : homeName,
          line:nfl ? (spread === 0 ? '平手' : '-' + nflNumber(Math.abs(spread))) : favoriteLine,
          side:spread === 0 ? 'even' : favoriteAway ? 'away' : 'home',
          opening:openingLine('spread', value => spread === 0 ? signed(value) : signed(spread > 0 ? -value : value)), result:'', push:false };
        if (settle) {
          const margin = Number(score[1]) - Number(score[0]) + spread;
          const result = football ? asianOutcome(margin) : asianOutcome(Math.sign(margin));
          const prefix = game.status === 'live' ? '目前' : '';
          row.spread.push = result === 'push';
          const homeCovered = ['win','halfWin'].includes(result);
          row.spread.coverSide = result === 'push' ? null : homeCovered ? 'home' : 'away';
          row.spread.coverTeam = result === 'push' ? '' : homeCovered ? homeName : awayName;
          const half = ['halfWin','halfLoss'].includes(result);
          row.spread.coverResult = result === 'push' ? '走盤' : half ? (homeCovered ? '半過' : '半倒') : homeCovered ? '過盤' : '倒盤';
          row.spread.result = '（' + (result === 'push' ? prefix + '走盤' : prefix + row.spread.coverTeam + (half ? '半過' : '過盤')) + '）';
        }
        if (showPrices) row.spread.prices = price(market?.spreadPrice,orderedSides);
        if (paused('spread')) row.spread.result = paused('spread');
      }
      if (total !== null) {
        row.total = { line:line(total), opening:openingLine('total'), result:'' };
        if (settle) {
          const points = Number(score[0]) + Number(score[1]);
          row.total.result = game.status === 'live' ? `目前 ${points} ${football ? '球' : '分'}`
            : points > total ? '開大' : points < total ? '開小' : '走';
        }
        if (showPrices) row.total.prices = price(market?.totalPrice,[['over','大'],['under','小']]);
        if (paused('total')) row.total.result = paused('total');
      }
      if (nfl && settle && market.moneyline && Object.values(market.moneyline).some(value => number(value) !== null)) {
        const [away,home] = score.map(Number);
        const result = home === away ? '和局' : (home > away ? homeName : awayName) + (game.status === 'live' ? '領先' : '勝');
        row.moneylineResult = (game.status === 'live' ? '目前' : '') + result;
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
        const result = spread.result ? (spread.result.startsWith('（') ? '' : ' ') + spread.result : '';
        parts.push(`${spread.team ? spread.team + ' ' : ''}${spread.line}${result}${spread.opening}`,
          ...(spread.prices ? [spread.prices] : []));
      }
      if (total) parts.push(`大小 ${total.line}${total.opening}`, ...(total.result ? [total.result] : []),
        ...(total.prices ? [total.prices] : []));
      if (moneyline) parts.push(`不讓分 ${moneyline}${row.moneylineResult ? ' ' + row.moneylineResult : ''}`);
      if (row.pending) parts.push('比分待確認');
      return parts.join('｜');
    });
  }

  function lineProgress(game, { opening = false, withCode = opening, hideMissing = false, ...options } = {}) {
    const rows = marketLines(game,{ ...options,opening });
    if (rows.every(row => row === null)) return [];
    const code = withCode && rows[0] && game.odds.taiwan.code ? ' #' + game.odds.taiwan.code : '';
    if (hideMissing) return rows.flatMap((row,i) => row ? [`${i ? '國際盤' : '運彩盤' + code} ${row}`] : []);
    return rows.flatMap((row, i) => row ? [`${i ? '國際' : '運彩' + code} ${row}`] : []);
  }

  // 抽樣誤差約 ±50/√n 個百分點。10 場約 ±15.8，8 場約 ±17.7，20 場約 ±11。
  // 近 10 場是常用門檻，能兼顧單場結果的影響與球季中可顯示的時間。
  const coverMinimum = 10;
  const nflNumber = value => Number(value).toFixed(1);
  const nflSpreadLine = value => (value > 0 ? '+' : '') + nflNumber(value);

  function nflPeriodTotal(periods, count) {
    const quarters = periods?.quarters?.slice(0,count);
    if (quarters?.length !== count || quarters.some(pair =>
      pair?.length !== 2 || pair.some(value => number(value) === null))) return null;
    return [0,1].map(i => quarters.reduce((total,pair) => total + Number(pair[i]),0));
  }

  const nflMarketGroups = [
    ['half','上半場',[['spread','讓分','66'],['total','大小','68'],['moneyline','不讓分','60']]],
    ['first','第1節',[['spread','讓分',null],['total','大小','236'],['moneyline','不讓分','235']]],
    ['awayTotal','客隊大小',[['total','大小','228']]],
    ['homeTotal','主隊大小',[['total','大小','227']]],
  ];

  function nflExtraMarkets(game) {
    const local = game.odds?.taiwan?.markets ?? [];
    const international = game.odds?.international?.markets;
    return nflMarketGroups.map(([period,label,fields]) => {
      const score = period === 'half' || period === 'first' ? nflPeriodTotal(game.nflPeriods,period === 'half' ? 2 : 1)
        : game.score ? [game.score[period === 'homeTotal' ? 1 : 0],0] : null;
      return { label, rows:fields.map(([field,title,code]) => {
        const markets = local.filter(row => String(row.code) === code).map(row => {
          const prices = Object.fromEntries(row.options.map(({side,price}) => [side,price]));
          return field === 'moneyline' ? { moneyline:prices } : { [field]:row.line, [field+'Price']:prices };
        });
        const other = international?.[period];
        const rows = [markets,other?.[field] != null ? [other] : []].map((list,i) => list.map(market => {
          const odds = field === 'moneyline' ? { moneyline:market.moneyline } : { [field]:market[field] };
          // 上半場在第3節開始後、第1節在第2節開始後就已結算，不再寫「目前」。
          const settled = game.status === 'live' && (period === 'half' ? game.nflPeriod > 2 : period === 'first' ? game.nflPeriod > 1 : false);
          const result = i ? marketDetails({ ...game, ...(settled ? {status:'final',scoreCheck:'verified'} : {}),
            score, odds:{international:odds} })[1] : null;
          const spread = result?.spread;
          const outcome = field === 'spread' ? spread?.push ? spread.result : spread?.result ? spread.push ? spread.result.replace(/[（）]/g,'') : (spread.coverSide === 'home' ? '主隊' : '客隊') + (spread.result.includes('半過') ? '半過' : '過盤') : ''
            : result?.total?.result ?? result?.moneylineResult;
          return { line:market[field], prices:market[field === 'moneyline' ? field : field+'Price'], outcome };
        }));
        return { title, field, rows };
      }) };
    });
  }

  function isNflTouchdownMarket(row) {
    if (!Number.isFinite(row?.line) || row.line < 0 || typeof row.name !== 'string') return false;
    const match = /^(?:達陣數\s*大小|\[達陣數\]\s*大小)(?:\s+(\d+(?:\.\d+)?))?$/.exec(row.name.trim());
    return !!match && (match[1] === undefined || Number(match[1]) === row.line);
  }

  function nbaCardContext(game) {
    const neutral = game.neutralSite === true;
    const labels = [game.cupFinal === true && 'NBA 盃冠軍戰', neutral && '中立場地'].filter(Boolean);
    return { neutral, labels };
  }

  function meetingRecord(rows,key) {
    const record = {wins:0,losses:0};
    for (const {teams,score} of rows) {
      const side = teams.indexOf(key);
      if (side < 0) continue;
      if (score[side] > score[1-side]) record.wins++;
      if (score[side] < score[1-side]) record.losses++;
    }
    return record;
  }

  function nbaCardNotes(game,names) {
    const rows = game.pregame?.nbaMeetings?.rows;
    let meetings = null;
    if (Array.isArray(rows)) {
      const {wins,losses} = meetingRecord(rows,game.away?.key);
      meetings = rows.length ? `本季交手：${names[0]} ${wins} 勝 ${losses} 負` : '本季首次交手';
    }
    const missing = game.pregame?.nbaOut;
    const sides = (missing?.names ?? []).flatMap((players,i) => {
      const count = missing.counts[i];
      if (!players.length) return [];
      return [(i ? '主：' : '客：') + players.join('、') +
        (count > players.length ? ` 等 ${count} 人` : '')];
    });
    return {meetings,out:sides.length ? '主要缺陣　' + sides.join('　') : null};
  }

  function statGrid(entries, scope) {
    const escape = value => String(value ?? '').replace(/[&<>"']/g,char =>
      ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const cells = entries.filter(([,value]) => value != null && value !== "").map(([label,value]) => `<span class="stat-cell"><span class="stat-label">${escape(label)}</span><strong class="stat-value">${escape(value)}</strong></span>`).join('');
    return cells ? `${scope ? `<span class="stat-scope">${escape(scope)}</span>` : ''}<span class="stat-grid">${cells}</span>` : '';
  }

  const format = { statGrid, meetingRecord, nbaCardNotes, nbaCardContext, injurySummary, oddsSummary, marketDetails, marketLines, lineProgress, asianOutcome,
    footballTeamTotalLine, nflNumber, nflSpreadLine, nflPeriodTotal, nflExtraMarkets, isNflTouchdownMarket, nflOddsStale, coverMinimum };
  if (typeof module === 'object' && module.exports) module.exports = format;
  else globalThis.Phase1Format = format;
})();
