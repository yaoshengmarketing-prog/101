/* 運彩 101 首頁樣品｜共用資料層（三個樣品共用，只讀 today.json 的真實資料，不含彩球） */
(function () {
  'use strict';
  const LEAGUES = [
    { id: 'nba',   name: 'NBA',  full: 'NBA 美國職籃', sport: 'basketball' },
    { id: 'eng.1', name: '英超', full: '英超', sport: 'football' },
    { id: 'esp.1', name: '西甲', full: '西甲', sport: 'football' },
    { id: 'ita.1', name: '義甲', full: '義甲', sport: 'football' },
    { id: 'ger.1', name: '德甲', full: '德甲', sport: 'football' },
    { id: 'fra.1', name: '法甲', full: '法甲', sport: 'football' }
  ];
  const WD = ['日', '一', '二', '三', '四', '五', '六'];
  const tw = ms => new Date(ms + 8 * 3600000);               // 用 UTC 欄位讀「台灣時間」
  const pad = n => String(n).padStart(2, '0');
  const hm = ms => { const d = tw(ms); return pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()); };
  const dayKey = ms => { const d = tw(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const md = key => key.slice(5).replace('-', '/');
  const wd = key => WD[new Date(key + 'T00:00:00Z').getUTCDay()];
  const dayLabel = key => md(key) + '（' + wd(key) + '）';

  /* 足球隊名資料格式是「台灣名（香港名）」，拆成兩個 */
  function names(raw, mode) {
    const m = /^(.+?)（(.+)）$/.exec(raw || '');
    const tw_ = m ? m[1] : raw, hk = m ? m[2] : raw;
    return mode === 'hk' ? hk : tw_;
  }

  function normalise(raw, status) {
    const out = {
      date: raw.date, tomorrow: raw.tomorrow,
      updatedMs: status && status.lastSuccessAt ? Date.parse(status.lastSuccessAt) : null,
      leagues: []
    };
    for (const meta of LEAGUES) {
      const lg = (raw.leagues || []).find(x => x.id === meta.id) || { games: [], standings: null };
      const table = (lg.standings && lg.standings.value) || [];
      const rank = {};
      table.forEach(r => { rank[r.team.key] = r; });
      const games = (lg.games || lg.matches || []).map(g => {
        const start = Date.parse(g.start);
        const side = i => {
          const t = i ? g.home : g.away;
          const sd = g.pregame && g.pregame.sides && g.pregame.sides[i];
          let record = null;
          if (meta.sport === 'basketball') {
            const r = g.currentRecords && g.currentRecords[i];
            if (r && r.value) record = r.value[0] + '勝' + r.value[1] + '敗';
          } else if (rank[t.key]) {
            record = '第 ' + rank[t.key].rank + ' 名・' + rank[t.key].points + ' 分';
          }
          return {
            name: t.name, abbr: t.abbreviation || '',
            score: g.score ? g.score[i] : null,
            record,
            out: sd && sd.injuries && sd.injuries.value ? sd.injuries.value.filter(x => x.status === '缺陣').length : null,
            doubt: sd && sd.injuries && sd.injuries.value ? sd.injuries.value.filter(x => x.status !== '缺陣').length : 0,
            b2b: !!(g.backToBack && g.backToBack[i] && g.backToBack[i].value)
          };
        };
        return {
          id: g.id, league: meta.id, sport: meta.sport, status: g.status,
          start, time: hm(start), day: dayKey(start),
          away: side(0), home: side(1),
          lineup: !!(g.pregame && g.pregame.lineup),
          locked: !!(g.pregame && g.pregame.locked)
        };
      }).sort((a, b) => a.start - b.start);
      out.leagues.push(Object.assign({}, meta, { games, standings: table, nextText: lg.next || null }));
    }
    return out;
  }

  /* 示意盤口：只有網址加 ?odds=demo 才會出現，數字是「示意」不是真盤口 */
  function demoOdds(game) {
    let h = 0; for (const c of game.id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const n = 1 + (h % 900);                                    // 假編號
    const spread = game.sport === 'basketball' ? (1 + (h % 12) + .5).toFixed(1) : ['0', '1', '1.5'][h % 3];
    const total = game.sport === 'basketball' ? (214 + (h % 20) + .5).toFixed(1) : (2 + (h % 2) + .5).toFixed(1);
    return { code: 1000 + n, spread, total };
  }

  async function load() {
    const q = new URLSearchParams(location.search);
    let raw = window.__SNAP__.today, status = window.__SNAP__.status;
    if (q.get('live') === '1') {
      try {
        raw = await (await fetch('../../phase1/data/today.json', { cache: 'no-store' })).json();
        status = await (await fetch('../../phase1/data/status.json', { cache: 'no-store' })).json();
      } catch (e) { /* 取不到就用快照 */ }
    }
    const model = normalise(raw, status);
    model.query = q; model.demo = q.get('odds') === 'demo' || !!window.YC_DEMO;
    return model;
  }

  const store = {
    get(k) { try { return localStorage.getItem('yc101-' + k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem('yc101-' + k, v); } catch (e) { /* 略 */ } }
  };

  function theme() {
    const q = new URLSearchParams(location.search).get('theme');
    const t = q || store.get('theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.dataset.theme = t;
    return t;
  }
  function toggleTheme() {
    const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = t; store.set('theme', t); return t;
  }

  /* 傷兵提醒：只把「缺陣」算缺陣；其他狀態（出賽待定、出賽機率低…）另算「存疑」 */
  function injuryText(g) {
    const a = g.away, h = g.home;
    if (a.out == null && h.out == null) return [];
    const out = [];
    out.push('缺陣 客 ' + (a.out || 0) + '・主 ' + (h.out || 0));
    if ((a.doubt || 0) + (h.doubt || 0)) out.push('存疑 客 ' + (a.doubt || 0) + '・主 ' + (h.doubt || 0));
    return out;
  }
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.YC = { injuryText, LEAGUES, load, names, demoOdds, hm, dayKey, md, wd, dayLabel, store, theme, toggleTheme, esc };
})();
