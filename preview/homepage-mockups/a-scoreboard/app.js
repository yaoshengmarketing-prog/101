(async function () {
  const { esc, names, demoOdds, dayLabel } = YC;
  YC.theme();
  const m = await YC.load();
  const demo = m.query.get('odds') === 'demo';
  const st = { league: 'all', day: m.date, mode: YC.store.get('mode') || 'tw', odds: 'tw' };
  const label = { live: '進行中', scheduled: '未開打', final: '完賽', postponed: '延期', cancelled: '取消', unknown: '尚未取得' };
  const get = id => document.getElementById(id);

  function oddsCell(g, kind) {
    if (!demo) return `<div class="odds ph ${kind}"><span class="code">${kind === 'o1' ? '運彩 #——' : '平博'}</span><span>尚未上線</span></div>`;
    const o = demoOdds(g);
    if (kind === 'o1') return `<div class="odds on o1"><span class="code">運彩 #${o.code}</span><b>讓 ${o.spread}</b><b>大小 ${o.total}</b></div>`;
    return `<div class="odds on o2"><span class="code">平博</span><b>讓 ${o.spread}</b><b>大小 ${o.total}</b></div>`;
  }
  function tags(g) {
    const t = [];
    if (g.status === 'scheduled' || g.status === 'live') {
      const a = g.away.out, h = g.home.out;
      if (a != null || h != null) t.push(`<span class="tag warn">缺陣 客 ${a ?? 0}・主 ${h ?? 0}</span>`);
      if (g.lineup) t.push('<span class="tag ok">先發已公布</span>');
      if (g.away.b2b || g.home.b2b) t.push('<span class="tag">背靠背</span>');
    }
    return t.join('');
  }
  function row(g, intl) {
    const done = g.status === 'final', live = g.status === 'live';
    const sc = (a, b) => g.away.score == null ? '<span class="dash">–</span>' : (done && a < b ? `<span class="low">${a}</span>` : a);
    const stText = live ? '<span class="st live">進行中</span>' : done ? '<span class="st">完賽</span>' : g.status === 'scheduled' ? '' : `<span class="st">${label[g.status]}</span>`;
    return `<article class="g ${g.status} ${intl ? 'show-intl' : ''}">
      <div><span class="tm">${g.time}</span>${stText}</div>
      <div class="teams">
        <div class="t"><span class="name">${esc(names(g.away.name, st.mode))}</span><span class="rec">${esc(g.away.record || '')}</span></div>
        <div class="t"><span class="name">${esc(names(g.home.name, st.mode))}</span><span class="rec">${esc(g.home.record || '')}</span></div>
      </div>
      <div class="score"><div>${g.away.score == null ? '' : sc(g.away.score, g.home.score)}</div><div>${g.home.score == null ? '' : sc(g.home.score, g.away.score)}</div></div>
      <div class="tags">${tags(g)}</div>
      ${oddsCell(g, 'o1')}${oddsCell(g, 'o2')}
    </article>`;
  }
  const order = g => ({ live: 0, scheduled: 1, postponed: 2, cancelled: 2, unknown: 2, final: 3 }[g.status]);

  function render() {
    const dayGames = m.leagues.map(l => ({ l, games: l.games.filter(g => g.day === st.day).sort((a, b) => order(a) - order(b) || a.start - b.start) }));
    // 聯賽膠囊
    const total = dayGames.reduce((s, x) => s + x.games.length, 0);
    get('pills').innerHTML = `<button class="pill" data-l="all" aria-pressed="${st.league === 'all'}">全部<small>${total}</small></button>` +
      dayGames.map(x => `<button class="pill ${x.games.length ? '' : 'empty'}" data-l="${x.l.id}" aria-pressed="${st.league === x.l.id}">${x.l.name}<small>${x.games.length || '今日無賽'}</small></button>`).join('');
    const upd = m.updatedMs ? YC.hm(m.updatedMs) : '—';
    const days = [m.date, m.tomorrow];
    const body = dayGames.filter(x => (st.league === 'all' ? x.games.length : x.l.id === st.league)).map(x => {
      const live = x.games.filter(g => g.status === 'live').length;
      const head = x.l.sport === 'basketball' ? ['客／主隊・戰績', '比分'] : ['客／主隊・積分榜名次', '比分'];
      return `<section class="league"><div class="lg-head"><h2>${x.l.full}<small>${x.games.length} 場${live ? '・' + live + ' 場進行中' : ''}</small></h2><span class="colh">　</span>
        <span class="colh c">提醒</span><span class="colh c">運彩盤（附賽事編號）</span><span class="colh c">國際盤（平博）</span></div>
        ${x.games.length ? x.games.map(g => row(g, st.odds === 'intl')).join('') : '<p class="none">這一天沒有賽事。</p>'}</section>`;
    }).join('') || '<p class="none">這一天沒有賽事。</p>';
    get('main').innerHTML = `<div class="datebar"><div class="days">${days.map((d, i) => `<button class="day" data-d="${d}" aria-pressed="${st.day === d}">${i ? '明天' : '今天'} ${dayLabel(d)}</button>`).join('')}</div>
      <div class="fresh"><i></i>資料更新 ${upd}（每 15 分鐘自動檢查）</div></div>
      ${demo ? `<div class="oddsbar"><span>盤口：</span><div class="seg" id="oddsSeg"><button data-o="tw" aria-pressed="${st.odds === 'tw'}">運彩盤</button><button data-o="intl" aria-pressed="${st.odds === 'intl'}">國際盤</button></div></div>` : '<p class="soon-note">運彩盤與國際盤即將上線，每場會附上運彩賽事編號。</p>'}
      ${demo ? '<p class="demo-flag">※ 盤口數字與編號為「示意」，不是真實盤口。</p>' : ''}${body}`;
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.l) st.league = b.dataset.l;
    else if (b.dataset.d) st.day = b.dataset.d;
    else if (b.dataset.o) st.odds = b.dataset.o;
    else if (b.closest('#mode')) { st.mode = b.dataset.v; YC.store.set('mode', st.mode); document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x === b)); }
    else if (b.id === 'theme') { YC.toggleTheme(); return; }
    else return;
    render();
  });
  document.querySelectorAll('#mode button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === st.mode));
  render();
})();
