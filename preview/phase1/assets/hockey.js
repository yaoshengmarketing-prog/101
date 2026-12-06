(() => {
  'use strict';

  const tabs = [['score','比分'],['form','球隊近況'],['markets','盤口'],['injuries','傷兵']];
  const sideLabels = ['客隊','主隊'];
  const esc = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const time = new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const stamp = date => Number.isFinite(Date.parse(date)) ? `<small class="hockey-stamp">${time.format(new Date(date))} 更新</small>` : '';
  const data = game => game.hockey ?? {};
  const numbers = value => value?.length === 2 && value.every(Number.isInteger);
  const scoreLine = line => line.join('–');
  const scoreMethod = {overtime:'延長',shootout:'射門決勝'};
  const marketKinds = {spread:'讓分',total:'大小',moneyline:'不讓分'};
  const selections = {away:'客隊',home:'主隊',draw:'和局',over:'大',under:'小'};
  const scopes = [['taiwan','運彩盤','正規 60 分鐘'],['regulation','國際盤','正規 60 分鐘'],
    ['includingExtra','國際盤','含延長及射門決勝']];

  function record(value,minimum = 5,compact = false) {
    if (!value) return '';
    if (value.reduce((a,b) => a+b,0) < minimum) return '累積中';
    return compact ? scoreLine(value) : `${value[0]} 勝 ${value[1]} 負 ${value[2]} 延長或射門決勝負`;
  }

  function periods(game,names,compact = false) {
    const score = data(game).score;
    if (!score?.periods?.every(numbers) || !numbers(game.score)) return '';
    const columns = score.periods.map((value,i) => [`第 ${i+1} 節`,value]);
    if (score.overtime) columns.push(['延長',score.overtime]);
    if (!compact && score.finish === 'shootout' && Number.isInteger(score.decidingSide)) {
      columns.push(['射門決勝',sideLabels.map((_,i) => i === score.decidingSide ? '領先' : '—')]);
    }
    const header = columns.map(([title]) => `<th scope="col">${title}</th>`).join('');
    return `<table class="hockey-periods" aria-label="各節比分"><thead><tr>${compact ? '' : '<th scope="col">隊伍</th>'}${header}</tr></thead>
      <tbody>${sideLabels.map((side,i) => `<tr aria-label="${esc(names[i])}">${compact ? '' : `<th scope="row">${side}</th>`}${columns.map(([,score]) => `<td>${esc(score[i])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function regulation(game) {
    const score = data(game).score;
    return scoreMethod[score?.finish] && numbers(score.regulation) ?
      `<small class="hockey-regulation">正規 ${scoreLine(score.regulation)}・${scoreMethod[score.finish]}</small>` : '';
  }

  const code = game => data(game).taiwan?.code;
  function codeHtml(game) {
    const number = code(game);
    if (!/^\d{4}$/.test(number ?? '')) return '';
    return `<span class="odds-code" aria-label="運彩編號 ${number}">${number}</span>${data(game).taiwan.availability === 'closed' ? ' <small>停開</small>' : ''}`;
  }

  function marketDetail(game,compact = false) {
    const {taiwan,international} = data(game);
    return scopes.map(([key,label,scope]) => {
      if (compact && key === 'includingExtra') return '';
      const source = key === 'taiwan' ? taiwan : international?.[key];
      if (!source) return '';
      const rows = Object.entries(marketKinds).flatMap(([kind,title]) => {
        const row = source.markets?.[kind];
        if (!row) return [];
        const line = kind === 'spread' && Number.isFinite(row.line) ? `主隊 ${row.line > 0 ? '+' : ''}${row.line} 球` :
          kind === 'total' && Number.isFinite(row.line) ? `${row.line} 球` : '';
        const prices = Object.entries(selections).flatMap(([side,display]) => {
          if (compact && side === 'draw' || !Number.isFinite(row.prices?.[side])) return [];
          return [display + ' ' + row.prices[side].toFixed(2)];
        });
        return line || prices.length ? [[title,line,prices]] : [];
      });
      if (compact) {
        const lines = rows.map(([title,line,prices]) => `${title} ${line || prices.join('、')}`).join('・');
        return lines ? `<div class="hockey-card-market"><b>${label}</b> ${esc(lines)}</div>` : '';
      }
      if (!rows.length && key !== 'taiwan') return '';
      const availability = {open:'開放',closed:'停開',recorded:'先前記錄'}[source.availability];
      return `<section class="hockey-section"><h2>${label}<small>${scope}</small></h2>
        ${key === 'taiwan' ? `<p>運彩編號 ${esc(source.code)}${availability ? '・'+availability : ''}</p>` : ''}
        ${rows.length ? `<dl class="hockey-market-rows">${rows.map(([title,line,prices]) =>
          `<div><dt>${title}</dt><dd>${[line,...prices].filter(Boolean).map(esc).join('・')}</dd></div>`).join('')}</dl>` : ''}
        ${stamp(source.updatedAt)}</section>`;
    }).join('');
  }

  function dataTable(title,names,rows,updatedAt) {
    const values = rows.filter(([,cells]) => cells.some(value => value != null && value !== ''));
    if (!values.length) return '';
    return `<section class="hockey-section"><h2>${title}</h2>
      <table class="tbl hockey-data"><thead><tr><th scope="col">項目</th>${names.map((name,i) => `<th scope="col">${esc(name)}<small>${sideLabels[i]}</small></th>`).join('')}</tr></thead>
      <tbody>${values.map(([label,cells]) => `<tr><th scope="row">${label}</th>${cells.map(value => `<td>${esc(value || value === 0 ? value : '—')}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${updatedAt ? stamp(updatedAt) : ''}</section>`;
  }

  function panels(game,names) {
    const {goalie,standings,rest,injury,stats,updatedAt} = data(game);
    const onIce = dataTable('本場數據',names,[['射正',stats?.shots ?? []],['受罰分鐘',stats?.penaltyMinutes ?? []],
      ['多打少得球／機會',stats?.powerPlay ?? []]]);
    const goalkeeper = dataTable('先發門將',names,[
      ['球員',goalie?.map(row => row?.name) ?? []],
      ['先發狀態',goalie?.map(row => row ? row.confirmed ? '已確認' : '預計' : '') ?? []],
      ['本場撲救率',goalie?.map(row => row?.shots > 0 ? (100*row.saves/row.shots).toFixed(1)+'%' : '') ?? []],
      ['本場撲救／被射正',goalie?.map(row => row?.shots > 0 ? row.saves+'/'+row.shots : '') ?? []]
    ]);
    const lines = periods(game,names);
    const section = numbers(game.score) ? `<section class="hockey-section"><h2>${game.status === 'final' ? '終場比分' : '目前比分'}</h2>
      <p class="hockey-result">${scoreLine(game.score)}</p>${regulation(game)}${lines}${stamp(updatedAt)}</section>` : '';
    return {
      score:section + (game.status === 'scheduled' ? '' : goalkeeper) + onIce,
      form:(game.status === 'scheduled' ? goalkeeper : '') + dataTable('截至更新的戰績與賽程',names,[
        ...[['overall','本季戰績'],['home','主場戰績'],['away','客場戰績'],['lastTen','近十場戰績']]
          .map(([key,label]) => [label,standings?.map(row => record(row?.[key],key === 'lastTen' ? 10 : 5)) ?? []]),
        ['休息天數',rest?.map(row => row ? row.days+' 天' : '') ?? []],
        ['連兩天出賽',rest?.map(row => row ? row.backToBack ? '是' : '否' : '') ?? []],
        ['距上一場開賽',rest?.map(row => row ? row.hours+' 小時' : '') ?? []]
      ],updatedAt),
      markets:marketDetail(game),
      injuries:dataTable('傷兵名單',names,[['傷兵',injury?.map(rows => rows.join('、')) ?? []]],updatedAt)
    };
  }

  globalThis.Phase1Hockey = {tabs,stamp,record,periods,regulation,marketDetail,panels,code,codeHtml};
})();
