import { day, shift } from './sports.mjs';

const californiaTime = new Intl.DateTimeFormat('en', {
  timeZone:'America/Los_Angeles', timeZoneName:'longOffset'
});

function taiwanDateAfterCaliforniaClose(date) {
  // The offset at local midday also applies to the 18:30 sales cutoff on DST transition days.
  const midday = new Date(date + 'T20:00:00Z');
  const offset = californiaTime.formatToParts(midday).find(part => part.type === 'timeZoneName').value.slice(3);
  return day(date + 'T18:30:00' + offset);
}

export const lotteries = {
  daily539:{ name:'今彩 539', count:5, max:39, zone:'台灣' },
  marksix:{ name:'香港六合彩', count:6, max:49, zone:'香港' },
  fantasy5:{ name:'美國天天樂（加州 Fantasy 5）', count:5, max:39, zone:'加州' },
};

export function draw(game, period, date, main, special = null, drawAt = null) {
  const { count, max } = lotteries[game];
  const numbers = main.map(Number).sort((a,b) => a-b);
  const all = special === null ? numbers : [...numbers, Number(special)];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || numbers.length !== count
    || (game === 'marksix') !== (special !== null) || new Set(all).size !== all.length
    || all.some(n => !Number.isInteger(n) || n < 1 || n > max)) return null;
  return { period:period == null ? null : String(period), localDate:date,
    taiwanDate:drawAt ? day(drawAt) : game === 'fantasy5' ? taiwanDateAfterCaliforniaClose(date) : date,
    drawAt, numbers, special:special === null ? null : Number(special) };
}

const verifiedRows = rows => {
  const valid = rows.filter(Boolean);
  if (!valid.length) throw new Error('找不到有效開獎紀錄');
  return valid;
};

export function taiwanResults(json) {
  const rows = json.content?.daily539Res;
  if (json.rtCode !== 0 || !Array.isArray(rows)) throw new Error('台彩 API 回應格式不符');
  return rows.length ? verifiedRows(rows.map(row => draw('daily539', row.period, row.lotteryDate.slice(0,10), row.drawNumberSize))) : [];
}

// 星彩網刊登台灣日期。其餘 Fantasy 5 來源刊登加州開獎日期。
export function starResults(html, game) {
  const records = [...html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)].flatMap(([, row]) => {
    const id = row.match(new RegExp('/games/' + game + '/draws/([0-9-]+)"'))?.[1];
    const date = row.match(/>(\d{4}\/\d{2}\/\d{2})（週/)?.[1]?.replaceAll('/','-');
    const values = [...row.matchAll(/class="ball ball-[^"]*">\s*(\d+)\s*<\/span>/g)].map(([,n]) => n);
    if (!id || !date || !values.length) return [];
    const hkPeriod = row.match(/(\d{4})年第(\d+)期/);
    if (game === 'marksix') {
      if (!hkPeriod || values.length !== 7) return [];
      return [draw(game, hkPeriod[1].slice(-2) + '/' + hkPeriod[2].padStart(3,'0'), date, values.slice(0,6), values[6])];
    }
    return [draw(game,id,game === 'fantasy5' ? shift(date,-1) : date,values)];
  });
  return verifiedRows(records);
}

export function naviResults(html, game) {
  return verifiedRows([...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([,row]) => {
    const cells = [...row.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(([,cell]) => cell.trim());
    const hk = game === 'marksix';
    if (!(hk ? /^\d\d\/\d{1,3}$/ : /^\d{9}$/).test(cells[0] || '') || !/^\d{4}-\d\d-\d\d$/.test(cells[1])) return [];
    const numbers = Array.from({length:hk ? 7 : 5}, (_,i) => cells[2 + i*2]);
    if (!numbers.every(value => /^\d+$/.test(value))) return [];
    const period = hk ? cells[0].replace(/\/(\d+)$/, (_, n) => '/' + n.padStart(3,'0')) : cells[0];
    return [draw(game, period, cells[1], numbers.slice(0, hk ? 6 : 5), hk ? numbers[6] : null)];
  }));
}

export function lotteryNet(html) {
  const matches = [...html.matchAll(/href="\/california\/fantasy-5\/numbers\/(\d\d)-(\d\d)-(\d{4})"[^>]*>[\s\S]*?<ul\b[^>]*>([\s\S]*?)<\/ul>/g)];
  return verifiedRows(matches.map(([,m,d,y,list]) => draw('fantasy5',null,`${y}-${m}-${d}`,
    [...list.matchAll(/class="ca-fantasy-5 ball">\s*(\d+)\s*</g)].map(([,n]) => n))));
}

export function lotteryUSA(html) {
  return verifiedRows([...html.matchAll(/<tr\b[^>]*class="[^"]*\bc-draw-card"[^>]*>([\s\S]*?)<\/tr>/g)].flatMap(([,row]) => {
    const label = row.match(/class="c-draw-card__draw-date-sub">([^<]+)</)?.[1];
    if (!label || !/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(label.trim())) return [];
    const time = Date.parse(label.trim() + ' UTC');
    if (!Number.isFinite(time)) return [];
    const date = new Date(time).toISOString().slice(0,10);
    const numbers = [...row.matchAll(/<li class="c-ball c-ball--sm">\s*(\d+)\s*<\/li>/g)].map(([,n]) => n);
    return [draw('fantasy5',null,date,numbers)];
  }));
}

export function californiaResults(json) {
  const rows = json.games?.find(game => /fantasy\s*5/i.test(game.name))?.draws
    ?? [json.MostRecentDraw, ...(json.PreviousDraws ?? [])].filter(Boolean);
  return verifiedRows(rows.map(row => {
    const raw = row.drawDate ?? row.DrawDate;
    const winning = row.winningNumbers ?? row.WinningNumbers;
    const numbers = Array.isArray(winning) ? winning : Object.values(winning ?? {});
    if (typeof raw !== 'string') return null;
    const date = raw.slice(0,10);
    // The official date can be midnight in the API; draw-close time is not the draw time.
    return draw('fantasy5', row.drawNumber ?? row.DrawNumber, date,
      numbers.map(value => value?.Number ?? value?.number ?? value));
  }));
}

export function hkjcResults(json) {
  return verifiedRows((json.data?.lotteryDraws ?? []).flatMap(row => {
    const { drawnNo, xDrawnNo } = row.drawResult ?? {};
    if (!row.year || !row.no || !row.drawDate || !drawnNo || xDrawnNo == null) return [];
    const values = Array.isArray(drawnNo) ? drawnNo : drawnNo.split(/[,\s+]+/);
    const localDate = row.drawDate.slice(0,10);
    const candidate = row.drawDate.includes('T') ? row.drawDate.replace(/(T\d\d:\d\d(?::\d\d)?)$/, '$1+08:00') : null;
    const drawAt = candidate && Number.isFinite(Date.parse(candidate)) ? new Date(candidate).toISOString() : null;
    return [draw('marksix', String(row.year).slice(-2) + '/' + String(row.no).padStart(3,'0'), localDate, values, xDrawnNo, drawAt)];
  }));
}

export function reconcile(game, sources, date, now, previous) {
  const available = sources.flatMap(({ data, provenance }) => data.map(row => ({ ...row, provenance })))
    .filter(row => row.taiwanDate <= date && (game === 'fantasy5' || row.period));
  const empty = { id:game, name:lotteries[game].name, status:'missing', period:null, localDate:null,
    taiwanDate:null, drawAt:null, groups:[], firstSeenAt:null };
  const key = row => game === 'fantasy5' ? row.localDate : row.period;
  const newest = available.toSorted((a,b) => key(b).localeCompare(key(a)));
  if (!newest.length) return empty;

  function compareDraw(drawKey) {
    // Compare at most one observation per publisher, in source priority order.
    const picks = available.filter(row => key(row) === drawKey);
    const groups = [...new Map(picks.toReversed().map(row => [row.provenance.source,row])).values()].reverse();
    const top = groups[0];
    const period = groups.find(row => row.period)?.period ?? null;
    const signatures = new Set(groups.map(row => JSON.stringify([row.numbers,row.special])));
    const periods = new Set(groups.map(row => row.period).filter(Boolean));
    const status = signatures.size > 1 || periods.size > 1 ? 'conflict' : groups.length > 1 ? 'verified' : 'pending';
    const firstSeenAt = previous?.localDate && key(previous) === drawKey ? previous.firstSeenAt || now : now;
    return { ...empty, status, period, localDate:top.localDate, taiwanDate:top.taiwanDate,
      drawAt:groups.find(row => row.drawAt)?.drawAt ?? null, groups, firstSeenAt };
  }

  const drawKeys = [...new Set(newest.map(key))];
  const latest = compareDraw(drawKeys[0]);
  if (game === 'fantasy5') latest.recentDraws = drawKeys.slice(1,3).map(compareDraw);
  return latest;
}

export const officialTaiwan = month =>
  `https://api.taiwanlottery.com/TLCAPIWeB/Lottery/Daily539Result?period=&month=${month}&pageNum=1&pageSize=5`;
export const officialCalifornia = 'https://www.calottery.com/api/v1.5/drawgames/8';
export const sourcesLottery = {
  daily539:[
    ['星彩網','https://star539.com/games/daily539', html => starResults(html,'daily539')],
    ['樂透導航','https://www.lottonavi.com/historical/dailycash/', html => naviResults(html,'daily539')],
  ],
  marksix:[
    ['星彩網','https://star539.com/games/marksix', html => starResults(html,'marksix')],
    ['樂透導航','https://www.lottonavi.com/historical/marksix/', html => naviResults(html,'marksix')],
  ],
  fantasy5:[
    ['星彩網','https://star539.com/games/fantasy5', html => starResults(html,'fantasy5')],
    ['Lottery.net','https://www.lottery.net/california/fantasy-5/numbers', lotteryNet],
    ['LotteryUSA','https://www.lotteryusa.com/california/fantasy-5/', lotteryUSA],
  ],
};
