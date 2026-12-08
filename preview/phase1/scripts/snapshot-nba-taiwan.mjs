// 獨立箱內工具。只讀當天的清單附帶的主盤，每輪發一次內容查詢，禁止跟隨轉址或重試。
import { spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { lotteryLeague } from './lottery-leagues.mjs';
import { lotteryNumber, lotteryPrice, lotterySelectionLine, lotterySide } from './lottery-markets.mjs';

const origin = 'https://www-talo-ssb-pr.sportslottery.com.tw';
const endpoint = origin + '/services/content/get';
const minimumInterval = 5000;
const taipeiDate = time => new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Taipei'}).format(time);
const types = [
  ['moneyline','219',/^不讓分$/, /^Winner \(Incl\. Overtime\)$/],
  ['spread','223',/^\[總分\]讓分\s+([+-]?[\d.]+)$/, /^Handicap ([+-]?[\d.]+) \(Incl\. Overtime\)$/],
  ['total','225',/^\[總分\]大小\s+([\d.]+)$/, /^Total ([\d.]+) \(Incl\. Overtime\)$/],
];

export function taiwanObservations(data,taipeiDay,stamp) {
  if (!Array.isArray(data)) throw new Error('運彩賽事清單格式不符');
  const result = [];
  for (const event of data) {
    const start = Date.parse(event.tsstart);
    const fixtures = lotteryLeague(event.tournamentname) === 'nba' && event.idfoeventtype === 'MATCH';
    if (!fixtures || !/^\d+\.\d+$/.test(event.idfoevent) || !Number.isFinite(start) ||
        taipeiDate(start) !== taipeiDay || Date.parse(stamp) >= start) continue;
    const away = event.participantname_away?.trim(), home = event.participantname_home?.trim();
    if (!away || !home) continue;
    const markets = Array.isArray(event.markets) ? event.markets : [];
    for (const [market,code,chinese,english] of types) {
      const matches = markets.filter(row => row.ismainline === true && row.is4inrunning === false &&
        (chinese.test(row.name) || row.externalreference?.split('/')[0] === code && english.test(row.name)));
      if (matches.length !== 1) continue;
      const quote = matches[0];
      const label = chinese.exec(quote.name) ?? english.exec(quote.name);
      const line = lotteryNumber(label[1]);
      const params = new URLSearchParams(quote.externalreference?.split('/')[1]?.replaceAll('|','&'));
      const reference = params.get(market === 'spread' ? 'hcp' : market);
      if (market !== 'moneyline' && (line === null || reference !== null && lotteryNumber(reference) !== line)) continue;
      const selected = Array.isArray(quote.selections) ? quote.selections : [];
      const prices = {};
      for (const selection of selected) {
        const key = lotterySide(selection, code, market === 'total', {away,home});
        const price = lotteryPrice(selection);
        const points = lotterySelectionLine(selection.name);
        if (points && market !== 'moneyline' && Number(points[1]) !== (market === 'spread' && key === 'away' ? -line : line)) continue;
        if (key && key !== 'draw' && price && selection.istradable !== false && !selection.idfoselectionsuspensiontype)
          prices[key] = Number(price.toFixed(4));
      }
      const status = quote.istradable === false || event.istradable === false || selected.some(row => row.idfoselectionsuspensiontype) ?
        'suspended' : quote.istradable === true && quote.idfobolifestate === 'O' ? 'available' : 'unreported';
      if (market === 'moneyline' && !Object.keys(prices).length && status !== 'suspended') continue;
      result.push({type:'observation',kind:'taiwan',channel:'taiwan-official',eventCode:event.idfoevent,
        start:new Date(start).toISOString(), away,home,market,observedAt:stamp,line,prices,status});
    }
  }
  return result;
}

async function run(taipeiDay,out) {
  if (!/^\d{4}-\d\d-\d\d$/.test(taipeiDay) || taipeiDate(Date.parse(taipeiDay + 'T12:00:00+08:00')) !== taipeiDay) {
    throw new Error('請輸入台北比賽日期 YYYY-MM-DD');
  }
  mkdirSync(out,{recursive:true});
  const log = join(out,'taiwan-requests.jsonl');
  const output = join(out,`taiwan-${taipeiDay}.jsonl`);
  // 同一個輸出資料夾限制同時一輪。上次完成後至少等五秒才可再次送出。
  const lock = join(out,'.taiwan-capture.lock');
  const fd = openSync(lock,'wx');
  try {
    const previous = existsSync(log) ? readFileSync(log,'utf8').trim().split('\n').at(-1) : '';
    const finished = previous ? Date.parse(JSON.parse(previous).finishedAt) : null;
    const pause = finished === null ? 0 : Math.max(0,finished + minimumInterval - Date.now());
    if (pause) await delay(pause);
    const startedAt = new Date().toISOString();
    const request = JSON.stringify({contentId:{type:'eventListBySportTypeDay',id:`BKB/${taipeiDay.replaceAll('-','')}/0/500/D`},
      clientContext:{language:'ZH',ipAddress:'0.0.0.0'}});
    const response = spawnSync('curl',['-q','--silent','--show-error','--compressed','--connect-timeout','7','--max-time','18',
      '--request','POST','--header','Content-Type: application/json','--header','Accept: application/json, text/plain, */*',
      '--header','Origin: ' + origin,'--header','Referer: ' + origin + '/daily-coupons',
      '--data-binary',request,'--write-out','\n%{http_code}',endpoint],
      {encoding:'utf8',maxBuffer:10*1024*1024});
    const finishedAt = new Date().toISOString();
    const http = Number(response.stdout?.split('\n').at(-1)) || null;
    const body = response.stdout?.slice(0,response.stdout.lastIndexOf('\n')) ?? '';
    let data, result;
    if ([403,429].includes(http) || /^\s*</.test(body)) result = 'blocked';
    else if (response.status !== 0 || http !== 200) result = 'http-error';
    else {
      try {
        const payload = JSON.parse(body);
        if (/captcha|challenge|robot|verif/i.test(String(payload.errorType ?? ''))) result = 'blocked';
        else if (payload.errorType === 'CONTENT_NOT_FOUND') data = [];
        else if (!payload.errorType && Array.isArray(payload.data)) data = payload.data;
        else result = 'invalid-response';
      } catch { result = 'invalid-response'; }
    }
    const observations = data ? taiwanObservations(data,taipeiDay,finishedAt) : [];
    const entry = {type:'request',taipeiDay,startedAt,finishedAt,http,curlExit:response.status,result:result ?? 'ok',
      observations:observations.length,games:new Set(observations.map(row => row.eventCode)).size,
      previousGapMs:finished === null ? null : Date.parse(startedAt) - finished};
    appendFileSync(log,JSON.stringify(entry)+'\n');
    appendFileSync(output,[entry,...observations].map(row => JSON.stringify(row)+'\n').join(''));
    console.log(JSON.stringify({...entry,output}));
    if (result) process.exitCode = 1;
  } finally {
    closeSync(fd);
    unlinkSync(lock);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [day,out='/workspace/nba-market2-snapshots',...extra] = process.argv.slice(2);
  if (!day || extra.length) throw new Error('用法：node snapshot-nba-taiwan.mjs YYYY-MM-DD [輸出資料夾]');
  await run(day,resolve(out));
}
