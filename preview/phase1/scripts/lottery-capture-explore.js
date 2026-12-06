(async () => {
  if (!['www.sportslottery.com.tw', 'sportslottery.com.tw'].includes(location.hostname) ||
      !location.pathname.startsWith('/sportsbook/')) {
    console.warn('請在運彩官網公開賽事頁執行。');
    return;
  }

  const publicName = /sport|event|fixture|coupon|market|odds|tournament|cache|store|state|redux|apollo|webpack|nuxt|next/i;
  const privateName = /auth|account|user|member|token|session|cookie|login|password|credential|profile|cart|bet|wallet|idfa|email/i;
  const safe = name => typeof name === 'string' && /^[a-z_.:-]{1,64}$/i.test(name) &&
    publicName.test(name) && !privateName.test(name);
  const nameInfo = name => ({ name, nameBytes: new TextEncoder().encode(name).length });

  const names = Object.getOwnPropertyNames(window);
  const globals = names.filter(safe).map(name => {
    const property = Object.getOwnPropertyDescriptor(window, name);
    return { ...nameInfo(name), type: Object.hasOwn(property, 'value') ? typeof property.value : 'getter/setter' };
  });
  let localKeys = [];
  let localKeyCount = null;
  try {
    localKeyCount = localStorage.length;
    localKeys = Array.from({ length: localKeyCount }, (_, i) => localStorage.key(i)).filter(safe).map(nameInfo);
  } catch {}

  let databases = [];
  let databaseCount = null;
  try {
    // databases() 只回傳名稱和版號。無需開啟資料庫或讀任何一筆紀錄。
    const metadata = await indexedDB.databases();
    databaseCount = metadata.length;
    databases = metadata.filter(db => safe(db.name)).map(db => ({ ...nameInfo(db.name), version: db.version }));
  } catch {}

  let originUsageBytes = null;
  let indexedDBUsageBytes = null;
  try {
    const storage = await navigator.storage.estimate();
    originUsageBytes = storage.usage ?? null;
    indexedDBUsageBytes = storage.usageDetails?.indexedDB ?? null;
  } catch {}

  const resources = new Map();
  for (const entry of performance.getEntriesByType('resource')) {
    const url = new URL(entry.name);
    if (!['www.sportslottery.com.tw', 'sportslottery.com.tw',
      'www-talo-ssb-pr.sportslottery.com.tw', 'cdn1-talo-ssb-pr.sportslottery.com.tw'].includes(url.hostname)) continue;
    // 只顯示固定路徑分類，避免輸出 CDN 路徑、查詢字串或任何識別碼。
    const kind = url.pathname === '/services/content/get' ? 'content/get' :
      /\.json$/i.test(url.pathname) ? 'JSON' : /\/sportsbook\.js$/i.test(url.pathname) ? 'sportsbook.js' : null;
    if (!kind) continue;
    const key = url.hostname + ' ' + kind + ' ' + entry.initiatorType;
    const row = resources.get(key) ?? { host: url.hostname, kind, via: entry.initiatorType, count: 0 };
    row.count++;
    resources.set(key, row);
  }
  console.log('運彩唯讀探索', {
    globalCount: names.length, globals, localKeyCount, localKeys, databaseCount, databases,
    originUsageBytes, indexedDBUsageBytes, resources: [...resources.values()]
  });
})();
