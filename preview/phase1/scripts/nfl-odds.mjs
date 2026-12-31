import { execFile } from 'node:child_process';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs, promisify } from 'node:util';
import { day, shift } from './sports.mjs';
import { diskFiles, freshness } from './lottery-file-store.mjs';
import { lotteryLeague } from './lottery-leagues.mjs';
import { lotterySide } from './lottery-markets.mjs';

const origin = 'https://www-talo-ssb-pr.sportslottery.com.tw';
const endpoint = `${origin}/services/content/get`;
const directory = fileURLToPath(new URL('../data/', import.meta.url));
const curl = promisify(execFile);
const curlTimeoutMs = 16_000;
const requestBudgetMs = 30 * 60_000;
const requestGapMs = 1500;
const retryDelays = [2000, 4000, 6000, 8000];
const retryJitterMs = 500;
const budgetIssue = '已達本次抓取時間上限';
const accessDenied = '來源拒絕存取';
const dayList = 'eventListBySportTypeDay';
const sampleNote = '2026-12-07：資料介面 12 場；頁面標題 11 場，810 無全場不讓分';
const emptyMainOdds = { spread: null, total: null, moneyline: null, spreadPrice: null, totalPrice: null };

const marketTypes = new Map([
  ['219', { name: '不讓分', kind: 'winner', main: 'moneyline', english: 'Winner' }],
  ['223', { name: '[總分]讓分', kind: 'hcp', main: 'spread', english: 'Handicap' }],
  ['225', { name: '[總分]大小', kind: 'total', main: 'total', english: 'Total' }],
  ['227', { team: 'home', kind: 'total' }],
  ['228', { team: 'away', kind: 'total' }],
  ['229', { name: '[總分]單雙', kind: 'parity' }],
  ['235', { name: '[第1節]不讓分', kind: 'winner', draw: true, quarter: true }],
  ['236', { name: '[第1節]大小', kind: 'total', quarter: true }],
  ['60', { name: '[上半場]不讓分', kind: 'winner', draw: true }],
  ['66', { name: '[上半場]讓分', kind: 'hcp' }],
  ['68', { name: '[上半場]大小', kind: 'total' }],
  ['74', { name: '[上半場]單雙', kind: 'parity' }],
]);

const trim = value => typeof value === 'string' ? value.trim() : '';
const label = value => trim(value).replace(/\s+/g, ' ');
const observationTime = value => /(?:Z|[+-]\d\d:\d\d)$/.test(trim(value)) ? Date.parse(value) : NaN;
const taipeiTimestamp = date => new Date(date.getTime() + 8 * 3600000).toISOString().slice(0, 19) + '+08:00';
const numberText = '[+-]?(?:\\d+(?:\\.\\d+)?|\\.\\d+)';
const numberPattern = new RegExp(`^${numberText}$`);
const lineSuffix = new RegExp(`^(.+) (${numberText})$`);
const numeric = value => {
  const number = typeof value === 'number' ? value : numberPattern.test(trim(value)) ? Number(value) : NaN;
  return Number.isFinite(number) ? number : null;
};

function decimalPrice(selection) {
  const up = numeric(selection.currentpriceup), down = numeric(selection.currentpricedown);
  if (up === null || up < 0 || !(down > 0)) throw new Error('選項賠率無效');
  const price = (100 + Math.round(up * 100 / down)) / 100;
  if (!Number.isFinite(price)) throw new Error('選項賠率無效');
  return price;
}

function parseMarket(row, game, code, params, compact) {
  const type = marketTypes.get(code);
  if (!type) throw new Error('未識別的玩法代碼');

  const { kind, draw, quarter } = type;
  const hasLine = kind === 'total' || kind === 'hcp';
  const attributes = new URLSearchParams(params?.replaceAll('|', '&'));
  const line = hasLine ? numeric(attributes.get(kind)) : null;
  const name = label(row.name);
  const withoutOvertime = type.english && / \(Incl\. Overtime\)$/.test(name)
    ? name.slice(0, -' (Incl. Overtime)'.length) : null;
  const titleWithLine = hasLine && lineSuffix.exec(withoutOvertime ?? name);
  const title = titleWithLine ? titleWithLine[1] : draw ? name.replace(/\s*[（(]含和局[）)]$/, '') : withoutOvertime ?? name;
  const expected = type.team ? `${label(game[type.team])} 大小` : type.name;
  if (title !== expected && !(withoutOvertime && title === type.english)) {
    throw new Error(`玩法代碼與名稱不一致，預期 ${expected}`);
  }
  if (Boolean(quarter) !== attributes.has('quarternr') || quarter && attributes.get('quarternr') !== '1') {
    throw new Error('玩法節次不一致');
  }
  if (hasLine && (line === null || titleWithLine && numeric(titleWithLine[2]) !== line)) {
    throw new Error('玩法線位不一致或缺失');
  }

  const sides = kind === 'total' ? ['over', 'under'] : kind === 'parity' ? ['odd', 'even'] :
    draw ? ['home', 'away', 'draw'] : ['home', 'away'];
  const options = new Map();
  for (const selection of row.selections ?? []) {
    const name = label(selection.name);
    const withLine = hasLine && lineSuffix.exec(name);
    const side = kind === 'parity' ? (!trim(selection.hadvalue) && ({ 單: 'odd', 雙: 'even' })[name]) :
      lotterySide(selection, code, kind === 'total', game);
    if (!sides.includes(side) || options.has(side)) throw new Error('選項無法對應或重複');
    const price = compact ? numeric(selection.price) : decimalPrice(selection);
    if (!(price >= 1) || selection.istradable === false || selection.idfoselectionsuspensiontype) throw new Error('選項賠率無效或已停開');
    const option = { side, name, price };
    if (hasLine) {
      const selectionLine = numeric(withLine?.[2]);
      const expectedLine = kind === 'hcp' && side === 'away' ? -line : line;
      if (selectionLine !== expectedLine || [selection.line, selection.currenthandicap]
        .some(value => value != null && value !== '' && numeric(value) !== line)) {
        throw new Error('選項線位與玩法線位不一致');
      }
      if (kind === 'hcp') option.handicap = selectionLine;
    }
    options.set(side, option);
  }
  if (options.size !== sides.length) throw new Error('選項不完整');
  return { code, name, line, options: sides.map(side => options.get(side)) };
}

function parseOdds(rows, game, issues, compact = false) {
  const close = {};
  const candidates = new Map(), markets = [];
  for (const row of rows) {
    if (row?.ismainoutright || row?.istradable === false) continue;
    const reference = trim(row?.externalreference);
    const [code, params] = reference.split('/');
    try {
      const market = parseMarket(row, game, code, params, compact);
      const main = marketTypes.get(code).main;
      if (main) {
        if (!candidates.has(main)) candidates.set(main, []);
        candidates.get(main).push({ market, mainLine: row.ismainline === true });
      } else {
        markets.push(market);
      }
    } catch (error) {
      issues.push(`${reference || '缺玩法代碼'} ${label(row?.name)}：${error.message}`);
    }
  }

  for (const [main, rows] of candidates) {
    const preferred = rows.filter(row => row.mainLine);
    const selected = preferred.length ? preferred : rows;
    if (selected.length > 1) {
      issues.push(`${selected[0].market.code} ${selected[0].market.name}：無法辨識唯一主盤`);
      continue;
    }
    const { market } = selected[0];
    const prices = Object.fromEntries(market.options.map(({ side, price }) => [side, price]));
    if (main !== 'moneyline') close[main] = market.line;
    close[main === 'moneyline' ? main : `${main}Price`] = prices;
  }
  markets.sort((a, b) => Number(a.code) - Number(b.code) || a.line - b.line);
  return { close, markets };
}

const isNflMatch = row => row?.idfosporttype === 'UFB' && row.idfoeventtype === 'MATCH' &&
  lotteryLeague(row.tournamentname) === 'nfl';

function readGame(row) {
  const { tsstart } = row;
  const id = trim(row.idfoevent), code = trim(row.listcode);
  const away = trim(row.participantname_away), home = trim(row.participantname_home);
  if (!id || !code || !away || !home || !Number.isFinite(Date.parse(tsstart)) || !Array.isArray(row.markets)) {
    throw new Error('賽事欄位不完整');
  }
  return { id, league: 'nfl', start: new Date(tsstart).toISOString(), away, home, taiwan: { code } };
}

const keyOf = game => `${day(game.start)}/${game.taiwan.code}`;
const seasonOf = start => {
  const [year, month] = day(start).split('-').map(Number);
  return month < 7 ? year - 1 : year;
};

export function verifyNflHistory(file, history) {
  const { league, season, games } = history ?? {};
  if (league !== 'nfl' || !Number.isInteger(season) || file !== `nfl-${season}.json` || !Array.isArray(games) ||
      games.some(game => !game?.id || game.league !== league || !game.away || !game.home || !game.taiwan?.code ||
        !game.taiwan.open || !game.taiwan.close || !Array.isArray(game.taiwan.markets) ||
        !Number.isFinite(Date.parse(game.start)) || seasonOf(game.start) !== season) ||
      new Set(games.map(keyOf)).size !== games.length) {
    throw new Error(`NFL 盤口歷史格式無效或賽事重複：${file}`);
  }
}

function readCurlResponse(stdout = '') {
  const footer = /\n(\d{3})$/.exec(stdout);
  let body = footer ? stdout.slice(0, footer.index) : stdout;
  let headers = '', responseStatus;
  // curl 可能先輸出代理的 CONNECT 或 HTTP 1xx，判斷時只看最後一組回應標頭。
  for (let block; (block = /^HTTP\/\S+ (\d{3})[^\r\n]*\r?\n(?:[^\r\n]+\r?\n)*\r?\n/.exec(body));) {
    [, responseStatus] = block;
    headers = block[0];
    body = body.slice(headers.length);
  }
  return { httpStatus: Number(footer?.[1]) || Number(responseStatus ?? 0), headers, body };
}

function deniedResponse({ httpStatus, headers, body }) {
  if (httpStatus === 403 || /^cf-mitigated:[ \t]*challenge[ \t]*\r?$/im.test(headers)) return true;
  const html = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html|html\b|head\b|body\b|title\b)/i.test(body);
  const challenge = /\/cdn-cgi\/challenge-platform\/|\b(?:_cf_chl_opt|cf-chl-[\w-]+|challenge-form)\b|just a moment|checking your browser|(?:verify|verifying) (?:that )?you are (?:a )?human|enable javascript and cookies|驗證您?是人類/i;
  return html && challenge.test(body);
}

async function postContent(runCurl, type, id) {
  const args = [
    '-q', '--silent', '--show-error', '--include', '--connect-timeout', '8', '--max-time', '15', '--request', 'POST',
    // 標頭順序會影響 Cloudflare 是否放行：User-Agent 放最前面時實測 5/5 成功，放在 Accept 之後 0/5。
    '--header', 'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
    '--header', 'Content-Type: application/json',
    '--header', `Origin: ${origin}`,
    '--header', `Referer: ${origin}/daily-coupons`,
    '--header', 'Accept: application/json, text/plain, */*',
    '--data-binary', JSON.stringify({ contentId: { type, id }, clientContext: { language: 'ZH', ipAddress: '0.0.0.0' } }),
    '--write-out', '\n%{http_code}', endpoint,
  ];
  try {
    const { stdout } = await runCurl('curl', args, { maxBuffer: 8 * 1024 * 1024, timeout: curlTimeoutMs });
    return readCurlResponse(stdout);
  } catch (error) {
    const response = readCurlResponse(error.stdout);
    if (deniedResponse(response)) return response;
    throw error;
  }
}

function requester(runCurl, wait, requests, deadline, now) {
  return async (type, id, validate) => {
    let pause = requests.length ? requestGapMs : 0;
    const request = { type, id, attempts: [], status: '本次未取得' };
    requests.push(request);
    for (const backoff of [...retryDelays, null]) {
      if (performance.now() + pause + curlTimeoutMs > deadline) break;
      if (pause) await wait(pause);
      const started = performance.now();
      if (started + curlTimeoutMs > deadline) break;
      const attempt = {};
      request.attempts.push(attempt);
      try {
        const responseData = await postContent(runCurl, type, id);
        const { httpStatus, body } = responseData;
        attempt.httpStatus = httpStatus;
        if (deniedResponse(responseData)) {
          attempt.checkedAt = taipeiTimestamp(now());
          attempt.error = accessDenied;
          request.status = accessDenied;
          return null;
        }
        const ok = httpStatus >= 200 && httpStatus < 300;
        if (!ok && httpStatus !== 404) throw new Error(`HTTP ${httpStatus}`);
        let response;
        try { response = JSON.parse(body); }
        catch { throw new Error(ok ? '回應不是 JSON' : `HTTP ${httpStatus}`); }

        if (type === dayList && response?.errorType === 'CONTENT_NOT_FOUND') {
          request.status = '未掛牌';
          return [];
        }
        if (!ok || response?.errorType) throw new Error(response?.errorType || `HTTP ${httpStatus}`);
        validate(response?.data);
        request.status = '已取得';
        return response.data;
      } catch (error) {
        attempt.error = error.cmd || error.syscall ? `curl ${error.code ?? '執行失敗'}` : error.message;
      } finally {
        attempt.elapsedMs = Math.round(performance.now() - started);
      }
      if (backoff !== null) pause = backoff + Math.floor(Math.random() * (retryJitterMs + 1));
    }
    if (request.attempts.length <= retryDelays.length) request.stopReason = budgetIssue;
    return null;
  };
}

async function readJson(file) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function writeChanged(file, data, previous) {
  if (isDeepStrictEqual(data, previous)) return false;
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(data, null, 2) + '\n');
  await rename(temporary, file);
  return true;
}

async function saveHistory(out, updates, io = diskFiles, onDecision = () => {}) {
  const changed = [];
  for (const [season, entries] of Map.groupBy(updates, ({ game }) => seasonOf(game.start))) {
    const name = `nfl-${season}.json`, file = join(out, 'odds-history', name);
    const previous = await io.readJson(file);
    if (previous) verifyNflHistory(name, previous);
    const games = new Map((previous?.games ?? []).map(game => [keyOf(game), game]));
    let accepted = false;
    for (const { game, close: observed, markets, capturedAt, fromRaw } of entries) {
      const key = keyOf(game), saved = games.get(key);
      const prior = saved?.taiwan;
      const time = observationTime(capturedAt), priorTime = observationTime(saved?.capturedAt);
      // 讀 raw 時須證明觀測更新。既有歷史（含戰情室）若無有效時間，保留原盤。
      const comparison = freshness(capturedAt, saved && (saved.capturedAt ?? null));
      if (!Number.isFinite(time) || (fromRaw && saved && !(time > priorTime)) || time < priorTime) {
        onDecision({game, capturedAt, previousAt:saved?.capturedAt ?? null, freshness:comparison, action:'preserved'});
        continue;
      }
      // 優惠券與每日清單可能只含部分玩法，僅更新實際取得的盤。
      const close = { ...emptyMainOdds, ...(fromRaw || markets === null ? prior?.close : undefined), ...observed };
      const codes = fromRaw && new Set(markets.map(market => market.code));
      const secondary = fromRaw ? [...(prior?.markets ?? []).filter(market => !codes.has(market.code)), ...markets]
        .sort((a, b) => Number(a.code) - Number(b.code) || a.line - b.line) : markets ?? prior?.markets ?? [];
      games.set(key, { ...game, capturedAt, taiwan: {
        code: game.taiwan.code, open: prior?.open ?? close, close, markets: secondary,
      } });
      const closeChanges = Object.keys(close).filter(key => !isDeepStrictEqual(close[key],prior?.close?.[key]));
      const secondaryCodes = [...new Set([...(prior?.markets ?? []), ...secondary].map(m => m.code))];
      const secondaryChanges = secondaryCodes.filter(code => !isDeepStrictEqual(
        prior?.markets?.filter(m => m.code === code) ?? [], secondary.filter(m => m.code === code)));
      onDecision({game, capturedAt, previousAt:saved?.capturedAt ?? null, freshness:comparison,
        action:saved ? 'updated' : 'added', closeChanges, secondaryChanges, closeBefore:prior?.close ?? null, closeAfter:close});
      accepted = true;
    }
    if (!accepted) continue;
    const history = { ...previous, league: 'nfl', season, games: [...games.values()].sort((a, b) =>
      a.start.localeCompare(b.start) || a.taiwan.code.localeCompare(b.taiwan.code)) };
    if (!isDeepStrictEqual(history, previous)) {
      await io.writeText(file, JSON.stringify(history, null, 2) + '\n');
      changed.push(file);
    }
  }
  return changed;
}

export async function importNflRawOdds(out, files, io = diskFiles, onDecision) {
  const updates = [];
  for (const file of files) {
    const raw = await io.readJson(file);
    if (raw?.schema !== 1 || !Array.isArray(raw.games)) continue;
    const candidates = [];
    for (const row of raw.games) {
      if (!isNflMatch(row) || row.istradable === false) continue;
      const time = observationTime(row.lastObservedAt);
      if (!(time < Date.parse(row.tsstart))) continue;
      let game;
      try { game = readGame(row); }
      catch { continue; }
      if (day(game.start) !== raw.date) continue;
      candidates.push({ row, game, capturedAt: new Date(time).toISOString() });
    }
    for (const entries of Map.groupBy(candidates, ({ game }) => keyOf(game)).values()) {
      if (entries.length !== 1) continue;
      const [{ row, game, capturedAt }] = entries;
      const { close, markets } = parseOdds(row.markets, game, [], true);
      if (Object.keys(close).length || markets.length) updates.push({ game, capturedAt, close, markets, fromRaw: true });
    }
  }
  return saveHistory(out, updates, io, onDecision);
}

export async function collectNflOdds({ out = directory, date = day(new Date()), runCurl = curl, wait = delay, now = () => new Date() } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || shift(date, 0) !== date) {
    throw new Error('--date 須為有效的台北日期（YYYY-MM-DD）');
  }
  const started = performance.now();
  const requests = [], issues = [], days = [], updates = [];
  const request = requester(runCurl, wait, requests, started + requestBudgetMs, now);
  const statusFile = join(out, 'nfl-odds-status.json');
  const previous = await readJson(statusFile);
  const observations = [];
  let foundGames = 0;

  dates: for (let offset = 0; offset <= 4; offset++) {
    const dateOfList = shift(date, offset);
    const list = await request(dayList, `UFB/${dateOfList.replaceAll('-', '')}/0/500/D`, data => {
      if (!Array.isArray(data) || data.some(row => !trim(row?.idfoevent))) throw new Error('每日清單格式無效');
    });
    const listObservedAt = now();
    const listStatus = requests.at(-1).status;
    days.push({ date: dateOfList, status: listStatus, games: list === null ? null : 0 });
    if (listStatus === accessDenied) break;
    if (list === null) {
      issues.push(`${dateOfList} 每日清單：本次未取得`);
      continue;
    }
    const truncated = list.some(row => row.idfoevent === '_TOKEN_');
    if (truncated) issues.push(`${dateOfList} 每日清單：_TOKEN_，未完整`);
    const games = new Map();
    for (const row of list.filter(isNflMatch)) {
      try {
        const game = readGame(row), key = keyOf(game);
        if (day(game.start) !== dateOfList) throw new Error('開賽時間與清單的台北日期不同');
        if (games.has(key) && games.get(key).game.id !== game.id) throw new Error('同日運彩編號重複');
        if (!games.has(key)) games.set(key, { game, row });
      } catch (error) {
        issues.push(`${dateOfList} ${row.idfoevent}：${error.message}`);
      }
    }
    days.at(-1).games = games.size;
    foundGames += games.size;
    for (const { game, row } of games.values()) {
      const detail = await request('event', game.id, data => {
        if (!isNflMatch(data) || !isDeepStrictEqual(readGame(data), game)) throw new Error('單場資料與每日清單不符');
      });
      if (requests.at(-1).status === accessDenied) break dates;
      const gameIssues = [];
      if (!detail) gameIssues.push('單場玩法本次未取得，使用每日清單');
      const { close, markets } = parseOdds((detail ?? row).markets, game, gameIssues);
      issues.push(...gameIssues.map(issue => `${keyOf(game)}：${issue}`));
      const observedAt = detail ? now() : listObservedAt;
      if (Date.parse(game.start) > observedAt.getTime()) {
        updates.push({ game, capturedAt: observedAt.toISOString(), close, markets: detail ? markets : null });
      }
      if (dateOfList === '2026-12-07' && !truncated && games.size === 12 && game.taiwan.code === '810' &&
          game.id === '3511831.1' && detail &&
          !detail.markets.some(market => trim(market?.externalreference).split('/')[0] === '219')) {
        observations.push(sampleNote);
      }
    }
  }

  if (requests.some(request => request.stopReason)) issues.push(budgetIssue);
  const lastRequest = requests.at(-1);
  const denied = lastRequest?.status === accessDenied;
  const denial = denied ? lastRequest.attempts.at(-1) : null;
  if (denial) issues.push(`${denial.checkedAt} ${lastRequest.type} ${lastRequest.id}：${accessDenied}（HTTP ${denial.httpStatus}）`);
  const unavailable = denied || days.every(item => item.games === null);
  const status = {
    status: denied ? accessDenied : unavailable ? '本次未取得' : issues.length ? '未完整' : foundGames ? '已取得' : '未掛牌',
    games: unavailable ? null : foundGames,
    issues: [...new Set(issues)].sort(),
    observations: denied ? [] : observations,
  };
  const checkedAt = denial?.checkedAt ?? (['已取得','未完整'].includes(status.status) ?
    taipeiTimestamp(now()) : previous?.checkedAt);
  if (checkedAt) status.checkedAt = checkedAt;
  const changed = denied ? [] : await saveHistory(out, updates);
  if (await writeChanged(statusFile, status, previous)) changed.push(statusFile);
  return { ...status, changed, days, requests, retries: requests.reduce((sum, item) => sum + Math.max(0, item.attempts.length - 1), 0),
    elapsedMs: Math.round(performance.now() - started) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: {
    out: { type: 'string' }, date: { type: 'string' }, help: { type: 'boolean', short: 'h' },
  } });
  if (values.help) {
    console.log('node preview/phase1/scripts/nfl-odds.mjs [--out <資料目錄>] [--date YYYY-MM-DD]');
  } else {
    const result = await collectNflOdds(values);
    if ([accessDenied, '本次未取得'].includes(result.status)) {
      const attempt = result.requests.findLast(request => request.attempts.length)?.attempts.at(-1);
      const checkedAt = attempt?.checkedAt ?? taipeiTimestamp(new Date());
      const httpStatus = String(attempt?.httpStatus ?? 0).padStart(3, '0');
      console.error(`${checkedAt} ${result.status}（HTTP ${httpStatus}）`);
    }
    console.log(JSON.stringify(result, null, 2));
  }
}
