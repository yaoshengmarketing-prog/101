(() => {
  'use strict';

  const tabs = [['score','比分'],['form','球隊近況'],['markets','盤口'],['injuries','傷兵']];
  const sideLabels = ['客隊','主隊'];
  const esc = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const time = new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  const stamp = date => Number.isFinite(Date.parse(date)) ? `<small class="hockey-stamp">${time.format(new Date(date)).replace(/\s+/g,' ')} 更新</small>` : '';
  const data = game => game.hockey ?? {};
  const numbers = value => value?.length === 2 && value.every(Number.isInteger);
  const scoreLine = line => line.join('–');
  const scoreMethod = {overtime:'加時',shootout:'點球'};
  const dateLabel = new Intl.DateTimeFormat('zh-TW',{timeZone:'Asia/Taipei',month:'2-digit',day:'2-digit'});
  const periodsLabels = ['第1節','第2節','第3節'];
  const outcomeText = ({wins,draws,losses},draw = true) => `${wins} 勝 ${draw ? draws+' 和 ' : ''}${losses} 負`;
  const marketKinds = {spread:'讓分',total:'大小',moneyline:'不讓分'};
  const selections = {away:'客隊',home:'主隊',draw:'和局',over:'大',under:'小'};
  const scopes = [['taiwan','運彩盤','正規 60 分鐘'],['regulation','國際盤','正規 60 分鐘'],
    ['includingExtra','國際盤','含延長及射門決勝']];

  function record(value,minimum = 5,compact = false) {
    if (!value) return '';
    if (value.reduce((a,b) => a+b,0) < minimum) return '累積中';
    return compact ? '含加時 ' + scoreLine(value) : `${value[0]} 勝 ${value[1]} 負 ${value[2]} 延長或射門決勝負`;
  }

  function periods(game,names,compact = false) {
    const score = data(game).score;
    if (!score?.periods?.every(numbers) || !numbers(game.score)) return '';
    const extra = score.finish === 'regulation' ? [] : score.overtime ?? [];
    const shootout = score.finish === 'shootout' && Number.isInteger(score.decidingSide) ?
      sideLabels.map((_,i) => i === score.decidingSide ? '+1' : '') : [];
    const columns = [...score.periods,extra,shootout];
    const header = [...periodsLabels,'加時','點球'].map(title => `<th scope="col">${title}</th>`).join('');
    return `<table class="hockey-periods" aria-label="各節比分"><thead><tr>${compact ? '' : '<th scope="col">隊伍</th>'}${header}</tr></thead>
      <tbody>${sideLabels.map((side,i) => `<tr aria-label="${esc(names[i])}">${compact ? '' : `<th scope="row">${side}</th>`}${columns.map(score => `<td>${esc(score[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }

  function finishTag(finish) {
    const label = scoreMethod[finish];
    return label ? `<span class="hockey-finish">${label}</span>` : '';
  }

  function regulation(game) {
    const score = data(game).score;
    return numbers(game.score) && scoreMethod[score?.finish] && numbers(score.regulation) ?
      `<small class="hockey-regulation">60 分鐘 ${score.regulation.join(' : ')}</small>` : '';
  }

  function result(game) {
    return `${scoreLine(game.score)}${finishTag(data(game).score?.finish)}`;
  }

  const code = game => data(game).taiwan?.availability === 'recorded' ? null : data(game).taiwan?.code;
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
      if (!source || source.availability === 'recorded') {
        if (key !== 'taiwan') return '';
        return compact ? '<div class="hockey-card-market"><b>運彩盤</b> –</div>' :
          '<section class="hockey-section"><h2>運彩盤<small>正規 60 分鐘</small></h2><p>–</p></section>';
      }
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
        return lines || key === 'taiwan' ?
          `<div class="hockey-card-market"><b>${label}</b> ${esc(lines || (source.availability === 'closed' ? '停開' : '–'))}</div>` : '';
      }
      if (!rows.length && key !== 'taiwan') return '';
      const availability = {open:'開放',closed:'停開'}[source.availability];
      return `<section class="hockey-section"><h2>${label}<small>${scope}</small></h2>
        ${key === 'taiwan' ? `<p>運彩編號 ${esc(source.code)}${availability ? '・'+availability : ''}</p>` : ''}
        ${rows.length ? `<dl class="hockey-market-rows">${rows.map(([title,line,prices]) =>
          `<div><dt>${title}</dt><dd>${[line,...prices].filter(Boolean).map(esc).join('・')}</dd></div>`).join('')}</dl>` : ''}
        ${stamp(source.updatedAt)}</section>`;
    }).join('');
  }

  function dataTable(title,names,rows,updatedAt,description = '') {
    const values = rows.filter(([,cells]) => cells.some(value => value != null && value !== ''));
    if (!values.length) return '';
    const text = value => {
      if (Array.isArray(value)) return `${esc(value[0])}<small>${esc(value[1])}</small>`;
      if (value?.lines) return value.lines.map(line => `<span class="hockey-cell-line">${esc(line)}</span>`).join('');
      return esc(value || value === 0 ? value : '—');
    };
    return `<section class="hockey-section"><h2>${title}</h2>${description ? `<p class="hockey-note">${description}</p>` : ''}
      <table class="tbl hockey-data"><thead><tr><th scope="col">項目</th>${names.map((name,i) => `<th scope="col">${esc(name)}<small>${sideLabels[i]}</small></th>`).join('')}</tr></thead>
      <tbody>${values.map(([label,cells]) => `<tr><th scope="row">${text(label)}</th>${cells.map(value => `<td>${text(value)}</td>`).join('')}</tr>`).join('')}</tbody></table>
      ${updatedAt ? stamp(updatedAt) : ''}</section>`;
  }

  const percent = (value,count) => `${(100*value/count).toFixed(1)}%（${value}／${count} 場）`;
  const sample = (entry,minimum,format) =>
    !entry ? '' : entry.count < minimum ? '累積中' : format(entry);

  function recentTable(rows,team,comparison) {
    if (comparison) {
      return `<table class="tbl hockey-recent hockey-recent-totals"><thead><tr><th scope="col">對手<small>場別</small></th>
        <th scope="col">比分（客 : 主）</th><th scope="col">總進球<small>60 分鐘／含加時與點球</small></th></tr></thead>
        <tbody>${rows.map(row => {
          const rival = row.teams.find(side => side.key !== team);
          const game = {score:row.score,hockey:{score:row}};
          const venue = row.teams[0].key === team ? '客場' : '主場';
          return `<tr><th scope="row">${esc(rival?.name)}<small>${venue}</small></th><td>${result(game)}${regulation(game)}</td>
            <td>${numbers(row.regulation) ? row.regulation[0]+row.regulation[1] : '—'}／${row.score[0]+row.score[1]}</td></tr>`;
        }).join('')}</tbody></table>`;
    }
    return `<table class="tbl hockey-recent"><thead><tr><th scope="col">日期</th>
      <th scope="col">${team ? '對手' : '客隊對主隊'}</th><th scope="col">總分（客 : 主）</th></tr></thead>
      <tbody>${rows.map(row => {
        const rival = team && row.teams.find(side => side.key !== team);
        const game = {score:row.score,hockey:{score:row}};
        return `<tr><td>${dateLabel.format(new Date(row.start))}</td>
          <th scope="row">${rival ? esc(rival.name) : row.teams.map(side => esc(side.name)).join(' 對 ')}</th>
          <td>${result(game)}${regulation(game)}</td></tr>`;
      }).join('')}</tbody></table>`;
  }

  function recentGames(game,names,comparison = false) {
    const {recent,meetings} = data(game);
    if (!recent?.some(rows => rows.length)) return '';
    const recentHtml = recent.map((rows,i) => {
      const team = i === 0 ? game.away.key : game.home.key;
      if (!rows.length) return '';
      return `<section class="hockey-section hockey-recent-list"><h2>${esc(names[i])}${comparison ? '近 5 場比分' : '近5場（含加時）'}</h2>
        ${recentTable(rows.slice(0,5),team,comparison)}${rows.length > 5 ? `
          <details><summary>${comparison ? '再看前 5 場' : '展開近10場（含加時）'}</summary>${recentTable(rows.slice(5),team,comparison)}</details>` : ''}</section>`;
    }).join('');
    if (comparison) return recentHtml;
    const opponents = meetings ?? [];
    const wins = opponents.filter(row => row.teams[row.score[0] > row.score[1] ? 0 : 1].key === game.away.key).length;
    const summary = opponents.length >= 3 ? `${esc(names[0])}含加時對戰 ${wins} 勝 ${opponents.length-wins} 負` :
      `累積中（${opponents.length} 場）`;
    const meetingsHtml = `<p>${summary}</p>${opponents.length ? recentTable(opponents) : ''}`;
    return recentHtml + `<section class="hockey-section hockey-meetings"><h2>本季對戰（含加時）</h2>${meetingsHtml}</section>`;
  }

  function distribution(counts) {
    const buckets = Object.hasOwn(counts,'0–4') ? ['0–4','5','6','7','8 以上'] : ['0','1','2','3','4 以上'];
    return buckets.map(bucket => `${bucket} 球 ${counts[bucket]} 場`).join('・');
  }
  const goalsAverage = value => `${value.scored}／${value.allowed}（${value.count} 場）`;
  const splitGoals = (team,i) => sample(team?.regulation?.sides[i],5,row =>
    [`${row.scored}／${row.allowed}`,`${row.count} 場`]);
  const comparisonRate = (value,count) => [`${(100*value/count).toFixed(1)}%`,`${value}／${count} 場`];
  const marginRate = (team,buckets) => sample(team?.regulation,10,({sides,count}) =>
    comparisonRate(sides.reduce((total,side) => total+buckets.reduce((sum,bucket) => sum+side.margins[bucket],0),0),count));

  function gameComparison(game,names) {
    const {form,recent,rest,updatedAt} = data(game);
    const byTeam = format => names.map((_,i) => format(form?.[i],i) || '累積中');
    const averageTotal = (i,key) => {
      const scores = recent?.[i]?.slice(0,5).map(row => row[key]);
      return scores?.length === 5 && scores.every(numbers) ?
        (scores.reduce((total,[away,home]) => total+away+home,0)/5).toFixed(1) + ' 球' : '';
    };
    const comparison = dataTable('賽前數據對照',names,[
      [['場均進球／失球','60 分鐘'],byTeam(splitGoals)],
      [['近 5 場總進球','60 分鐘場均'],byTeam((_,i) => averageTotal(i,'regulation'))],
      [['近 5 場總進球','含加時與點球場均'],byTeam((_,i) => averageTotal(i,'score'))],
      [['進入加時','含點球'],byTeam(team => sample(team?.final,10,row => comparisonRate(team.overtime,row.count)))],
      ['進入點球',byTeam(team => sample(team?.final,10,row => comparisonRate(team.shootout,row.count)))],
      [['相差 1 球','60 分鐘'],byTeam(team => marginRate(team,['1']))],
      [['相差至少 2 球','60 分鐘'],byTeam(team => marginRate(team,['2','3','4 以上']))],
      [['休息天數','依賽程'],byTeam((_,i) => rest?.[i] ? rest[i].backToBack ? ['0 天','連兩天出賽'] : rest[i].days + ' 天' : '')]
    ],updatedAt,'本季例行賽。進失球依本場主客場別。球差分母含平手。');
    return `<div class="hockey-comparison">${comparison}</div>`;
  }

  function pregameGoalkeepers(game,names) {
    const goalies = data(game).goalie;
    if (!goalies?.some(Boolean)) return '';
    const cells = read => names.map((_,i) => goalies[i] ? read(goalies[i]) : '尚未核對');
    const stats = format => cells(({season}) => sample(season,5,format) || '尚未核對');
    return `<div class="hockey-comparison hockey-pregame-goalies">${dataTable('賽前門將',names,[
      ['球員',cells(row => row.name)],
      ['先發狀態',cells(row => row.confirmed ? '已確認' : '預計先發')],
      ['本季撲救率',stats(row => (row.savePct*100).toFixed(1) + '%')],
      ['本季每 60 分鐘平均失球',stats(row => row.gaa.toFixed(2))]
    ])}</div>`;
  }

  function seasonStats(names,form,hasMarketForm) {
    if (!form?.some(Boolean)) return '';
    const byScope = (key,minimum,format) => form.map(item => sample(item?.[key],minimum,format));
    const bySide = (key,i,minimum,format) => form.map(item => sample(item?.[key]?.sides[i],minimum,format));
    const records = dataTable('本季賽前統計',names,[
      ['60 分鐘戰績',byScope('regulation',5,row => outcomeText(row.record))],
      ['含加時戰績',byScope('final',5,row => outcomeText(row.record,false))],
      ['含加時・進入加時場次比率',form.map(item => sample(item?.final,20,row => percent(item.overtime,row.count)))],
      ['含加時・進入點球場次比率',form.map(item => sample(item?.final,20,row => percent(item.shootout,row.count)))],
      ...Object.entries({powerPlayGoals:'場均多打少得球',shots:'場均射正',penaltyMinutes:'場均受罰分鐘',faceoffs:'爭球成功率'})
        .map(([key,label]) => ['含加時・'+label,form.map(item => {
          const row = item?.performance?.[key];
          return row?.count ? sample(row,5,value => `${value.average}${key === 'faceoffs' ? '%' : ''}（${value.count} 場）`) : '';
        })])
    ]);
    const full = [['regulation','60 分鐘'],['final','含加時']].flatMap(([key,label]) => [
      [`${label}總進球分布`,byScope(key,10,row => distribution(row.totals))],
      [`${label}兩隊都有進球比率`,byScope(key,10,row => percent(row.both,row.count))],
      ...(key === 'regulation' && hasMarketForm ? [] : [
        [`${label}總進球奇數比率`,byScope(key,10,row => percent(row.odd,row.count))],
        [`${label}常見比分（進 : 失）`,byScope(key,10,row => row.top.map(([score,count]) => `${score}（${count} 場）`).join('・'))]
      ]),
      ...sideLabels.flatMap((side,i) => [
        [`${label}・${side}球差分布`,bySide(key,i,10,row => distribution(row.margins))],
        [`${label}・${side}場均進球／失球`,bySide(key,i,5,goalsAverage)]
      ])
    ]);
    const sections = periodsLabels.map((label,p) => {
      const cells = (minimum,format) => form.map(item => sample(item?.periods?.[p],minimum,format));
      const scope = `60 分鐘・${label}`;
      return dataTable(label,names,[
        [`${scope}場均進球／失球`,cells(10,goalsAverage)],
        ...(p === 0 && hasMarketForm ? [] : [
          [`${scope}結束領先／平手／落後`,cells(10,row => `${row.atEnd.wins}／${row.atEnd.draws}／${row.atEnd.losses} 場`)]
        ]),
        ...sideLabels.map((side,i) => [`${scope}・${side}場均進球／失球`,
          form.map(item => {
            const period = item?.periods?.[p];
            return sample(period,10,() => sample(period.sides[i],5,goalsAverage));
          })])
      ]);
    });
    return records + `<details class="hockey-section"><summary>進球與分節統計</summary>
      ${dataTable('球差與總進球',names,full)}${sections.join('')}</details>`;
  }

  const marketSampleLimit = 10;
  function lineCounts(values,line) {
    return [n => n > line,n => n === line,n => n < line].map(test => values.filter(test).length);
  }
  function totalComparison(names,form,line,key,title,lineLabel = '本場門檻') {
    if (!Number.isFinite(line)) return '';
    const totals = names.map((_,i) => form?.[i]?.[key]?.goalTotals ?? []);
    return dataTable(title,names,[
      [lineLabel,names.map(() => `${line} 球`)],
      ['樣本（場）',totals.map(values => values.length)],
      ['高於／等於／低於（場）',totals.map(values => values.length >= marketSampleLimit ?
        lineCounts(values,line).join('／') : '累積中')],
    ]);
  }

  function regulationMarkets(marketForm,names) {
    if (!marketForm?.teams) return '';
    const {teams,lines,updatedAt} = marketForm;
    const samples = key => ['樣本（場）',teams.map(team => team[key].count)];
    const fill = (key,format) => teams.map(team => sample(team[key],marketSampleLimit,format));
    const orderLabels = {first:['本隊先進球','對手先進球'],last:['本隊進最後一球','對手進最後一球']};
    const orderTable = (title,key) => {
      const labels = [...orderLabels[key],'無進球'];
      const subjects = ['team','opponent','none'];
      const rate = (entry,subject) => sample(entry,marketSampleLimit,row => comparisonRate(row[key][subject],row.count)[0]);
      return dataTable(title,names,[
        ['樣本（場）',teams.map(({goals,venueGoals}) => ({lines:[String(goals.count),`同場別 ${venueGoals.count}`]}))],
        ...labels.map((label,i) => [label,teams.map(({goals,venueGoals}) =>
          ({lines:[rate(goals,subjects[i]),`同場別 ${rate(venueGoals,subjects[i])}`]}))]),
      ],null,'同場別採客隊客場、主隊主場紀錄。');
    };
    const compareLine = (entry,values,line,showEqual) => sample(entry,marketSampleLimit,row => {
      const [above,equal,below] = lineCounts(row[values],line);
      return {lines:[`高於 ${above} 場`,...(showEqual ? [`等於 ${equal} 場`] : []),`低於 ${below} 場`]};
    });
    const teamLines = [lines.awayTotal,lines.homeTotal];
    const teamTotal = (i,line) => compareLine(teams[i].regulation,'scored',line,true);
    const teamTotals = dataTable('主隊大小／客隊大小',names,[
      samples('regulation'),
      ...(teamLines.some(Number.isFinite) ? [['本場門檻',teamLines.map((line,i) => Number.isFinite(line) ?
        {lines:[`${line} 球`,...(teamTotal(i,line).lines ?? ['累積中'])]} : '')]] : []),
      ...[2.5,3.5].map(line => [['參考門檻',`${line} 球`],teamLines.map((actual,i) => actual === line ? '' : teamTotal(i,line))]),
    ],null,'各隊自己的進球數。客隊參考 2.5 球，主隊參考 3.5 球。');
    const firstResult = dataTable('第1節不讓分',names,[
      samples('firstPeriod'),
      ...Object.entries({wins:'勝',draws:'和',losses:'負'}).map(([key,label]) => [label,fill('firstPeriod',row => row.result[key] + ' 場')]),
    ]);
    const periodLine = lines.firstPeriodTotal;
    const firstTotal = (i,line) => compareLine(teams[i].firstPeriod,'goalTotals',line,Number.isInteger(line));
    const firstTotals = dataTable('第1節大小',names,[
      samples('firstPeriod'),
      ['雙方場均合計',fill('firstPeriod',row => row.combined.toFixed(2) + ' 球')],
      ...(Number.isFinite(periodLine) ? [[['本場門檻',`${periodLine} 球`],teams.map((_,i) => firstTotal(i,periodLine))]] : []),
      ...[0.5,1.5].filter(line => line !== periodLine)
        .map(line => [['參考門檻',`${line} 球`],teams.map((_,i) => firstTotal(i,line))]),
    ],null,'只計第1節兩隊合計進球。');
    const highest = dataTable('得分最高單節',names,[
      samples('highestPeriod'),
      ...[...periodsLabels,'同分'].map((label,i) => [label,fill('highestPeriod',row => row.results[i === 3 ? 'tied' : i+1] + ' 場')]),
    ],null,'比較兩隊每節合計進球。兩節以上並列最高計為同分。');
    const parity = dataTable('單雙',names,[
      samples('regulation'),
      ['單數',fill('regulation',row => comparisonRate(row.odd,row.count))],
      ['雙數',fill('regulation',row => comparisonRate(row.count-row.odd,row.count))],
    ],null,'計兩隊合計進球，0 球為雙數。');
    const exact = dataTable('正確比數',names,[
      samples('regulation'),
      ['常見比數',fill('regulation',row => ({lines:row.top.map(([score,count]) => `${score}（${count} 場）`)}))],
    ],null,'各隊進球與失球比數，最多列三組。');
    return `<div class="hockey-regulation-markets">
      <p class="hockey-note">開賽前已核對的本季例行賽，只計正規 60 分鐘。每隊各項至少 ${marketSampleLimit} 場。</p>
      ${stamp(updatedAt)}<div class="hockey-regulation-tables">
      ${orderTable('第1球','first')}${orderTable('最後進球球隊','last')}
      ${teamTotals}${highest}${firstResult}${firstTotals}${parity}${exact}</div></div>`;
  }

  function marketComparison(game,names) {
    const {form,taiwan,updatedAt,marketForm} = data(game);
    const newMarkets = regulationMarkets(marketForm,names);
    if (!form?.some(team => team?.final?.goalTotals)) return newMarkets;
    const sampleLimit = marketSampleLimit;
    const market = taiwan?.availability === 'recorded' ? null : taiwan?.markets;
    const byTeam = read => names.map((_,i) => read(form[i],i));
    const signed = value => `${value > 0 ? '+' : ''}${value} 球`;
    const readSamples = (values,render) => values?.length >= sampleLimit ? render(values) : '累積中';
    const line = market?.spread?.line;
    const spread = Number.isFinite(line) ? dataTable('正規 60 分鐘讓分',names,[
      ['本場讓分',names.map((_,i) => signed(i ? line : -line))],
      ['同場別樣本（場）',byTeam((team,i) => team?.regulation?.sides?.[i]?.goalMargins?.length ?? 0)],
      ['調整後領先／持平／落後（場）',byTeam((team,i) =>
        readSamples(team?.regulation?.sides?.[i]?.goalMargins,values => lineCounts(values,i ? -line : line).join('／')))],
    ],null,'客隊用客場紀錄，主隊用主場紀錄。') : '';
    const regulation = totalComparison(names,form,market?.total?.line,'regulation','正規 60 分鐘大小');
    const periods = dataTable('各節比分對照',names,periodsLabels.flatMap((title,i) => [
      [`${title}・雙方場均合計`,byTeam(team => sample(team?.periods?.[i],sampleLimit,row =>
        row.combined != null ? row.combined.toFixed(2) + ' 球' : '') || '累積中')],
      [`${title}・勝／和／負（場）`,byTeam(team => sample(team?.periods?.[i],sampleLimit,row =>
        row.result ? [row.result.wins,row.result.draws,row.result.losses].join('／') : '') || '累積中')],
    ]).slice(marketForm?.teams ? 2 : 0),null,'每節單獨比較。');
    return `<div class="hockey-market-data">${newMarkets ? '' : `<p class="hockey-note">本季開球前例行賽，每隊各項滿 ${sampleLimit} 場顯示。</p>`}
      ${stamp(updatedAt)}${spread}${regulation}${newMarkets}${periods}</div>`;
  }

  function rankingCells(game,leagueStandings,updatedAt) {
    // 積分榜只收錄 ESPN 與 NHL 一致的資料。來源缺漏時，建置可能沿用上一輪積分榜。
    if (!updatedAt || leagueStandings?.updatedAt !== updatedAt || !Array.isArray(leagueStandings.value)) return [];
    const cells = [game.away,game.home].map(team => {
      const row = leagueStandings.value.find(entry => entry?.team?.key === team.key);
      const conference = row?.conference === 'East' ? '東區' : row?.conference === 'West' ? '西區' : '';
      if (!conference || !Number.isInteger(row.rank) || row.rank < 1 ||
          !Number.isInteger(row.points) || row.points < 0) return '';
      return `${conference}第 ${row.rank}，${row.points} 分`;
    });
    return cells.some(Boolean) ? cells.map(cell => cell || '累積中') : [];
  }

  function panels(game,names,leagueStandings) {
    const {goalie,standings,rest,injury,stats,updatedAt,form,formScope,marketForm,international} = data(game);
    const extended = form?.some(team => team?.final?.goalTotals) ?
      totalComparison(names,form,international?.includingExtra?.markets?.total?.line,'final',
        '含延長及射門決勝大小<small>參考（運彩沒有對應盤口）</small>','參考門檻') : '';
    const onIce = dataTable('本場數據',names,[['含加時射正',stats?.shots ?? []],['含加時受罰分鐘',stats?.penaltyMinutes ?? []],
      ['含加時多打少得球／機會',stats?.powerPlay ?? []],
      ['含加時爭球成功率',stats?.faceoffs?.map(value => value+'%') ?? []]]);
    const goalkeeper = dataTable('先發門將',names,[
      ['球員',goalie?.map(row => row?.name) ?? []],
      ['先發狀態',goalie?.map(row => row ? row.confirmed ? '已確認' : '預計' : '') ?? []],
      ['本場含加時撲救率',goalie?.map(row => row?.shots > 0 ? (100*row.saves/row.shots).toFixed(1)+'%' : '') ?? []],
      ['本場含加時撲救／被射正',goalie?.map(row => row?.shots > 0 ? row.saves+'/'+row.shots : '') ?? []]
    ]);
    const lines = periods(game,names);
    const section = numbers(game.score) ? `<section class="hockey-section"><h2>${game.status === 'final' ? '終場比分' : '目前比分'}</h2>
      <p class="hockey-result">${result(game)}</p>${regulation(game)}${lines}${stamp(updatedAt)}</section>` : '';
    let formPanel;
    if (formScope === 'regularSeason') {
      const recent = recentGames(game,names,true);
      const venues = dataTable('主客場場均進球／失球',names,['客場','主場'].map((label,i) =>
        [[label,'60 分鐘'],names.map((_,team) => splitGoals(form?.[team],i) || '累積中')]));
      const margins = dataTable('60 分鐘球差明細',names,[
        ['平手',['0']],['相差剛好 2 球',['2']],['相差至少 3 球',['3','4 以上']]
      ].map(([label,buckets]) => [label,names.map((_,i) => marginRate(form?.[i],buckets) || '累積中')]));
      formPanel = gameComparison(game,names) + (game.status === 'scheduled' ? pregameGoalkeepers(game,names) : '') +
        `<details class="hockey-section hockey-comparison-details"><summary>詳細資料</summary>
          <div class="hockey-comparison hockey-detail-tables">${venues}${margins}${extended}</div>
          ${recent ? `<div class="hockey-details-recent">${recent}</div>` : ''}</details>`;
    } else {
      const recordTable = dataTable('截至更新的戰績與賽程',names,[
        ['含加時・聯盟排名',rankingCells(game,leagueStandings,updatedAt)],
        ...[['overall','含加時本季戰績'],['home','含加時主場戰績'],['away','含加時客場戰績'],['lastTen','含加時近10場戰績']]
          .map(([key,label]) => [label,standings?.map(row => record(row?.[key],key === 'lastTen' ? 10 : 5)) ?? []]),
        ['休息天數',rest?.map(row => row ? row.days+' 天' : '') ?? []],
        ['連兩天出賽',rest?.map(row => row ? row.backToBack ? '是' : '否' : '') ?? []],
        ['距上一場開賽',rest?.map(row => row ? row.hours+' 小時' : '') ?? []]
      ],updatedAt);
      formPanel = (game.status === 'scheduled' ? goalkeeper : '') + recordTable + recentGames(game,names) +
        seasonStats(names,form,Boolean(marketForm?.teams)) +
        (extended ? `<details class="hockey-section"><summary>詳細資料</summary>${extended}</details>` : '');
    }
    return {
      score:section + (game.status === 'scheduled' ? '' : goalkeeper) + onIce,
      form:formPanel,
      markets:marketDetail(game) + marketComparison(game,names),
      injuries:dataTable('傷兵名單',names,[['傷兵',injury?.map(rows => rows.join('、')) ?? []]],updatedAt)
    };
  }

  globalThis.Phase1Hockey = {tabs,stamp,record,periods,regulation,finishTag,marketDetail,panels,code,codeHtml};
})();
