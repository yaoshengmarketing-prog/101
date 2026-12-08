(() => {
  'use strict';

  const empty = '尚未收錄';
  const escape = value => String(value ?? '').replace(/[&<>"']/g,char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const ball = ['勝','和','負'];
  const segmentResults = ['領先','平手','落後'];
  const books = [['taiwan','運彩盤'],['international','國際盤']];
  const markets = ['moneyline','spread','total'];
  const marketTitle = (market,nba) => ({moneyline:'不讓分',spread:nba ? '讓分' : '讓球',total:'大小'}[market]);
  const timeNames = {full:'全場',reg:'只算四節',final:'含延長',half1:'上半場',half2:'下半場',
    q1:'首節',q2:'第二節',q3:'第三節',q4:'第四節'};
  const leagueNames = {'nba':'美國職籃','eng.1':'英超','esp.1':'西甲','ita.1':'義甲','ger.1':'德甲','fra.1':'法甲',
    'jpn.1':'日職Ｊ１','aus.1':'澳超','uefa.champions':'歐冠','uefa.europa':'歐霸'};
  const stages = {'league-phase':'聯賽階段','regular-season':'例行賽','playoff':'附加賽',
    'round-of-16':'十六強','quarterfinal':'八強','semifinal':'四強','final':'決賽'};
  const statuses = {scheduled:'未開賽',live:'進行中',final:'已完賽',cancelled:'已取消',postponed:'延期'};
  const nbaPeriods = ['half1','q1','half2','q2','q3','q4'];
  const nbaAll = ['reg','final'];
  const correct = ['0：0','1：0','0：1','1：1','2：0','0：2','2：1','1：2','2：2','3：0','0：3','3：1','1：3','其餘比分'];
  const sidesInOrder = ['away','home'];
  const sideLabels = {away:'客',home:'主'};
  const venueLabel = ['客場','主場'];
  const coverCaption = '讓分後兩隊理論上各半，過盤率偏高表示盤常開得較淺，偏低表示盤常開得較深。';
  const nbaLogoKeys = {
    ATL:'atl',BOS:'bos',BKN:'bkn',CHA:'cha',CHI:'chi',CLE:'cle',DAL:'dal',DEN:'den',DET:'det',
    GS:'gs',HOU:'hou',IND:'ind',LAC:'lac',LAL:'lal',MEM:'mem',MIA:'mia',MIL:'mil',MIN:'min',
    NO:'no',NY:'ny',OKC:'okc',ORL:'orl',PHI:'phi',PHX:'phx',POR:'por',SAC:'sac',SA:'sa',
    TOR:'tor',UTAH:'utah',WSH:'wsh',GSW:'gs',NOP:'no',NYK:'ny',SAS:'sa',UTA:'utah',WAS:'wsh',
  };
  const pair = (scores,side = 0) => scores?.length === 2 ? (side ? scores.toReversed() : scores).join('：') : '—';
  function date(at,withClock = true) {
    const ms = Date.parse(at);
    if (!Number.isFinite(ms)) return '';
    const taipei = new Date(ms+8*3600000).toISOString();
    return taipei.slice(5,10).replace('-','/')+(withClock ? ' '+taipei.slice(11,16) : '');
  }
  const stamp = value => date(value) ? '<time datetime="'+escape(value)+'">'+date(value)+' 更新</time>' : '';
  const name = (value,player = false) => {
    const clean = String(value ?? '').trim();
    if (player) return clean && !/^(?:球員編號\s+\d+|姓名(?:未對照|尚未收錄))$/.test(clean) ?
      escape(clean) : '姓名尚未提供';
    return !/[A-Za-z]/.test(clean) && /\p{Script=Han}/u.test(clean) ? escape(clean) : '名稱尚未收錄';
  };
  const teamName = value => name(value?.replace(/^AC(?=米蘭)/,'ＡＣ'));
  const teamLabel = (label,side,badge = sideLabels[side]) => '<span class="pa-team" data-pa-side="'+side+'">'+label+
    '<span class="pa-side-badge">'+badge+'</span></span>';
  function matchupTeam(team,label,side,nba) {
    const id = nba ? nbaLogoKeys[String(team?.key ?? '').toUpperCase()] ??
      nbaLogoKeys[String(team?.abbreviation ?? '').toUpperCase()] : team?.id;
    const source = nba && id ? 'https://a.espncdn.com/i/teamlogos/nba/500/'+id+'.png' :
      !nba && /^\d+$/.test(id ?? '') ? 'https://a.espncdn.com/combiner/i?img=/i/teamlogos/soccer/500/'+id+'.png&amp;w=80&amp;h=80' : '';
    const crest = source ? '<span class="pa-crest"'+(nba && id === 'no' ? ' data-pa-wide-crest' : '')+'><span aria-hidden="true">'+([...label].find(char => /\p{Script=Han}/u.test(char)) ?? sideLabels[side])+
      '</span><img src="'+source+'" width="52" height="52" loading="lazy" alt="'+label+
      '" onload="this.dataset.loaded=\'true\'" onerror="this.hidden=true"></span>' : '';
    return '<span class="pa-matchup-team" data-pa-side="'+side+'">'+crest+teamLabel(label,side)+'</span>';
  }
  const counter = n => '<span class="pa-count">'+(n ?? 0)+' 場</span>';
  const accumulating = n => '<span class="pa-muted">累積中'+(Number.isFinite(n) ? '（'+n+' 場）' : '')+'</span>';
  const decimalText = text => String(text).replace(/^([+-]?\d+)(\.\d+)?(.*)$/,
    '$1<span class="pa-fraction">$2<span class="pa-unit">$3</span></span>');
  const percent = (hits,n) => Math.round(100*hits/n)+'%（'+hits+'／'+n+' 場）';
  function count(data,index,minimum = 5) {
    if (!data) return empty;
    if (data.n < minimum) return accumulating(data.n);
    const hits = data.counts[index];
    return Number.isFinite(hits) ? '<b>'+percent(hits,data.n)+'</b>' : empty;
  }
  const value = (number,n,minimum = 5) => n == null ? empty : n < minimum ? accumulating(n) :
    number == null ? empty : '<b>'+decimalText(escape(number))+'</b><span class="pa-count">（'+n+' 場）</span>';
  const note = text => '<p class="pa-note">'+text+'</p>';
  const caption = text => text ? '<span class="pa-caption">'+escape(text)+'</span>' : '';
  const heading = (title,description,body) => '<div class="pa-box"><h3>'+title+'</h3>'+caption(description)+body+'</div>';
  const section = (id,title,description,body,className = '') => '<section class="pa-section'+className+'" id="'+
    escape(id)+'" data-pregame-section="'+escape(id)+'"><h2>'+title+'</h2>'+caption(description)+body+'</section>';
  let detailContentIndex = 0;
  function bottomDetail(title,description,body,attributes,className = '') {
    const contentId = 'pa-detail-content-'+ ++detailContentIndex;
    const expanded = /(?:^|\s)open$/.test(attributes);
    const panel = '<details class="pa-detail'+(className ? ' '+className : '')+'" '+attributes+
      '><summary aria-expanded="'+expanded+'" aria-controls="'+contentId+'">'+
      '<span class="pa-detail-expand">看更多明細 <span aria-hidden="true">▼</span></span>'+
      '<span class="pa-detail-collapse">收合 <span aria-hidden="true">▲</span></span>'+
      '</summary><div class="pa-detail-content" id="'+contentId+'">'+body+'</div></details>';
    return title ? '<div class="pa-detail-group"><h3>'+title+'</h3>'+description+panel+'</div>' : panel;
  }
  const detail = (title,description,body,key = title) =>
    bottomDetail(title,caption(description),body,'data-pa-detail="'+escape(key)+'"');
  const grid = (...items) => '<div class="pa-grid">'+items.join('')+'</div>';
  function table(headers,rows,type = '',sides = []) {
    if (!rows.length) return note(empty);
    const rowHeader = type === 'pa-compare' ? 1 : 0;
    const sideAttr = i => sides[i] ? ' data-pa-side="'+sides[i]+'"' : '';
    const wide = headers.length >= 5;
    return '<div class="pa-table-scroll"'+(wide ? ' tabindex="0" role="region" aria-label="可橫向捲動的表格"' : '')+
      '><table class="pa-table '+type+(wide ? ' pa-table-wide' : '')+'"><thead><tr>'+headers.map((label,i) =>
      '<th scope="col"'+sideAttr(i)+'>'+label+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row => '<tr>'+row.map((cell,i) =>
      '<'+(i === rowHeader ? 'th scope="row"' : 'td')+sideAttr(i)+' data-pa-label="'+escape(headers[i].replace(/<[^>]+>/g,''))+'">'+
      (cell ?? '—')+(i === rowHeader ? '</th>' : '</td>')).join('')+'</tr>').join('')+'</tbody></table></div>';
  }
  const comparison = (names,rows) => table([teamLabel(names[0],'away'),'項目',teamLabel(names[1],'home')],
    rows.map(([label,away,home]) => [away,label,home]),'pa-compare',['away',null,'home']);
  const distributions = (names,labels,datasets,minimum = 5) =>
    comparison(names,labels.map((label,i) => [label,...datasets.map(data => count(data,i,minimum))]));
  const historyUrl = row => '?game='+encodeURIComponent(row.id);
  function records(rows,nba,{keys = nba ? ['final','half1'] : ['full','half1'],meeting = false,link = true} = {}) {
    const dateCell = row => link && row.link ? '<a href="'+historyUrl(row)+'">'+date(row.start,false)+'</a>' : date(row.start,false);
    const headers = ['日期','賽事',meeting ? '隊伍場地' : '場地',...(meeting ? [] : ['對手']),
      ...keys.map(key => timeNames[key]),...(meeting ? [] : ['休息'])];
    return table(headers,rows.map(row => [dateCell(row),leagueNames[row.league] ?? empty,
      row.neutral ? '中立場' : row.side ? '客場' : '主場',...(meeting ? [] : [teamName(row.opponent)]),
      ...keys.map(key => pair(row.scores[key],meeting ? 0 : row.side)),
      ...(meeting ? [] : [Number.isInteger(row.rest) ? row.rest+' 天' : '—'])]),'pa-records');
  }

  function twoTeams(names,render,venue = false) {
    return grid(...names.map((label,i) => heading(teamLabel(label,sidesInOrder[i],venue ? venueLabel[i] : undefined),'',render(i))));
  }

  const scoreWords = nba => nba ? ['得','失'] : ['進','失'];
  function pairedScore(row,nba,{labels = scoreWords(nba),prefix = '場均',minimum = 5} = {}) {
    if (!row) return empty;
    if (row.n < minimum) return accumulating(row.n);
    const [scored,allowed] = labels;
    if (row.for == null || row.against == null) return empty;
    return prefix+scored+' <b>'+escape(row.for)+'</b>／'+allowed+' <b>'+escape(row.against)+'</b>'+
      '<span class="pa-count">（'+row.n+' 場）</span>';
  }

  function stats(names,groups,mode = 'score') {
    return comparison(names,[
      ['有效場數',...groups.map(row => row ? counter(row.n) : empty)],
      ['進攻／防守',...groups.map(row => pairedScore(row,mode !== 'football'))],
      [mode === 'football' ? '場均淨球差' : '場均淨分',...groups.map(row => value(row?.delta,row?.n))],
      [mode === 'football' ? '場均總進球' : '場均總得分',...groups.map(row => value(row?.total,row?.n))],
    ]);
  }

  function transitions(names,sideStats) {
    return note('左邊是上半場結果，上方是全場結果。')+twoTeams(names,i => table(['上半場／全場',...segmentResults],segmentResults.map((label,j) =>
      [label,...segmentResults.map((_,k) => count(sideStats[i],j*3+k))])));
  }

  function fixed(names,rows,baseline) {
    const lines = rows.find(Array.isArray);
    if (!lines?.length) return note(empty);
    return comparison(names,lines.map(([line],j) => [goalThreshold(line),
      ...rows.map((group,i) => count(group?.[j]?.[1],0)+(baseline ? '<small>聯賽'+venueLabel[i]+'平均 '+count(baseline[i]?.[j]?.[1],0)+'</small>' : ''))]));
  }

  function periodGroups(data,period,scope = 'season') {
    return [0,1].map(i => data?.sides[i]?.scopes[scope]?.periods[period]);
  }

  const lineLabel = (row,market,nba) => {
    if (market === 'moneyline') return '';
    if (!Number.isFinite(row?.line)) return '';
    const unit = nba ? ' 分' : ' 球';
    if (market === 'total') return row.line+unit;
    const handicap = row.line === 0 ? '平手'+(nba ? '盤' : '線') :
      '主隊'+(row.line < 0 ? '讓 ' : '受讓 ')+Math.abs(row.line)+unit;
    return handicap;
  };
  const goalThreshold = line => (Math.floor(line)+1)+' 球以上（超過 '+line+' 球）';
  const marketRows = (data,market,book) => data?.current?.[market]?.[book] ?? [];
  function highlightUpdate(data) {
    const times = markets.flatMap(market => books.flatMap(([book]) =>
      marketRows(data,market,book).flatMap(row => [row.first,row.last])));
    const latest = Math.max(...times.map(Date.parse).filter(Number.isFinite));
    return stamp(Number.isFinite(latest) ? new Date(latest).toISOString() : data?.updatedAt);
  }
  const missingLine = '本場盤口尚未收錄';
  const isThreeWay = row => row.threeWay || Number.isFinite(row.prices?.draw);
  const formatBadge = format => format ? '<small class="pa-market-format">'+format+'</small>' : '';
  const oddsChoices = (market,nba) => market === 'total' ? [['over','大'],['under','小']] :
    nba ? [['away','客'],['home','主']] : [['away','客'],['draw','和'],['home','主']];
  function lineParts(row,market,nba) {
    const line = lineLabel(row,market,nba);
    const format = line && market === 'spread' && !nba ? (isThreeWay(row) ? '三項' : '兩項') : '';
    const prices = oddsChoices(market,nba).flatMap(([key,label]) => Number.isFinite(row?.prices?.[key]) ?
      [[label,row.prices[key].toFixed(2)]] : key === 'draw' && format === '兩項' ? [[label,'—']] : []);
    return {line,format,prices,status:row?.status === 'suspended' ? '暫停' : ''};
  }

  const hasLine = ({line,prices,status}) => line || prices.length || status;
  const latestStamp = row => stamp(row?.last) || stamp(row?.first);
  function oddsTable(market,nba,heading,rows,className = '') {
    const choices = oddsChoices(market,nba).map(([,label]) => label);
    const showLine = market !== 'moneyline';
    const showUpdate = rows.some(row => row.update);
    const headers = [heading,...(showLine ? ['盤口'] : []),...choices,...(showUpdate ? ['更新時間'] : [])];
    return '<table class="pa-odds-table'+(className ? ' '+className : '')+'"><thead><tr>'+
      headers.map(label => '<th scope="col">'+label+'</th>').join('')+'</tr></thead><tbody>'+
      rows.map(({label,parts,update,book}) => {
        const {line,format,prices,status} = parts;
        const noPrices = !hasLine(parts) || status && !line && !prices.length;
        const threshold = line.replace(/^(.*?)(\d+(?:\.\d+)?)(.*)$/,(_,prefix,number,unit) =>
          '<span>'+prefix+'</span><b>'+number+unit+'</b>');
        const price = new Map(prices);
        const cells = noPrices ? '<td colspan="'+(choices.length+Number(showLine))+'"><span class="pa-muted">'+
          (status || missingLine)+'</span></td>' :
          (showLine ? '<td class="pa-odds-threshold"><span class="pa-threshold-value">'+(threshold || '—')+'</span>'+
            formatBadge(format)+(status ? ' <span class="pa-muted">'+status+'</span>' : '')+'</td>' : '')+
          choices.map((choice,i) => '<td class="pa-odds-price">'+(price.has(choice) && price.get(choice) !== '—' ?
            '<b>'+price.get(choice)+'</b>' : '—')+(!showLine && i === choices.length-1 && status ?
            ' <span class="pa-muted">'+status+'</span>' : '')+'</td>').join('');
        return '<tr'+(book ? ' data-pa-book="'+book+'"' : '')+'><th scope="row">'+label+'</th>'+cells+
          (showUpdate ? '<td class="pa-odds-update">'+(update || '')+'</td>' : '')+'</tr>';
      }).join('')+'</tbody></table>';
  }

  function currentOdds(rows,market,nba) {
    const first = rows[0], last = rows.at(-1);
    const parts = lineParts(last,market,nba);
    const earlier = lineParts(first,market,nba);
    const compared = first !== last || first?.phase !== 'open' && first?.first && first.first !== last.last;
    const unchanged = compared && JSON.stringify(earlier) === JSON.stringify(parts);
    const latest = {label:unchanged ? '無變動' : last?.phase === 'open' && !compared ? '較早' : '最新',
      parts,update:latestStamp(last)};
    return compared && !unchanged ? [{label:'較早',parts:earlier,update:stamp(first.first) || stamp(first.last)},latest] : [latest];
  }

  function board(rows,market,nba) {
    if (!rows.length) return note(empty);
    return '<div class="pa-table-scroll">'+oddsTable(market,nba,'賽前盤口',rows.map((row,i) => ({
      label:rows.length === 1 ? (row.phase === 'open' ? '較早' : '最新') :
        i === 0 ? '較早' : i === rows.length-1 ? '最新' : '第 '+(i+1)+' 筆',
      parts:lineParts(row,market,nba),
      update:[stamp(row.first),row.last !== row.first && stamp(row.last)].filter(Boolean).join(' '),
    })),'pa-odds-history')+'</div>';
  }

  function moneylineHistory(data,names,period) {
    const index = period === 'final' ? 1 : 0;
    // Old snapshots keep the international moneyline under the previous market layout.
    const teams = data?.sides.map(side => side.internationalMoneyline ?? {
      result:side.markets?.moneyline?.international?.result.map(row =>
        row.original.find(([kind]) => kind === 'three')?.[1] ?? {n:0,counts:[0,0,0]}),
      details:side.markets?.moneyline?.international?.details.flatMap(([i,,kind,own]) => kind ? [[i,own]] : []),
    }) ?? [null,null];
    const sample = teams.map(team => team?.result?.[index]);
    const labels = period === 'full' ? ball : ['勝','同分','負'];
    return heading('各場國際盤不讓分','',comparison(names,[
      ['有盤口與比分',...sample.map(row => row ? counter(row.n) : empty)],
      ['缺盤口',...teams.map((team,i) => team?.details ? counter(data.sides[i].games.length-team.details.length) : empty)],
      ...teams.some((team,i) => team?.details?.length > sample[i]?.n) ? [
        ['有盤口但缺比分',...teams.map((team,i) => counter((team?.details?.length ?? 0)-(sample[i]?.n ?? 0)))],
      ] : [],
    ])+(sample.some(row => row?.n) ? distributions(names,labels,sample,10) : '')+
      detail('逐場國際盤與比分','表中球隊的比分在前。',twoTeams(names,i => table(
        ['日期','對手','場地',timeNames[period]+'比分','當時結果'],(teams[i]?.details ?? []).map(([id,results]) => {
          const game = data.sides[i].games[id];
          return [date(game.start,false),teamName(game.opponent),game.neutral ? '中立場' : game.side ? '客場' : '主場',
            pair(game.scores[period],game.side),labels[results[index]] ?? '—'];
        }),'pa-records')),'international-moneyline-games'));
  }

  const marketBlock = (data,names,market,period) => grid(...books.map(([book,title]) =>
    heading(title,'',board(marketRows(data,market,book),market,period !== 'full'))))+
    (market === 'moneyline' ? moneylineHistory(data,names,period) : '');

  const hasCoverage = (venue,market) => venue?.games > 0 && venue[market].n*5 >= venue.games*4;
  const minimumMarketGames = 5;
  const hasSpreadRate = venue => hasCoverage(venue,'spread') &&
    (venue.spread.favorite.n >= minimumMarketGames || venue.spread.underdog.n >= minimumMarketGames);
  const marketWord = (market,nba) => market === 'total' ? '大小線' : nba ? '讓分' : '讓球';
  function marketRecord(label,record,total = false) {
    if (record.n < minimumMarketGames) return '<li>'+label+' '+accumulating(record.n)+'</li>';
    const [full,half,push,halfMiss,miss] = record.counts;
    const hits = full+half/2;
    return '<li>'+label+' '+(total ? '' : '過 ')+hits+(total ? '／' : '／共 ')+record.n+' 場（'+Math.round(100*hits/record.n)+'%）'+
      '<small>走盤 '+push+' 場'+(half+halfMiss ? '・半走 '+(half+halfMiss)+' 場' : '')+
      '・'+(total ? '開小 ' : '未過 ')+(miss+halfMiss/2)+' 場</small></li>';
  }

  function venueRecord(venue,market,nba) {
    if (!hasCoverage(venue,market)) return '';
    const {spread,total} = venue;
    const play = marketWord(market,nba);
    return (nba ? '<small class="pa-muted">國際盤・含延長</small>' : '')+
      '<ul class="pa-venue-record">'+(market === 'total' ? marketRecord('開大',total,true) :
      marketRecord(play+'時',spread.favorite)+marketRecord('受讓時',spread.underdog)+
      (spread.level.n ? marketRecord('平手盤',spread.level) : ''))+'</ul>';
  }

  function venueCards(data,names,market,period,opposite = false) {
    const nba = period !== 'full';
    const groups = periodGroups(data,period,'venue');
    return '<ul class="pa-venue-stats">'+names.map((label,i) => {
      const side = data?.sides[i];
      const row = opposite ? side?.oppositeVenueScores?.[period] : groups[i];
      const venue = opposite ? oppositeVenue(i) : venueLabel[i];
      const results = opposite ? side?.oppositeVenueMarkets : side?.venueMarkets;
      return '<li data-pa-side="'+sidesInOrder[i]+'"><strong>'+label+' '+venue+'</strong> '+
        (market === 'spread' ? pairedScore(row,nba) :
          '場均'+(nba ? '總得分' : '總進球')+' '+value(row?.total,row?.n))+
        venueRecord(results,market,nba)+'</li>';
    }).join('')+'</ul>';
  }

  const oppositeVenue = i => venueLabel[1-i];
  function venueDetails(data,names,market,period) {
    const nba = period !== 'full';
    const word = marketWord(market,nba);
    const status = opposite => '<ul class="pa-coverage">'+names.map((label,i) => {
      const side = data?.sides[i];
      const venue = opposite ? side?.oppositeVenueMarkets : side?.venueMarkets;
      const result = market === 'spread' ? '過盤紀錄' : '開大紀錄';
      return '<li>'+label+' '+(opposite ? oppositeVenue(i) : venueLabel[i])+'・各場國際盤'+word+
        (venue ? '已收錄 '+venue[market].n+'／'+venue.games+' 場'+(hasCoverage(venue,market) ? '' : '，收齊八成後顯示'+result) :
          '收錄進度尚未更新')+'</li>';
    }).join('')+'</ul>';
    return status(false)+detail('另一場地','',venueCards(data,names,market,period,true)+status(true),market+'-other-venue');
  }

  function recordLabel(data,nba) {
    if (!data?.n) return '戰績（0 場）';
    const [win,draw,loss] = data.counts;
    return '戰績 '+win+'勝'+(nba && !draw ? '' : draw+'和')+loss+'負（'+data.n+'場）';
  }

  function recentSummary(data,names,period) {
    return '<ul class="pa-venue-stats pa-recent-summary">'+names.map((label,i) => {
      const counts = [0,0,0];
      for (const row of data?.sides[i].recent.slice(0,5) ?? []) {
        const score = row.scores[period];
        if (score) counts[1-Math.sign(score[row.side]-score[1-row.side])]++;
      }
      const n = counts.reduce((total,count) => total+count,0);
      return '<li data-pa-side="'+sidesInOrder[i]+'"><strong>'+label+'</strong> 近 '+n+' 場 '+
        counts[0]+'勝'+(period === 'full' || counts[1] ? counts[1]+'和' : '')+counts[2]+'負</li>';
    }).join('')+'</ul>';
  }

  function missingMarket(types) {
    return detail('各玩法的賽前盤口','',table(['玩法','運彩盤','國際盤'],
      types.map(title => [title,empty,empty])));
  }

  function footballSections(data,names,options) {
    const venueNames = names.map((label,i) => label+' '+venueLabel[i]);
    const full = periodGroups(data,'full','venue'), half = periodGroups(data,'half1','venue');
    const lower = periodGroups(data,'half2','venue');
    const baseline = data?.baseline;
    const sides = data?.sides;
    const scope = sides?.map(side => side.scopes.venue);
    const totals = (title,description,groups,labels) => heading(title,description,distributions(venueNames,labels,groups.map(row => row?.totals)));
    const teamBenchmark = (index,key) => baseline?.[index].map(row => row[key]);
    const parity = groups => distributions(venueNames,['雙數','單數'],groups.map(row => row?.parity));
    return [
      ['moneyline',marketTitle('moneyline',false),'',marketBlock(data,names,'moneyline','full')+
        grid(heading('本季戰績','',distributions(venueNames,ball,full.map(row => row?.result))+stats(venueNames,full,'football')),
          heading('本季賽事基準','',table(['賽果','本季已賽場次比例'],['主勝','和局','客勝'].map((label,i) =>
            [label,count(baseline?.[0][1].result,i)])))+
          heading('本季積分','',comparison(names,['排名','積分','場均積分'].map((label,i) =>
            [label,...[0,1].map(side => {
              const row = sides?.[side].standings;
              return i === 0 ? rankText(row) || empty : i === 1 ? (row ? row.points+' 分（'+row.n+' 場）' : empty) : value(row?.perGame,row?.n);
            })]))))+
        detail('本季主客場逐場比分','',twoTeams(names,i => records(sides?.[i].games.filter(row => row.side === 1-i) ?? [],false),true),'football-venue')],
      ['spread',marketTitle('spread',false),'',marketBlock(data,names,'spread','full')+venueDetails(data,names,'spread','full')],
      ['total',marketTitle('total',false),'',marketBlock(data,names,'total','full')+venueDetails(data,names,'total','full')+
        grid(heading('固定總進球對照','',fixed(venueNames,full.map(row => row?.thresholds),teamBenchmark(0,'thresholds'))),
          heading('固定進失球數對照','',
            heading('進球','',fixed(venueNames,full.map(row => row?.teamThresholds),teamBenchmark(0,'teamThresholds')))+
            heading('失球','',fixed(venueNames,full.map(row => row?.againstThresholds),teamBenchmark(0,'againstThresholds')))))],
      ['periods','上半場與半全場','',grid(
        heading('上半場比分','',stats(venueNames,half,'football')+
          distributions(venueNames,segmentResults,half.map(row => row?.result))+
          distributions(venueNames,['負兩球以上','負一球','平手','領先一球','領先兩球以上'],half.map(row => row?.margin))),
        heading('上半場固定門檻','',fixed(venueNames,half.map(row => row?.thresholds),teamBenchmark(1,'thresholds'))+
          totals('上半場總進球','',half,['零球','一球','兩球','三球以上'])))+
        missingMarket(['上半場不讓分','上半場讓球','上半場大小','半全場'])+
        heading('半全場九格','看上半場領先、平手或落後的比賽，最後結果如何。',transitions(venueNames,scope?.map(row => row.transition) ?? []))+
        detail('下半場與進球較多時段','看下半場比分、哪個半場進球多或兩邊一樣。',stats(venueNames,lower,'football')+
          distributions(venueNames,segmentResults,lower.map(row => row?.result))+
          distributions(venueNames,['上半場較多','兩個半場相同','下半場較多'],scope?.map(row => row.moreGoals) ?? []),'football-half2')+
        detail('半場積分與逐場比分','用上半場結果算積分，並列出各場比分。',table(['隊伍','已賽','半場積分'],data?.halfTable.map(([team,n,points]) =>
          [teamName(team),counter(n),value(points,n)]) ?? [],'pa-records')+
          twoTeams(names,i => records(sides?.[i].games ?? [],false,{keys:['full','half1','half2']})),'football-halves')],
      ['parity','單雙與總進球','',grid(
        heading('全場單雙','',parity(full)),
        heading('上半場單雙','',parity(half)))+
        totals('全場總進球分布','',full,['零球','一球','兩球','三球','四球','五球以上'])+
        missingMarket(['全場單雙','上半場單雙','全場總進球數'])],
      ['scores','比分與進球','',grid(
        heading('正確比分','每場比賽都把主隊比分放前面。',distributions(venueNames,correct.slice(0,6),scope?.map(row => row.correct) ?? [])+
          detail('其餘比分場數','看上面以外的終場比分各出現幾場。',comparison(names,correct.slice(6).map((label,i) =>
            [label,...[0,1].map(side => count(scope?.[side].correct,i+6))])),'football-correct')),
        heading('兩隊進球情況','',comparison(venueNames,['兩隊都進球','讓對手沒進球','本隊沒進球'].map((label,i) =>
        [label,...full.map(row => count(row?.[['both','clean','noScore'][i]],1))]))))+
        detail('各隊主客場兩隊都進球','',comparison(names,['各自主場','各自客場'].map((label,j) =>
          [label,...[0,1].map(i => count(sides?.[i].bothByVenue[j],1))])),'football-both-venue')+
        missingMarket(['正確比分','兩隊都進球','讓對手沒進球'])],
      ['corners','角球','',options.corners?.replace(
        /(>[^<>]*?)(累積中(?:（\d+ 場）| \d+ 場)?)(?=[^<>]*<)/g,'$1<span class="pa-muted">$2</span>') || note(empty)],
      ['tab-recent','交鋒與近況','',commonHistory(data,names,false)+footballBackground(data,names,options)],
    ];
  }

  function commonHistory(data,names,nba,fullPeriod) {
    const keys = nba ? [fullPeriod,'half1','q1','q2','q3','q4'] : ['full','half1'];
    const recentKeys = nba ? [fullPeriod,'half1'] : keys;
    const meetings = data?.meetings ?? [];
    const sameLeague = meetings.filter(row => row.league === data?.league);
    const archived = data?.savedMeetings ?? [];
    return grid(heading('已收錄交鋒','',note(meetings.length || archived.length ? '每場比賽都把當時的主隊比分放前面。' : empty)+
      detail('同賽事交鋒','',records(sameLeague,nba,{keys,meeting:true}),'meetings-same')+
      detail('同主客交鋒','只看這項賽事裡，主隊跟本場相同的交手比分。',records(sameLeague.filter(row => row.side === 0),nba,{keys,meeting:true}),'meetings-venue')+
      detail('全部已收錄交鋒','',records(meetings,nba,{keys,meeting:true})+
        (archived.length ? heading('較早已收錄紀錄','',table(['日期','主隊','客隊','全場比分'],archived.map(row =>
          [escape(row[0]),teamName(row[1]),teamName(row[2]),pair(row.slice(3))]),'pa-records')) : ''),'meetings-all')),
    heading('各隊近況','',
      detail('近 5 場','',twoTeams(names,i => records(data?.sides[i].recent.slice(0,5) ?? [],nba,{keys:recentKeys})),'recent-5')+
      detail('近 10 場','',twoTeams(names,i => records(data?.sides[i].recent ?? [],nba,{keys:recentKeys})),'recent-10')))+
      detail('已收錄後續賽程','',twoTeams(names,i => table(['開賽','賽事','場地','對手'],(data?.sides[i].next ?? []).map(row =>
        ['<a href="'+historyUrl(row)+'">'+date(row.start)+'</a>',leagueNames[row.league],row.side ? '客場' : '主場',teamName(row.opponent)]),
      'pa-records')),'next');
  }

  function injuryList(row) {
    if (!row) return note(empty);
    return (stamp(row.at) || '')+(row.rows.length ? table(['球員','狀態','公布出賽機率','預計回歸'],row.rows.map(value =>
      [name(value.name,true),name(value.status),value.chance == null ? '—' : value.chance+'%',
        value.returnDate ? escape(value.returnDate.slice(5).replace('-','/')) : '—']),'pa-records') : note('無列名傷停'));
  }

  function lineups(data,names) {
    return twoTeams(names,i => {
      const lineup = data?.sides[i].lineup;
      const previous = data?.sides[i].nba?.starters;
      return (lineup ? note(escape(lineup.status)+(lineup.formation ? '・陣型 '+escape(lineup.formation) : '')+
        (lineup.at ? '・'+stamp(lineup.at) : ''))+
        '<ul>'+lineup.players.map(player => '<li>'+name(player,true)+'</li>').join('')+'</ul>' : note('本場先發尚未收錄'))+
        (previous ? heading('上一場已收錄先發','看最近一場有紀錄的先發名單。',note(date(previous.at,false))+
          '<ul>'+previous.players.map(player => '<li>'+name(player,true)+'</li>').join('')+'</ul>') : '');
    });
  }

  function footballBackground(data,names,options) {
    const sides = data?.sides;
    return detail('比賽背景、先發與傷停','看兩隊休了幾天、誰先發、誰缺陣。',comparison(names,[
      ['休息天數',...[0,1].map(i => sides?.[i].rest ? sides[i].rest.days+' 天' : empty)],
      ['開賽前七天場次',...[0,1].map(i => sides?.[i].rest ? counter(sides[i].rest.week) : empty)],
    ])+heading('先發陣容','看本場誰先發，以及球員怎麼站位。',lineups(data,names))+'<div class="pa-injuries">'+
      heading('傷停與停賽','看哪些球員因傷或停賽缺陣、哪些人還不確定上場。',twoTeams(names,i => injuryList(sides?.[i].injuries)))+'</div>'+
      heading('已賽預期進失球','用過去比賽雙方的射門機會估算進球和失球。',comparison(names,['本季','客隊客場／主隊主場','近五場'].map((label,j) => [label,...[0,1].map(i => {
        const row = sides?.[i].expected[j];
        return row ? pairedScore({for:row.values[0],against:row.values[1],n:row.n},false,{prefix:'場均預期'}) : empty;
      })])))+
      heading('裁判與進球方式','看本場裁判是誰、過去比賽怎麼進球。',note(empty))+(options.context ?? ''),'football-background')+
      detail('先進球／先失球後的戰績','',heading('本隊先進球','',distributions(names,ball,[0,1].map(i => sides?.[i].scopes.season.firstGoal)))+
        heading('本隊先失球','',distributions(names,ball,[0,1].map(i => sides?.[i].scopes.season.firstAllowed)))+
        twoTeams(names,i => records(sides?.[i].first ?? [],false)),'football-first');
  }

  function basketballRest(data,names) {
    const groups = data?.sides.map(side => side.rest) ?? [null,null];
    const weeks = groups.map(row => row ? [row.threeInFour && '四天三戰',row.fourInFive && '五天四戰'].filter(Boolean).join('・') || '—' : empty);
    const days = row => !row ? empty : row.days ? row.days+' 天' : '背靠背';
    return comparison(names,[
      ['休息天數',...groups.map(days)],['密集賽程',...weeks],
      ['連續主客場',...groups.map((row,i) => row?.streak ? '連'+sideLabels[sidesInOrder[i]]+'第 '+row.streak+' 場' : '—')],
      ['缺陣／出賽待定',...[0,1].map(i => {
        const injuries = data?.sides[i].injuries;
        return injuries ? injuries.absent+' 人／'+injuries.uncertain+' 人' : empty;
      })],
    ])+(data?.restDifference ? note((data.restDifference > 0 ? '主隊' : '客隊')+'多休 '+Math.abs(data.restDifference)+' 天') : '')+
      detail('傷兵名單','看誰缺陣、誰還不確定上場，以及何時可能回來。',twoTeams(names,i => injuryList(data?.sides[i].injuries)),'nba-injuries');
  }

  function fullScope(data,names,market,scope,period) {
    const rows = periodGroups(data,period,scope);
    if (market === 'moneyline') return heading(timeNames[period],'',
      distributions(names,['勝','同分','負'],rows.map(row => row?.result))+stats(names,rows));
    return heading(timeNames[period],'',comparison(names,[
      ['總得分中間值',...rows.map(row => value(row?.median,row?.n,8))],
      ['場均總得分',...rows.map(row => value(row?.total,row?.n,8))],
      ['進攻／防守',...rows.map(row => pairedScore(row,true))],
    ])+distributions(names,['199 分以下','200–214 分','215–229 分','230–244 分','245 分以上'],rows.map(row => row?.totals),8));
  }

  function basketballPeriods(data,names,fullPeriod) {
    const render = period => {
      const rows = periodGroups(data,period);
      return heading(timeNames[period],'',
        (nbaPeriods.indexOf(period) >= 2 ? insight(names,nbaAverage(data,period,'total')) : '')+
        stats(names,rows)+distributions(names,segmentResults,rows.map(row => row?.result))+
        detail('分差與總分分布','看這段時間相差幾分、兩隊加起來得幾分，各有幾場。',distributions(names,['負十一分以上','負六至十分','負一至五分','平手',
          '領先一至五分','領先六至十分','領先十一分以上'],rows.map(row => row?.margin))+
          distributions(names,period.startsWith('half') ?
            ['99 分以下','100–109 分','110–119 分','120–129 分','130 分以上'] :
            ['49 分以下','50–54 分','55–59 分','60–64 分','65 分以上'],rows.map(row => row?.totals),8),
        'distribution-'+period)+missingMarket([timeNames[period]+'不讓分',timeNames[period]+'讓分',timeNames[period]+'大小']));
    };
    const details = data?.sides.map(side => side.nba);
    return grid(render('half1'),render('q1'))+
      detail('下半場與第二至第四節','看下半場、第二至第四節的比分和得分範圍。',grid(...nbaPeriods.slice(2).map(render)),'nba-periods-more')+
      detail('半場到全場','看上半場領先、平手或落後的比賽，最後結果如何。',heading(timeNames[fullPeriod],'',
        transitions(names,data?.sides.map(side => side.scopes.season.transition[nbaAll.indexOf(fullPeriod)]) ?? [])),
      'nba-halftime-transitions')+
      detail('首節占比與最大領先','看首節占全場總分多少、比賽中最多領先幾分。',comparison(names,[
        ['首節得分占全場總分的平均比例（'+timeNames[fullPeriod]+'）',...sidesInOrder.map((_,i) => {
          const shares = (data?.sides[i].games ?? []).flatMap(({scores}) => {
            const full = scores[fullPeriod]?.reduce((a,b) => a+b,0);
            return full > 0 && scores.q1 ? [100*(scores.q1[0]+scores.q1[1])/full] : [];
          });
          return shares.length >= 5 ? value((shares.reduce((a,b) => a+b,0)/shares.length).toFixed(1)+'%',shares.length) : accumulating(shares.length);
        })],
        ['首節場均淨分',...([0,1].map(i => value(Number(details?.[i].firstQuarter.values[1]),details?.[i].firstQuarter.count)))],
      ])+['本季','近十場'].map((title,j) => heading(title,'看'+title+'最多領先幾分，各有幾場。',comparison(names,[
        ['本隊平均最大領先',...[0,1].map(i => value(details?.[i].lead[j].mean,details?.[i].lead[j].n))],
        ...['五分內','六至十分','十一至十五分','十六至二十分','二十一分以上'].map((label,k) =>
          [label,...[0,1].map(i => count(details?.[i].lead[j] && {n:details[i].lead[j].n,counts:details[i].lead[j].bins},k))]),
        ...[10.5,12.5,15.5,17.5,20.5].map((line,k) => ['任一隊曾領先超過 '+line+' 分',...[0,1].map(i => {
          const row = details?.[i].lead[j];
          return count(row && {n:row.n,counts:[row.thresholds[k][1]]},0);
        })]),
      ]))).join(''),'nba-leads')+
      detail('各節逐場比分','每場列出半場、各節和終場比分。',twoTeams(names,i => records(data?.sides[i].games ?? [],true,{keys:['half1','q1','q2','half2','q3','q4','reg','final']})),
        'nba-period-games');
  }

  function teamScoreParity(data,names,parity,fullPeriod) {
    return [fullPeriod,...nbaPeriods].map((period,i) => {
      const rows = periodGroups(data,period);
      const bounds = nbaAll.includes(period) ? ['99 分以下','100–109 分','110–119 分','120–129 分','130 分以上'] :
        period.startsWith('half') ? ['44 分以下','45–49 分','50–54 分','55–59 分','60 分以上'] :
          ['19 分以下','20–24 分','25–29 分','30–34 分','35 分以上'];
      const body = parity ? distributions(names,['合計雙數','合計單數','本隊得分雙數','本隊得分單數',
        '本隊失分雙數','本隊失分單數'],rows.map(row => row && {n:row.n,counts:[
          ...row.parity.counts,...row.teamParity.counts,...(row.againstParity?.counts ?? []),
        ]})) : comparison(names,[['進攻／防守',...rows.map(row => pairedScore(row,true))]])+
        heading('得分分布','',distributions(names,bounds,rows.map(row => row?.teamScores)))+
        heading('失分分布','',distributions(names,bounds,rows.map(row => row?.againstScores)));
      const description = '';
      return i === 0 ? heading(timeNames[period],description,body) :
        detail(timeNames[period],description,insight(names,parity ? nbaParity(data,period) : nbaAverage(data,period,'team'))+
          body,(parity ? 'parity-' : 'team-score-')+period);
    }).join('');
  }

  function marginBands(data,names,period) {
    const ranges = ['1–5 分','6–10 分','11–15 分','16–20 分','21–25 分','26 分以上'];
    const rows = periodGroups(data,period);
    return heading(timeNames[period],'看全場哪隊得分較高、多了幾分，各有幾場。',comparison(names,[
        ...ranges.map((label,i) => ['本隊勝 '+label,...rows.map(row => count(row?.winning,i))]),
        ['同分',...rows.map(row => count(row?.winning,6))],
        ...ranges.map((label,i) => ['對手勝 '+label,...rows.map(row => count(row?.winning,i+7))]),
      ]));
  }

  function basketballOpening(data,names) {
    const side = data?.sides.map(row => row.nba);
    const read = (row,index,minimum = 5) => row?.y < minimum ? accumulating(row.y) : row ?
      count({counts:[row.x],n:row.y},index,minimum)+(row.missing ? '<small>缺紀錄 '+counter(row.missing)+'</small>' : '') : empty;
    const opposing = row => row && {...row,x:row.y-row.x};
    const races = comparison(names,[10,15,20].flatMap((score,j) => [
      ['本隊先得 '+score+' 分',...[0,1].map(i => read(side?.[i].opening.races[j],0))],
      ['對手先得 '+score+' 分',...[0,1].map(i => read(opposing(side?.[i].opening.races[j]),0))],
    ]).concat([['先得 40 分',empty,empty]]));
    const opening = comparison(names,[
      ['開場跳球取得球權','tip'],['取得跳球球權後先得分','afterTip'],['取得跳球球權後先失分','afterTip',true],
      ['本隊取得首分','first'],['對手取得首分','first',true],
      ['本隊投進第一球','firstGoal'],['對手投進第一球','firstGoal',true],
      ['本隊首次出手命中','teamShot'],['對手首次出手命中','opponentShot'],['全場首次出手命中','gameShot'],
      ['本隊末次得分','last'],['對手末次得分','last',true],
    ].map(([label,key,opponent]) => [label,...[0,1].map(i => {
      const row = side?.[i].opening[key];
      return read(opponent ? opposing(row) : row,0);
    })]));
    const player = row => row && name(row.name,true)+(row.label ? '・'+escape(row.label) : '')+
      (row.rate ? '<br>'+read(row.rate,0) : '');
    const jumpers = twoTeams(names,i => {
      const data = side?.[i].opening;
      return data ? table(['項目','球員'],[
        ['跳球紀錄',player(data.jumper) || empty],['本季主跳',player(data.primary) || empty],
        ['次常跳球',player(data.backup) || empty],['本場中鋒',player(data.otherCenter) || empty],
        ['主跳狀態',data.reason ? name(data.reason) : '—'],
        ...[['首分最多球員','firstPlayers'],['第一球最多球員','goalPlayers']].map(([label,key]) =>
          [label,data[key].known < 5 ? accumulating(data[key].known) : data[key].rows.map(([person,n]) =>
            name(person,true)+'・'+n+' 次').join('、') || '—']),
      ]) : note(empty);
    });
    return races+detail('跳球、首分與首次出手','看誰在跳球先拿到球、先得分或先投進。',opening+jumpers,'nba-opening')+
      detail('先達門檻逐場紀錄','每場列出哪隊先到表列分數。',twoTeams(names,i => table(['日期','對手','先得 10 分','先得 15 分','先得 20 分'],
        (data?.sides[i].games ?? []).map(row => [date(row.start,false),teamName(row.opponent),...(row.race ?? ['—','—','—'])]),'pa-records')),
      'nba-opening-games');
  }

  function playerRecords(data,names) {
    return twoTeams(names,i => (data?.sides[i].nba?.players ?? []).map(player =>
      detail(name(player.name,true)+'・本季出賽 '+player.count+' 場','看這位球員每場打了多久、得幾分等表現。',
        table(['日期','對手','分鐘','身分','得分','助攻','籃板','三分命中','投籃出手','三分出手'],
          player.recent.map(([at,opponent,minutes,starter,...stats]) =>
            [date(at,false),teamName(opponent),escape(minutes),starter ? '先發' : '替補',...stats]),'pa-records')+
        (player.absent.length ? heading('近場未出賽','列出這位球員最近沒上場的比賽。',table(['日期','對手'],player.absent.map(([at,opponent]) =>
          [date(at,false),teamName(opponent)]))) : '')+
        (player.medians ? table(['本季從低到高的中間值','得分','助攻','籃板','三分命中'],[['數值',...player.medians]],'pa-records')+
          table(['本季得分由低到高','四分之一處','正中間','四分之三處'],[['分數',...player.quartiles]],'pa-records')+
          table(['比較分數','高於','等於','低於'],player.thresholds.map(([line,...counts]) =>
            [line,...counts.map((_,i) => count({n:player.count,counts},i))]),'pa-records') :
          note('本季得分分布・'+accumulating(player.count))),player.name)).join('') || note(empty));
  }

  function basketballSections(data,names,options,period) {
    const full = markets.map(market => [market,marketTitle(market,true),'',
      marketBlock(data,names,market,period)+
      (market !== 'moneyline' ? venueDetails(data,names,market,period) : '')+
      (market !== 'spread' ?
        heading('本季各場地合計','',
          (market === 'total' ? insight(names,nbaAverage(data,period,'total')) : '')+
          fullScope(data,names,market,'season',period))+
        detail('本季主客場','',fullScope(data,names.map((label,i) => label+' '+venueLabel[i]),market,'venue',period),'nba-'+market+'-venue')+
        detail('近 10 場','',fullScope(data,names,market,'recent',period),'nba-'+market+'-recent') : '')+
      (market === 'total' ? detail('節奏與攻守技術統計','看兩隊有多少次進攻，以及每百次進攻的得失分。',comparison(names,[
        ['每 48 分鐘估計回合',...[0,1].map(i => {
          const stats = data?.sides[i].nba.efficiency;
          return value(stats?.values[0]?.toFixed(1),stats?.count);
        })],
        ['每百回合得失分',...[0,1].map(i => {
          const stats = data?.sides[i].nba.efficiency;
          return stats ? pairedScore({for:stats.values[1]?.toFixed(1),against:stats.values[2]?.toFixed(1),
            n:stats.count},true,{prefix:''}) : empty;
        })],
        ...['投籃出手','罰球出手','進攻籃板','失誤'].map((label,k) => ['場均'+label,...[0,1].map(i =>
          value(data?.sides[i].nba.box.values[k],data?.sides[i].nba.box.n))]),
      ])+note('用出手、失誤、部分罰球和進攻籃板估算進攻次數。'),'nba-pace') : '')]);
    return [
      ['rest','休息與傷兵','看兩隊休了幾天、近期出賽有多密集、誰可能缺陣。',basketballRest(data,names)],...full,
      ['tab-periods','半場與各節','',basketballPeriods(data,names,period)],
      ['team-score','隊伍得分','',teamScoreParity(data,names,false,period)+missingMarket(['隊伍大小'])],
      ['parity','單雙','',teamScoreParity(data,names,true,period)+missingMarket(['全場單雙','隊伍單雙','分段單雙'])],
      ['margin','勝分差','',marginBands(data,names,period)+missingMarket(['勝分差'])],
      ['highest','最高分節','',distributions(names,['首節','第二節','第三節','第四節','最高並列'],
        [0,1].map(i => data?.sides[i].scopes.season.highest),8)+
        detail('最高分節逐場明細','每場列出兩隊加起來得分最多的一節。',twoTeams(names,i => table(['日期','對手','最高節次'],
          (data?.sides[i].games ?? []).map(row => [date(row.start,false),teamName(row.opponent),
            row.highest?.map(index => timeNames['q'+(index+1)]).join('、') || empty]),'pa-records')),'highest-games')+
        missingMarket(['最高分節'])],
      ['tab-open','先得分','',basketballOpening(data,names)+missingMarket(['先得分'])],
      ['tab-recent','交鋒與近況','',commonHistory(data,names,true,period)],
      ['tab-lineup','陣容','看本場誰先發、名單有何變動及球員過去表現。',lineups(data,names)+(options.changes ?? '')+
        '<div id="tab-players">'+detail('球員逐場與本季分布','看球員近期逐場表現和本季得分落在哪個範圍。',playerRecords(data,names),'nba-players')+'</div>'],
    ];
  }

  const rate = (row,index,minimum = 5) => row && {
    number:row.n ? 100*row.counts[index]/row.n : null, hits:row.counts[index],n:row.n,minimum,
  };
  const average = (number,n,unit,minimum = 5) => n == null ? null : {number,n,unit,minimum};
  const hasStat = stat => stat && stat.n >= stat.minimum && Number.isFinite(stat.number);
  function statText(stat,fallback = empty,brackets = true,showSample = true) {
    if (!stat) return fallback === '累積中' ? accumulating() : fallback;
    if (!hasStat(stat)) return accumulating(stat.n);
    const value = stat.hits === undefined ? stat.number+(stat.unit ? ' '+stat.unit : '') :
      Math.round(100*stat.hits/stat.n)+'%';
    const sample = (stat.hits === undefined ? '' : stat.hits+'／')+stat.n+' 場';
    return '<strong class="pa-stat-number">'+(stat.hits === undefined ? decimalText(value) : value)+'</strong>'+
      (showSample ? (brackets ? '' : ' ')+'<span class="pa-stat-sample">'+(brackets ? '（'+sample+'）' : sample)+'</span>' : '');
  }

  const footballMetric = (label,groups,baseline,read) => ({
    label,venue:true,stats:groups.map(read),benchmarks:(baseline ?? [null,null]).map(read),
  });
  const nbaMetric = (label,stats,benchmark) => ({
    label,stats,benchmarks:[benchmark,benchmark],nba:true,
  });
  const nbaVenueMetric = (label,stats,benchmark) => ({
    label,stats,benchmarks:[rate(benchmark,2,1),rate(benchmark,0,1)],
    benchmarkLabels:['聯盟客隊平均','聯盟主隊平均'],nba:true,
  });
  const nbaAverage = (data,period,key) => {
    const groups = periodGroups(data,period);
    const benchmark = data?.leagueAverages?.[period];
    const team = key === 'team';
    const label = timeNames[period]+(team ? '・單隊場均得失分' : '・兩隊合計場均');
    return {...nbaMetric(label,groups.map(row => average(row?.[team ? 'for' : 'total'],row?.n,'分')),
      average(benchmark?.[key],benchmark?.n,'分')),
      ...(team ? {against:groups.map(row => average(row?.against,row?.n,'分'))} : {})};
  };
  const nbaParity = (data,period) => nbaMetric(timeNames[period]+'・兩隊合計為雙數',
    periodGroups(data,period).map(row => rate(row?.parity,0)),rate(data?.leagueAverages?.[period]?.parity,0));

  const leagueName = metric => metric.nba ? '聯盟平均' : '聯賽平均';
  const missingAverage = metric => metric.nba ? '累積中' : empty;
  function benchmarkRows(metric) {
    if (metric.benchmarkLabels) return metric.benchmarks.flatMap((stat,i) =>
      hasStat(stat) ? [[metric.benchmarkLabels[i],stat]] : []);
    const [away,home] = metric.benchmarks;
    if (away === home || away?.n === home?.n && away?.number === home?.number) return [[leagueName(metric),away]];
    return metric.benchmarks.map((stat,i) => ['聯賽'+venueLabel[i]+'平均',stat]);
  }

  function compared(stat,benchmark) {
    if (!hasStat(stat) || !hasStat(benchmark)) return '';
    const difference = stat.number-benchmark.number;
    const near = stat.hits === undefined ? Math.abs(difference) < 0.005 : Math.abs(difference) <= 3+1e-9;
    return near ? '接近平均' : difference > 0 ? '高於平均' : '低於平均';
  }

  const comparisonLabel = relative => relative ? '<small class="pa-relative" data-pa-direction="'+
    ({高於平均:'up',低於平均:'down'}[relative] ?? 'near')+'">'+relative+'</small>' : '';

  function highlightTable(names,metric,play) {
    const hasBenchmarks = benchmarkRows(metric).length > 0;
    const stat = value => statText(value,missingAverage(metric),false);
    const header = ['隊伍',metric.column,...(metric.draws ? ['和局率'] : []),...(hasBenchmarks ? [leagueName(metric)] : [])];
    return '<table class="pa-highlight-comparison" aria-label="'+escape(metric.label)+'"><caption>'+
      '<strong class="pa-highlight-history-title">'+play+'歷史比較</strong></caption><thead><tr>'+
      header.map(label => '<th scope="col">'+label+'</th>').join('')+'</tr></thead><tbody>'+
      names.map((label,i) => {
        const benchmark = metric.benchmarks[i];
        const averageName = metric.benchmarkLabels && hasStat(benchmark) ? '<small>'+['客隊','主隊'][i]+'</small> ' : '';
        return '<tr class="pa-highlight-team"><th scope="row">'+teamLabel(label,sidesInOrder[i],metric.venue ? venueLabel[i] : undefined)+'</th><td>'+
          stat(metric.stats[i])+'</td>'+(metric.draws ? '<td>'+stat(metric.draws[i])+'</td>' : '')+
          (hasBenchmarks ? '<td><div class="pa-highlight-average"><span>'+averageName+stat(benchmark)+'</span>'+
            comparisonLabel(compared(metric.stats[i],benchmark))+'</div></td>' : '')+'</tr>';
      }).join('')+'</tbody></table>';
  }

  function dotTicks(values,benchmark,dotStat) {
    const reference = benchmark ?? values[0] ?? 0;
    const baseStep = dotStat.unit === '分' ? (reference >= 100 ? 10 : 5) : 1;
    const center = Math.round(reference/baseStep)*baseStep;
    const distance = Math.max(0,...values.map(value => Math.abs(value-center)));
    // Pad the observations before clamping nonnegative scales to zero.
    const step = baseStep*Math.max(1,Math.ceil((distance+baseStep/2)/(2*baseStep)));
    const start = values.every(value => value >= 0) ? Math.max(0,center-2*step) : center-2*step;
    return Array.from({length:5},(_,i) => start+i*step);
  }

  function insight(names,metric) {
    const rows = benchmarkRows(metric);
    const stats = [...metric.stats,...metric.benchmarks,...(metric.against ?? [])];
    const values = stats.filter(hasStat).map(stat => stat.number);
    const dot = stats.find(stat => stat && stat.hits === undefined);
    const benchmark = rows.length === 1 && hasStat(rows[0][1]) ? rows[0][1].number : null;
    const ticks = dot && values.length ? dotTicks(values,benchmark,dot) : null;
    const minimum = ticks?.[0] ?? 0;
    const limit = ticks?.at(-1) ?? 100;
    const position = number => 100*(number-minimum)/(limit-minimum);
    const marker = dot && benchmark !== null ? '<i style="--pa-position:'+position(benchmark)+'%"></i>' : '';
    const bar = (stat,allowed) => '<span class="pa-track" aria-hidden="true"><span class="pa-scale">'+marker+
      '<span class="pa-mark"'+(!dot && stat.number === 0 ? ' data-pa-zero' : '')+
      ' style="--pa-position:'+position(stat.number)+'%"></span>'+
      (hasStat(allowed) ? '<span class="pa-mark pa-mark-against" style="--pa-position:'+position(allowed.number)+'%"></span>' : '')+
      '</span></span>';
    const row = (label,stat,attributes,relative = '',fallback,averageSample = false,allowed) => {
      const sampleInLabel = dot && averageSample && hasStat(stat);
      const value = hasStat(stat) && hasStat(allowed) ? '得 '+statText(stat,fallback,true,false)+'／失 '+statText(allowed,fallback) :
        statText(stat,fallback,true,!sampleInLabel);
      if (sampleInLabel) label += '<span class="pa-stat-sample">（'+stat.n+' 場）</span>';
      return '<div class="pa-bar-row" '+attributes+'><span class="pa-bar-label">'+label+'</span>'+
        (hasStat(stat) ? bar(stat,allowed) : '')+
        '<span class="pa-bar-value"><span class="pa-stat-group">'+value+'</span>'+comparisonLabel(relative)+'</span></div>';
    };
    return '<div class="pa-comparison"'+(dot ? ' data-pa-dot' : '')+'><h3>'+metric.label+
      (ticks ? ' <small class="pa-axis-unit">刻度（'+dot.unit+'）</small>' : '')+'</h3>'+
      (ticks ? '<div class="pa-chart-axis" aria-hidden="true"><span class="pa-ticks">'+
        ticks.map(tick => '<span>'+tick+'</span>').join('')+'</span></div>' : '')+
      names.map((label,i) => row(teamLabel(label,sidesInOrder[i],metric.venue ? venueLabel[i] : undefined)+
        (metric.records ? ' '+metric.records[i] : '')+
        (metric.cornerPairs ? '<small class="pa-corner-pair">'+pairedScore(metric.cornerPairs[i],false,{prefix:'',labels:['取得','被取得']})+'</small>' : ''),metric.stats[i],
        'data-pa-side="'+sidesInOrder[i]+'"',compared(metric.stats[i],metric.benchmarks[i]),
        metric.nba ? '累積中' : empty,false,metric.against?.[i])).join('')+
      rows.map(([label,stat]) => row(label,stat,'data-pa-average','',missingAverage(metric),true)).join('')+
      (marker ? '<p class="pa-chart-legend">｜＝'+leagueName(metric)+'</p>' : '')+'</div>';
  }

  function moneylineMetric(data,nba,period) {
    const groups = periodGroups(data,period,'venue');
    const records = groups.map(row => recordLabel(row?.result,nba));
    return {
      ...(nba ? nbaVenueMetric('本季主客場戰績（'+timeNames[period]+'）',groups.map(row => rate(row?.result,0)),
        data?.leagueAverages?.[period]?.result) :
        footballMetric('本季主客場戰績',groups,data?.baseline?.[0],row => rate(row?.result,0))),
      column:'本季勝率',records,venue:true,...(!nba ? {draws:groups.map(row => rate(row?.result,1))} : {}),
    };
  }

  function extraMetrics(data,nba,period,options) {
    const groups = periodGroups(data,period,nba ? 'season' : 'venue');
    if (nba) return {
      'tab-periods': ['half1','q1'].map(key => nbaAverage(data,key,'total')),
      'team-score': [nbaAverage(data,period,'team')],
      parity: [nbaParity(data,period)],
      margin: [nbaMetric(timeNames[period]+'・本隊多 1–5 分',groups.map(row => rate(row?.winning,0)))],
      highest: [nbaMetric('首節單獨最高',sidesInOrder.map((_,i) => rate(data?.sides[i].scopes.season.highest,0,8)))],
      'tab-open': [nbaMetric('先達 20 分',sidesInOrder.map((_,i) => {
        const row = data?.sides[i].nba?.opening?.races?.[2];
        return rate(row && {n:row.y,counts:[row.x]},0);
      }))],
    };
    const half = periodGroups(data,'half1','venue');
    const corners = options.cornerModel;
    const cornerAverage = score => average(score?.[3],score?.[0],'個');
    const cornerBenchmark = cornerAverage(corners?.baseline);
    return {
      periods: [footballMetric('上半場至少 1 球',half,data?.baseline?.[1],row => rate(row?.thresholds?.[0]?.[1],0))],
      parity: [footballMetric('全場合計為雙數',groups,data?.baseline?.[0],row => rate(row?.parity,0))],
      scores: [footballMetric('兩隊都進球',groups,data?.baseline?.[0],row => rate(row?.both,1))],
      corners: [{label:'場均總角球',venue:true,
        stats:[1,0].map(i => cornerAverage(corners?.sides[i]?.venue)),
        cornerPairs:[1,0].map(i => {
          const row = corners?.sides[i]?.venue;
          return row && {n:row[0],for:row[1].toFixed(2),against:row[2].toFixed(2)};
        }),
        benchmarks:[cornerBenchmark,cornerBenchmark]}],
    };
  }

  function bookLines(data,nba,market,{cornerModel} = {}) {
    const primary = markets.includes(market);
    const lines = books.map(([key,label]) => {
      const rows = primary ? currentOdds(marketRows(data,market,key),market,nba) : [];
      const content = primary ? (rows.some(row => hasLine(row.parts) || row.update) ?
        oddsTable(market,nba,'賽前盤口',rows) : missingLine) : cornerLines(cornerModel,key);
      return ['<span class="pa-book" data-pa-book="'+key+'">'+label+'</span>',content];
    });
    const row = (labels,content) => {
      return '<div class="pa-line'+(content === missingLine ? ' pa-line-missing' : '')+
        '"><div class="pa-line-heading"><span class="pa-book-labels">'+labels+'</span>'+
        '</div><div class="pa-line-content">'+
        (content === missingLine ? '<span class="pa-muted">'+content+'</span>' : content)+'</div></div>';
    };
    const noLines = lines.every(([,content]) => content === missingLine);
    return '<div class="pa-lines'+(noLines ? ' pa-lines-missing' : '')+'" data-pa-market="'+market+'">'+(noLines ?
      row(lines.map(([label]) => label).join(' '),missingLine) : lines.map(parts => row(...parts)).join(''))+'</div>';
  }

  function highlightOdds(data,nba,market) {
    return oddsTable(market,nba,'盤別',books.map(([book,label]) => ({
      label,book,parts:lineParts(marketRows(data,market,book).at(-1),market,nba),
    })));
  }

  function cornerLines(model,book) {
    if (book === 'taiwan') return missingLine;
    const line = model?.line;
    return [['全場',line?.full],['上半場',line?.half]].flatMap(([label,value]) => {
      const choices = [Number.isFinite(value?.total) && '大小 '+value.total+' 個',
        Number.isFinite(value?.spread) && globalThis.Phase1Detail.cornerHandicap(value.spread)].filter(Boolean);
      return choices.length ? [label+' '+choices.join('／')] : [];
    }).join('・') || missingLine;
  }

  function playBlock(data,names,nba,id,options,metrics,period) {
    const primary = markets.includes(id);
    const lines = primary || id === 'corners' ? bookLines(data,nba,id,options) : '';
    const charts = metrics.map(metric => insight(names,metric)).join('');
    const overview = id === 'spread' || id === 'total' ? venueCards(data,names,id,period) : '';
    return primary ? '<div class="pa-market-overview">'+lines+charts+overview+'</div>' : lines+charts;
  }

  function rankText(row,teams = row?.teams) {
    return Number.isInteger(row?.rank) ? '第 '+row.rank+' 名'+(Number.isInteger(teams) && teams >= row.rank ? '（共 '+teams+' 隊）' : '') : '';
  }

  function headerTeams(game,league,data,nba) {
    const team = i => {
      const side = data?.sides[i];
      if (!nba) {
        const row = side?.standings;
        if (!row) return [];
        const rank = rankText(row,row.teams ?? league.standings?.value?.length);
        const europe = league.id.startsWith('uefa.');
        if (europe && !rank) return [];
        const place = europe && game.stage !== 'league-phase' ? '聯賽階段 '+rank : rank;
        return [place,Number.isFinite(row.points) && '積分 '+row.points+' 分',Number.isInteger(row.n) && '已賽 '+row.n+' 場']
          .filter(Boolean);
      }
      const result = side?.scopes.season.periods.final.result;
      const rest = side?.rest;
      const injuries = side?.injuries;
      return [
        '戰績 '+(result?.n ? result.counts[0]+' 勝 '+result.counts[2]+' 負' : empty),
        '休息 '+(rest ? rest.days+' 天' : empty),
        rest?.streak ? '連'+sideLabels[sidesInOrder[i]]+' '+rest.streak+' 場' : '連續'+venueLabel[i]+' '+empty,
        '缺陣／待定 '+(injuries ? injuries.absent+'／'+injuries.uncertain+' 人' : empty),
      ];
    };
    const values = sidesInOrder.map((_,i) => team(i));
    return values.some(facts => facts.length) ? '<div class="pa-teams">'+values.map((facts,i) =>
      '<div class="pa-team-fact" data-pa-side="'+sidesInOrder[i]+'">'+facts.map(fact =>
        '<span>'+fact+'</span>').join('<span class="pa-fact-divider">・</span>')+'</div>').join('')+'</div>' : '';
  }

  function howToRead(nba,updatedAt) {
    const updated = stamp(updatedAt);
    return '<details data-pa-detail="how-to-read"><summary>閱讀說明</summary>'+(updated ? note(updated) : '')+'<ul>'+
      '<li><b>盤口</b>分運彩盤、國際盤。較早、最新依收錄時間排列，有收錄的更新時間列在賠率旁。</li>'+
      '<li><b>樣本</b>比例旁依序列出符合條件的場數、可計算的總場數。</li>'+
      '<li><b>圖表</b>橫條比較比例，點位比較場均。點圖以局部刻度放大差距，灰線標示平均。</li>'+
      '<li><b>接近平均</b>用於相差不超過 3 個百分點的比例。</li>'+
      '<li><b>場地</b>依區塊標示。'+(nba ? '各表依標示列出本季、主客場或近期紀錄。' :
        '聯賽平均按主場和客場分開比較。')+'</li>'+
      (nba ? '<li><b>聯盟主客隊</b>分開計算勝率。同分只計入總場數。</li>' : '')+
      '<li><b>累積中</b>表示樣本不足或資料待收錄。一般統計滿 5 場、部分分布滿 8 場、各場國際盤不讓分滿 10 場後顯示比例。</li>'+
      '<li><b>讓球與大小</b>每場用當時的國際盤。總場數含走盤，半過與半開大算半場，半走另外列出。</li>'+
      '<li><b>時間</b>只統計本場開賽前已完賽的紀錄。'+(nba ?
        '國際盤全場過盤與開大依含延長的終場比分結算。半場、單節只算四節。' :
        '足球全場為 90 分鐘含補時。')+'</li></ul></details>';
  }

  function periodSwitch(period) {
    return '<div class="pa-mode"><span id="pa-mode-label">全場統計</span><div class="seg" role="group" aria-labelledby="pa-mode-label">'+
      ['final','reg'].map(key => '<button type="button" data-pa-mode="'+key+'" aria-pressed="'+(key === period)+'">'+timeNames[key]+'</button>').join('')+
      '</div></div>';
  }

  function render(game,league,data,options = {}) {
    const nba = league.id === 'nba';
    if (data?.schema === 1) {
      // Older saved fixtures can still be used while the analysis files are regenerated.
      data = {...data,names:data.names.toReversed(),sides:data.sides.toReversed(),
        baseline:data.baseline?.map(pair => pair.toReversed())};
    }
    const names = sidesInOrder.map((side,i) => teamName(options.names?.[i] ?? data?.names[i] ?? game[side]?.name));
    const period = nba ? (options.period === 'reg' ? 'reg' : 'final') : 'full';
    const sections = nba ? basketballSections(data,names,options,period) : footballSections(data,names,options);
    const menu = '<div class="pa-nav-wrap"><nav class="pa-nav" aria-label="玩法目錄" tabindex="0">'+sections.map(([id,title]) =>
      '<a href="#'+escape(id)+'">'+title+'</a>').join('')+
      '<a class="pa-standings-link" href="?view=standings&amp;league='+encodeURIComponent(league.id)+'">積分榜 <span aria-hidden="true">›</span></a>'+
      '</nav><button class="pa-nav-next" type="button" aria-label="捲動玩法捷徑" hidden>更多 <span aria-hidden="true">›</span></button></div>';
    const kickoff = game.timeValid !== false && date(game.start);
    const [kickoffDate,kickoffTime] = kickoff ? kickoff.split(' ') : [];
    const clock = kickoff ? '<time datetime="'+escape(game.start)+'"><span>'+kickoffDate+'</span> '+kickoffTime+'</time> <span>開賽</span>' :
      '<span>時間待確認</span>';
    const fixture = /^\d+$/.test(game.odds?.taiwan?.code ?? '') &&
      '<strong class="pa-fixture-code">運彩編號 '+escape(game.odds.taiwan.code)+'</strong>';
    const matchDetails = [escape(options.venue),game.neutralSite && '<span class="pa-neutral">中立場</span>'].filter(Boolean).join('・');
    const meta = [leagueNames[league.id],stages[game.stage],statuses[game.status],fixture].filter(Boolean).join('・');
    const title = options.compact ? 'h2' : 'h1';
    const moneyline = moneylineMetric(data,nba,period);
    const highlights = '<section class="pa-highlights" aria-label="本場重點"><div class="pa-highlights-heading">'+
      '<h2>本場重點</h2>'+highlightUpdate(data)+'</div><ol role="list">'+markets.map(id => {
      const play = marketTitle(id,nba);
      return '<li role="listitem" data-pa-highlight="'+id+'"><div class="pa-highlight-odds"><a href="#'+id+'">'+play+'</a>'+
        highlightOdds(data,nba,id)+'</div>'+(id === 'moneyline' ? highlightTable(names,moneyline,play) :
          venueCards(data,names,id,period))+'</li>';
    }).join('')+'</ol></section>';
    const metrics = {...extraMetrics(data,nba,period,options),moneyline:[moneyline],spread:[],total:[]};
    const result = !options.compact && (options.result || ['live','final'].includes(game.status)) ?
      section('tab-live','比賽紀錄',nba ? '看本場各節及終場比分。' : '看本場比分及進球紀錄。',
        options.result || note(empty),options.result ? ' gd' : '') : '';
    return '<div class="pa-layout" data-pa-sport="'+(nba ? 'nba' : 'football')+'" data-pa-period="'+period+'"><header class="pa-header" data-pregame-section="header">'+
      '<p class="pa-match-meta">'+meta+'</p>'+
      '<'+title+' class="pa-matchup" aria-label="'+names.join(' 對 ')+'">'+matchupTeam(game.away,names[0],'away',nba)+
      ' <span class="pa-kickoff">'+clock+
      (matchDetails ? ' <span class="pa-kickoff-meta">'+matchDetails+'</span>' : '')+'</span> '+
      matchupTeam(game.home,names[1],'home',nba)+'</'+title+'>'+headerTeams(game,league,data,nba)+
      '<div class="pa-controls">'+howToRead(nba,data?.updatedAt)+(nba ? periodSwitch(period) : '')+'</div></header>'+
      menu+highlights+sections.map(([id,label,description,body]) => {
        const summary = id === 'tab-recent' ? recentSummary(data,names,period) :
          metrics[id] ? playBlock(data,names,nba,id,options,metrics[id],period) : '';
        const showCoverCaption = id === 'spread' &&
          data?.sides.some(side => hasSpreadRate(side.venueMarkets) || hasSpreadRate(side.oppositeVenueMarkets));
        return section(id,label,summary ? description : '',summary+
        detail('','',(summary ? '' : caption(description))+
          (showCoverCaption ? caption(nba ? coverCaption : coverCaption.replaceAll('讓分','讓球')) : '')+
          (id === 'corners' ? note('少數比賽的角球次數可能和別處看到的不同。') : '')+body,id+'-more'));
      }).join('')+result+'</div>';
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

  globalThis.Phase1Pregame = {render,caption,bottomDetail,watchShortcuts};
})();
