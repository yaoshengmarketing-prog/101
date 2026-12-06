(async () => {
  // 易被擋。僅供手動備援，執行一次只送一筆同源 ALL 單日查詢。
  if (!['www.sportslottery.com.tw', 'sportslottery.com.tw'].includes(location.hostname) ||
      !location.pathname.startsWith('/sportsbook/')) {
    console.warn('請在運彩官網公開賽事頁執行。');
    return;
  }
  const startedAt = new Date();
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(startedAt);
  const contentId = { type: 'eventListBySportTypeDay', id: 'ALL/' + date.replaceAll('-', '') + '/0/500/D' };
  const entry = { date, sport: 'ALL', contentId, http: null, status: 'error', payload: null };
  const capturedAt = startedAt.toISOString();
  const capture = { schema: 2, capturedAt, taipeiToday: date, via: 'relative', days: [entry], details: {}, stopped: null };
  try {
    const response = await fetch('/services/content/get', {
      method: 'POST', credentials: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(18000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contentId, clientContext: { language: 'ZH', ipAddress: '0.0.0.0' } })
    });
    entry.http = response.status;
    const body = await response.text();
    if ([403, 429].includes(response.status) || /^\s*</.test(body)) {
      entry.status = 'blocked';
      throw new Error('收到驗證或限流回應，HTTP ' + response.status);
    }
    const payload = JSON.parse(body);
    const empty = [200, 404].includes(response.status) && payload?.errorType === 'CONTENT_NOT_FOUND';
    if (!empty && (response.status !== 200 || payload?.errorType || !Array.isArray(payload?.data))) {
      throw new Error('回應缺少公開賽事清單，HTTP ' + response.status);
    }
    entry.status = empty ? 'empty' : 'ok';
    entry.payload = payload;
    if (Array.isArray(payload.data) && payload.data.some(row => row?.idfoevent === '_TOKEN_')) {
      capture.stopped = 'ALL 清單含 _TOKEN_，只保存已取得的賽事';
    }
  } catch (error) {
    capture.stopped = error.message;
  }

  const url = URL.createObjectURL(new Blob([JSON.stringify(capture)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'capture.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  console.info(capture.stopped ?? '已下載台北 ' + date + ' 的 ALL 單日清單。');
})();
