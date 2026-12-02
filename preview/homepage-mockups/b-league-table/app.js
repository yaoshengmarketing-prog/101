(async function () {
  const { esc, names, demoOdds, dayLabel } = YC;
  const pref = YC.store.get('theme');
  const m = await YC.load();
  const demo = m.query.get('odds') === 'demo';
  const q = m.query.get('theme');
  // 主題：auto 跟隨裝置
  function applyTheme(v) { const t = v === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : v; document.documentElement.dataset.theme = t; document.querySelectorAll('#themeSeg button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === v)); }
  applyTheme(q || pref || 'auto');
  const st = { day: m.date, sport: 'all', live: false, mode: YC.store.get('mode') || 'tw' };
  const get = id => document.getElementById(id);
  const order = g => ({ live: 0, scheduled: 1, postponed: 2, cancelled: 2, unknown: 2, final: 3 }[g.status]);
  const labels = { final: '完賽', postponed: '延期', cancelled: '取消', unknown: '尚未取得' };

  function match(g) {
    const live = g.status === 'live', done = g.status === 'final';
    const hasScore = g.away.score != null;
    const sc = (a, b) => !hasScore ? '<div class="na"></div>' : `<div class="${done && a < b ? 'lo' : ''}">${a}</div>`;
    const when = live ? `<b>${g.time}</b><span class="lv">● 進行中</span>` : `<b>${g.time}</b><span>${labels[g.status] || ''}</span>`;
    const extras = [];
    if (!done) {
      const a = g.away.out, h = g.home.out;
      if (a != null || h != null) extras.push(`<span class="w">缺陣 客 ${a ?? 0}・主 ${h ?? 0}</span>`);
      if (g.lineup) extras.push('<span>先發名單已公布</span>');
      if (g.away.b2b || g.home.b2b) extras.push('<span>背靠背</span>');
    }
    if (demo) { const o = demoOdds(g); extras.push(`<span class="code">運彩編號 ${o.code}</span><a href="#">運彩盤</a><a href="#">國際盤</a><span>（示意）</span>`); }
    return `<article class="m ${g.status}"><div class="when">${when}</div>
      <div class="tm"><div class="t"><span class="n">${esc(names(g.away.name, st.mode))}</span><span class="r">${esc(g.away.record || '')}</span></div>
      <div class="t"><span class="n">${esc(names(g.home.name, st.mode))}</span><span class="r">${esc(g.home.record || '')}</span></div></div>
      <div class="sc">${sc(g.away.score, g.home.score)}${sc(g.home.score, g.away.score)}</div>
      ${extras.length ? `<div class="extra">${extras.join('')}</div>` : ''}</article>`;
  }
  function side() {
    const nba = m.leagues[0].standings.filter(r => r.conference === 'east').sort((a, b) => a.rank - b.rank).slice(0, 5);
    const nbaW = m.leagues[0].standings.filter(r => r.conference === 'west').sort((a, b) => a.rank - b.rank).slice(0, 5);
    const eng = m.leagues[1].standings.slice().sort((a, b) => a.rank - b.rank).slice(0, 5);
    const tr = (rows, f) => rows.map((r, i) => `<tr><td>${i + 1}</td><td>${esc(names(r.team.name, st.mode))}</td><td>${f(r)}</td></tr>`).join('');
    return `<aside class="side">
      <div class="card odds-card"><h3>盤口即將上線</h3><p>運彩盤與國際盤會各自獨立顯示，不混在一起比。</p>
        <ul><li>運彩盤：每場附運彩賽事編號</li><li>國際盤：平博</li></ul>
        <div class="find" style="margin-top:12px"><input placeholder="輸入運彩賽事編號" aria-label="找運彩賽事編號" disabled><button disabled>找比賽</button></div></div>
      <div class="card"><h3>NBA 東區前五</h3><table class="mini">${tr(nba, r => r.wins + '勝' + r.losses + '敗')}</table>
        <h3 style="margin-top:14px">NBA 西區前五</h3><table class="mini">${tr(nbaW, r => r.wins + '勝' + r.losses + '敗')}</table><a class="more" href="#">看完整積分榜 ›</a></div>
      <div class="card"><h3>英超前五</h3><table class="mini">${tr(eng, r => r.points + ' 分')}</table><a class="more" href="#">看完整積分榜 ›</a></div>
    </aside>`;
  }
  function render() {
    const lgs = m.leagues.filter(l => st.sport === 'all' || (st.sport === 'nba' ? l.id === 'nba' : st.sport === 'football' ? l.sport === 'football' : l.id === st.sport));
    const groups = lgs.map(l => ({ l, g: l.games.filter(g => g.day === st.day && (!st.live || g.status === 'live')).sort((a, b) => order(a) - order(b) || a.start - b.start) })).filter(x => x.g.length);
    const dayAll = m.leagues.flatMap(l => l.games.filter(g => g.day === st.day));
    const liveN = dayAll.filter(g => g.status === 'live').length;
    const days = [m.date, m.tomorrow], idx = days.indexOf(st.day);
    const cnt = k => dayAll.filter(g => k === 'all' || (k === 'nba' ? g.league === 'nba' : g.sport === 'football')).length;
    get('main').innerHTML = `<div class="head"><h1>今日賽程與比分</h1>
      <div class="controls"><div class="datepick"><button aria-label="前一天" data-step="-1" ${idx <= 0 ? 'disabled' : ''}>‹</button><span class="cur">${dayLabel(st.day)}${idx === 0 ? ' 今天' : ' 明天'}</span><button aria-label="後一天" data-step="1" ${idx >= days.length - 1 ? 'disabled' : ''}>›</button></div>
      <div class="filters">${[['all', '全部'], ['nba', 'NBA'], ['football', '足球']].map(([k, n]) => `<button class="f" data-s="${k}" aria-pressed="${st.sport === k || (k === 'football' && !['all', 'nba'].includes(st.sport))}">${n}<small>${cnt(k)}</small></button>`).join('')}
      <button class="f" data-live="1" aria-pressed="${st.live}">進行中<small>${liveN}</small></button></div>
      <span class="fresh">資料更新 ${m.updatedMs ? YC.hm(m.updatedMs) : '—'}（每 15 分鐘自動檢查）</span></div>
      ${st.sport === 'football' || ['eng.1', 'esp.1', 'ita.1', 'ger.1', 'fra.1'].includes(st.sport) ? `<div class="sub">${[['football', '全部足球'], ['eng.1', '英超'], ['esp.1', '西甲'], ['ita.1', '義甲'], ['ger.1', '德甲'], ['fra.1', '法甲']].map(([k, n]) => `<button class="f" data-s="${k}" aria-pressed="${st.sport === k}">${n}</button>`).join('')}</div>` : ''}</div>
      <div class="layout"><div>${groups.map(x => `<section class="group"><div class="g-head"><h2>${x.l.full}<small>${x.g.length} 場</small></h2><a href="#">${x.l.id === 'nba' ? '戰績排行' : '積分榜'} ›</a></div>${x.g.map(match).join('')}</section>`).join('') || `<p class="empty">${st.live ? '現在沒有進行中的比賽。' : '這一天沒有賽事。'}</p>`}</div>${side()}</div>`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.s) st.sport = b.dataset.s;
    else if (b.dataset.live) st.live = !st.live;
    else if (b.dataset.step) st.day = [m.date, m.tomorrow][Math.max(0, Math.min(1, [m.date, m.tomorrow].indexOf(st.day) + +b.dataset.step))];
    else if (b.closest('#mode')) { st.mode = b.dataset.v; YC.store.set('mode', st.mode); document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (b.closest('#themeSeg')) { YC.store.set('theme', b.dataset.t); applyTheme(b.dataset.t); return; }
    else return;
    render();
  });
  document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === st.mode));
  render();
})();
