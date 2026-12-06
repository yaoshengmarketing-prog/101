(() => {
  const page = window;
  const hosts = ['www.sportslottery.com.tw', 'sportslottery.com.tw', 'www-talo-ssb-pr.sportslottery.com.tw'];
  const notificationHost = 'velnt-talo-ssb-pr.sportslottery.com.tw';
  const contentHosts = [...hosts, 'cdn1-talo-ssb-pr.sportslottery.com.tw'];
  if (!hosts.includes(page.location.hostname)) {
    console.warn('請在運彩官網的每日賽事內嵌頁執行。');
    return;
  }
  const panelId = 'lottery-capture-v4';
  if (document.getElementById(panelId)) {
    console.info('運彩旁聽已開啟，請看內嵌頁左上角。');
    return;
  }

  const taipei = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' });
  const capturedAt = new Date().toISOString();
  const responseLimit = 4 * 1024 * 1024;
  const totalLimit = 40 * 1024 * 1024;
  const requestLimit = 64 * 1024;
  const encoder = new TextEncoder();
  const byteSize = text => encoder.encode(text).byteLength;
  const calls = [], pushes = [], unclassified = [];
  const days = new Map(), details = new Map(), problems = new Map();
  const counts = Object.fromEntries(['get', 'subscribe', 'unsubscribe', 'other']
    .map(key => [key, { requests: 0, responses: 0 }]));
  const notification = { existing: 0, connections: 0, messages: 0 };
  let savedBytes = 0, omitted = 0, sequence = 0;

  function node(tag, text) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    return element;
  }
  const panel = node('aside');
  panel.id = panelId;
  Object.assign(panel.style, {
    position: 'fixed', top: '8px', left: '8px', zIndex: '2147483647',
    boxSizing: 'border-box', width: 'min(360px, 90vw)', padding: '8px',
    background: '#fff', color: '#17212b', border: '2px solid #263746', font: '13px/1.4 system-ui'
  });
  const toggle = node('button', '收合');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', 'true');
  const controls = node('div');
  const guide = node('div', '貼上後才開始記錄。先切到另一個日期，再切回今天。重載前請先下載。');
  const paths = node('div');
  const summary = node('div');
  const coverage = node('div');
  summary.setAttribute('aria-live', 'polite');
  const warning = node('div');
  const download = node('button', '下載 capture.json');
  download.type = 'button';
  toggle.addEventListener('click', () => {
    controls.hidden = !controls.hidden;
    toggle.textContent = controls.hidden ? '展開' : '收合';
    toggle.setAttribute('aria-expanded', String(!controls.hidden));
  });
  controls.append(guide, paths, summary, coverage, warning, download);
  panel.append(node('strong', '運彩旁聽'), toggle, controls);
  document.body.append(panel);

  function refresh() {
    const labels = { get: '讀取', subscribe: '訂閱', unsubscribe: '取消訂閱', other: '其他' };
    paths.textContent = '各路徑呼叫數（請求／回應）' + Object.entries(counts)
      .map(([key, value]) => '　' + labels[key] + ' ' + value.requests + '／' + value.responses).join('');
    const dayCount = [...days.values()].reduce((sum, { entries }) => sum + entries.length, 0);
    summary.textContent = '已分類清單 ' + dayCount + '　未分類 ' + unclassified.length + '　單場 ' + details.size +
      '　推送 ' + notification.messages + '（已接上 ' + notification.connections + ' 條）';
    warning.textContent = omitted ? '有 ' + omitted + ' 筆資料超過容量，已省略全文。' : '';
  }

  function refreshCoverage() {
    const events = new Map();
    for (const { entries } of days.values()) for (const entry of entries) {
      const key = entry.date + ' ' + entry.sport;
      const rows = events.get(key) ?? new Set();
      for (const row of entry.payload.data ?? []) if (row.idfoevent !== '_TOKEN_') rows.add(row.idfoevent);
      events.set(key, rows);
    }
    coverage.textContent = [...events].filter(([, rows]) => rows.size)
      .sort(([a], [b]) => a.localeCompare(b)).map(([key, rows]) => key + ' ' + rows.size + ' 場').join('　');
  }

  function urlOf(input) {
    try { return new URL(input, document.baseURI || page.location.href); } catch { return null; }
  }
  const urlText = url => url.origin + url.pathname + url.search;
  function contentRoute(input) {
    const url = urlOf(input);
    if (!url || url.protocol !== 'https:' || url.port || !contentHosts.includes(url.hostname)) return null;
    const match = /^\/services\/content\/(.*)$/i.exec(url.pathname);
    if (!match) return null;
    const path = match[1].toLowerCase().replace(/\/$/, '');
    const kind = ['get', 'subscribe', 'unsubscribe'].includes(path) ? path : 'other';
    return { url: urlText(url), kind };
  }
  function notificationUrl(input) {
    const url = urlOf(input);
    return url && ['https:', 'wss:'].includes(url.protocol) && !url.port &&
      (url.hostname === notificationHost || hosts.includes(url.hostname)) &&
      /^\/notification\/listen(?:\/|$)/i.test(url.pathname) ? urlText(url) : null;
  }

  function parse(text) {
    try { return JSON.parse(text); } catch { return undefined; }
  }
  const recordObject = value => value && typeof value === 'object' && !Array.isArray(value);
  const keys = value => recordObject(value) ? Object.keys(value).slice(0, 64).map(key => key.slice(0, 128)) : undefined;
  const dayListType = type => ['eventListBySportTypeDay', 'eventListByDay', 'eventListBySportTypeDateAdvanced'].includes(type);
  const couponType = type => ['marketGroup', 'eventGroup', 'eventGroupAdvanced', 'prematchEventGroupWithCategories'].includes(type);
  const listType = type => dayListType(type) || couponType(type) || type === 'pagedEventGroupByTournament';
  const eventIdPattern = /^\d{1,12}\.\d{1,4}$/;
  const sportCode = value => typeof value === 'string' && /^[A-Z][A-Z0-9]*$/.test(value);
  const isEvent = row => typeof row?.idfoevent === 'string' && row.idfoevent.trim().length > 0;
  function eventDate(value) {
    if (typeof value !== 'string' || !/(?:Z|[+-]\d\d:?\d\d)$/i.test(value)) return null;
    const time = Date.parse(value);
    return Number.isFinite(time) ? taipei.format(time) : null;
  }
  function dateOf(value) {
    if (typeof value !== 'string') return null;
    const date = value.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) return null;
    const time = Date.parse(date + 'T12:00:00+08:00');
    return Number.isFinite(time) && taipei.format(time) === date ? date : null;
  }
  function contentIdOf(value) {
    if (typeof value === 'string') {
      const match = /^([^:#]+)[:#](.+)$/.exec(value);
      return match ? contentIdOf({ type: match[1], id: match[2] }) : null;
    }
    if (!recordObject(value)) return null;
    const type = value.type ?? value.contentType ?? value.contentIdType;
    const id = value.id ?? value.contentId;
    if (typeof id !== 'string' || id.length > 512) return null;
    if (dayListType(type) && /^(?:[A-Z0-9]+\/)?\d{8}\/\d+\/\d+\/[DS](?:\/MEDIA\[[A-Z,!]+\])?$/.test(id) ||
        (type === 'event' || type === 'marketGroup' || couponType(type)) && eventIdPattern.test(id) ||
        type === 'sportTypeByDate' && /^\d{12}\/\d{12}$/.test(id) || type === 'sportTypeList' && id === '' ||
        type === 'pagedEventGroupByTournament' && /^\d{12}\/\d{12}\/[A-Z0-9]+\/\d+\/\d+\/\d{1,12}\.\d{1,4}$/.test(id)) {
      return { type, id };
    }
    return null;
  }
  const listKey = id => id.type + ':' + id.id;
  function listAddress(contentId) {
    if (!dayListType(contentId?.type)) return {};
    const parts = contentId.id.split('/');
    const sport = sportCode(parts[0]) ? parts.shift() : contentId.type === 'eventListByDay' ? 'ALL' : null;
    return { date: dateOf(parts[0]), sport };
  }
  function idsIn(value) {
    const found = new Map();
    function scan(part, depth) {
      if (depth > 10 || !part) return;
      const id = contentIdOf(part.contentId) ?? contentIdOf(part);
      if (id) found.set(listKey(id), id);
      if (typeof part === 'object') for (const child of Object.values(part)) scan(child, depth + 1);
    }
    scan(value, 0);
    return [...found.values()];
  }

  function save(text) {
    const bytes = byteSize(JSON.stringify(text));
    if (savedBytes + bytes > totalLimit) return false;
    savedBytes += bytes;
    return true;
  }
  function markOmitted(target) {
    if (!target.truncated) {
      target.truncated = true;
      omitted++;
    }
  }

  function startCall(route, method, transport) {
    const counter = counts[route.kind];
    counter.requests++;
    const call = { id: calls.length + 1, ...route, method: method.toUpperCase(), transport,
      requestedAt: new Date().toISOString(), request: null, status: null, body: null };
    calls.push(call);
    refresh();
    return call;
  }
  function responseStarted(call, status, type) {
    if (call.respondedAt || call.failedAt) return;
    call.status = status;
    call.responseType = type || null;
    if (status === 0) call.failedAt = new Date().toISOString();
    else {
      call.respondedAt = new Date().toISOString();
      counts[call.kind].responses++;
    }
    refresh();
  }

  function requestValue(text, type) {
    if (type?.includes('application/x-www-form-urlencoded')) {
      const fields = new URLSearchParams(text);
      const value = Object.fromEntries(fields);
      for (const key of ['contentId', 'contentIds', 'subscriptions', 'requests']) {
        if (typeof value[key] === 'string') value[key] = parse(value[key]) ?? value[key];
      }
      return value;
    }
    return parse(text);
  }
  function formValue(form) {
    return Object.fromEntries([...new Set(form.keys())].map(key => {
      const values = form.getAll(key).map(value =>
        typeof value === 'string' && value.length <= requestLimit ? parse(value) ?? value : null);
      return [key, values.length === 1 ? values[0] : values];
    }));
  }
  async function readRequest(call, body, type, copy) {
    let value, size;
    try {
      if (copy?.body) {
        const decoder = new TextDecoder();
        const chunks = [];
        size = await readClone(copy.body, requestLimit, chunk => chunks.push(
          typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true })));
        if (size <= requestLimit) {
          const text = chunks.join('') + decoder.decode();
          value = type?.includes('multipart/form-data') ?
            formValue(await new Response(text, { headers: { 'Content-Type': type } }).formData()) :
            requestValue(text, type);
        }
      } else if (typeof body === 'string') {
        size = byteSize(body);
        if (size <= requestLimit) value = requestValue(body, type);
        type ||= 'text/plain';
      } else if (body instanceof Blob) {
        size = body.size;
        type ||= body.type;
        if (size <= requestLimit) value = requestValue(await body.text(), type);
      } else if (body instanceof FormData) {
        type ||= 'multipart/form-data';
        value = formValue(body);
      } else if (body instanceof URLSearchParams) {
        type ||= 'application/x-www-form-urlencoded';
        const text = body.toString();
        size = byteSize(text);
        if (size <= requestLimit) value = requestValue(text, type);
      } else if (ArrayBuffer.isView(body) || body instanceof ArrayBuffer) {
        size = body.byteLength;
        if (size <= requestLimit) value = requestValue(new TextDecoder().decode(body), type);
      } else if (body == null) size = copy ? null : 0;
      else if (typeof body.getReader === 'function') type ||= '串流本文';
    } catch {}
    call.request = { type: type || null, bytes: size ?? null, keys: keys(value) ?? null };
    if (Array.isArray(value)) {
      call.request.shape = 'array';
      call.request.keys = [...new Set(value.slice(0, 64).flatMap(item => keys(item) ?? []))].slice(0, 64);
    }
    const fromQuery = requestValue(urlOf(call.url).search.slice(1), 'application/x-www-form-urlencoded');
    const ids = idsIn([value, fromQuery]);
    if (ids.length) call.request.contentIds = ids.slice(0, 64);
    return ids;
  }

  function classify(value, requested, from, http, observedAt = new Date().toISOString(), order = ++sequence) {
    const success = http === null || http >= 200 && http < 300;
    if (!success && http !== 404) return;
    const candidates = requested.filter(id => listType(id.type));
    const single = candidates.length === 1 ? candidates[0] : null;
    const saveEntry = (map, key, entry) => {
      if (order < (map.get(key)?.order ?? 0)) return;
      if (save(entry)) map.set(key, { order, entry });
      else markOmitted(from);
    };
    const source = { source: from.kind ?? from.transport,
      ...(from.kind ? { callId: from.id } : { pushId: from.id }) };
    function saveUnclassified(entry, reason) {
      const diagnostic = { ...entry, reason };
      if (save(diagnostic)) unclassified.push(diagnostic);
      else markOmitted(from);
    }

    function visit(part, meta, depth = 0) {
      if (depth > 10 || !part || typeof part !== 'object') return;
      const id = contentIdOf(part.contentId) ?? contentIdOf(part) ?? meta.id;
      const address = listAddress(id ?? single);
      const explicitSport = part.sport ?? part.sportType ?? part.idfosporttype;
      const date = address.date ?? dateOf(part.date ?? part.day) ?? meta.date;
      const sport = address.sport ?? (sportCode(explicitSport) ? explicitSport : meta.sport);
      const contentId = id ?? single ?? (requested.length === 1 ? requested[0] : undefined);
      if (part.changeType && part.changeType !== 'refreshed' && Object.hasOwn(part,'change')) return;
      const empty = part.errorType === 'CONTENT_NOT_FOUND' && [200, 404, null].includes(http);
      const version = part.version ?? meta.version;
      const filtered = part.ismarketlistfiltered === true || meta.filtered;
      const marketGroup = Array.isArray(part.events) && (part.idfwmarketgroup || part.name) ?
        { id: part.idfwmarketgroup, name: part.name } : meta.marketGroup;
      const common = { ...source, observedAt, contentId, marketGroup };
      const rows = Array.isArray(part) ? part : null;
      const explicitList = meta.namedList || listType(id?.type) && (depth === 0 || meta.data) ||
        from.kind !== 'subscribe' && single && (depth === 0 || meta.data);
      const list = rows && (rows.some(isEvent) || !rows.length && explicitList);
      if (empty && (id?.type === 'event' || !contentId && requested.length === 1 && requested[0].type === 'event')) {
        const eventId = id ?? requested[0];
        saveEntry(details, eventId.id, { ...common, contentId: eventId, payload: part });
        return;
      }
      if (success && list || empty && listType(contentId?.type)) {
        const listId = listType(contentId?.type) ? listKey(contentId) : null;
        const bucket = listId ?? (marketGroup?.id ? 'group:' + marketGroup.id : source.source + ':' + from.id);
        const entry = { ...common, http: http ?? 200, status: empty ? 'empty' : 'ok' };
        const dayEntry = (date, sport, payload) => ({ ...entry, date, sport, payload });
        const saveDays = entries => {
          if (!entries.length || order < (days.get(bucket)?.order ?? 0)) return;
          if (!save(entries)) return markOmitted(from);
          days.set(bucket, { order, entries });
          refreshCoverage();
          if (listId) problems.delete(listId);
        };
        if (empty || !rows.length) {
          const payload = empty ? part : { data: rows, version };
          if (date && sport) saveDays([dayEntry(date, sport, payload)]);
          else saveUnclassified({ ...entry, date: date ?? null, sport: sport ?? null, payload }, '缺少可確認的日期或球種');
          return;
        }

        const groups = new Map(), tokens = [], unresolved = [];
        for (const row of rows) {
          if (row?.idfoevent === '_TOKEN_') {
            tokens.push(row);
            continue;
          }
          const startDate = eventDate(row?.tsstart);
          const code = row?.idfosporttype;
          if (!isEvent(row) || !startDate || !sportCode(code) || code === 'ALL') {
            unresolved.push(row);
            continue;
          }
          const key = startDate + '/' + code;
          if (!groups.has(key)) groups.set(key, { date: startDate, sport: code, rows: [] });
          groups.get(key).rows.push(row);
        }
        if (tokens.length && date && sport) {
          const key = date + '/' + sport;
          if (!groups.has(key)) groups.set(key, { date, sport, rows: [] });
          groups.get(key).rows.push(...tokens);
        } else if (tokens.length) {
          if (!groups.size) unresolved.push(...tokens);
          for (const group of groups.values()) group.rows.push(...tokens);
        }
        saveDays([...groups.values()].map(group => ({
          ...dayEntry(group.date, group.sport, { data: group.rows, version }),
          ...(tokens.length || filtered ? { listIncomplete: true } : {})
        })));
        if (unresolved.length) saveUnclassified({ ...entry, date: null, sport: null,
          payload: { data: unresolved, version } }, '部分賽事缺少可確認的日期、球種或識別碼');
        return;
      }
      if (isEvent(part)) {
        const eventId = id?.type === 'event' ? id : requested.find(item => item.type === 'event' && item.id === part.idfoevent);
        if (http === 200 && Array.isArray(part.markets) && (!eventId || eventId.id === part.idfoevent)) {
          const detailId = eventId ?? contentIdOf({ type: 'event', id: part.idfoevent });
          if (detailId) saveEntry(details, detailId.id, {
            ...common, contentId: detailId, payload: { data: part, version }
          });
        }
        return;
      }
      for (const [key, child] of Object.entries(part)) {
        visit(child, { id, date, sport, version, marketGroup, filtered, data: key === 'data' || key === 'change',
          namedList: /^(eventList|events)$/i.test(key) }, depth + 1);
      }
    }
    visit(value, {});
    refresh();
  }

  // SSE、逐行 JSON 與 SockJS 的訊息可能橫跨數個網路區塊。
  function lineReader(consume, onOversize = () => {}) {
    let tail = '', data = '', skipTail = false;
    function flush() {
      if (data) consume(data);
      data = '';
    }
    function line(text) {
      if (text.startsWith('data:')) {
        data += (data ? '\n' : '') + text.slice(5).replace(/^ /, '');
        if (data.length > responseLimit) { data = ''; onOversize(); }
      } else if (!text.trim()) flush();
      else if (text.length > responseLimit) onOversize();
      else if (/^[\s\x1e]*[\[{]|^a\[/.test(text)) consume(text.trimStart().replace(/^\x1e/, ''));
    }
    return (chunk, done = false) => {
      const lines = (tail + chunk).split(/\r?\n/);
      tail = lines.pop();
      if (skipTail && lines.length) { lines.shift(); skipTail = false; }
      for (const text of lines) line(text);
      if (tail.length > responseLimit) { tail = ''; skipTail = true; onOversize(); }
      if (done) {
        if (!skipTail) line(tail);
        flush();
        tail = '';
      }
    };
  }

  function responseBody(call, requested) {
    const stream = /event-stream|ndjson|jsonl|json-seq/i.test(call.responseType ?? '') ||
      call.kind === 'subscribe' && !/application\/json/i.test(call.responseType ?? '');
    function process(value) {
      if (value === undefined) return;
      const observedAt = new Date().toISOString();
      const order = ++sequence;
      requested.then(ids => classify(value, ids, call, call.status, observedAt, order)).catch(() => {});
    }
    let text = '', seenBytes = 0, frames = 0;
    const lines = lineReader(line => {
      const value = parse(line);
      if (value !== undefined) {
        frames++;
        call.frames = frames;
        process(value);
      }
    });
    return (chunk = '', done = false, oversized = false) => {
      if (!call.truncated) {
        const bytes = byteSize(chunk);
        if (oversized || seenBytes + bytes > responseLimit || !save(chunk)) {
          call.responseKeys ??= keys(parse(text)) ?? [];
          const firstKey = /^\s*\{\s*"([^"\\]{1,120})"\s*:/.exec(text || chunk)?.[1];
          if (!call.responseKeys.length && firstKey) call.responseKeys = [firstKey];
          call.body = null;
          text = '';
          markOmitted(call);
        } else {
          seenBytes += bytes;
          text += chunk;
          call.body = text;
          if (stream) lines(/json-seq/i.test(call.responseType ?? '') ? chunk.replaceAll('\x1e', '\n') : chunk, done);
          if (done && !frames) process(parse(text));
        }
      }
      if (done) {
        call.finished = true;
        if (call.status === 0 || call.status >= 400) {
          requested.then(ids => {
            const value = parse(text);
            if (value?.errorType === 'CONTENT_NOT_FOUND' && [200, 404].includes(call.status)) return;
            for (const id of ids.filter(id => listType(id.type))) {
              if (!days.has(listKey(id))) problems.set(listKey(id), id.id + ' 清單未取得（回應 ' + call.status + '）');
            }
          }).catch(() => {});
        }
      }
      refresh();
    };
  }

  async function readClone(body, limit, consume) {
    const reader = body.getReader();
    let size = 0, done = false;
    try {
      while (!done) {
        const part = await reader.read();
        done = part.done;
        if (done) break;
        size += typeof part.value === 'string' ? byteSize(part.value) : part.value.byteLength;
        consume(part.value, size);
        if (size > limit) break;
      }
    } finally {
      if (!done) reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    return size;
  }

  function pushReader(url, transport) {
    return function receive(text) {
      if (typeof text !== 'string') return;
      if (byteSize(text) > responseLimit) {
        const entry = { id: pushes.length + 1, url, transport, body: null, observedAt: new Date().toISOString() };
        markOmitted(entry);
        pushes.push(entry);
        refresh();
        return;
      }
      if (text.startsWith('a[')) {
        for (const message of parse(text.slice(1)) ?? []) receive(message);
        return;
      }
      const value = parse(text);
      if (value?.notificationType !== 'CONTENT_CHANGES' || !Array.isArray(value.data)) return;
      notification.messages++;
      // 計數包含所有 CONTENT_CHANGES，只有清單代號的項目會保留本文。
      const updates = value.data.filter(item => listType(contentIdOf(item?.contentId)?.type));
      if (updates.length) {
        const entry = { id: pushes.length + 1, url, transport, body: null, observedAt: new Date().toISOString() };
        const body = JSON.stringify({ notificationType: value.notificationType, data: updates });
        if (save(body)) entry.body = body;
        else markOmitted(entry);
        pushes.push(entry);
        // 差量只保留供診斷，只有「完整重送」能當成一份清單匯入。
        for (const item of updates.filter(item => item.changeType === 'refreshed')) {
          classify(item.change === null ? { ...item, change: [] } : item, [], entry, null);
        }
      }
      refresh();
    };
  }

  const originalFetch = page.fetch;
  page.fetch = function (input, options) {
    let call, requested, push;
    try {
      const target = input?.url ?? input;
      const route = contentRoute(target);
      if (route) {
        call = startCall(route, String(options?.method ?? input?.method ?? 'GET'), 'fetch');
        const body = options?.body;
        let copy;
        if (body == null && input?.body && typeof input.clone === 'function') {
          try { copy = input.clone(); } catch {}
        }
        const headers = options?.headers ?? input?.headers;
        // 不讀取頁面可能只會走訪一次的標頭迭代器。
        const type = headers instanceof Headers ? headers.get('content-type') :
          Array.isArray(headers) ? headers.find(pair => /^content-type$/i.test(pair[0]))?.[1] :
            headers?.['Content-Type'] ?? headers?.['content-type'];
        requested = readRequest(call, body, type, copy);
      } else push = notificationUrl(target);
    } catch {}
    let pending;
    try { pending = Reflect.apply(originalFetch, this, arguments); }
    catch (error) {
      if (call) responseStarted(call, 0);
      throw error;
    }
    if (call || push) {
      pending.then(async response => {
        const type = response.headers.get('content-type');
        if (call) responseStarted(call, response.status, type);
        if (push) notification.connections++;
        const update = call ? responseBody(call, requested ?? Promise.resolve([])) :
          lineReader(pushReader(push, 'fetch-notification'), () => { omitted++; refresh(); });
        try {
          if (response.url && !(call ? contentRoute(response.url) : notificationUrl(response.url))) return;
          const copy = response.clone();
          const decoder = new TextDecoder();
          if (copy.body) await readClone(copy.body, responseLimit, (chunk, size) => {
            if (size > responseLimit) {
              if (call) update(typeof chunk === 'string' ? chunk.slice(0, 256) :
                decoder.decode(chunk.subarray(0, 256), { stream: true }), false, true);
              else { omitted++; refresh(); }
            } else update(typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true }));
          });
          update(decoder.decode(), true);
        } catch {
          if (call) { call.readError = true; refresh(); }
        }
      }, () => {
        if (call) {
          responseStarted(call, 0);
          responseBody(call, requested ?? Promise.resolve([]))('', true);
        }
      }).catch(() => {});
    }
    return pending;
  };

  const xhr = page.XMLHttpRequest?.prototype;
  const xhrNotifications = new WeakSet();
  function observeXhrPush(instance, url, existing) {
    if (xhrNotifications.has(instance)) return;
    xhrNotifications.add(instance);
    notification.connections++;
    if (existing) notification.existing++;
    let offset = existing ? instance.responseText.length : 0;
    const read = lineReader(pushReader(url, 'xhr-notification'), () => { omitted++; refresh(); });
    const update = () => {
      try {
        const text = instance.responseText;
        const done = instance.readyState === 4;
        read(text.slice(offset), done);
        offset = text.length;
      } catch {}
    };
    instance.addEventListener('progress', update);
    instance.addEventListener('readystatechange', update);
    instance.addEventListener('loadend', () => {
      update();
      instance.removeEventListener('progress', update);
      instance.removeEventListener('readystatechange', update);
      xhrNotifications.delete(instance);
    }, { once: true });
  }
  if (xhr) {
    const originalOpen = xhr.open, originalSend = xhr.send;
    const targets = new WeakMap(), active = new WeakMap();
    xhr.open = function (method, url) {
      const result = Reflect.apply(originalOpen, this, arguments);
      active.get(this)?.();
      targets.delete(this);
      const route = contentRoute(url), push = notificationUrl(url);
      if (route || push) targets.set(this, { method: String(method), route, push });
      return result;
    };
    xhr.send = function (body) {
      const target = targets.get(this);
      if (!target || active.has(this)) return Reflect.apply(originalSend, this, arguments);
      if (target.push) {
        observeXhrPush(this, target.push, false);
        refresh();
        return Reflect.apply(originalSend, this, arguments);
      }
      const call = startCall(target.route, target.method, 'xhr');
      const requested = readRequest(call, body);
      let append, offset = 0, finished = false;
      const cleanup = () => {
        this.removeEventListener('readystatechange', update);
        this.removeEventListener('progress', update);
        active.delete(this);
      };
      const update = () => {
        if (finished || this.readyState < 2) return;
        try {
          responseStarted(call, this.status, this.getResponseHeader?.('content-type'));
          if (this.status && this.responseURL && !contentRoute(this.responseURL)) { cleanup(); return; }
          append ??= responseBody(call, requested);
          const done = this.readyState === 4;
          if (done) { finished = true; cleanup(); }
          if (!this.responseType || this.responseType === 'text') {
            const text = this.responseText ?? '';
            const length = text.length - offset;
            append(text.slice(offset, length > responseLimit ? offset + 256 : undefined), done, length > responseLimit);
            offset = text.length;
          } else if (done && this.responseType === 'blob' && this.response) {
            const blob = this.response;
            if (blob.size > responseLimit) {
              blob.slice(0, 256).text().then(text => append(text, true, true), () => append('', true, true));
            }
            else blob.text().then(text => append(text, true), () => { call.readError = true; });
          } else if (done) {
            if (this.responseType === 'arraybuffer' && this.response?.byteLength > responseLimit) {
              append(new TextDecoder().decode(this.response.slice(0, 256)), true, true);
              return;
            }
            const text = this.responseType === 'json' ? JSON.stringify(this.response) :
              this.responseType === 'arraybuffer' && this.response ?
                new TextDecoder().decode(this.response) :
                  this.responseType === 'document' && this.response ? new XMLSerializer().serializeToString(this.response) : null;
            if (text === null) call.readError = true;
            append(text ?? '', true);
          }
        } catch { call.readError = true; }
      };
      active.set(this, cleanup);
      this.addEventListener('readystatechange', update);
      this.addEventListener('progress', update);
      try { return Reflect.apply(originalSend, this, arguments); }
      catch (error) {
        cleanup();
        responseStarted(call, 0);
        throw error;
      }
    };
  }

  const connected = new WeakSet();
  function observeMessages(instance, transport, add, existing) {
    const url = notificationUrl(instance.url);
    if (!url || instance.readyState >= 2 || connected.has(instance)) return;
    const read = pushReader(url, transport);
    Reflect.apply(add, instance, ['message', event => read(event.data)]);
    connected.add(instance);
    notification.connections++;
    if (existing) notification.existing++;
    refresh();
  }
  function observeTransport(Constructor, transport) {
    if (!Constructor) return;
    const proto = Constructor.prototype;
    const add = proto.addEventListener;
    const message = Object.getOwnPropertyDescriptor(proto, 'onmessage');
    if (message?.set && message.configurable) {
      Object.defineProperty(proto, 'onmessage', { ...message, set(listener) {
        Reflect.apply(message.set, this, arguments);
        if (listener) {
          try { observeMessages(this, transport, add, false); } catch {}
        }
      } });
    }
    proto.addEventListener = function (type) {
      const result = Reflect.apply(add, this, arguments);
      if (type === 'message') {
        try { observeMessages(this, transport, add, false); } catch {}
      }
      return result;
    };
    return { Constructor, transport, add };
  }
  const transports = [
    observeTransport(page.WebSocket, 'websocket'),
    observeTransport(page.EventSource, 'eventsource')
  ].filter(Boolean);
  panel.接上通知 = instances => {
    for (const instance of Array.isArray(instances) ? instances : [instances]) {
      const source = transports.find(item => instance instanceof item.Constructor);
      if (source) observeMessages(instance, source.transport, source.add, true);
      else if (xhr && instance instanceof page.XMLHttpRequest) {
        const url = notificationUrl(instance.responseURL);
        if (url && [2, 3].includes(instance.readyState) && ['', 'text'].includes(instance.responseType)) {
          observeXhrPush(instance, url, true);
        }
      }
    }
    refresh();
    return '已接上 ' + notification.connections + ' 條通知連線';
  };

  download.addEventListener('click', () => {
    const capture = {
      schema: 3, capturedAt, taipeiToday: taipei.format(new Date(capturedAt)), via: 'hook',
      days: [...days.values()].flatMap(value => value.entries),
      details: Object.fromEntries([...details].map(([key, value]) => [key, value.entry])),
      unclassified, calls, pushes, counts, notification,
      limits: { responseBytes: responseLimit, storedBytes: totalLimit, omitted },
      stopped: [...problems.values()].join('；') || null
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(capture)], { type: 'application/json' }));
    const link = node('a');
    link.href = url;
    link.download = 'capture.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  page.addEventListener('pagehide', () => console.info('運彩旁聽：整頁離開後請重貼。'));
  refresh();
  console.info('運彩旁聽已開啟，請看內嵌頁左上角。貼上後才開始記錄。');
})();
