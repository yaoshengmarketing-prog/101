(() => {
  const page = window;
  const hosts = ['www.sportslottery.com.tw', 'sportslottery.com.tw',
    'www-talo-ssb-pr.sportslottery.com.tw', 'cdn1-talo-ssb-pr.sportslottery.com.tw'];
  if (!hosts.slice(0, 2).includes(page.location.hostname) || !page.location.pathname.startsWith('/sportsbook/')) {
    console.warn('請在運彩官網公開賽事頁執行。');
    return;
  }

  const panelId = 'lottery-capture-v2';
  if (document.getElementById(panelId)) {
    console.info('運彩旁聽已開啟，請看頁面右下角。');
    return;
  }

  const path = '/services/content/get';
  const taipei = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' });
  const lists = new Map();
  const details = new Map();
  const problems = new Map();
  const seen = new Map();
  let sequence = 0;
  let firstResponse;

  const panel = document.createElement('aside');
  panel.id = panelId;
  Object.assign(panel.style, {
    position: 'fixed', right: '12px', bottom: '12px', zIndex: '2147483647',
    padding: '12px', width: 'min(360px, 90vw)', background: '#fff',
    color: '#17212b', border: '2px solid #263746', font: '14px/1.5 system-ui'
  });
  const summary = document.createElement('div');
  const notice = document.createElement('div');
  notice.setAttribute('aria-live', 'polite');
  notice.textContent = '旁聽中。請在官網切換球種或日期。';
  const navigation = document.createElement('div');
  navigation.textContent = '整頁重載前請先下載。面板消失時請重貼。';
  const download = document.createElement('button');
  download.type = 'button';
  download.textContent = '下載 capture.json';
  panel.append(summary, notice, navigation, download);
  document.body.append(panel);

  function gameCount(rows) {
    return new Set(rows.filter(row => row?.idfoevent && row.idfoevent !== '_TOKEN_')
      .map(row => row.idfosporttype + '/' + row.idfoevent)).size;
  }

  function refresh() {
    const entries = [...lists.values()];
    const rows = entries.flatMap(entry => Array.isArray(entry.payload?.data) ? entry.payload.data : []);
    rows.push(...[...details.values()].filter(entry => !entry.payload.errorType).map(entry => entry.payload.data));
    summary.textContent = '運彩旁聽 · ' + new Set(entries.map(entry => entry.date)).size + ' 天、' +
      gameCount(rows) + ' 場、' + entries.length + ' 筆清單、' + details.size + ' 筆詳情';
    download.disabled = entries.length + details.size + problems.size === 0;
  }

  function isEndpoint(value) {
    try {
      const url = new URL(value, page.location.href);
      return url.protocol === 'https:' && !url.port && hosts.includes(url.hostname) && url.pathname === path;
    } catch {
      return false;
    }
  }

  function readContentId(body) {
    let contentId;
    try { ({ contentId } = JSON.parse(body)); } catch { return null; }
    if (!contentId || typeof contentId.id !== 'string') return null;
    const { type, id } = contentId;
    if (type === 'event' && /^\d{1,12}\.\d{1,4}$/.test(id)) return { contentId: { type, id } };
    if (!['eventListBySportTypeDay', 'eventListByDay'].includes(type)) return null;
    const listId = type === 'eventListByDay' ? 'ALL/' + id : id;
    const match = /^([A-Z][A-Z0-9]{1,7})\/(\d{4})(\d{2})(\d{2})\/\d{1,8}\/\d{1,8}\/D$/.exec(listId);
    if (!match) return null;
    const [, sport, year, month, day] = match;
    const date = [year, month, day].join('-');
    const time = Date.parse(date + 'T12:00:00+08:00');
    if (!Number.isFinite(time) || taipei.format(time) !== date) return null;
    return { contentId: { type, id }, date, sport };
  }

  function record(request, status, body, observedAt, order) {
    if (!request) return;
    const { contentId, date, sport } = request;
    const key = contentId.type + ':' + contentId.id;
    if (order < (seen.get(key) ?? 0)) return;
    seen.set(key, order);
    const label = date ? sport + '／' + date : '單場 ' + contentId.id;
    let payload;
    try { payload = typeof body === 'string' ? JSON.parse(body) : body; } catch {}
    const empty = [200, 404].includes(status) && payload?.errorType === 'CONTENT_NOT_FOUND';
    const valid = status === 200 && !payload?.errorType && (date ? Array.isArray(payload?.data) :
      payload?.data?.idfoevent === contentId.id && Array.isArray(payload.data.markets));
    if (empty || valid) {
      firstResponse = firstResponse && firstResponse < observedAt ? firstResponse : observedAt;
      problems.delete(key);
      if (date) {
        lists.set(key, { date, sport, contentId, observedAt, http: status, status: empty ? 'empty' : 'ok', payload });
      } else {
        details.set(contentId.id, { contentId, observedAt, payload });
      }
      const rows = date && valid ? payload.data : [];
      const codes = [...new Set(rows.filter(row => row?.idfoevent !== '_TOKEN_').map(row => row?.idfosporttype)
        .filter(code => typeof code === 'string' && /^[A-Z][A-Z0-9]{1,7}$/.test(code)))];
      const sportLabel = sport === 'ALL' && codes.length ? 'ALL（' + codes.join('、') + '）' : sport;
      notice.textContent = '已攔到：' + (date ? sportLabel + '／' + date + '／' + gameCount(rows) + ' 場' :
        label + (empty ? '／未掛牌' : '／詳情')) +
        (rows.some(row => row?.idfoevent === '_TOKEN_') ? '（清單含 _TOKEN_）' : '');
    } else {
      const reason = label + ' 未取得公開 JSON（HTTP ' + status + '）';
      problems.set(key, reason);
      notice.textContent = reason;
    }
    console.info(notice.textContent);
    refresh();
  }

  async function readFetch(response, request, observedAt, order) {
    if (response.url && !isEndpoint(response.url)) return;
    if (![200, 404].includes(response.status)) {
      record(await request, response.status, null, observedAt, order);
      return;
    }
    const copy = response.clone();
    const metadata = await request;
    if (!metadata) {
      copy.body?.cancel().catch(() => {});
      return;
    }
    try { record(metadata, copy.status, await copy.text(), observedAt, order); }
    catch { record(metadata, copy.status, null, observedAt, order); }
  }

  const originalFetch = page.fetch;
  page.fetch = function (input, options) {
    let request;
    try {
      const url = input?.url ?? input;
      if (isEndpoint(url) && String(options?.method ?? input?.method ?? 'GET').toUpperCase() === 'POST') {
        if (typeof options?.body === 'string') {
          const metadata = readContentId(options.body);
          if (metadata) request = Promise.resolve(metadata);
        } else if (options?.body == null && typeof input?.clone === 'function') {
          request = input.clone().text().then(readContentId, () => null);
        }
      }
    } catch {}
    const pending = Reflect.apply(originalFetch, this, arguments);
    if (request) {
      pending.then(response => {
        readFetch(response, request, new Date().toISOString(), ++sequence).catch(() => {});
      }, () => {
        const observedAt = new Date().toISOString();
        const order = ++sequence;
        request.then(metadata => record(metadata, 0, null, observedAt, order)).catch(() => {});
      });
    }
    return pending;
  };

  const xhr = page.XMLHttpRequest?.prototype;
  if (xhr) {
    const originalOpen = xhr.open;
    const originalSend = xhr.send;
    const watched = new WeakSet();
    const listeners = new WeakMap();
    xhr.open = function (method, url) {
      const result = Reflect.apply(originalOpen, this, arguments);
      const listener = listeners.get(this);
      if (listener) this.removeEventListener('readystatechange', listener, true);
      listeners.delete(this);
      watched.delete(this);
      if (String(method).toUpperCase() === 'POST' && isEndpoint(url)) watched.add(this);
      return result;
    };
    xhr.send = function (body) {
      const request = watched.has(this) && typeof body === 'string' ? readContentId(body) : null;
      if (!request) return Reflect.apply(originalSend, this, arguments);
      const listen = () => {
        if (this.readyState !== 4) return;
        this.removeEventListener('readystatechange', listen, true);
        listeners.delete(this);
        try {
          if (this.responseURL && !isEndpoint(this.responseURL)) return;
          let response;
          if ([200, 404].includes(this.status)) {
            response = this.responseType === 'json' ? JSON.stringify(this.response) :
              ['', 'text'].includes(this.responseType) ? this.responseText : null;
          }
          record(request, this.status, response, new Date().toISOString(), ++sequence);
        } catch {}
      };
      listeners.set(this, listen);
      this.addEventListener('readystatechange', listen, true);
      try { return Reflect.apply(originalSend, this, arguments); }
      catch (error) {
        this.removeEventListener('readystatechange', listen, true);
        listeners.delete(this);
        throw error;
      }
    };
  }

  download.addEventListener('click', () => {
    const capturedAt = firstResponse ?? new Date().toISOString();
    const capture = {
      schema: 2, capturedAt, taipeiToday: taipei.format(new Date(capturedAt)), via: 'hook',
      days: [...lists.values()], details: Object.fromEntries(details), stopped: [...problems.values()].join('；') || null
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(capture)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'capture.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  page.addEventListener('pagehide', () => {
    console.info('運彩旁聽：整頁離開後請重貼。已下載的 capture.json 可以分批匯入。');
  });
  refresh();
})();
