(async () => {
  const daysToCapture = 5;
  const knownSports = ['FBL', 'BKB', 'UFB', 'HKY', 'TNS', 'HBL', 'RBU', 'VBL', 'BAD', 'GLF'];
  const path = '/services/content/get';
  const endpoint = 'https://www-talo-ssb-pr.sportslottery.com.tw' + path;
  const routes = [
    { via: 'absolute-include', url: endpoint, credentials: 'include' },
    { via: 'absolute-omit', url: endpoint, credentials: 'omit' },
    { via: 'relative', url: path, credentials: 'same-origin' }
  ];
  const dayInTaipei = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' });
  const startedAt = new Date();
  const capture = {
    schema: 2,
    capturedAt: startedAt.toISOString(),
    taipeiToday: dayInTaipei.format(startedAt),
    via: null,
    days: [],
    details: Object.create(null),
    stopped: null
  };
  const sports = new Set(knownSports);
  const games = new Map();
  const truncatedDays = [];
  const incomplete = [];
  let requests = 0;
  let route;

  async function get(type, id, entry) {
    let failure;
    for (const candidate of route ? [route] : routes) {
      if (requests >= 60) throw new Error('已達 60 筆請求上限');
      if (requests) await new Promise(resolve => setTimeout(resolve, 1500));
      requests++;
      let response;
      if (entry) entry.http = null;
      try {
        response = await fetch(candidate.url, {
          method: 'POST',
          credentials: candidate.credentials,
          redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(18000),
          body: JSON.stringify({ contentId: { type, id }, clientContext: { language: 'ZH', ipAddress: '0.0.0.0' } })
        });
      } catch {
        failure = '無法讀取回應（瀏覽器跨網域限制或連線錯誤）';
        continue;
      }
      if (entry) entry.http = response.status;
      const html = /\btext\/html\b/i.test(response.headers.get('content-type') ?? '');
      if ([403, 429].includes(response.status) || response.headers.get('cf-mitigated') === 'challenge' || html) {
        if (entry) entry.status = 'blocked';
        throw new Error((html ? '收到 HTML 驗證頁' : '驗證或限流') + '，HTTP ' + response.status);
      }
      let body;
      try { body = await response.text(); }
      catch { failure = '無法讀取回應本文'; continue; }
      if (/^\s*</.test(body)) {
        if (entry) entry.status = 'blocked';
        throw new Error('收到 HTML 驗證頁，HTTP ' + response.status);
      }

      let payload;
      try { payload = JSON.parse(body); }
      catch { failure = '回應不是 JSON，HTTP ' + response.status; continue; }
      if (/captcha|challenge|robot|verif/i.test(String(payload?.errorType ?? ''))) {
        if (entry) entry.status = 'blocked';
        throw new Error('官方回應要求驗證');
      }
      const empty = payload?.errorType === 'CONTENT_NOT_FOUND' && [200, 404].includes(response.status);
      const valid = entry ? Array.isArray(payload?.data) : payload?.data?.idfoevent === id &&
        Array.isArray(payload.data.markets);
      if (!empty && (!response.ok || payload?.errorType || !valid)) {
        failure = '官方回應格式或狀態異常，HTTP ' + response.status;
        continue;
      }
      route = candidate;
      capture.via = candidate.via;
      if (entry) {
        entry.status = empty ? 'empty' : 'ok';
        entry.payload = payload;
      }
      return empty ? null : payload;
    }
    throw new Error(failure);
  }

  async function list(date, sport) {
    const entry = { date, sport, status: 'error', http: null, payload: null };
    capture.days.push(entry);
    const payload = await get('eventListBySportTypeDay', sport + '/' + date.replaceAll('-', '') + '/0/500/D', entry);
    let truncated = false;
    for (const row of payload?.data ?? []) {
      if (row?.idfoevent === '_TOKEN_') {
        truncated = true;
        continue;
      }
      if (typeof row?.idfoevent !== 'string' || !row.idfoevent) continue;
      if (/^[A-Z][A-Z0-9]*$/.test(row.idfosporttype ?? '') && row.idfosporttype !== 'ALL') {
        sports.add(row.idfosporttype);
      }
      games.set(row.idfoevent, row);
    }
    return truncated;
  }

  try {
    for (let i = 0; i < daysToCapture; i++) {
      const date = new Date(Date.parse(capture.taipeiToday) + i * 86400000).toISOString().slice(0, 10);
      if (await list(date, 'ALL')) truncatedDays.push(date);
    }
    // 先讀完各日 ALL，讓回退也能查到其他日期才出現的球種。
    for (const date of truncatedDays) {
      for (const sport of sports) {
        if (await list(date, sport)) incomplete.push(date + ' ' + sport + ' 清單仍含 _TOKEN_');
      }
    }

    const needsDetail = [...games.values()].filter(row =>
      !Array.isArray(row.markets) || !row.markets.some(market => market?.ismainline === true));
    if (needsDetail.length > 30) incomplete.push('詳情超過 30 筆上限');
    for (const row of needsDetail.slice(0, 30)) {
      const payload = await get('event', row.idfoevent);
      if (payload) capture.details[row.idfoevent] = payload;
      else incomplete.push(row.idfoevent + ' 詳情未掛牌');
    }
  } catch (error) {
    incomplete.push(error.message);
  }
  capture.stopped = incomplete.join('；') || null;

  const blob = new Blob([JSON.stringify(capture)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'capture.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const dates = new Set(capture.days.filter(row => row.payload).map(row => row.date));
  console.log('已下載：' + dates.size + ' 天、' + games.size + ' 場、詳情 ' + Object.keys(capture.details).length + ' 筆' +
    '（連線方式：' + (capture.via ?? '未成功') + '）。' + (capture.stopped ? '不完整：' + capture.stopped : ''));
})();
