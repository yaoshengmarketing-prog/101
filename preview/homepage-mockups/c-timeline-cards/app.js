(async function () {
  const { esc, names, demoOdds, dayLabel } = YC;
  const m = await YC.load();
  const demo = m.query.get('odds') === 'demo';
  const q = m.query.get('theme') || YC.store.get('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const setTheme = t => { document.documentElement.dataset.theme = t; document.querySelectorAll('#themeSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === t)); };
  setTheme(q);
  const st = { day: m.date, league: 'all', mode: YC.store.get('mode') || 'tw' };
  const get = id => document.getElementById(id);
  const period = h => h < 6 ? '凌晨' : h < 12 ? '上午' : h < 18 ? '下午' : '晚上';
  const first = n => (names(n, 'tw') || '？').trim().charAt(0);

  function card(g) {
    const live = g.status === 'live', done = g.status === 'final';
    const side = (t, o) => `<div class="row"><div class="badge">${esc(first(t.name))}</div><div class="nm"><b>${esc(names(t.name, st.mode))}</b><span>${esc(t.record || '')}</span></div>${t.score == null ? '<div class="s"></div>' : `<div class="s ${done && t.score < o.score ? 'lo' : ''}">${t.score}</div>`}</div>`;
    const lg = m.leagues.find(l => l.id === g.league);
    const notes = [];
    if (!done) {
      const a = g.away.out, h = g.home.out;
      if (a != null || h != null) notes.push(`<span class="note hot">缺陣 客 ${a ?? 0}・主 ${h ?? 0}</span>`);
      if (g.lineup) notes.push('<span class="note ok">先發名單已公布</span>');
      if (g.away.b2b || g.home.b2b) notes.push('<span class="note">背靠背</span>');
    }
    let odds;
    if (demo) { const o = demoOdds(g); odds = `<div class="odds"><div class="ob on"><b>運彩盤・編號 ${o.code}</b><strong>讓 ${o.spread}　大小 ${o.total}</strong></div><div class="ob on"><b>國際盤・平博</b><strong>讓 ${o.spread}　大小 ${o.total}</strong></div></div>`; }
    else odds = `<div class="odds"><div class="ob"><b>運彩盤</b><span class="c">即將上線（附賽事編號）</span></div><div class="ob"><b>國際盤</b><span class="c">即將上線（平博）</span></div></div>`;
    return `<article class="card ${g.status}"><div class="meta"><span class="lg">${lg.name}</span><span class="tm">${g.time}</span>${live ? '<span class="lv">● 進行中</span>' : done ? '<span class="fin">完賽</span>' : ''}</div>
      ${side(g.away, g.home)}${side(g.home, g.away)}${notes.length ? `<div class="notes">${notes.join('')}</div>` : ''}${done ? '' : odds}</article>`;
  }
  const sec = (cls, title, sub, games) => games.length ? `<section class="sec"><div class="sec-h ${cls}"><h2>${title}</h2><span>${sub}</span></div><div class="grid">${games.map(card).join('')}</div></section>` : '';

  function render() {
    const all = m.leagues.flatMap(l => l.games).filter(g => g.day === st.day);
    const list = all.filter(g => st.league === 'all' || g.league === st.league).sort((a, b) => a.start - b.start);
    const live = list.filter(g => g.status === 'live'), upc = list.filter(g => g.status === 'scheduled' || g.status === 'postponed'), fin = list.filter(g => g.status === 'final');
    // 未開打依時段分組
    const buckets = [];
    upc.forEach(g => { const p = period(+g.time.slice(0, 2)); let b = buckets[buckets.length - 1]; if (!b || b.p !== p) buckets.push(b = { p, g: [] }); b.g.push(g); });
    const days = [m.date, m.tomorrow];
    const cnt = id => all.filter(g => id === 'all' || g.league === id).length;
    get('main').innerHTML = `<div class="hero"><div><h1>今天有哪些比賽</h1><p>資料更新 ${m.updatedMs ? YC.hm(m.updatedMs) : "—"}（每 15 分鐘自動檢查）・台灣時間</p></div>
      <div class="days">${days.map((d, i) => `<button class="day" data-d="${d}" aria-pressed="${st.day === d}">${i ? '明天' : '今天'} ${dayLabel(d)}</button>`).join('')}</div></div>
      <nav class="chips" aria-label="聯賽">${[{ id: 'all', name: '全部' }, ...m.leagues].map(l => `<button class="chip ${cnt(l.id) ? '' : 'zero'}" data-l="${l.id}" aria-pressed="${st.league === l.id}">${l.name}<small>${cnt(l.id) || '無賽'}</small></button>`).join('')}</nav>
      ${demo ? '<p class="demo-flag">※ 盤口數字與編號為「示意」，不是真實盤口。</p>' : ''}
      ${sec('live', '進行中', live.length + ' 場', live)}
      ${buckets.map(b => sec('', b.p + '開打', b.g.length + ' 場', b.g)).join('')}
      ${sec('', '已完賽', fin.length + ' 場', fin)}
      ${list.length ? '' : '<p class="empty">這個聯賽這一天沒有賽事。</p>'}`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.l) st.league = b.dataset.l;
    else if (b.dataset.d) st.day = b.dataset.d;
    else if (b.closest('#mode')) { st.mode = b.dataset.v; YC.store.set('mode', st.mode); document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (b.closest('#themeSeg')) { YC.store.set('theme', b.dataset.t); setTheme(b.dataset.t); return; }
    else return;
    render();
  });
  document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === st.mode));
  render();
})();
