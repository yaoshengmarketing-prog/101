(() => {
  'use strict';

  const empty = '尚未收錄';
  const escape = value => String(value ?? '').replace(/[&<>"']/g,char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const ball = ['勝','和','負'];
  const segmentResults = ['領先','平手','落後'];
  const high = ['高於','等於','低於'];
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
  const split = ['全過','半過','走盤','半未過','未過'];
  const sidesInOrder = ['away','home'];
  const sideLabels = {away:'客',home:'主'};
  const nbaLogoKeys = {
    ATL:'atl',BOS:'bos',BKN:'bkn',CHA:'cha',CHI:'chi',CLE:'cle',DAL:'dal',DEN:'den',DET:'det',
    GS:'gs',HOU:'hou',IND:'ind',LAC:'lac',LAL:'lal',MEM:'mem',MIA:'mia',MIL:'mil',MIN:'min',
    NO:'no',NY:'ny',OKC:'okc',ORL:'orl',PHI:'phi',PHX:'phx',POR:'por',SAC:'sac',SA:'sa',
    TOR:'tor',UTAH:'utah',WSH:'wsh',GSW:'gs',NOP:'no',NYK:'ny',SAS:'sa',UTA:'utah',WAS:'wsh',
  };
  const sign = line => Number.isFinite(line) ? (line > 0 ? '+' : '')+line : '—';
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
  const count = (data,index,minimum = 5) => !data ? empty : data.n < minimum ? accumulating(data.n) :
    '<b>'+percent(data.counts[index],data.n)+'</b>';
  const value = (number,n,minimum = 5) => n == null ? empty : n < minimum ? accumulating(n) :
    number == null ? empty : '<b>'+decimalText(escape(number))+'</b><span class="pa-count">（'+n+' 場）</span>';
  const counts = (values,n) => values?.length ? values.map(number => value(number,n)).join('｜') : empty;
  const note = text => '<p class="pa-note">'+text+'</p>';
  const caption = text => text ? '<span class="pa-caption">'+escape(text)+'</span>' : '';
  const heading = (title,description,body) => '<div class="pa-box"><h3>'+title+'</h3>'+caption(description)+body+'</div>';
  const section = (id,title,description,body,className = '') => '<section class="pa-section'+className+'" id="'+
    escape(id)+'" data-pregame-section="'+escape(id)+'"><h2>'+title+'</h2>'+caption(description)+body+'</section>';
  const detail = (title,description,body,key = title) =>
    '<details data-pa-detail="'+escape(key)+'"><summary>'+title+caption(description)+'</summary>'+body+'</details>';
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
  const resultCaptions = {
    moneyline:'看比分哪隊較高或是否同分，對應不讓分。',
    spread:'看兩隊比分差，對應讓分。',
    total:'看兩隊合計得分落在哪個範圍，對應大小。',
  };

  function records(rows,nba,{keys = nba ? ['final','half1'] : ['full','half1'],meeting = false,link = true} = {}) {
    const dateCell = row => link && row.link ? '<a href="'+historyUrl(row)+'">'+date(row.start,false)+'</a>' : date(row.start,false);
    const headers = ['日期','賽事',meeting ? '隊伍場地' : '場地',...(meeting ? [] : ['對手']),
      ...keys.map(key => timeNames[key]),...(meeting ? [] : ['休息'])];
    return table(headers,rows.map(row => [dateCell(row),leagueNames[row.league] ?? empty,
      row.neutral ? '中立場' : row.side ? '客場' : '主場',...(meeting ? [] : [teamName(row.opponent)]),
      ...keys.map(key => pair(row.scores[key],meeting ? 0 : row.side)),
      ...(meeting ? [] : [Number.isInteger(row.rest) ? row.rest+' 天' : '—'])]),'pa-records');
  }

  function twoTeams(names,render) {
    return grid(...names.map((label,i) => heading(teamLabel(label,sidesInOrder[i]),'',render(i))));
  }

  function stats(names,groups,mode = 'score') {
    const units = mode === 'football' ? ['進球','失球','淨球差','總進球'] : ['得分','失分','淨分','合計'];
    return comparison(names,[
      ['有效場數',...groups.map(row => row ? counter(row.n) : empty)],
      ...['for','against','delta','total'].map((key,i) =>
        ['場均'+units[i],...groups.map(row => value(row?.[key],row?.n))]),
    ]);
  }

  function transitions(names,sideStats) {
    return note('橫列＝上半場、直欄＝全場。')+twoTeams(names,i => table(['上半場／全場',...segmentResults],segmentResults.map((label,j) =>
      [label,...segmentResults.map((_,k) => count(sideStats[i],j*3+k))])));
  }

  function fixed(names,rows,baseline) {
    const lines = rows.find(Array.isArray);
    if (!lines?.length) return note(empty);
    return comparison(names,lines.map(([line],j) => [goalThreshold(line),
      ...rows.map((group,i) => count(group?.[j]?.[1],0)+(baseline ? '<small>聯賽同場地平均 '+count(baseline[i]?.[j]?.[1],0)+'</small>' : ''))]));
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
  const formLabel = kind => ({draw:'三項',split:'兩項',three:'比分對照'}[kind] ?? '—');
  function classifyLabels(market,kind) {
    if (kind === 'split') return split;
    if (kind === 'draw') return ['讓球後主隊領先','讓球後同分','讓球後客隊領先'];
    if (market === 'total') return high;
    if (market === 'moneyline') return ball;
    return ['讓分後本隊領先','讓分後同分','讓分後對手領先'];
  }

  const marketRows = (data,market,book) => data?.current?.[market]?.[book] ?? [];
  function highlightUpdate(data) {
    const times = markets.flatMap(market => books.flatMap(([book]) =>
      marketRows(data,market,book).flatMap(row => [row.first,row.last])));
    const latest = Math.max(...times.map(Date.parse).filter(Number.isFinite));
    return stamp(Number.isFinite(latest) ? new Date(latest).toISOString() : data?.updatedAt);
  }
  const activeMarket = (data,market) => books.find(([book]) => {
    const row = marketRows(data,market,book).at(-1);
    return Number.isFinite(row?.line) && row.status !== 'suspended';
  });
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

  function marketBook(data,names,market,book,title,period) {
    const nba = period !== 'full';
    const current = marketRows(data,market,book);
    const sides = data?.sides.map(side => side.markets[market][book]);
    const periodIndex = period === 'final' ? 1 : 0;
    const play = marketTitle(market,nba);
    const measure = market === 'total' ? (nba ? '兩隊總分' : '兩隊總進球') : '歷史比分';
    const distributionRows = (() => {
      const sample = sides?.map(side => side.result[periodIndex]) ?? [null,null];
      const kinds = sample[0]?.kind;
      const original = ['three','draw','split'].flatMap(kind =>
        sample.some(row => row?.original.some(([format]) => format === kind)) ?
          [heading('歷史盤口（'+formLabel(kind)+'）','以各場賽前盤口計算'+play+'結果。',distributions(names,classifyLabels(market,kind),
            sample.map(row => row?.original.find(([format]) => format === kind)?.[1] ?? {n:0,counts:[]}),10))] : []);
      return heading(timeNames[period]+'資料場數','',comparison(names,[
        ['有盤口與比分',...sample.map(row => row ? counter(row.valid) : empty)],
        ['缺盤口',...sample.map(row => row ? counter(row.missing) : empty)],
        ...sample.some(row => row?.noScore) ? [['有盤口但缺比分',...sample.map(row => counter(row?.noScore))]] : [],
      ])+detail('用本場盤口比較歷史比分','以最新盤口與'+measure+'計算'+play+'結果。',
        (current.length && current.at(-1).status !== 'suspended' ?
          distributions(names,classifyLabels(market,kinds),sample.map(row => row?.replay))+
          (market === 'total' && !nba ? heading('總進球高／同／低','直接比較歷史總進球和本場球線。',distributions(names,high,sample.map(row => row?.high))) : '')+
          heading('與本場同盤口','',distributions(names,classifyLabels(market,kinds),sample.map(row => row?.sameLine),10)) :
        note(missingLine)),book+'-'+market+'-past')+original.join(''));
    })();
    const rows = onlySame => sides ? twoTeams(names,i => table(['日期','對手','場地',timeNames[period]+'比分','當時盤口','盤型','當時結果','按本場盤口','與本場同盤口'],
      sides[i].details.filter(row => !onlySame || row[5]).map(([index,line,kind,own,replay,same]) => {
        const game = data.sides[i].games[index];
        return [date(game.start,false),teamName(game.opponent),game.neutral ? '中立場' : game.side ? '客場' : '主場',
          pair(game.scores[period],game.side),Number.isFinite(line) ? (market === 'spread' ? sign(line) : line)+(nba ? ' 分' : ' 球') : kind ? '不讓分' : '—',
          formLabel(kind),classifyLabels(market,kind)[own[periodIndex]] ?? '—',
          classifyLabels(market,sides[i].result[periodIndex].kind)[replay[periodIndex]] ?? '—',same ? '是' : '—'];
      }),'pa-records')) : note(empty);
    const hasSame = sides?.some(side => side.details.some(row => row[5]));
    return heading(title,'',board(current,market,nba)+distributionRows+
      detail('逐場盤口與比分','比分以所列球隊在前，讓球或讓分以當場主隊為準。',rows(false),book+'-'+market+'-games')+
      (hasSame && market !== 'moneyline' ? detail('同盤口逐場比分','只列出賽前盤口與本場相同的比賽。',rows(true),book+'-'+market+'-same') : ''));
  }

  const marketBlock = (data,names,market,period) => grid(...books.map(([book,title]) =>
    marketBook(data,names,market,book,title,period)));

  function footballTeamTotals(data,names) {
    const rows = books.flatMap(([key,title]) => table(['盤別','隊伍','本場球線','高於','等於','低於'],
      data?.teamTotals?.[key].flatMap((lines,i) => lines.map(({line,replay}) =>
        [title,names[i],line+' 球',...high.map((_,j) => count(replay,j))])) ?? [],'pa-records'));
    return heading('本場隊伍大小','看各隊過去進球有幾場高於本場的隊伍球線，對應隊伍大小。',grid(...rows));
  }

  function missingMarket(types) {
    return detail('各玩法的賽前盤口','看下列玩法的盤口收錄情形。',table(['玩法','運彩盤','國際盤'],
      types.map(title => [title,empty,empty])));
  }

  function footballSections(data,names,options) {
    const full = periodGroups(data,'full','venue'), half = periodGroups(data,'half1','venue');
    const lower = periodGroups(data,'half2','venue');
    const baseline = data?.baseline;
    const sides = data?.sides;
    const scope = sides?.map(side => side.scopes.venue);
    const totals = (title,description,groups,labels) => heading(title,description,distributions(names,labels,groups.map(row => row?.totals)));
    const teamBenchmark = (index,key) => baseline?.[index].map(row => row[key]);
    const parity = groups => distributions(names,['雙數','單數'],groups.map(row => row?.parity));
    return [
      ['moneyline',marketTitle('moneyline',false),'全場賽果分為客勝、和局與主勝。',marketBlock(data,names,'moneyline','full')+
        grid(heading('客隊客場／主隊主場','看客隊在客場、主隊在主場的賽果與進失球，對應全場不讓分。',distributions(names,ball,full.map(row => row?.result))+stats(names,full,'football')),
          heading('本季賽事基準','看聯賽本季已賽場次的三種賽果各占多少，對應全場不讓分。',table(['賽果','本季已賽場次比例'],['主勝','和局','客勝'].map((label,i) =>
            [label,count(baseline?.[0][1].result,i)])))+
          heading('本季積分','看兩隊的排名和積分，補充全場不讓分的賽事背景。',comparison(names,['排名','積分','場均積分'].map((label,i) =>
            [label,...[0,1].map(side => {
              const row = sides?.[side].standings;
              return i === 0 ? rankText(row) || empty : i === 1 ? (row ? row.points+' 分（'+row.n+' 場）' : empty) : value(row?.perGame,row?.n);
            })]))))+
        detail('本季同場地逐場比分','逐場看客隊在客場、主隊在主場的比分，對應全場不讓分。',twoTeams(names,i => records(sides?.[i].games.filter(row => row.side === 1-i) ?? [],false)),'football-venue')],
      ['spread',marketTitle('spread',false),'三項盤包含讓球後同分，兩項盤的全過率只計全過場次。',marketBlock(data,names,'spread','full')+
        heading('比分球差','看各隊過去的進球減失球落在哪個範圍，對應全場讓球。',distributions(names,['負兩球以上','負一球','和局','勝一球','勝兩球以上'],full.map(row => row?.margin)))],
      ['total',marketTitle('total',false),'大球率是兩隊總進球超過本場球線的比例。',marketBlock(data,names,'total','full')+
        grid(heading('固定總進球門檻','看兩隊合計進球有幾場超過各個固定球線，對應全場大小。',fixed(names,full.map(row => row?.thresholds),teamBenchmark(0,'thresholds'))),
          heading('固定隊伍進球門檻','看各隊自己的進球有幾場超過各個固定球線，對應隊伍大小。',fixed(names,full.map(row => row?.teamThresholds),teamBenchmark(0,'teamThresholds'))))+
        footballTeamTotals(data,names)],
      ['periods','上半場與半全場','本季同場地的半場比分與半全場賽果。',grid(
        heading('上半場比分','看半場比分、領先場數和球差，對應上半場不讓分與讓球。',stats(names,half,'football')+
          distributions(names,segmentResults,half.map(row => row?.result))+
          distributions(names,['負兩球以上','負一球','平手','領先一球','領先兩球以上'],half.map(row => row?.margin))),
        heading('上半場固定門檻','看上半場總進球有幾場超過各個固定球線，對應上半場大小。',fixed(names,half.map(row => row?.thresholds),teamBenchmark(1,'thresholds'))+
          totals('上半場總進球','看上半場兩隊合計進了幾球，對應上半場總進球數。',half,['零球','一球','兩球','三球以上'])))+
        missingMarket(['上半場不讓分','上半場讓球','上半場大小','半全場'])+
        heading('半全場九格','看半場和全場各是領先、平手或落後，對應半全場。',transitions(names,scope?.map(row => row.transition) ?? []))+
        detail('下半場與進球較多時段','看下半場比分與哪個半場進球較多，對應下半場與進球較多半場玩法。',stats(names,lower,'football')+
          distributions(names,segmentResults,lower.map(row => row?.result))+
          distributions(names,['上半場較多','兩個半場相同','下半場較多'],scope?.map(row => row.moreGoals) ?? []),'football-half2')+
        detail('半場積分與逐場比分','看半場賽果換算的積分和每場比分，對應上半場不讓分與半全場。',table(['隊伍','已賽','半場積分'],data?.halfTable.map(([team,n,points]) =>
          [teamName(team),counter(n),value(points,n)]) ?? [],'pa-records')+
          twoTeams(names,i => records(sides?.[i].games ?? [],false,{keys:['full','half1','half2']})),'football-halves')],
      ['parity','單雙與總進球','本季同場地的合計進球數與單雙。',grid(
        heading('全場單雙','看全場總進球是單數或雙數的場次，對應全場單雙。',parity(full)),
        heading('上半場單雙','看上半場總進球是單數或雙數的場次，對應上半場單雙。',parity(half)))+
        totals('全場總進球分布','看全場每個總進球數出現幾次，對應全場總進球數。',full,['零球','一球','兩球','三球','四球','五球以上'])+
        missingMarket(['全場單雙','上半場單雙','全場總進球數'])],
      ['scores','比分與進球','本季同場地比分、兩隊進球及零失球。',grid(
        heading('正確比分','比分以當場主隊在前。',distributions(names,correct.slice(0,6),scope?.map(row => row.correct) ?? [])+
          detail('其餘比分場數','看其餘終場比分各出現幾場，對應正確比分。',comparison(names,correct.slice(6).map((label,i) =>
            [label,...[0,1].map(side => count(scope?.[side].correct,i+6))])),'football-correct')),
        heading('兩隊進球情況','看兩隊各自有沒有進球。',comparison(names,['兩隊都進球','讓對手沒進球','本隊沒進球'].map((label,i) =>
        [label,...full.map(row => count(row?.[['both','clean','noScore'][i]],1))]))))+
        detail('各隊主客場兩隊都進球','分主場和客場看雙方都有進球的場次，對應兩隊都進球。',comparison(names,['各自主場','各自客場'].map((label,j) =>
          [label,...[0,1].map(i => count(sides?.[i].bothByVenue[j],1))])),'football-both-venue')+
        missingMarket(['正確比分','兩隊都進球','讓對手沒進球'])],
      ['corners','角球','本季同場地的角球合計、得失與差距。',options.corners?.replace(
        /(>[^<>]*?)(累積中(?:（\d+ 場）| \d+ 場)?)(?=[^<>]*<)/g,'$1<span class="pa-muted">$2</span>') || note(empty)],
      ['tab-recent','交鋒與近況','兩隊歷史交鋒與各自近況。',commonHistory(data,names,false)+footballBackground(data,names,options)],
    ];
  }

  function commonHistory(data,names,nba,fullPeriod) {
    const keys = nba ? [fullPeriod,'half1','q1','q2','q3','q4'] : ['full','half1'];
    const recentKeys = nba ? [fullPeriod,'half1'] : keys;
    const meetings = data?.meetings ?? [];
    const sameLeague = meetings.filter(row => row.league === data?.league);
    const archived = data?.savedMeetings ?? [];
    const compare = '，可對照全場不讓分與大小。';
    return grid(heading('已收錄交鋒','看兩隊過去碰面的比分'+compare,note(meetings.length || archived.length ? '逐場比分以歷史主隊在前。' : empty)+
      detail('同賽事交鋒','看兩隊在同一賽事碰面時的比分'+compare,records(sameLeague,nba,{keys,meeting:true}),'meetings-same')+
      detail('同主客交鋒','看同一賽事且主客與本場相同的對戰比分'+compare,records(sameLeague.filter(row => row.side === 0),nba,{keys,meeting:true}),'meetings-venue')+
      detail('全部已收錄交鋒','看兩隊在各項賽事已收錄的對戰比分'+compare,records(meetings,nba,{keys,meeting:true})+
        (archived.length ? heading('較早已收錄紀錄','看較早收錄的兩隊交鋒終場比分'+compare,table(['日期','主隊','客隊','全場比分'],archived.map(row =>
          [escape(row[0]),teamName(row[1]),teamName(row[2]),pair(row.slice(3))]),'pa-records')) : ''),'meetings-all')),
    heading('各隊近況','看兩隊近期各自的對手與比分'+compare,
      detail('近 5 場','逐場看各隊最近五場的對手與比分'+compare,twoTeams(names,i => records(data?.sides[i].recent.slice(0,5) ?? [],nba,{keys:recentKeys})),'recent-5')+
      detail('近 10 場','逐場看各隊最近十場的對手與比分'+compare,twoTeams(names,i => records(data?.sides[i].recent ?? [],nba,{keys:recentKeys})),'recent-10')))+
      detail('已收錄後續賽程','看接下來的出賽時間、場地與對手，補充全場玩法的背景。',twoTeams(names,i => table(['開賽','賽事','場地','對手'],(data?.sides[i].next ?? []).map(row =>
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
        (previous ? heading('上一場已收錄先發','看上一場有名單紀錄的先發球員，補充球員玩法的背景。',note(date(previous.at,false))+
          '<ul>'+previous.players.map(player => '<li>'+name(player,true)+'</li>').join('')+'</ul>') : '');
    });
  }

  function footballBackground(data,names,options) {
    const sides = data?.sides;
    return detail('比賽背景、先發與傷停','看兩隊的休息天數、先發與缺陣情況，補充全場玩法的背景。',comparison(names,[
      ['休息天數',...[0,1].map(i => sides?.[i].rest ? sides[i].rest.days+' 天' : empty)],
      ['開賽前七天場次',...[0,1].map(i => sides?.[i].rest ? counter(sides[i].rest.week) : empty)],
    ])+heading('先發陣容','看本場已公布的先發球員和陣型，補充全場玩法的背景。',lineups(data,names))+'<div class="pa-injuries">'+
      heading('傷停與停賽','看傷停與出賽待定的球員，補充全場玩法背景。',twoTeams(names,i => injuryList(sides?.[i].injuries)))+'</div>'+
      heading('已賽預期進失球','看已賽射門機會換算的進失球數，補充全場大小的背景。',comparison(names,['本季','同場地','近五場'].map((label,j) => [label,...[0,1].map(i => {
        const row = sides?.[i].expected[j];
        return row ? counts(row.values,row.n) : empty;
      })]))+note('同一欄依序為場均預期進球、場均預期失球。'))+
      heading('裁判與進球方式','看執法裁判和過去的進球方式，補充全場大小的背景。',note(empty))+(options.context ?? ''),'football-background')+
      detail('本隊先進球後的結果','看各隊先進球的場次最後是什麼賽果，可對照先進球與全場不讓分。',distributions(names,ball,[0,1].map(i => sides?.[i].scopes.season.firstGoal))+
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
      detail('傷兵名單','看球員缺陣、待定或回歸時間，補充球員玩法的背景。',twoTeams(names,i => injuryList(data?.sides[i].injuries)),'nba-injuries');
  }

  function fullScope(data,names,market,scope,period) {
      const rows = periodGroups(data,period,scope);
      if (market === 'moneyline') return heading(timeNames[period],resultCaptions.moneyline,
        distributions(names,['勝','同分','負'],rows.map(row => row?.result))+stats(names,rows));
      if (market === 'spread') return heading(timeNames[period],resultCaptions.spread,comparison(names,[
        ['場均淨分',...rows.map(row => value(row?.delta,row?.n))],
        ...['五分內','六至十分','十一分以上'].map((label,i) => [label,...rows.map(row => count(row?.close,i))]),
        ['曾進入延長',...[0,1].map(i => count(data?.sides[i].scopes[scope].overtime,1))],
      ]));
      return heading(timeNames[period],resultCaptions.total,comparison(names,[['總分中位數',...rows.map(row => value(row?.median,row?.n,8))],
        ['場均總分',...rows.map(row => value(row?.total,row?.n,8))]])+
        distributions(names,['199 分以下','200–214 分','215–229 分','230–244 分','245 分以上'],rows.map(row => row?.totals),8));
  }

  function basketballPeriods(data,names,fullPeriod) {
    const render = period => {
      const rows = periodGroups(data,period);
      return heading(timeNames[period],'看這個時段的得失分和領先場數。',
        (nbaPeriods.indexOf(period) >= 2 ? insight(names,nbaAverage(data,period,'total')) : '')+
        stats(names,rows)+distributions(names,segmentResults,rows.map(row => row?.result))+
        detail('分差與總分分布','看這個時段的分差和合計得分各落在哪個範圍，對應分段讓分與大小。',distributions(names,['負十一分以上','負六至十分','負一至五分','平手',
          '領先一至五分','領先六至十分','領先十一分以上'],rows.map(row => row?.margin))+
          distributions(names,period.startsWith('half') ?
            ['99 分以下','100–109 分','110–119 分','120–129 分','130 分以上'] :
            ['49 分以下','50–54 分','55–59 分','60–64 分','65 分以上'],rows.map(row => row?.totals),8),
        'distribution-'+period)+missingMarket([timeNames[period]+'不讓分',timeNames[period]+'讓分',timeNames[period]+'大小']));
    };
    const details = data?.sides.map(side => side.nba);
    return grid(render('half1'),render('q1'))+
      detail('下半場與第二至第四節','看較後時段的比分和得分分布，對應這些時段的不讓分、讓分與大小。',grid(...nbaPeriods.slice(2).map(render)),'nba-periods-more')+
      detail('半場到全場','看上半場與全場比分領先、平手或落後的搭配。',heading(timeNames[fullPeriod],'',
        transitions(names,data?.sides.map(side => side.scopes.season.transition[nbaAll.indexOf(fullPeriod)]) ?? [])),
      'nba-halftime-transitions')+
      detail('首節占比與最大領先','看首節得分占全場多少，以及比賽中一度領先幾分，可對照首節大小與最大領先。',comparison(names,[
        ['首節得分占全場總分的平均比例（'+timeNames[fullPeriod]+'）',...sidesInOrder.map((_,i) => {
          const shares = (data?.sides[i].games ?? []).flatMap(({scores}) => {
            const full = scores[fullPeriod]?.reduce((a,b) => a+b,0);
            return full > 0 && scores.q1 ? [100*(scores.q1[0]+scores.q1[1])/full] : [];
          });
          return shares.length >= 5 ? value((shares.reduce((a,b) => a+b,0)/shares.length).toFixed(1)+'%',shares.length) : accumulating(shares.length);
        })],
        ['首節場均淨分',...([0,1].map(i => value(Number(details?.[i].firstQuarter.values[1]),details?.[i].firstQuarter.count)))],
      ])+['本季','近十場'].map((title,j) => heading(title,'看'+title+'有幾場一度領先到各個分數，對應最大領先。',comparison(names,[
        ['本隊平均最大領先',...[0,1].map(i => value(details?.[i].lead[j].mean,details?.[i].lead[j].n))],
        ...['五分內','六至十分','十一至十五分','十六至二十分','二十一分以上'].map((label,k) =>
          [label,...[0,1].map(i => count(details?.[i].lead[j] && {n:details[i].lead[j].n,counts:details[i].lead[j].bins},k))]),
        ...[10.5,12.5,15.5,17.5,20.5].map((line,k) => ['任一隊曾領先超過 '+line+' 分',...[0,1].map(i => {
          const row = details?.[i].lead[j];
          return count(row && {n:row.n,counts:[row.thresholds[k][1]]},0);
        })]),
      ]))).join(''),'nba-leads')+
      detail('各節逐場比分','逐場看半場、各節和終場比分，對應分段不讓分、讓分與大小。',twoTeams(names,i => records(data?.sides[i].games ?? [],true,{keys:['half1','q1','q2','half2','q3','q4','reg','final']})),
        'nba-period-games');
  }

  function teamScoreParity(data,names,parity,fullPeriod) {
    return [fullPeriod,...nbaPeriods].map((period,i) => {
      const rows = periodGroups(data,period);
      const bounds = nbaAll.includes(period) ? ['99 分以下','100–109 分','110–119 分','120–129 分','130 分以上'] :
        period.startsWith('half') ? ['44 分以下','45–49 分','50–54 分','55–59 分','60 分以上'] :
          ['19 分以下','20–24 分','25–29 分','30–34 分','35 分以上'];
      const body = parity ? distributions(names,['合計雙數','合計單數','本隊雙數','本隊單數'],
        rows.map(row => row && {n:row.n,counts:[...row.parity.counts,...row.teamParity.counts]})) :
        comparison(names,[
          ['本隊場均得分',...rows.map(row => value(row?.for,row?.n))],
          ['對手場均失分',...rows.map(row => value(row?.against,row?.n))],
        ])+distributions(names,bounds,rows.map(row => row?.teamScores));
      const description = parity ? '看這個時段的兩隊總分和各隊得分是單數或雙數。' :
        '看這個時段各隊的得分與對手的失分。';
      return i === 0 ? heading(timeNames[period],description,body) :
        detail(timeNames[period],description,insight(names,parity ? nbaParity(data,period) : nbaAverage(data,period,'team'))+
          body,(parity ? 'parity-' : 'team-score-')+period);
    }).join('');
  }

  function marginBands(data,names,period) {
    const ranges = ['1–5 分','6–10 分','11–15 分','16–20 分','21–25 分','26 分以上'];
    const rows = periodGroups(data,period);
    return heading(timeNames[period],'看這個時間點比分較高的一隊多了幾分。',comparison(names,[
        ...ranges.map((label,i) => ['本隊勝 '+label,...rows.map(row => count(row?.winning,i))]),
        ['同分',...rows.map(row => count(row?.winning,6))],
        ...ranges.map((label,i) => ['對手勝 '+label,...rows.map(row => count(row?.winning,i+7))]),
      ]));
  }

  function basketballOpening(data,names) {
    const side = data?.sides.map(row => row.nba);
    const read = (row,index,minimum = 5) => row?.y < minimum ? accumulating(row.y) : row ?
      count({counts:[row.x],n:row.y},index,minimum)+(row.missing ? '<small>缺紀錄 '+counter(row.missing)+'</small>' : '') : empty;
    const races = comparison(names,[10,15,20].map((score,j) => ['先得 '+score+' 分',...[0,1].map(i =>
      read(side?.[i].opening.races[j],0))]).concat([['先得 40 分',empty,empty]]));
    const opening = comparison(names,[
      ['開場跳球取得球權','tip'],['取得跳球球權後先得分','afterTip'],['全場取得首分','first'],
      ['全場投進第一球','firstGoal'],['本隊首次出手命中','teamShot'],['全場首次出手命中','gameShot'],['全場末次得分','last'],
    ].map(([label,key]) => [label,...[0,1].map(i => read(side?.[i].opening[key],0))]));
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
    return races+detail('跳球、首分與首次出手','看誰先拿到球、先得分或先投進，對應首分與首球。',opening+jumpers,'nba-opening')+
      detail('先達門檻逐場紀錄','逐場看哪隊先到各個分數門檻，對應先得分。',twoTeams(names,i => table(['日期','對手','先得 10 分','先得 15 分','先得 20 分'],
        (data?.sides[i].games ?? []).map(row => [date(row.start,false),teamName(row.opponent),...(row.race ?? ['—','—','—'])]),'pa-records')),
      'nba-opening-games');
  }

  function playerRecords(data,names) {
    return twoTeams(names,i => (data?.sides[i].nba?.players ?? []).map(player =>
      detail(name(player.name,true)+'・本季出賽 '+player.count+' 場','看這位球員的上場時間和得分等紀錄，對應球員數據玩法。',
        table(['日期','對手','分鐘','身分','得分','助攻','籃板','三分命中','投籃出手','三分出手'],
          player.recent.map(([at,opponent,minutes,starter,...stats]) =>
            [date(at,false),teamName(opponent),escape(minutes),starter ? '先發' : '替補',...stats]),'pa-records')+
        (player.absent.length ? heading('近場未出賽','看這位球員近期缺席的比賽，補充球員玩法的背景。',table(['日期','對手'],player.absent.map(([at,opponent]) =>
          [date(at,false),teamName(opponent)]))) : '')+
        (player.medians ? table(['本季中位數','得分','助攻','籃板','三分命中'],[['數值',...player.medians]],'pa-records')+
          table(['本季得分分位','下四分位','中位數','上四分位'],[['分數',...player.quartiles]],'pa-records')+
          table(['參考門檻','高於','等於','低於'],player.thresholds.map(([line,...counts]) =>
            [line,...counts.map((_,i) => count({n:player.count,counts},i))]),'pa-records') :
          note('本季得分分布・'+accumulating(player.count))),player.name)).join('') || note(empty));
  }

  function basketballSections(data,names,options,period) {
    const fullCaptions = {
      moneyline:'直接比較兩隊全場得分。',
      spread:'按本場讓分加減全場比分，再比較兩隊。',
      total:'大分率是兩隊總分超過本場分數線的比例。',
    };
    const full = markets.map(market => [market,marketTitle(market,true),fullCaptions[market],
      marketBlock(data,names,market,period)+
      heading('本季各場地合計','',fullScope(data,names,market,'season',period))+
      detail('客隊客場與主隊主場','看兩隊在各自對應場地的全場比分統計。',fullScope(data,names,market,'venue',period),'nba-'+market+'-venue')+
      detail('近 10 場','看兩隊最近十場的全場比分統計。',fullScope(data,names,market,'recent',period),'nba-'+market+'-recent')+
      (market === 'total' ? detail('節奏與攻守技術統計','看兩隊的回合數和每百回合得失分，補充全場大小的背景。',comparison(names,[
        ...['每 48 分鐘估計回合','每百回合得分','每百回合失分'].map((label,k) => [label,...[0,1].map(i =>
          value(data?.sides[i].nba.efficiency.values[k]?.toFixed(1),data?.sides[i].nba.efficiency.count))]),
        ...['投籃出手','罰球出手','進攻籃板','失誤'].map((label,k) => ['場均'+label,...[0,1].map(i =>
          value(data?.sides[i].nba.box.values[k],data?.sides[i].nba.box.n))]),
      ])+note('回合以投籃出手、失誤、部分罰球及進攻籃板估算。'),'nba-pace') : '')]);
    return [
      ['rest','休息與傷兵','開賽前各隊的休息、連續出賽與傷停。',basketballRest(data,names)],...full,
      ['tab-periods','半場與各節','本季半場及各節得分，只算正規時間。',basketballPeriods(data,names,period)],
      ['team-score','隊伍得分','本季各隊得分與對手失分。',teamScoreParity(data,names,false,period)+missingMarket(['隊伍大小'])],
      ['parity','單雙','本季兩隊合計與單隊得分的單雙。',teamScoreParity(data,names,true,period)+missingMarket(['全場單雙','隊伍單雙','分段單雙'])],
      ['margin','勝分差','本季全場較高比分與較低比分的差距。',marginBands(data,names,period)+missingMarket(['勝分差'])],
      ['highest','最高分節','本季第一至第四節的兩隊合計得分。',distributions(names,['首節','第二節','第三節','第四節','最高並列'],
        [0,1].map(i => data?.sides[i].scopes.season.highest),8)+
        detail('最高分節逐場明細','逐場看哪一節合計得分最高，對應最高分節。',twoTeams(names,i => table(['日期','對手','最高節次'],
          (data?.sides[i].games ?? []).map(row => [date(row.start,false),teamName(row.opponent),
            row.highest?.map(index => timeNames['q'+(index+1)]).join('、') || empty]),'pa-records')),'highest-games')+
        missingMarket(['最高分節'])],
      ['tab-open','先得分','本季各隊首分與先達得分門檻的場次。',basketballOpening(data,names)+missingMarket(['先得分'])],
      ['tab-recent','交鋒與近況','兩隊歷史交鋒與各自近況。',commonHistory(data,names,true,period)],
      ['tab-lineup','陣容','本場先發、陣容異動與球員紀錄。',lineups(data,names)+(options.changes ?? '')+
        '<div id="tab-players">'+detail('球員逐場與本季分布','看球員近期表現和本季數據分布，對應球員數據玩法。',playerRecords(data,names),'nba-players')+'</div>'],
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
    label,stats:groups.map(read),benchmarks:(baseline ?? [null,null]).map(read),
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
    const label = timeNames[period]+(team ? '・單隊場均得分' : '・兩隊合計場均');
    return nbaMetric(label,groups.map(row => average(row?.[team ? 'for' : 'total'],row?.n,'分')),
      average(benchmark?.[key],benchmark?.n,'分'));
  };
  const nbaParity = (data,period) => nbaMetric(timeNames[period]+'・兩隊合計為雙數',
    periodGroups(data,period).map(row => rate(row?.parity,0)),rate(data?.leagueAverages?.[period]?.parity,0));

  const venueLabel = ['客場','主場'];
  const venueScope = '各隊本季同場地紀錄，客隊看客場、主隊看主場。';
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

  function highlightTable(names,metric,play,period) {
    const hasBenchmarks = benchmarkRows(metric).length > 0;
    const stat = value => statText(value,missingAverage(metric),false);
    const hint = metric.lineHint ? ' <span class="pa-highlight-line">'+escape(metric.lineHint)+'</span>' : '';
    const header = ['隊伍',metric.column+hint,...(metric.draws ? ['和局率'] : []),...(hasBenchmarks ? [leagueName(metric)] : [])];
    const range = metric.bookLabel ? '本場'+metric.bookLabel+'，'+(metric.nba ? timeNames[period] : '同場地') :
      metric.nba ? '各場地合計，'+timeNames[period] : '客隊看客場、主隊看主場';
    const summary = '本季歷史'+(metric.average ? '數據' : '比例')+'，非本場機率・'+range+'。';
    return '<table class="pa-highlight-comparison" aria-label="'+escape(metric.label)+'"><caption>'+
      '<strong class="pa-highlight-history-title">'+play+'歷史比較</strong>'+caption(summary)+'</caption><thead><tr>'+
      header.map(label => '<th scope="col">'+label+'</th>').join('')+'</tr></thead><tbody>'+
      names.map((label,i) => {
        const benchmark = metric.benchmarks[i];
        const averageName = metric.benchmarkLabels && hasStat(benchmark) ? '<small>'+['客隊','主隊'][i]+'</small> ' : '';
        return '<tr class="pa-highlight-team"><th scope="row">'+teamLabel(label,sidesInOrder[i])+'</th><td>'+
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
    const stats = [...metric.stats,...metric.benchmarks];
    const values = stats.filter(hasStat).map(stat => stat.number);
    const dot = stats.find(stat => stat && stat.hits === undefined);
    const benchmark = rows.length === 1 && hasStat(rows[0][1]) ? rows[0][1].number : null;
    const ticks = dot && values.length ? dotTicks(values,benchmark,dot) : null;
    const minimum = ticks?.[0] ?? 0;
    const limit = ticks?.at(-1) ?? 100;
    const position = number => 100*(number-minimum)/(limit-minimum);
    const marker = dot && benchmark !== null ? '<i style="--pa-position:'+position(benchmark)+'%"></i>' : '';
    const bar = stat => '<span class="pa-track" aria-hidden="true"><span class="pa-scale">'+marker+
      '<span class="pa-mark"'+(!dot && stat.number === 0 ? ' data-pa-zero' : '')+
      ' style="--pa-position:'+position(stat.number)+'%"></span></span></span>';
    const row = (label,stat,attributes,relative = '',fallback,averageSample = false) => {
      const sampleInLabel = dot && averageSample && hasStat(stat);
      const value = statText(stat,fallback,true,!sampleInLabel);
      if (sampleInLabel) label += '<span class="pa-stat-sample">（'+stat.n+' 場）</span>';
      return '<div class="pa-bar-row" '+attributes+'><span class="pa-bar-label">'+label+'</span>'+
        (hasStat(stat) ? bar(stat) : '')+
        '<span class="pa-bar-value"><span class="pa-stat-group">'+value+'</span>'+comparisonLabel(relative)+'</span></div>';
    };
    return '<div class="pa-comparison"'+(dot ? ' data-pa-dot' : '')+'><h3>'+metric.label+
      (ticks ? ' <small class="pa-axis-unit">刻度（'+dot.unit+'）</small>' : '')+'</h3>'+
      (ticks ? '<div class="pa-chart-axis" aria-hidden="true"><span class="pa-ticks">'+
        ticks.map(tick => '<span>'+tick+'</span>').join('')+'</span></div>' : '')+
      names.map((label,i) => row(teamLabel(label,sidesInOrder[i]),metric.stats[i],
        'data-pa-side="'+sidesInOrder[i]+'"',compared(metric.stats[i],metric.benchmarks[i]),metric.nba ? '累積中' : empty)).join('')+
      rows.map(([label,stat]) => row(label,stat,'data-pa-average','',missingAverage(metric),true)).join('')+
      (marker ? '<p class="pa-chart-legend">｜＝'+leagueName(metric)+'</p>' : '')+'</div>';
  }

  function primaryMetrics(data,nba,period,market) {
    const groups = periodGroups(data,period,nba ? 'season' : 'venue');
    const baseline = data?.baseline?.[0];
    const source = activeMarket(data,market);
    const book = source?.[0], line = book && marketRows(data,market,book).at(-1);
    const nbaBaseline = data?.leagueAverages?.[period];
    const seasonMode = timeNames[period];
    const seasonScope = '本季各場地合計，'+(period === 'final' ? '含延長賽' : '只算四節')+'。';
    if (market === 'moneyline') return nba ? {
      ...nbaVenueMetric('本季勝率（'+seasonMode+'）',groups.map(row => rate(row?.result,0)),nbaBaseline?.result),
      column:'本季勝率',scope:seasonScope,
    } : {
      ...footballMetric('本季同場地勝率',groups,baseline,row => rate(row?.result,0)),
      column:'本季勝率',scope:venueScope,draws:groups.map(row => rate(row?.result,1)),
    };

    const replay = book && data?.sides.map(side => side.markets[market][book].result.find(row => row.period === period));
    if (market === 'spread') {
      if (!line) return nba ? {
        ...nbaVenueMetric('分差在 5 分內（'+seasonMode+'）',groups.map(row => rate(row?.close,0))),
        column:'5 分內比例',scope:seasonScope,
      } : {
        ...footballMetric('同場地多進至少 2 球',groups,baseline,row => rate(row?.margin,4)),
        column:'多進至少 2 球',scope:venueScope,
      };
      const stats = replay.map((row,i) => rate(row?.replay,row?.kind === 'draw' && i === 0 ? 2 : 0));
      const column = nba ? '讓分後領先率' : isThreeWay(line) ? '讓球後領先率' : '讓球全過率';
      const label = column+'（'+source[1]+(nba ? '，'+seasonMode : '')+'）';
      const scope = '以本場'+source[1]+'回算'+(nba ? '本季比分（'+seasonMode+'）' : '本季同場地比分')+'。';
      const lineHint = '按'+lineLabel(line,market,nba)+'回算';
      const bookLabel = source[1];
      const spreadBaseline = nbaBaseline?.spread?.[book];
      return nba ? {...nbaVenueMetric(label,stats,
        spreadBaseline?.line === line.line ? spreadBaseline : null),column,scope,lineHint,bookLabel} : {
        label,column,scope,lineHint,bookLabel,stats,benchmarks:stats.map((_,i) =>
          rate(data?.lineBaseline?.spread?.[book]?.[i],0)),
      };
    }

    if (!line) return nba ? {...nbaAverage(data,period,'total'),column:'場均總分',scope:seasonScope,average:true} : {
      ...footballMetric('同場地場均總進球',groups,baseline,row => average(row?.total,row?.n,'球')),
      column:'場均總進球',scope:venueScope,average:true,
    };
    const stats = replay.map(row => rate(row?.high,0));
    const column = nba ? '大分率' : '大球率';
    const threshold = '超過 '+lineLabel(line,market,nba);
    const lineHint = '（'+threshold+'）';
    const bookLabel = source[1];
    const label = column+'（'+source[1]+'，'+(nba ? threshold+'，'+seasonMode : (Math.floor(line.line)+1)+' 球以上')+'）';
    const scope = (nba ? '本季總分' : '本季同場地總進球')+'超過本場'+source[1]+'門檻的比例'+
      (nba ? '（'+seasonMode+'）' : '')+'。';
    if (nba) return {...nbaMetric(label,stats,rate(nbaBaseline?.over?.[book],0)),column,scope,lineHint,bookLabel};
    const benchmark = data?.lineBaseline?.total?.[book] ??
      baseline?.[0]?.thresholds?.find(([point]) => Math.floor(point) === Math.floor(line.line))?.[1];
    return {label,column,scope,lineHint,bookLabel,stats,benchmarks:[rate(benchmark,0),rate(benchmark,0)]};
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
      corners: [{label:'角球合計場均（客場／主場）',
        stats:[1,0].map(i => cornerAverage(corners?.sides[i]?.venue)),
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

  function coverage(data,market) {
    const games = new Set(data?.sides.flatMap(side => side.games.map(row => row.id)));
    return table(['盤別','已收錄歷史盤口','狀態'],books.map(([book,label]) => {
      const recorded = new Set(data?.sides.flatMap(side => side.markets[market][book].details
        .flatMap(([i,,kind]) => kind ? [side.games[i].id] : []))).size;
      return [label,recorded+'／'+games.size+' 場',recorded < 10 ? accumulating() : '—'];
    }),'pa-coverage');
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

  function playBlock(data,names,nba,id,options,metrics) {
    const primary = markets.includes(id);
    const lines = primary || id === 'corners' ? bookLines(data,nba,id,options) : '';
    const charts = metrics.map(metric => insight(names,metric)).join('');
    return primary ? '<div class="pa-market-overview">'+lines+charts+'</div>' : lines+charts;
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
    return detail('閱讀說明','',(updated ? note(updated) : '')+'<ul>'+
      '<li><b>盤口</b>分運彩盤、國際盤。較早、最新依收錄時間排列，有收錄的更新時間列在賠率旁。</li>'+
      '<li><b>樣本</b>比例旁依序列出符合條件的場數、可計算的總場數。</li>'+
      '<li><b>圖表</b>橫條比較比例，點位比較場均。點圖以局部刻度放大差距，灰線標示平均。</li>'+
      '<li><b>接近平均</b>用於相差不超過 3 個百分點的比例。</li>'+
      '<li><b>場地</b>依區塊標示。'+(nba ? '本季統計合計各場地，展開可查客隊客場與主隊主場。' :
        '足球多數比較取客隊客場、主隊主場，聯賽同場地平均也按此比較。')+'</li>'+
      (nba ? '<li><b>聯盟主客隊</b>分開計算勝率和讓分後領先率。同分只計入總場數。</li>' : '')+
      '<li><b>累積中</b>表示樣本不足或資料待收錄。一般統計滿 5 場、部分分布滿 8 場、歷史盤口滿 10 場後顯示比例。收錄進度以比賽計算，兩隊交手只算一場。</li>'+
      '<li><b>時間</b>只統計本場開賽前已完賽的紀錄。'+(nba ?
        '運彩全場玩法含延長賽；半場、單節不含。切換只影響全場統計，盤口依玩法列出。' :
        '足球全場為 90 分鐘含補時。')+'</li></ul>','how-to-read');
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
        baseline:data.baseline?.map(pair => pair.toReversed()),
        teamTotals:data.teamTotals && Object.fromEntries(books.map(([book]) => [book,data.teamTotals[book].toReversed()]))};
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
    const primary = Object.fromEntries(markets.map(market => [market,primaryMetrics(data,nba,period,market)]));
    const highlights = '<section class="pa-highlights" aria-label="本場重點"><div class="pa-highlights-heading">'+
      '<h2>本場重點</h2>'+highlightUpdate(data)+'</div><ol role="list">'+markets.map(id => {
      const play = marketTitle(id,nba);
      return '<li role="listitem" data-pa-highlight="'+id+'"><div class="pa-highlight-odds"><a href="#'+id+'">'+play+'</a>'+
        highlightOdds(data,nba,id)+'</div>'+highlightTable(names,primary[id],play,period)+'</li>';
    }).join('')+'</ol></section>';
    const metrics = {...extraMetrics(data,nba,period,options),...Object.fromEntries(markets.map(id => [id,[primary[id]]]))};
    if (nba && activeMarket(data,'total')) metrics.total.push(nbaAverage(data,period,'total'));
    const result = !options.compact && (options.result || ['live','final'].includes(game.status)) ?
      section('tab-live','比賽紀錄',nba ? '看本場各節和終場的實際比分。' : '看本場實際比分和進球紀錄。',
        options.result || note(empty),options.result ? ' gd' : '') : '';
    return '<div class="pa-layout" data-pa-sport="'+(nba ? 'nba' : 'football')+'" data-pa-period="'+period+'"><header class="pa-header" data-pregame-section="header">'+
      '<p class="pa-match-meta">'+meta+'</p>'+
      '<'+title+' class="pa-matchup" aria-label="'+names.join(' 對 ')+'">'+matchupTeam(game.away,names[0],'away',nba)+
      ' <span class="pa-kickoff">'+clock+
      (matchDetails ? ' <span class="pa-kickoff-meta">'+matchDetails+'</span>' : '')+'</span> '+
      matchupTeam(game.home,names[1],'home',nba)+'</'+title+'>'+headerTeams(game,league,data,nba)+
      '<div class="pa-controls">'+howToRead(nba,data?.updatedAt)+(nba ? periodSwitch(period) : '')+'</div></header>'+
      menu+highlights+sections.map(([id,label,description,body]) => {
        const showPreview = metrics[id]?.some(metric => metric.stats.some(hasStat) || metric.benchmarks.some(hasStat)) ||
          markets.includes(id) && books.some(([book]) => marketRows(data,id,book).length) ||
          id === 'corners' && Boolean(options.cornerModel?.line);
        const subtitle = showPreview ? primary[id]?.scope ?? description : '';
        return section(id,label,subtitle,(metrics[id] ? playBlock(data,names,nba,id,options,metrics[id]) : '')+
        detail('展開','',(subtitle !== description ? caption(description) : '')+
          (!subtitle && primary[id]?.scope ? caption(primary[id].scope) : '')+
          (primary[id] ? coverage(data,id) : '')+
          (id === 'corners' ? note('角球次數以紀錄為準，少數場次可能與官方略有出入。') : '')+body,id+'-more'));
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

  globalThis.Phase1Pregame = {render,caption,watchShortcuts};
})();
