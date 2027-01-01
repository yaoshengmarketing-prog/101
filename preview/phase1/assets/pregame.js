(() => {
  'use strict';
  const escape = value => String(value ?? '').replace(/[&<>"']/g,char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const sides = ['away','home'];
  let spreadNames = null;
  const venues = ['客場','主場'];
  const books = [['taiwan','運彩盤'],['international','國際盤']];
  const leagueNames = {'nba':'美國職籃','eng.1':'英超','esp.1':'西甲','ita.1':'義甲','ger.1':'德甲','fra.1':'法甲',
    'jpn.1':'日職','aus.1':'澳超','uefa.champions':'歐冠','uefa.europa':'歐霸'};
  const stages = {'league-phase':'聯賽階段','playoff':'附加賽','round-of-16':'十六強',
    quarterfinal:'八強',semifinal:'四強',final:'決賽'};
  const shortTitles = {
    'team-score':'隊伍大小','parity':'單雙','periods':'上半場・半全場','corners':'角球',
    'cards':'罰牌','nba-meetings':'兩隊交手','tab-periods':'上半場・單節','tab-players':'陣容與球員',
  };
  const nbaLogoKeys = {GSW:'gs',NOP:'no',NYK:'ny',SAS:'sa',UTA:'utah',WAS:'wsh'};
  const cleanName = value => typeof value === 'string' && !/尚未收錄|尚未對照|隊名待確認/.test(value) ? value.trim() : '';
  const teamName = value => cleanName(value).replace(/（[^（）]+）$/, '');
  const teamTitle = (name,i,count) =>
    '<span class="pa-team" data-pa-side="'+sides[i]+'"><span class="pa-team-name">'+escape(name)+'</span> '+
    '<span class="pa-side-badge">'+venues[i]+(count ? '・'+count+'場' : '')+'</span></span>';
  const accumulate = '<span class="pa-muted">累積中</span>';
  const missing = '—';
  const decimals = (value,nba = false) => Number.isFinite(value) ? value.toFixed(nba ? 1 : 2) : missing;
  const games = n => '（'+n+'場）';
  const nowrap = value => '<span class="pa-nowrap">'+value+'</span>';
  const result = (row,nba) => row.counts[0]+'勝'+(nba ? '' : row.counts[1]+'和')+row.counts[2]+'負';
  const hits = (row,index) => row?.n ? row.n < 5 ? accumulate : nowrap(row.counts[index]+'／'+row.n+' 場') : null;
  const rate = row => row?.y ? hits({n:row.y,counts:[row.x]},0) : null;
  const plainText = html => html.replace(/<[^>]*>/g,'');
  const timeFormat = new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Taipei',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function date(at) {
    const value = Date.parse(at);
    return Number.isFinite(value) ? new Date(value+8*3600000).toISOString().slice(5,10).replace('-','/') : '';
  }
  const stamp = at => date(at) ? '<time datetime="'+escape(at)+'">'+date(at)+' '+timeFormat.format(new Date(at))+'</time>' : '';

  let detailContentIndex = 0;
  function bottomDetail(body,key,attrs = '') {
    const contentId = 'pa-detail-content-'+ ++detailContentIndex;
    return '<details class="pa-detail" data-pa-detail="'+key+'" '+attrs+'><summary aria-expanded="false" aria-controls="'+contentId+'">'+
      '<span class="pa-detail-expand">看更多明細 <span aria-hidden="true">▼</span></span>'+
      '<span class="pa-detail-collapse">收合 <span aria-hidden="true">▲</span></span>'+
      '</summary><div class="pa-detail-content" id="'+contentId+'">'+body+'</div></details>';
  }

  function table(headers,rows,{type = '',sideCols = [],rowHeader = 0,following,caption} = {}) {
    if (!rows.length) return '';
    const sideAttr = i => sideCols[i] ? ' data-pa-side="'+sideCols[i]+'"' : '';
    const head = headers.map((label,i) => '<th scope="col"'+sideAttr(i)+'>'+label+'</th>').join('');
    const renderRow = row =>
      '<tr>'+row.map((cell,i) => {
        if (cell === false) return '';
        const isHeader = i === rowHeader;
        const tag = isHeader ? 'th' : 'td';
        return '<'+tag+(isHeader ? ' scope="row"' : '')+sideAttr(i)+
          ' data-pa-label="'+escape(plainText(headers[i]))+'"'+
          (cell?.span ? ' rowspan="'+cell.span+'"' : '')+(cell?.colspan ? ' colspan="'+cell.colspan+'"' : '')+
          '>'+(cell?.text ?? cell ?? missing)+'</'+tag+'>';
      }).join('')+'</tr>';
    const extra = following ? '<tbody><tr><th class="pa-compare-heading" scope="rowgroup" colspan="'+headers.length+'">'+
      following.heading+'</th></tr>'+following.rows.map(renderRow).join('')+'</tbody>' : '';
    return '<table class="pa-table '+type+'">'+(caption ? '<caption>'+caption+'</caption>' : '')+
      '<thead><tr>'+head+'</tr></thead><tbody>'+
      rows.map(renderRow).join('')+'</tbody>'+extra+'</table>';
  }

  function comparison(names,rows,{counts = [],collapseLabel,following,keepLabels = false} = {}) {
    let present = rows.filter(([,away,home]) => away != null || home != null);
    if (!present.length) return '';
    const pending = sides.map((_,i) => !keepLabels && present.some(row => row[i+1] === accumulate) &&
      present.every(row => row[i+1] == null || row[i+1] === accumulate));
    if (!keepLabels && present.length > 1 && pending.every(Boolean)) present = [[collapseLabel ?? present[0][0],accumulate,accumulate]];
    const headers = names.map((name,i) => teamTitle(name,i,counts[i]));
    const cell = (value,i,row) => pending[i] && present.length > 1 ?
      row === 0 ? {text:accumulate,span:present.length} : false : value;
    return table([headers[0],'項目',headers[1]],present.map(([label,away,home],i) =>
      [cell(away,0,i),label,cell(home,1,i)]),
      {type:'pa-compare',sideCols:['away',null,'home'],rowHeader:1,following});
  }

  function group(names,labels,samples,read,{min = 5,title = labels[0]} = {}) {
    if (!samples.some(row => row?.n)) return '';
    const counts = samples.map(row => row?.n >= min ? row.n : null);
    if (!counts.some(Boolean)) return comparison(names,[[title,
      ...samples.map(row => row ? accumulate : null)]]);
    return comparison(names,labels.map((label,i) => [label,...samples.map(row =>
      row?.n >= min ? read(row,i) : accumulate)]),{counts});
  }

  const distribution = (names,title,labels,samples,min = 5) =>
    group(names,labels,samples,(row,i) => nowrap(row.counts[i]+' 場'),{min,title});

  function scoreMarginTable(names,samples,nba) {
    if (!samples.some(Boolean)) return '';
    const title = nba ? '淨勝分分布（含延長）' : '淨勝球分布';
    const labels = nba ?
      ['贏15分以上','贏10–14分','贏6–9分','贏1–5分','輸1–5分','輸6–9分','輸10–14分','輸15分以上'] :
      ['贏3球以上','贏2球','贏1球','和','輸1球','輸2球','輸3球以上'];
    const body = samples.some(row => row?.n >= 5) ? distribution(names,title,labels,samples) :
      '<table class="pa-table"><tbody><tr><td colspan="3">兩隊 '+accumulate+'</td></tr></tbody></table>';
    return '<div class="pa-score-margin"><h3>'+title+'</h3>'+body+'</div>';
  }

  const means = (names,labels,samples,keys,unit,{nba = false,title} = {}) =>
    group(names,labels,samples,(row,i) => nowrap(decimals(row[keys[i]],nba)+' '+unit),{title});

  function sideFacts(names,render) {
    const rows = names.map((name,i) => {
      const row = render(name,i);
      return row && '<li data-pa-side="'+sides[i]+'">'+nowrap('<strong>'+escape(name)+'</strong> '+venues[i])+' '+row+'</li>';
    }).filter(Boolean);
    return rows.length ? '<ul class="pa-facts">'+rows.join('')+'</ul>' : '';
  }
  const price = value => Number.isFinite(value) && value > 1 ? '<b class="pa-price">'+value.toFixed(2)+'</b>' : missing;
  const quote = (row,market) => row && row.status !== 'suspended' &&
    (market === 'moneyline' ? Object.values(row.prices ?? {}).some(value => Number.isFinite(value) && value > 1) : Number.isFinite(row.line));
  const signed = line => line > 0 ? '+'+line : String(line);
  const handicap = (line,unit,names) => {
    if (line === 0) return '平手';
    const giver = line < 0 ? (names || spreadNames)?.[1] : (names || spreadNames)?.[0];
    if (!giver) return '主隊'+(line < 0 ? '讓 ' : '受讓 ')+Math.abs(line)+' '+unit;
    return giver+' -'+Math.abs(line);
  };

  function odds(data,market,nba,names) {
    const rows = books.flatMap(([key,label]) => {
      const row = data?.current?.[market]?.[key]?.at(-1);
      return quote(row,market) ? [{row,key,label}] : [];
    });
    const unit = nba ? '分' : '球';
    const prices = (row,keys) => keys.map(key => price(row.prices?.[key]));
    const format = {type:'pa-market-table'};
    if (market === 'moneyline') {
      return table(nba ? ['盤別','客勝','主勝'] : ['盤別','客勝','和局','主勝'],
        rows.map(({row,label}) => [label,...prices(row,nba ? ['away','home'] : ['away','draw','home'])]),
        {...format,sideCols:nba ? [null,'away','home'] : [null,'away',null,'home']});
    }
    if (market === 'total') {
      return table(['盤別','盤口'+(nba ? '分數' : '球數'),'大','小'],
        rows.map(({row,label}) => [label,nowrap(row.line+' '+unit),...prices(row,['over','under'])]),
        {type:'pa-market-table pa-book-line'});
    }
    if (nba) {
      return table(['盤別','讓分數','客隊','主隊'],
        rows.map(({row,label}) => [label,nowrap(handicap(row.line,unit,names)),...prices(row,['away','home'])]),
        {type:'pa-market-table pa-book-line',sideCols:[null,null,'away','home']});
    }
    return rows.map(({row,key,label}) => {
      const threeWay = key === 'taiwan' && (Number.isInteger(row.line) || Number.isFinite(row.prices?.draw));
      const keys = threeWay ? ['away','draw','home'] : ['away','home'];
      return '<h3 class="pa-market-name">'+label+' '+(threeWay ? '三項讓球' : key === 'taiwan' ? '讓球' : '亞洲讓球')+'</h3>'+
        table(['讓球數',...(threeWay ? ['客勝','和局','主勝'] : ['客隊','主隊'])],
          [[nowrap(handicap(row.line,unit,names)+(!threeWay && Math.abs(row.line*4)%2 === 1 ? '<small class="pa-quarter-line">（四分之一球）</small>' : '')),
            ...prices(row,keys)]],
          {type:'pa-market-table pa-handicap-line',sideCols:threeWay ? [null,'away',null,'home'] : [null,'away','home']});
    }).join('');
  }

  const movementMarkets = [['spread','讓分'],['total','大小分'],['moneyline','不讓分']];
  function movementQuotes(game,analysis,{history,snapshotMarkets,nba = false} = {}) {
    const fromMarket = (row,key,phase) => row ? {
      line:row[key],prices:key === 'moneyline' ? row.moneyline : row[key+'Price'],phase,
      status:row.suspended?.includes(key) ? 'suspended' : undefined,
      first:nba && phase === 'open' ? row.capturedAt : undefined,
      last:nba || phase === 'last' ? row.capturedAt : undefined,
    } : null;
    return Object.fromEntries(movementMarkets.map(([key]) => [key,Object.fromEntries(books.map(([book]) => {
      const market = game.odds?.[book];
      const historyBook = history?.[book];
      const international = book === 'international';
      const source = international ? market?.source ?? historyBook?.source : null;
      const channels = international ? [source,'pinnacle','espn-draftkings'].filter(Boolean) :
        ['taiwan-official','taiwan-scoreboard'];
      const snapshots = [...new Set(channels)].map(channel => ({
        channel,rows:snapshotMarkets?.[[book,channel,key].join('/')],
      })).filter(entry => entry.rows?.length);
      if (!international) snapshots.sort((a,b) =>
        Date.parse(b.rows.at(-1).lastObservedAt) - Date.parse(a.rows.at(-1).lastObservedAt));
      const series = snapshots[0];
      const sameSource = !source || !historyBook?.source || historyBook.source === (series?.channel ?? source);
      const open = fromMarket(market?.open ?? (international ? game.internationalOpen : null) ??
        (sameSource ? historyBook?.open : null),key,'open');
      const last = fromMarket(market,key,'last');
      const close = fromMarket(sameSource ? historyBook?.close : null,key,'last');
      const known = analysis?.current?.[key]?.[book] ?? [];
      const observed = series ? series.rows.map(row => ({...row,first:row.firstObservedAt,last:row.lastObservedAt})) :
        known.filter(row => row.first && row.phase !== 'last');
      const football = game.sport === 'football';
      const usable = row => movementValue(row,key,football,spreadNames);
      let opening = [open,known.find(row => row.phase === 'open')].find(usable);
      if (observed.length) {
        const first = observed[0];
        const openingValue = usable(opening);
        const matches = openingValue && openingValue === usable(first);
        if (nba && opening) {
          const firstAt = Date.parse(first.first);
          const openingAt = Date.parse(opening.first);
          // The odds archive keeps its opening quote when the current feed changes.
          const earlier = snapshots.flatMap(({rows}) => rows.filter(row => {
            const at = Date.parse(row.firstObservedAt);
            return at < firstAt && (!Number.isFinite(openingAt) || at === openingAt) &&
              usable(row) === openingValue && Object.entries(row.prices ?? {}).every(([side,price]) =>
                opening.prices?.[side] === price);
          })).sort((a,b) => Date.parse(a.firstObservedAt) - Date.parse(b.firstObservedAt))[0];
          if (earlier) opening = {...opening,first:earlier.firstObservedAt,
            last:Date.parse(earlier.lastObservedAt) < firstAt ? earlier.lastObservedAt : earlier.firstObservedAt};
        }
        return [book,matches ? [{...first,phase:'open',
          first:Date.parse(opening.first) < Date.parse(first.first) ? opening.first : first.first},...observed.slice(1)] :
          [...(opening ? [opening] : []),...observed]];
      }
      const current = (game.status === 'final' ? [close,last] : [last,close])
        .concat(known.filter(row => row.phase !== 'open').toReversed()).find(usable);
      return [book,[opening,current].filter(Boolean)];
    }))]));
  }

  function movementValue(row,market,football,names) {
    if (!row) return '';
    const unit = football ? '球' : '分';
    const fields = market === 'total' ? [['over','大'],['under','小']] :
      [['away',market === 'moneyline' ? '客勝' : '客隊'],
        ['draw','和局'],['home',market === 'moneyline' ? '主勝' : '主隊']];
    const line = Number.isFinite(row.line) && market !== 'moneyline' ?
      (market === 'spread' ? handicap(row.line,unit,names) : row.line+' '+unit) : '';
    const prices = fields.flatMap(([side,label]) => Number.isFinite(row.prices?.[side]) && row.prices[side] > 1 ?
      [nowrap(label+' '+price(row.prices[side]))] : []);
    return [line && nowrap(line),...prices,row.status === 'suspended' && '暫停'].filter(Boolean).join('・');
  }

  function marketMovement(current,football,nba = false) {
    const summary = [], details = [];
    for (const [book,label] of books.toReversed()) {
      const rows = movementMarkets.flatMap(([market,title]) => {
        const name = football ? ({spread:'讓球',total:'大小球'})[market] ?? title : title;
        const observations = (current?.[market]?.[book] ?? []).flatMap(row => {
          const value = movementValue(row,market,football,spreadNames);
          return value ? [{...row,value}] : [];
        });
        const first = observations.find(row => row.phase === 'open' || row.first && row.status !== 'suspended');
        const last = observations.at(-1);
        if (!first || !last || first === last && first.phase === 'open' && !first.first) return [];
        const observed = observations.filter(row => row.first);
        if (observed.length > 1 || observed.length && first.phase === 'open') {
          const changes = observations.map((row,i) => {
            const prior = observations[i-1];
            const lineChanged = nba && market !== 'moneyline' && Number.isFinite(prior?.line) &&
              Number.isFinite(row.line) && prior.line !== row.line;
            const priceChanged = nba && prior && (market === 'moneyline' || prior.line === row.line) &&
              Object.entries(row.prices ?? {}).some(([side,value]) =>
                Number.isFinite(value) && value > 1 && Number.isFinite(prior.prices?.[side]) &&
                prior.prices[side] > 1 && value !== prior.prices[side]);
            const change = i === 0 && row.phase === 'open' ? '開盤' :
              row.lineChanged || lineChanged ? '盤口變動' : row.sameLinePriceChanged || priceChanged ? '賠率變動' :
                row.statusChanged ? '狀態變動' : i === 0 ? '首次記錄' : '—';
            return [stamp(row.first) || '—',stamp(row.last) || '—',row.value,change];
          });
          details.push('<h3>'+label+' '+name+'</h3>'+
            table(['首次記錄時間','最後記錄時間','盤口與賠率','異動'],changes,{type:'pa-movement-table'}));
        }
        return [[name,first.value+(first.phase !== 'open' ? '<small>首次記錄</small>' : ''),
          last.value+(last.last ? '<small>'+stamp(last.last)+'</small>' : '')]];
      });
      if (rows.length) summary.push('<h3>'+label+(book === 'taiwan' ? '（本場參考）' : '')+'</h3>'+
        table(['玩法','開盤','現盤'],rows,{type:'pa-movement-table'}));
    }
    return summary.length ? {id:'market-movement',title:'盤口變動',summary:summary.join(''),detail:details.join('')} : null;
  }

  const covered = (venue,market) => venue?.games > 0 && venue[market]?.n*5 >= venue.games*4;
  const marketSamples = (data,market) => data.map(side =>
    covered(side.venueMarkets,market) ? side.venueMarkets[market] : null);
  const settledHits = row => row.counts[0]+row.counts[1]/2;

  function spreadRows(names,samples,nba) {
    return comparison(names,[[nba ? '讓分時' : '讓球時','favorite'],['受讓時','underdog']].map(([label,key]) =>
      [label,...samples.map(sample => {
        if (!sample) return null;
        const row = sample[key];
        if (row.n < 5) return accumulate;
        const push = row.counts[2];
        return nowrap('過 '+settledHits(row)+'／共 '+row.n+' 場')+
          (push ? '<small>'+nowrap('走盤 '+push+' 場')+'</small>' : '');
      })]),{counts:samples.map(row => row?.n >= 5 ? row.n : null),collapseLabel:nba ? '讓分' : '讓球'});
  }

  function quarterResults(names,samples,market) {
    const tally = row => row?.n >= 5 && (row.counts[1] || row.counts[3]) ?
      [row.counts[1] && nowrap('半過 '+row.counts[1]+' 場'),row.counts[3] && nowrap('半走 '+row.counts[3]+' 場')]
        .filter(Boolean).join('・') : '';
    return sideFacts(names,(_,i) => market === 'total' ? tally(samples[i]) : ['favorite','underdog'].map((key,j) => {
      const text = tally(samples[i]?.[key]);
      return text && nowrap((j ? '受讓時 ' : '讓球時 ')+text);
    }).filter(Boolean).join('・'));
  }

  function benchmark(league,row,nba) {
    if (!row?.n) return '';
    if (row.n < 5) return '<p>'+escape(league)+' 本季 '+accumulate+'</p>';
    const percent = count => Math.round(100*count/row.n)+'%';
    if (nba) return '<p>'+escape(league)+' 本季 '+
      nowrap('主場勝 '+percent(row.counts[0])+'（'+row.counts[0]+'／'+row.n+'場）')+'</p>';
    const outcomes = ['主隊贏','和局','客隊贏'].map((label,i) => {
      const count = row.counts[i];
      return '<span class="stat-cell"><strong class="stat-value">'+
        escape(label+' '+count+' 場（'+percent(count)+'）')+'</strong></span>';
    }).join('');
    return '<div class="pa-league-benchmark"><span class="stat-scope">'+
      escape(league+' 本季全部 '+row.n+' 場')+'</span><span class="stat-grid">'+outcomes+'</span></div>';
  }

  function cornerOdds(lines, names) {
    if (!lines) return '';
    const rows = [['全場',lines.full],['上半場',lines.half]];
    const market = (key,heading,labels,choices,sideCols) => {
      const priced = [], plain = [];
      for (const [label,row] of rows) {
        if (!Number.isFinite(row?.[key])) continue;
        const line = key === 'total' ? row.total+' 個' : handicap(row.spread,'個',names);
        const prices = choices.map(choice => price(row[key+'Price']?.[choice]));
        if (prices.some(value => value !== missing)) priced.push([label,nowrap(line),...prices]);
        else plain.push('<li>'+nowrap(key === 'total' ? label+'角球線 '+line : (label === '全場' ? '' : label+' ')+line)+'</li>');
      }
      return (plain.length ? '<ul class="pa-facts">'+plain.join('')+'</ul>' : '')+
        table(['國際盤',heading,...labels],priced,{type:'pa-market-table pa-book-line',sideCols});
    };
    return market('total','角球大小',['大','小'],['over','under'])+
      market('spread','角球讓分',['客隊','主隊'],['away','home'],[null,null,'away','home']);
  }

  function scores(pair,side) {
    return validScore(pair) && (side === 0 || side === 1) ? pair[side]+'：'+pair[1-side] : null;
  }

  function cardSection(names,data) {
    const samples = sides.map((_,i) => data?.sides?.[i]?.cards);
    const unit = value => Number.isFinite(value) ? value.toFixed(1)+' 張' : missing;
    const paired = (sample,format = unit) => sample?.n >= 5 ?
      nowrap(format(sample.values[0]))+'<small class="pa-nowrap">對手 '+format(sample.values[1])+'</small>' : accumulate;
    const total = sample => sample?.n >= 5 ? nowrap(unit(sample.value)) : accumulate;
    const recent = samples.map(row => row?.recent);
    const recentCell = (sample,format) => sample?.n >= 5 ? format(sample)+
      (sample.n < 10 ? '<small>近 '+sample.n+' 場</small>' : '') : accumulate;
    const recentRow = (label,field,format) => recent.map(row => recentCell(row?.[field],format)).toSpliced(1,0,label);
    const yellowLabel = nowrap('每場吃黃牌'), totalLabel = nowrap('每場兩隊')+'<wbr>'+nowrap('合計黃牌');
    const following = recent.some(row => row?.yellow) && samples.some(row => (row?.total?.n ?? 0) < 5) ? {
      heading:'所有賽事近10場',rows:[recentRow(yellowLabel,'yellow',paired),recentRow(totalLabel,'total',total)],
    } : undefined;
    const market = (kind,labels) => {
      const internationalPoints = data?.cards?.international?.unit === 'Bookings' && data.cards.international[kind];
      const rows = books.flatMap(([key,label]) => {
        const row = data?.cards?.[key]?.[kind];
        if (!row) return [];
        const points = key === 'international' && internationalPoints ? '點' : '';
        return [[label,kind === 'total' ? row.line+(points ? ' '+points : '') : handicap(row.line,points,names).trim(),
          ...labels.map(([,side]) => price(row.prices?.[side]))]];
      });
      if (!rows.length) return '';
      return '<h3 class="pa-market-name">罰牌'+(kind === 'total' ? '大小' : '讓分')+
        (internationalPoints && (kind === 'total' || !data.cards.international.total) ?
          '（國際盤黃牌 1 點、紅牌 2 點）' : '')+'</h3>'+
        table(['盤別','盤口',...labels.map(([label]) => label)],rows,{type:'pa-market-table'});
    };
    const totalsMarket = market('total',[['大','over'],['小','under']]);
    const spreadsMarket = market('spread',[['客','away'],['主','home']]);
    const ref = data?.cards?.referee;
    const name = typeof ref?.name === 'string' && /\p{Script=Han}/u.test(ref.name) &&
      !/\p{Script=Latin}/u.test(ref.name) ? escape(ref.name) : '';
    const seasons = '（本季＋上季）';
    const average = (scope,sample) => [nowrap(scope)+'<small class="pa-nowrap">'+seasons+'</small>',
      ...(sample?.n >= 5 ? [sample.n+' 場',unit(sample.yellow),unit(sample.red)].map(nowrap) : [{text:accumulate,colspan:3}])];
    const referee = name ? table(['範圍','執法場數','每場黃牌','每場紅牌'],[
      average('國際賽事',ref.international),average('國內聯賽',ref.domestic),
    ],{type:'pa-card-referee pa-card-referee-averages',caption:'本場主裁 <strong>'+name+'</strong>'}) :
      '<p>'+(ref ? '本場主裁資料整理中' : '裁判尚未公布')+'</p>';
    const refereeSides = ref?.sides;
    const refereeDetails = name && refereeSides?.n >= 5 ? table(['客隊每場吃牌','主隊每場吃牌'],[
      refereeSides.values.toReversed().map(value => nowrap(unit(value))),
    ],{type:'pa-card-referee pa-compare',sideCols:sides,rowHeader:-1,
      caption:nowrap(name)+' '+[refereeSides.domestic && '國內聯賽',refereeSides.international && '國際賽事']
        .filter(Boolean).map(nowrap).join('與')+nowrap(seasons)+'<small>執法 '+refereeSides.n+' 場</small>',
    }) : '';
    const overview = comparison(names,[
      [yellowLabel,...samples.map(row => paired(row?.yellow))],
      [nowrap('每場吃紅牌'),...samples.map(row => paired(row?.red))],
      [totalLabel,...samples.map(row => total(row?.total))],
    ],{following,keepLabels:true});
    const facts = comparison(names,[
      [nowrap('每場犯規'),...samples.map(row => samples.every(other => other?.fouls?.n) ?
        paired(row?.fouls,value => value.toFixed(1)+' 次') : null)],
    ],{keepLabels:true});
    const labels = ['0–2 張','3 張','4 張','5 張','6 張以上'];
    const distributionRows = labels.map((label,j) => [label,...samples.map(row => row?.distribution?.n >= 5 ?
      row.distribution.counts[j]+' 場' : accumulate)]);
    const breakdown = samples.some(row => row?.distribution?.n >= 5) ?
      '<h3>兩隊合計黃牌分布</h3>'+comparison(names,distributionRows,{keepLabels:true}) :
      comparison(names,[[nowrap('兩隊合計')+'<wbr>'+nowrap('黃牌分布'),accumulate,accumulate]]);
    const over = samples.map(row => row?.over?.n >= 5 ? row.over : null);
    const settled = over.some(Boolean) ? '<h3>國際盤罰牌大小過盤</h3>'+
      comparison(names,[
        ['開大',...over.map(row => row ? settledHits(row)+'／'+row.n+' 場' : missing)],
        ['走盤',...over.map(row => row ? row.counts[2]+' 場' : missing)],
        ...[[1,'半開大'],[3,'半走']].flatMap(([index,label]) => over.some(row => row?.counts[index]) ?
          [[label,...over.map(row => row ? row.counts[index]+' 場' : missing)]] : []),
      ],{keepLabels:true}) : '';
    return {summary:totalsMarket+overview+referee,details:spreadsMarket+facts+breakdown+refereeDetails+settled};
  }

  function settlement(line,delta,labels,football,format = signed) {
    if (!Number.isFinite(line)) return null;
    if (!Number.isFinite(delta)) return format(line);
    const quarter = football && Math.abs(line*4)%2 === 1;
    const outcome = quarter ? Math.sign(delta-0.25)+Math.sign(delta+0.25) : 2*Math.sign(delta);
    return nowrap(format(line))+'<small>'+labels[outcome+2]+'</small>';
  }

  const spreadResults = ['沒過盤','輸一半','走盤','贏一半','過盤'];
  const totalResults = ['小','小一半','走盤','大一半','大'];

  function records(names,data,nba,summary,extras) {
    return names.map((name,i) => {
      const history = data?.sides?.[i]?.games?.filter(row => teamName(row.opponent)) ?? [];
      const rows = summary ? history.slice(0,3) : history;
      if (!rows.length) return '';
      const opponent = ['對手',row => row.link ? '<a href="?game='+encodeURIComponent(row.id)+'">'+escape(teamName(row.opponent))+'</a>' : escape(teamName(row.opponent))];
      const place = [summary ? '主客' : '場地',row => row.neutral ? '中立' : venues[1-row.side]];
      const start = ['日期',row => date(row.start)];
      const full = [summary ? '比分' : nba ? '得分／失分' : '全場進球／失球',
        row => scores(row.score ?? row.scores?.[nba ? 'final' : 'full'],row.side)];
      const rest = ['距上一場',row => Number.isInteger(row.rest) ? row.rest+' 天' : null];
      const archive = (row,file) => {
        const match = file?.[row.league+'/'+row.id];
        if (!match || Date.parse(match.start) !== Date.parse(row.start)) return null;
        const team = data.teams?.[i];
        return team != null && String(match.teams?.[row.side]) === String(team) ? match : null;
      };
      // 歷史表逐場資料以主隊在前，過盤率快取的比分則以客隊在前。
      const teamField = row => row.side === 0 ? 'home' : 'away';
      const nbaQuote = row => {
        const quote = extras.nbaLines?.get(String(row.id));
        return quote?.[teamField(row)] === data.teams?.[i] &&
          (!quote?.start || Date.parse(quote.start) === Date.parse(row.start)) ? quote : null;
      };
      const scoreFor = row => row.score ?? row.scores?.[nba ? 'final' : 'full'] ??
        (nba ? nbaQuote(row)?.score?.toReversed() : null);
      const spread = [nba ? '國際盤讓分' : '國際盤讓球',row => {
        const line = nba ? nbaQuote(row)?.spread?.[teamField(row)] :
          Number.isFinite(row.spread) ? (row.side ? -row.spread : row.spread) : null;
        const score = scoreFor(row);
        const delta = validScore(score) ? score[row.side] - score[1-row.side] + line : NaN;
        return settlement(line,delta,spreadResults,!nba);
      }];
      const total = [nba ? '國際盤大小分' : '國際盤大小球',row => {
        const line = nba ? nbaQuote(row)?.total?.line : row.total;
        const score = scoreFor(row);
        const delta = validScore(score) ? score[0] + score[1] - line : NaN;
        return settlement(line,delta,totalResults,!nba,String);
      }];
      const columns = summary ? [start,opponent,place,full] : (nba ? [start,opponent,place,full,spread,total,rest] : [
        start,['賽事',row => escape(leagueNames[row.league] ?? row.league)],place,opponent,full,
        ['半場進球／失球',row => scores(row.half ?? row.scores?.half1,row.side)],
        ['角球／失角球',row => scores(row.corners ?? archive(row,extras.corners)?.full,row.side)],
        ['黃牌（本隊／對手）',row => scores(row.yellow ?? archive(row,extras.cards)?.yellow,row.side)],
        ['紅牌（本隊／對手）',row => scores(row.red ?? archive(row,extras.cards)?.red,row.side)],
        spread,total,rest,
      ]);
      return '<div class="pa-history" data-pa-side="'+sides[i]+'"><h3>'+teamTitle(name,i)+'</h3>'+
        table(columns.map(([label]) => label),rows.map(row => columns.map(([,read]) => read(row))),
          {type:summary ? 'pa-history-summary' : 'pa-history-table'})+'</div>';
    }).join('');
  }

  function teamNotes(data,names,nba,changes) {
    const teams = sides.map((_,i) => data?.sides?.[i] ?? {});
    const injuries = teams.map((side,i) => {
      const rows = [...(side.injuries?.rows ?? [])];
      const byPlayer = Map.groupBy(changes?.[i] ?? [],row => row.player);
      for (const name of byPlayer.keys()) {
        if (!rows.some(row => row.name === name)) rows.push({name});
      }
      if (!rows.length) return '';
      const players = rows.map(row => {
        const activity = (byPlayer.get(row.name) ?? []).map(change => '<small class="pa-injury-change">'+
          stamp(change.at)+' '+escape(change.from ?? '未列名')+' → '+escape(change.to ?? '移出傷兵名單')+'</small>');
        return '<li><div><span>'+escape(cleanName(row.name) || '姓名尚未提供')+'</span>'+activity.join('')+'</div>'+
          (row.status ? '<span class="pa-injury-status">'+escape(row.status)+'</span>' : '')+'</li>';
      });
      return '<div class="pa-injury-team" data-pa-side="'+sides[i]+'"><h3>'+teamTitle(names[i],i)+'</h3>'+
        '<ul>'+players.join('')+'</ul></div>';
    }).join('');
    const lineup = teams.map(side => {
      const row = side.lineup;
      if (!row?.players.length) return null;
      return '<small>'+escape(row.status)+
        (row.formation ? ' '+escape(row.formation) : '')+'</small>'+row.players.map(name => escape(cleanName(name))).filter(Boolean).join('、');
    });
    const rest = teams.map(side => Number.isInteger(side.rest) ? nowrap(side.rest+' 天') : null);
    const injuryList = injuries && '<div class="pa-injuries">'+injuries+'</div>';
    const roster = comparison(names,[nba ? ['休息天數',...rest] : ['先發陣容',...lineup]]);
    const starters = nba ? comparison(names,[['先發陣容',...lineup]]) : '';
    return {
      summary:injuryList+roster || starters,
      details:(injuryList || roster ? starters : '')+(nba ? playerCards(data,names) : ''),
    };
  }

  function playerCards(data,names) {
    const groups = data?.sides ?? [];
    return groups.map((side,i) => {
      const players = side.nba?.players?.filter(player => player.season && player.recent?.values) ?? [];
      if (!players.length) return '';
      const cells = players.map(player => {
        // Each player's table has a single copy of the name and the averages.
        const {recent,season,absent} = player;
        const metrics = ['場均分鐘','場均得分','場均助攻','場均籃板','場均三分命中／出手'];
        const rows = recent.n >= 5 ? metrics.map((label,j) => [label,nowrap(j < 4 ? decimals(recent.values[j],true) :
          recent.values.slice(4).map(value => decimals(value,true)).join('／'))]) : [];
        const contribution = absent && season.n ? (season.n < 5 ? '<p>缺陣球員本季 '+accumulate+'</p>' :
          globalThis.Phase1Format.statGrid([["場均上場", decimals(season.values[0],true)+' 分鐘'],
            ["場均得分", decimals(season.values[1],true)+' 分'], ["場次", games(season.n)]], "缺陣球員本季")) : '';
        return '<div class="pa-player"><h4>'+escape(cleanName(player.name) || '姓名尚未提供')+'</h4>'+
          (rows.length ? table(['近 '+recent.n+' 場','場均'],rows) : '<p>'+accumulate+'</p>')+contribution+'</div>';
      });
      return '<div class="pa-player-list" data-pa-side="'+sides[i]+'"><h3>'+teamTitle(names[i],i)+
        '</h3>'+cells.join('')+'</div>';
    }).join('');
  }

  const goalLabels = (prefix,last) => Array.from({length:last+1},(_,i) =>
    prefix+i+'球'+(i === last ? '以上' : ''));
  const scoreLabels = (prefix,first,last) => [prefix+(first-1)+'分以下',
    ...Array.from({length:(last-first)/10},(_,i) => prefix+(first+10*i)+'–'+(first+10*i+9)+'分'),
    prefix+last+'分以上'];

  function recentForm(side) {
    const row = side.recent;
    if (!(row?.n >= 5) || !row.counts) return null;
    if (Number.isFinite(row.total)) return row;
    // Earlier exports stored only the record. Their match list starts with the same recent games.
    const pairs = (side.games ?? []).slice(0,row.n).map(game => game.score?.length === 2 ?
      [game.score[game.side],game.score[1-game.side]] : null).filter(Boolean);
    if (pairs.length !== row.n) return row;
    const sum = pairs.reduce(([a,b],[scored,allowed]) => [a+scored,b+allowed],[0,0]);
    return {...row,for:sum[0]/row.n,against:sum[1]/row.n,total:(sum[0]+sum[1])/row.n};
  }

  function seasonMeetings(data,names) {
    const rows = data.meetings;
    if (!rows.length) return '<p>本季尚未交手</p>';
    const {wins,losses} = globalThis.Phase1Format.meetingRecord(rows,data.teams[0]);
    const name = key => escape(names[data.teams.indexOf(key)]);
    return '<div class="pa-history pa-meetings"><p>本季交手：'+escape(names[0])+' '+wins+' 勝 '+losses+' 負</p>'+
      table(['日期','客隊','比分','主隊'],rows.map(row =>
        [date(row.start),name(row.teams[0]),row.score.join('：'),name(row.teams[1])]),
      {type:'pa-meetings-table'})+'</div>';
  }

  function sections(data,names,league,nba,game,extras) {
    const n = data?.sides ?? [{},{}];
    const period = key => n.map(side => (side.venue ?? side.scopes?.venue)?.periods?.[key]);
    const full = period(nba ? 'final' : 'full');
    const half = period('half1');
    const leagueName = leagueNames[league.id];
    const play = [];
    const add = (id,title,summary,detail = '') => {
      if (summary || detail) play.push({id,title,summary:summary || detail,detail:summary ? detail : ''});
    };
    const europeanCup = ['uefa.champions','uefa.europa'].includes(league.id);
    const venueLabel = europeanCup ? '本季'+leagueName+'同場地' : undefined;
    const recent = europeanCup ?
      n.map((side,i) => (full[i]?.n ?? 0) < 5 ? recentForm(side) : null) : [];
    const venueCounts = full.map(row => row?.n >= 5 ? row.n : null);
    const venueValues = read => full.map((row,i) => venueCounts[i] ? read(row) : null);
    const compareRecent = (rows,samples,metrics) => {
      if (!recent.some(Boolean)) return '';
      const status = [venueLabel,...venueCounts.map(count => count ? '' : accumulate)];
      const counts = samples.filter(Boolean).map(row => row.n);
      if (!counts.length) return comparison(names,[status,...rows],{counts:venueCounts,collapseLabel:venueLabel});
      const shared = counts.every(n => n === counts[0]);
      const heading = '所有賽事'+(shared ? '近'+counts[0]+'場' : '近況');
      const values = metrics.map(([label,read],i) => {
        const cells = samples.map(row => row ? nowrap(read(row))+
          (!shared && i === 0 ? '<small>近'+row.n+'場</small>' : '') : null);
        return [cells[0],label,cells[1]];
      });
      return comparison(names,[status,...rows],
        {counts:venueCounts,collapseLabel:venueLabel,following:{heading,rows:values}});
    };
    const fullRecords = compareRecent([['戰績',...venueValues(row => row.result?.n >= 5 ? nowrap(result(row.result,false)) : null)]],
      recent,[['戰績',row => result(row,false)]]) || (full.some(row => row?.n) ? sideFacts(names,(_,i) => {
      const row = full[i]?.result;
      return row?.n >= 5 ? nowrap('戰績 '+result(row,nba)+'（'+row.n+'場'+(nba ? '，含延長' : '')+'）') : accumulate;
    }) : '');
    const leagueResult = data?.schema === 4 ? data.baseline?.result : data?.leagueAverages?.final?.result;
    add('moneyline',nba ? '不讓分（含延長）' : '不讓分・雙勝・平局退款',odds(data,'moneyline',nba,names)+fullRecords,
      benchmark(leagueName,leagueResult,nba));
    const spreads = marketSamples(n,'spread');
    const spreadSummary = odds(data,'spread',nba,names)+spreadRows(names,spreads,nba);
    const spreadDetail = (nba ? '' : quarterResults(names,spreads,'spread'))+
      scoreMarginTable(names,n.map(side => side.scoreMargin),nba);
    if (spreadSummary || spreadDetail) {
      play.push({id:'spread',title:nba ? '讓分（含延長）' : '讓球',summary:spreadSummary,detail:spreadDetail});
    }

    const totalSamples = marketSamples(n,'total');
    const totalLabel = nba ? '場均總得分' : '場均總進球';
    const venueTotal = venueValues(row => nowrap(decimals(row.total,nba)));
    const totalMarketRows = [
      ['開大',...totalSamples.map(row => row && (row.n >= 5 ? nowrap(settledHits(row)+'／'+row.n+' 場') : accumulate))],
      ['走盤',...totalSamples.map(row => row?.n >= 5 ? nowrap(row.counts[2]+' 場') : null)],
    ];
    const totalSummary = compareRecent([[totalLabel,...venueTotal],...totalMarketRows],
      recent.map(row => Number.isFinite(row?.total) ? row : null),[[totalLabel,row => decimals(row.total)]]) ||
      comparison(names,[[totalLabel,...full.map((row,i) => venueTotal[i] ??
        (row?.n || recent[i] ? accumulate : null))],...totalMarketRows],{counts:venueCounts,collapseLabel:totalLabel});
    const leagueTotal = data?.schema === 4 && data.baseline?.n ?
      '<p>'+escape(leagueName)+' 本季 '+(data.baseline.n < 5 ? accumulate :
        nowrap('場均總進球 '+decimals(data.baseline.total)))+'</p>' : '';
    const efficiency = n.map(side => side.nba?.efficiency);
    add('total',nba ? '大小（含延長）' : '大小・總進球區間・正確總進球',
      odds(data,'total',nba,names)+totalSummary,
      distribution(names,nba ? '總得分分布' : '總進球分布',nba ? scoreLabels('總得分',190,260) : goalLabels('總進球',7),
        full.map(row => row?.totals?.counts.length === (nba ? 9 : 8) ? row.totals : null))+
      (nba ? group(names,['每百回合得分','每百回合失分','每48分鐘回合數'],
        efficiency.map(row => row && {...row,n:row.count}),
        (row,i) => nowrap(decimals(row.values[[1,2,0][i]],true))) :
        leagueTotal+quarterResults(names,totalSamples,'total')));

    const scoreUnit = nba ? '分' : '球';
    const expected = n.map(side => side.expected?.values ? side.expected : null);
    const scoreDistributions = (key,prefix) => {
      const data = full.map(row => row?.[key]);
      const labels = nba ? scoreLabels(prefix,90,140) : goalLabels(prefix,4);
      return distribution(names,prefix+'分布',labels,data.map(row => row?.counts.length === labels.length ? row : null));
    };
    const meanLabels = nba ? ['場均得分','場均失分'] : ['場均進球','場均失球'];
    const meanKeys = ['for','against'];
    const teamScores = compareRecent(meanLabels.map((label,i) =>
      [label,...venueValues(row => nowrap(decimals(row[meanKeys[i]],nba)+' '+scoreUnit))]),
      recent.map(row => Number.isFinite(row?.for) && Number.isFinite(row.against) ? row : null),
      meanLabels.map((label,i) => [label,row => decimals(row[meanKeys[i]])])) ||
      means(names,meanLabels,full,meanKeys,scoreUnit,{nba,title:venueLabel});
    add('team-score',nba ? '隊伍大小（含延長）' : '隊伍大小・正確隊伍進球・零封',
      teamScores,
      scoreDistributions('teamScores',nba ? '本隊得分' : '進球')+
      scoreDistributions('againstScores',nba ? '對手得分' : '失球')+
      (nba ? '' : group(names,['場均預期進球','場均預期失球'],expected.map(row => row?.n >= 5 ? row : null),
        (row,i) => nowrap(decimals(row.values[i])))));

    const paritySummary = nba ? ['總得分雙數<small>（含延長）</small>',...full.map(row => hits(row?.parity,0))] :
      ['雙方都進球',...full.map(row => hits(row?.both,1))];
    const parity = comparison(names,[
      ...(!nba ? [['總進球雙數',...full.map(row => hits(row?.parity,0))]] : []),
      ...(!nba ? [['上半場總進球雙數',...half.map(row => hits(row?.parity,0))]] : []),
      [nba ? '本隊得分雙數（含延長）' : '本隊進球雙數',...full.map(row => hits(row?.teamParity,0))],
    ]);
    if (nba) {
      add('tab-periods','上半場不讓分・單節不讓分・最高得分節',
        means(names,['上半場場均得分','上半場場均失分'],half,['for','against'],'分',{nba}),
        [1,2,3,4].map(q => group(names,['第'+q+'節場均得分','第'+q+'節場均失分','第'+q+'節勝平負'],
          period('q'+q),(row,i) => nowrap(i === 2 ? row.result.counts[0]+'勝'+row.result.counts[1]+'平'+row.result.counts[2]+'負' :
            decimals(i ? row.against : row.for,true)+' 分'))).join('')+
        distribution(names,'最高得分節',['第1節最高','第2節最高','第3節最高','第4節最高','並列最高'],
          n.map(side => (side.venue ?? side.scopes?.venue)?.highest)));
      add('parity','全場單雙・隊伍單雙',comparison(names,[paritySummary]),parity);
      const opening = n.map(side => side.nba?.opening);
      const event = (title,key) => [title,...opening.map(row => rate(row?.[key]))];
      const openingDetail = comparison(names,[
        event('首個投籃進球','firstGoal'),
        event('首次投籃命中','teamShot'),event('最後得分（含延長）','last'),
        ...[10,15,20].map((value,i) => ['先達'+value+'分',...opening.map(row => rate(row?.races?.[i]))]),
      ])+means(names,['本隊單場最大領先 場均'],opening.map(row => row?.lead),['value'],'分',{nba});
      const openingRows = [event('跳球取得球權','tip'),event('先得分（含罰球）','first')];
      if (openingDetail || openingRows.some(([,away,home]) => away || home)) {
        add('tab-open','開場與關鍵事件',comparison(names,openingRows.map(([label,away,home]) =>
          [label,away ?? missing,home ?? missing]),{collapseLabel:'開場事件'}),openingDetail);
      }
    } else {
      add('parity','兩隊都進球・全場單雙・半場單雙・隊伍單雙',comparison(names,[paritySummary]),parity);
      const halfRecords = group(names,['上半場戰績','上半場場均進球／失球'],half,(row,i) =>
        nowrap(i === 0 ? result(row.result,false) : decimals(row.for)+' 球／'+decimals(row.against)+' 球'));
      const resultLabels = ['勝','和','負'];
      add('periods','上半場不讓分・上半場大小・半全場・進球較多半場',
        halfRecords,
        distribution(names,'上半場總進球分布',goalLabels('上半場總進球',2),half.map(row => row?.totals?.counts.length === 3 ? row.totals : null))+
        distribution(names,'半全場',resultLabels.flatMap(first => resultLabels.map(last => '半場'+first+'／全場'+last)),
          n.map(side => (side.venue ?? side.scopes?.venue)?.transition),8)+
        distribution(names,'進球較多半場',['上半場進球較多','兩半場進球相同','下半場進球較多'],n.map(side => side.venue?.moreGoals)));
      const first = n.map(side => side.venue?.firstGoal);
      add('first-goal','先進球',sideFacts(names,(_,i) => {
        const row = first[i];
        if (!row?.n) return '';
        if (row.n < 5) return accumulate;
        return globalThis.Phase1Format.statGrid(['先進球','先失球','全場無進球'].map((label,j) => [label,row.counts[j]+'／'+row.n+' 場']));
      }));
      const preview = [1,0].map(i => extras.cornerPreview?.sides?.[i]);
      const corners = n.map((side,i) => {
        const [count,earned,allowed] = preview[i]?.venue ?? [];
        const fallback = Number.isFinite(earned) && Number.isFinite(allowed) ? {n:count,for:earned,against:allowed} : null;
        return side.corners ?? fallback;
      });
      const cornerMeans = (samples,labels,scope) => {
        if (!samples.some(row => row?.n > 0)) return '';
        return '<h3>'+scope+'</h3>'+table(['隊伍',...labels],names.map((name,i) => [
          teamTitle(name,i,samples[i]?.n),
          ...['for','against'].map(key => Number.isFinite(samples[i]?.[key]) ? decimals(samples[i][key])+' 個' : null),
        ]),{type:'pa-corner-means'});
      };
      const halfCorners = preview.map(side => {
        const [count,earned,allowed] = side?.half ?? [];
        return {n:count,for:earned,against:allowed};
      });
      add('corners','角球大小・讓分・不讓分・單雙・隊伍角球大小',cornerOdds(data?.cornerLines, names)+
        cornerMeans(corners,['場均獲得角球','場均失角球'],'本季同主客場')+
        cornerMeans(halfCorners,['場均獲得角球','場均失角球'],'上半場・本季全部場地'),
        distribution(names,'總角球分布',['總角球6個以下',...[7,8,9,10,11,12].map(x => '總角球'+x+'個'),'總角球13個以上'],
          corners.map(row => row?.totals))+
        distribution(names,'角球差分布',['本隊多3個以上','本隊多2個','本隊多1個','角球數相同','本隊少1個','本隊少2個','本隊少3個以上'],
          corners.map(row => row?.margin && {...row.margin,counts:row.margin.counts.toReversed()}))+
        comparison(names,[['總角球雙數',...corners.map(row => hits(row?.parity,0))]])+
        means(names,['上半場場均總角球'],corners.map(row => row?.half),['total'],'個'));
      if (data?.cards) {
        const cards = cardSection(names,data);
        add('cards','罰牌',cards.summary,cards.details);
      }
    }
    if (nba && data?.schema === 4 && Array.isArray(data.meetings)) {
      add('nba-meetings','兩隊本季交手',seasonMeetings(data,names));
    }
    const roster = teamNotes(data,names,nba,extras.changes);
    const rest = nba && game.rest;
    const schedule = rest ? comparison(names,[['近期賽程',...(rest.teams ?? [null,null]).map((team,i) => team && [
      team.streak && '連'+(i ? '主' : '客')+'第 '+team.streak+' 場',
      team.threeInFour && '四天三戰',team.fourInFive && '五天四戰',
    ].filter(Boolean).join('・') || null)]])+
      (rest.difference ? '<p>兩隊休息差 '+Math.abs(rest.difference)+' 天（'+(rest.difference > 0 ? '主' : '客')+'隊多休）</p>' : '') : '';
    add(nba ? 'tab-players' : 'tab-lineup',
      nba ? '陣容與球員・球員得分／助攻／三分／籃板' : '陣容與傷停',roster.summary,roster.details+schedule);
    add('tab-recent','比賽紀錄',records(names,data,nba,true,extras),records(names,data,nba,false,extras));
    return play;
  }

  const validScore = pair => Array.isArray(pair) && pair.length === 2 &&
    pair.every(value => Number.isInteger(value) && value >= 0);
  const scoreText = pair => pair.join('：');

  function matchResult(game,nba,names) {
    if (!['final','live'].includes(game.status)) return {};
    const periods = nba ? null : game.periodScores;
    const regulation = !nba && game.status === 'final' && (game.extended || validScore(periods?.extraTime) || validScore(periods?.shootout)) ?
      (validScore(game.regulationScore) ? game.regulationScore :
        validScore(periods?.firstHalf) && validScore(periods?.secondHalf) ?
          periods.firstHalf.map((score,i) => score + periods.secondHalf[i]) : null) : null;
    const score = regulation ?? game.score;
    const decided = [periods?.shootout,game.score,score].find(validScore);
    const extraScore = regulation && validScore(periods?.extraTime) ?
      regulation.map((value,i) => value + periods.extraTime[i]) : game.score;
    const winner = game.status === 'final' && decided && decided[0] !== decided[1] ?
      Number(decided[1] > decided[0]) : null;
    const extra = [
      regulation && validScore(extraScore) && '加時 '+scoreText(extraScore),
      validScore(periods?.shootout) && '點球 '+scoreText(periods.shootout),
    ].filter(Boolean);
    const halves = [['上半場',periods?.firstHalf],['下半場',periods?.secondHalf]]
      .filter(([,pair]) => validScore(pair))
      .map(([label,pair]) => '<span>'+label+' '+scoreText(pair)+'</span>');
    return {
      score:validScore(score) ? score : null,
      labels:[winner != null ? escape(names[winner])+'獲勝' : game.status === 'final' && decided && !nba ? '和局' : '',
        ...extra.map(label => '<small class="score-extra">'+label+'</small>'),...halves].filter(Boolean),
    };
  }

  function recordLabel(game,i,nba) {
    const pregame = game.pregame;
    const record = game.currentRecords?.[i] ?? pregame?.sides?.[i]?.record ?? pregame?.football?.sides?.[i]?.record;
    if (nba && validScore(record?.value)) return record.value[0]+'勝'+record.value[1]+'敗';
    const {wins,draws,losses} = record ?? {};
    return !nba && [wins,draws,losses].every(Number.isInteger) ?
      venues[i]+' '+wins+'勝'+draws+'和'+losses+'負' : '';
  }

  function footballSections(game,names,model) {
    const football = game.pregame?.football;
    const perTeam = read => names.map((_,i) => read(football?.sides?.[i],i));
    const compare = rows => comparison(names,rows,{keepLabels:true});
    const xg = key => table(['球隊','場數','場均預期進球','場均預期失球'],
      names.map((name,i) => {
        const row = football?.xg?.[i]?.[key];
        return row?.played >= 5 && [row.xg,row.xga].every(Number.isFinite) ?
          [teamTitle(name,i),row.played,decimals(row.xg),decimals(row.xga)] : [teamTitle(name,i),accumulate,missing,missing];
      }));
    const meetings = Array.isArray(football?.meetings) ? football.meetings.slice(0,5) : [];
    const meetingTable = rows => table(['日期','客隊','比分','主隊'],rows.map(row =>
      [date(row.date),escape(teamName(row.away?.name)) || missing,
        validScore([row.awayGoals,row.homeGoals]) ? scoreText([row.awayGoals,row.homeGoals]) : missing,
        escape(teamName(row.home?.name)) || missing]));
    const cover = compare([['亞盤過盤率',...perTeam(side => {
      const row = side?.international?.spread;
      return Number.isFinite(row?.percent) ? row.percent+'%（'+escape(row.wins)+'／'+escape(row.samples)+'）' : accumulate;
    })]]);
    const habits = metrics => compare(metrics.map(([key,label]) => [label,...perTeam(side => {
      const value = side?.habits?.[key];
      return Number.isFinite(value) ? value+'%' : accumulate;
    })]));
    const result = [];
    if (['live','final'].includes(game.status)) {
      const values = game.stats?.value;
      const stats = compare([['shots','射門'],['onTarget','射正'],['possession','控球']].map(([key,label]) =>
        [label,...names.map((_,i) => {
          const value = values?.[i]?.[key] ?? model?.stats?.[i]?.[key];
          return Number.isFinite(value) ? value+(key === 'possession' ? '%' : '') : accumulate;
        })]));
      const eventNames = {goal:'進球',penalty:'點球進球',own:'烏龍球',yellow:'黃牌',red:'紅牌'};
      const events = game.events?.value ?? game.events ?? game.stats?.events ?? model?.events;
      const rows = Array.isArray(events) ? events.filter(event =>
        Object.hasOwn(eventNames,event.label) && [0,1].includes(event.side)) : [];
      const timeline = rows.map(event => '<li>'+escape(event.minute)+' '+escape(names[event.side])+' '+
        escape(/[A-Za-z]/.test(event.player ?? '') ? '' : event.player)+' '+eventNames[event.label]+'</li>').join('');
      result.push({id:'football-result',title:'本場射門與控球',summary:stats,
        detail:'<h3>進球與牌</h3>'+(timeline ? '<ol>'+timeline+'</ol>' : '<p>'+accumulate+'</p>')});
    }
    if (!football) return result;
    return [...result,
      {id:'football-meetings',title:'對賽往績',summary:meetings.length ? meetingTable(meetings.slice(0,1)) : '<p>'+accumulate+'</p>',
        detail:meetingTable(meetings.slice(1))},
      {id:'football-xg',title:'預期進球與預期失球（xG）',summary:'<h3>本季</h3>'+xg('season'),
        detail:'<h3>同場地</h3>'+xg('venue')+'<h3>近期</h3>'+xg('recent')},
      {id:'football-cover',title:'國際盤亞盤過盤率',summary:cover,
        detail:'<p>走盤不計，贏半以半場計入過盤場數。括號內為過盤場數／有結果的場數。</p>'},
      {id:'football-habits',title:'進球習慣',summary:habits([['firstHalf','上半場有進球'],['bothScore','兩隊都進球']]),
        detail:habits([['noGoal','未進球'],['cleanSheet','零失球'],['draw','和局']])},
    ];
  }

  function matchupTeam(team,name,i,nba,score,record) {
    const id = team?.key?.toUpperCase();
    const logo = nba ? id && /^[A-Z]{2,4}$/.test(id) && (nbaLogoKeys[id] ?? id.toLowerCase()) : /^[0-9]+$/.test(team?.id) && team.id;
    const source = logo ? 'https://a.espncdn.com/i/teamlogos/'+(nba ? 'nba' : 'soccer')+'/500/'+logo+'.png' : '';
    const nameWidth = [...name].reduce((width,char) => width+(/[\u0000-\u007F]/.test(char) ? 0.7 : 1),0);
    return '<span class="pa-matchup-team" data-pa-side="'+sides[i]+'" style="--pa-name-width:'+nameWidth+'"><span class="pa-crest">'+
      '<span aria-hidden="true">'+escape([...name][0] ?? '')+'</span>'+
      (source ? '<img src="'+source+'" width="64" height="64" loading="lazy" alt=""'+
        ' onload="this.dataset.loaded=\'true\'" onerror="this.hidden=true">' : '')+'</span>'+teamTitle(name,i)+
      (score != null ? '<strong class="pa-match-score" data-score-side="'+sides[i]+'">'+score+'</strong>' : '')+
      (record ? '<small class="pa-match-record">'+record+'</small>' : '')+'</span>';
  }

  function render(game,league,data,options = {}) {
    const nba = league.id === 'nba';
    if (data?.schema === 1) data = {...data,names:data.names.toReversed(),sides:data.sides.toReversed(),teams:data.teams?.toReversed()};
    const names = sides.map((side,i) => teamName(options.names?.[i]) || teamName(data?.names?.[i]) || teamName(game[side]?.name));
    spreadNames = names;
    const play = names.every(Boolean) ? sections(data,names,league,nba,game,options) : [];
    if (!options.compact && names.every(Boolean)) {
      if (nba) play.push(...(options.nbaSections?.(names.map(escape),play.map(({id}) => id)) ?? []));
      else play.push(...footballSections(game,names,options.model));
    }
    const model = options.model;
    const result = matchResult(model ? {...game,periodScores:game.periodScores ?? model.periodScores,
      extended:game.extended ?? model.extended,regulationScore:game.regulationScore ?? model.regulationScore} : game,nba,names);
    const menu = play.length ? '<div class="pa-nav-wrap"><nav class="pa-nav" aria-label="玩法目錄" tabindex="0">'+play.map(({id,title}) =>
      '<a href="#'+id+'">'+(shortTitles[id] ?? title)+'</a>').join('')+
      '<a class="pa-standings-link" href="?view=standings&amp;league='+encodeURIComponent(league.id)+'">積分榜 <span aria-hidden="true">›</span></a>'+
      '</nav><button class="pa-nav-next" type="button" aria-label="顯示更多玩法捷徑" hidden>更多 <span aria-hidden="true">›</span></button></div>' : '';
    const kickoffPassed = game.timeValid !== false && Date.parse(game.start) <= Date.now();
    const status = {final:'完賽',live:'進行中',scheduled:kickoffPassed ? '' : '未開賽',
      cancelled:'已取消',postponed:'延期',abandoned:'中止'}[game.status];
    const code = data?.code ?? game.odds?.taiwan?.code;
    const fixture = /^\d+$/.test(code ?? '') ? '<strong class="pa-fixture-code">運彩編號 '+escape(code)+'</strong>' : '';
    const meta = [leagueNames[league.id],stages[game.stage],
      status && '<span class="pa-match-status">'+status+'</span>',fixture].filter(Boolean).join('・');
    const clock = game.timeValid !== false ? stamp(game.start) : '';
    const venue = [escape(data?.venue ?? options.venue),game.neutralSite ? '<span class="pa-neutral">中立場</span>' : '']
      .filter(Boolean).join('・');
    const ranks = !nba && data?.sides?.some(side => side.standings) ? '<div class="pa-teams">'+data.sides.map((side,i) => {
      const row = side.standings;
      return '<div class="pa-team-fact" data-pa-side="'+sides[i]+'">'+(row?.rank ?
        nowrap('第'+row.rank+'名／'+row.teams+'隊')+nowrap('積分 '+row.points+'・已賽 '+row.n+' 場') : '')+'</div>';
    }).join('')+'</div>' : '';
    const title = options.compact ? 'h2' : 'h1';
    const showRecords = ['final','live'].includes(game.status);
    return '<div class="pa-layout" data-pa-sport="'+(nba ? 'nba' : 'football')+'">'+
      '<header class="pa-header" data-pregame-section="header"><p class="pa-match-meta">'+meta+'</p>'+
      '<'+title+' class="pa-matchup" aria-label="'+escape(names.join(' 對 '))+'">'+matchupTeam(game.away,names[0],0,nba,result.score?.[0],showRecords && recordLabel(game,0,nba))+
      '<span class="pa-kickoff">'+(clock ? '<span>台北時間</span>'+clock : '時間待確認')+
      (venue ? '<span class="pa-kickoff-meta">'+venue+'</span>' : '')+'</span>'+matchupTeam(game.home,names[1],1,nba,result.score?.[1],showRecords && recordLabel(game,1,nba))+'</'+title+'>'+
      (result.labels?.length ? '<p class="pa-match-result">'+result.labels.map(label => '<span>'+label+'</span>').join('')+'</p>' : '')+
      ranks+'</header>'+menu+play.map(({id,title,summary,detail,detailClass}) =>
      '<section class="pa-section" id="'+id+'" data-pregame-section="'+id+'"><h2>'+
      title.split('・').map((part,i,all) => nowrap(i === all.length-1 ? part : part+'・')).join('<wbr>')+'</h2>'+
      summary+(detail ? bottomDetail(detailClass ? `<div class="${detailClass}">${detail}</div>` : detail,id+'-more') : '')+'</section>').join('')+'</div>';
  }
  let shortcutObserver;
  function watchShortcuts(menu) {
    shortcutObserver?.disconnect();
    if (!menu) return;
    const links = [...menu.querySelectorAll('a')];
    const next = menu.parentElement.querySelector('.pa-nav-next');
    const bounds = () => menu.getBoundingClientRect();
    const hasMore = () => menu.scrollLeft + menu.clientWidth < menu.scrollWidth - 1;
    const update = () => {
      next.hidden = menu.scrollWidth <= menu.clientWidth;
      const more = hasMore();
      next.textContent = more ? '更多 ›' : '‹ 開頭';
      next.setAttribute('aria-label',more ? '顯示更多玩法捷徑' : '返回玩法捷徑開頭');
      const {left,right} = bounds();
      for (const link of links) {
        const box = link.getBoundingClientRect();
        link.toggleAttribute('data-pa-partial',box.left < left - 1 || box.right > right + 1);
      }
    };
    next.addEventListener('click',() => {
      const {left,right} = bounds();
      const clipped = links.find(link => link.getBoundingClientRect().right > right + 1);
      menu.scrollLeft = hasMore() && clipped ? menu.scrollLeft+clipped.getBoundingClientRect().left-left : 0;
      update();
    });
    menu.addEventListener('scroll',update,{passive:true});
    menu.addEventListener('focusin',({target}) => {
      if (!target.matches('a:focus-visible')) return;
      const {left,right} = bounds();
      const box = target.getBoundingClientRect();
      if (box.left < left) menu.scrollLeft += box.left-left;
      else if (box.right > right) menu.scrollLeft += box.right-right;
      update();
    });
    shortcutObserver = new ResizeObserver(update);
    shortcutObserver.observe(menu);
    update();
  }

  globalThis.Phase1Pregame = {render,watchShortcuts,movementQuotes,marketMovement,bottomDetail};
})();
