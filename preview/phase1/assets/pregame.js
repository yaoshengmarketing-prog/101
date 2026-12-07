(() => {
  'use strict';

  const empty = '尚未收錄';
  const escape = value => String(value ?? '').replace(/[&<>"']/g,char =>
    ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const ball = ['勝','和','負'];
  const segmentResults = ['領先','平手','落後'];
  const high = ['高於','等於','低於'];
  const books = [['taiwan','運彩盤'],['international','國際盤']];
  const markets = [['moneyline','不讓分'],['spread','讓分'],['total','大小']];
  const timeNames = {full:'全場',reg:'第四節末',final:'含延長終場',half1:'上半場',half2:'下半場',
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
  const teamLabel = (label,side) => '<span class="pa-team" data-pa-side="'+side+'">'+label+
    '<span class="pa-side-badge">'+sideLabels[side]+'</span></span>';
  const counter = n => '<span class="pa-count">'+(n ?? 0)+' 場</span>';
  const accumulating = n => '<span class="pa-muted">累積中</span> '+counter(n);
  const count = (data,index,minimum = 5) => !data ? empty : data.n < minimum ? accumulating(data.n) :
    '<b>'+data.counts[index]+'／'+data.n+' 場</b>';
  const value = (number,n,minimum = 5) => !Number.isFinite(number) && n == null ? empty :
    n < minimum ? accumulating(n) : number == null ? empty : '<b>'+escape(number)+'</b> '+counter(n);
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
    return '<table class="pa-table '+type+'"><thead><tr>'+headers.map((label,i) =>
      '<th scope="col"'+sideAttr(i)+'>'+label+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row => '<tr>'+row.map((cell,i) =>
      '<'+(i === rowHeader ? 'th scope="row"' : 'td')+sideAttr(i)+' data-pa-label="'+escape(headers[i].replace(/<[^>]+>/g,''))+'">'+
      (cell ?? '—')+(i === rowHeader ? '</th>' : '</td>')).join('')+'</tr>').join('')+'</tbody></table>';
  }
  const comparison = (names,rows) => table([teamLabel(names[0],'away'),'指標',teamLabel(names[1],'home')],
    rows.map(([label,away,home]) => [away,label,home]),'pa-compare',['away',null,'home']);
  const distributions = (names,labels,datasets,minimum = 5) =>
    comparison(names,labels.map((label,i) => [label,...datasets.map(data => count(data,i,minimum))]));
  const ratioNote = note('本季已賽場次比例以「符合場數／有效場數」表示。');
  const historyUrl = row => '?game='+encodeURIComponent(row.id);
  const fullKey = nba => nba ? 'final' : 'full';
  const resultCaptions = {
    moneyline:'看比分哪隊較高或是否同分，對應不讓分。',
    spread:'看兩隊比分差，對應讓分。',
    total:'看兩隊合計得分落在哪個範圍，對應大小。',
  };

  function records(rows,nba,{keys = nba ? ['reg','final','half1'] : ['full','half1'],meeting = false,link = true} = {}) {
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
    return twoTeams(names,i => table(['半場／全場',...segmentResults],segmentResults.map((label,j) =>
      [label,...segmentResults.map((_,k) => count(sideStats[i],j*3+k))])));
  }

  function fixed(names,rows,baseline) {
    const lines = rows.find(Array.isArray);
    if (!lines?.length) return note(empty);
    return comparison(names,lines.map(([line],j) => ['高於 '+line+' 球',
      ...rows.map((group,i) => count(group?.[j]?.[1],0)+(baseline ? '<small>聯賽同側 '+count(baseline[i]?.[j]?.[1],0)+'</small>' : ''))]));
  }

  function periodGroups(data,period,scope = 'season') {
    return [0,1].map(i => data?.sides[i]?.scopes[scope]?.periods[period]);
  }

  const lineLabel = (line,market,nba) => market === 'moneyline' ? (nba ? '兩項' : '主／和／客') :
    Number.isFinite(line?.line) ? (market === 'spread' ? '主隊 '+sign(line.line) : line.line)+(nba ? ' 分' : ' 球') : '—';
  const formLabel = kind => ({draw:'三項',split:'兩項',three:'比分對照'}[kind] ?? '—');
  function classifyLabels(market,kind) {
    if (kind === 'split') return split;
    if (kind === 'draw') return ['調整後主隊較多','調整後相同','調整後客隊較多'];
    if (market === 'total') return high;
    if (market === 'moneyline') return ball;
    return ['調整後本隊較多','調整後相同','調整後對手較多'];
  }

  function board(rows,market,nba,book) {
    const prices = market === 'total' ? [['over','大項賠率'],['under','小項賠率']] :
      [['home','主隊賠率'],...(nba ? [] : [['draw','和局賠率']]),['away','客隊賠率']];
    const cells = (row,label,at = row.last) => [label,lineLabel(row,market,nba),
      ...prices.map(([key]) => row.prices?.[key] != null ? row.prices[key].toFixed(2) : '—'),
      row.status === 'suspended' ? '暫停' : '已收錄',stamp(at) || '—'];
    if (!rows?.length) return note(empty);
    const headers = ['盤面紀錄','線位',...prices.map(([,label]) => label),'狀態','觀測時間'];
    const first = rows[0], last = rows.at(-1);
    const summary = [cells(first,first.phase === 'open' ? '開盤存檔' : first.phase ? '最近存檔' : '首次觀測',first.first)];
    if (last !== first || first.first && last.last !== first.first) {
      summary.push(cells(last,last.phase ? '最近存檔' : '最近觀測'));
    }
    return table(headers,summary,'pa-records')+(rows.length > 1 && !first.phase ? detail('盤面觀測明細',
      '看這個玩法的線位、賠率和記錄時間。',
      table(headers,rows.map(row => cells(row,stamp(row.first) || '觀測')), 'pa-records'),book+'-'+market+'-observed') : '');
  }

  function marketBook(data,names,market,book,title,nba) {
    const current = data?.current[market][book];
    const sides = data?.sides.map(side => side.markets[market][book]);
    const scopes = nba ? nbaAll : ['full'];
    const play = market === 'spread' && !nba ? '讓球' : markets.find(([key]) => key === market)[1];
    const measure = market === 'total' ? (nba ? '兩隊總分' : '兩隊總進球') : '歷史比分';
    const distributionRows = scopes.map((period,i) => {
      const sample = sides?.map(side => side.result[i]) ?? [null,null];
      const kinds = sample[0]?.kind;
      const original = ['three','draw','split'].flatMap(kind =>
        sample.some(row => row?.original.some(([format]) => format === kind)) ?
          [heading('各場原線・'+formLabel(kind),'看各場用當時的盤面算出的結果，對應'+play+'。',distributions(names,classifyLabels(market,kind),
            sample.map(row => row?.original.find(([format]) => format === kind)?.[1] ?? {n:0,counts:[]}),10))] : []);
      return heading(timeNames[period]+'・各場資料','看這個時段有多少場可以用原盤計算，對應'+play+'。',comparison(names,[
        ['原線有效場數',...sample.map(row => row ? counter(row.valid) : empty)],
        ['原線缺線場數',...sample.map(row => row ? counter(row.missing) : empty)],
        ...sample.some(row => row?.noScore) ? [['有線但缺比分',...sample.map(row => counter(row?.noScore))]] : [],
      ])+detail('本場門檻回看與各場原線','用本場盤面回看比分，再看有原盤的各場結果，對應'+play+'。',
        (current?.length && current.at(-1).status !== 'suspended' ?
          heading('按本場門檻回看','看用本場盤面重算'+measure+'後的場次分布，對應'+play+'。',distributions(names,classifyLabels(market,kinds),sample.map(row => row?.replay)))+
          (market === 'total' && !nba ? heading('單純比分高／同／低','直接比歷史總進球和本場球線，對應全場大小。',distributions(names,high,sample.map(row => row?.high))) : '')+
          heading('各場同線樣本','只看原線與本場相同的已賽結果，對應'+play+'。',distributions(names,classifyLabels(market,kinds),sample.map(row => row?.sameLine),10)) :
          note('本場可用線位'+empty))+original.join(''),book+'-'+market+'-'+period));
    });
    const rows = onlySame => sides ? twoTeams(names,i => table(['日期','對手','場地','比分','原線','盤型','原線結果','本場線回看','同線'],
      sides[i].details.filter(row => !onlySame || row[5]).map(([index,line,kind,own,replay,same]) => {
        const game = data.sides[i].games[index];
        const labels = classifyLabels(market,kind);
        const values = scopes.map(period => pair(game.scores[period],game.side));
        const replayText = replay.map((result,j) => result === null ? '—' :
          classifyLabels(market,sides[i].result[j].kind)[result]);
        return [date(game.start,false),teamName(game.opponent),game.side ? '客場' : '主場',values.join('｜'),
          Number.isFinite(line) ? sign(line) : kind ? '已收錄' : '—',formLabel(kind),
          own.map(result => labels[result] ?? '—').join('｜'),replayText.join('｜'),same ? '是' : '—'];
      }),'pa-records')) : note(empty);
    const hasSame = sides?.some(side => side.details.some(row => row[5]));
    return heading(title,'',board(current,market,nba,book)+distributionRows.join('')+
      detail('逐場盤面與比分','逐場看比分、當時的盤面和用本場盤面回算的結果，對應'+play+'。',rows(false),book+'-'+market+'-games')+
      (hasSame && market !== 'moneyline' ? detail('同線逐場篩選','逐場看原線與本場相同的比分，對應'+play+'。',rows(true),book+'-'+market+'-same') : ''));
  }

  const marketBlock = (data,names,market,nba) => grid(...books.map(([book,title]) =>
    marketBook(data,names,market,book,title,nba)));

  function footballTeamTotals(data,names) {
    const rows = books.flatMap(([key,title]) => table(['盤別','隊伍','本場球線','高於','等於','低於'],
      data?.teamTotals?.[key].flatMap((lines,i) => lines.map(({line,replay}) =>
        [title,names[i],line+' 球',...high.map((_,j) => count(replay,j))])) ?? [],'pa-records'));
    return heading('本場隊伍大小','看各隊過去進球有幾場高於本場的隊伍球線，對應隊伍大小。',grid(...rows));
  }

  function missingMarket(types) {
    return detail('本場分段與歷史原線','看下列玩法的本場盤面和各場原線收錄情形。',table(['玩法','運彩盤','國際盤'],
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
      ['moneyline','全場不讓分','看全場哪隊進球較多或是否和局，對應全場不讓分。',marketBlock(data,names,'moneyline',false)+ratioNote+
        grid(heading('客隊客場／主隊主場','看客隊在客場、主隊在主場的賽果與進失球，對應全場不讓分。',distributions(names,ball,full.map(row => row?.result))+stats(names,full,'football')),
          heading('本季賽事基準','看聯賽本季已賽場次的三種賽果各占多少，對應全場不讓分。',table(['賽果','本季已賽場次比例'],['主勝','和局','客勝'].map((label,i) =>
            [label,count(baseline?.[0][1].result,i)])))+
          heading('本季積分','看兩隊的排名和積分，補充全場不讓分的賽事背景。',comparison(names,['排名','積分','場均積分'].map((label,i) =>
            [label,...[0,1].map(side => {
              const row = sides?.[side].standings;
              return value(row?.[['rank','points','perGame'][i]],row?.n);
            })]))))+
        detail('本季同場地逐場比分','逐場看客隊在客場、主隊在主場的比分，對應全場不讓分。',twoTeams(names,i => records(sides?.[i].games.filter(row => row.side === 1-i) ?? [],false)),'football-venue')],
      ['spread','全場讓球','看比分加減讓球後哪隊較高或同分，對應全場讓球。',marketBlock(data,names,'spread',false)+
        heading('原始淨球差','看各隊過去的進球減失球落在哪個範圍，對應全場讓球。',distributions(names,['負兩球以上','負一球','和局','勝一球','勝兩球以上'],full.map(row => row?.margin)))],
      ['total','全場大小','看歷史總進球有幾場超過本場球線，對應全場大小。',marketBlock(data,names,'total',false)+
        grid(heading('固定總進球門檻','看兩隊合計進球有幾場超過各個固定球線，對應全場大小。',fixed(names,full.map(row => row?.thresholds),teamBenchmark(0,'thresholds'))),
          heading('固定隊伍進球門檻','看各隊自己的進球有幾場超過各個固定球線，對應隊伍大小。',fixed(names,full.map(row => row?.teamThresholds),teamBenchmark(0,'teamThresholds'))))+
        footballTeamTotals(data,names)],
      ['periods','上半場與半全場','看半場比分和全場賽果，對應上半場與半全場玩法。',grid(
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
      ['parity','單雙與總進球','看合計球數是幾球、是單或雙，對應總進球數與單雙。',grid(
        heading('全場單雙','看全場總進球是單數或雙數的場次，對應全場單雙。',parity(full)),
        heading('上半場單雙','看上半場總進球是單數或雙數的場次，對應上半場單雙。',parity(half)))+
        totals('全場總進球分布','看全場每個總進球數出現幾次，對應全場總進球數。',full,['零球','一球','兩球','三球','四球','五球以上'])+
        missingMarket(['全場單雙','上半場單雙','全場總進球數'])],
      ['scores','比分／兩隊都進球／零封','看賽果與得失球，對應正確比分、兩隊都進球與零封。',grid(
        heading('正確比分（主：客）','看常見比分各出現幾場，對應正確比分。',distributions(names,correct.slice(0,6),scope?.map(row => row.correct) ?? [])+
          detail('其餘比分場數','看其餘終場比分各出現幾場，對應正確比分。',comparison(names,correct.slice(6).map((label,i) =>
            [label,...[0,1].map(side => count(scope?.[side].correct,i+6))])),'football-correct')),
        heading('兩隊得分情況','看兩隊都有進球、本隊沒失球或沒進球的場次，對應兩隊都進球與零封。',comparison(names,['兩隊都進球','本隊零封','本隊未進球'].map((label,i) =>
        [label,...full.map(row => count(row?.[['both','clean','noScore'][i]],1))]))))+
        detail('各隊主客場兩隊都進球','分主場和客場看雙方都有進球的場次，對應兩隊都進球。',comparison(names,['各自主場','各自客場'].map((label,j) =>
          [label,...[0,1].map(i => count(sides?.[i].bothByVenue[j],1))])),'football-both-venue')+
        missingMarket(['正確比分','兩隊都進球','零封'])],
      ['corners','角球','看兩隊歷史角球的合計數與差距，對應角球大小與讓分。',options.corners || note(empty)],
      ['tab-recent','交鋒與近況','看過去對戰、近期比分和出賽狀態，補充全場玩法的背景。',commonHistory(data,names,false)+footballBackground(data,names,options)],
    ];
  }

  function commonHistory(data,names,nba) {
    const keys = nba ? ['reg','final','half1','q1','q2','q3','q4'] : ['full','half1'];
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
      detail('近 5 場','逐場看各隊最近五場的對手與比分'+compare,twoTeams(names,i => records(data?.sides[i].recent.slice(0,5) ?? [],nba)),'recent-5')+
      detail('近 10 場','逐場看各隊最近十場的對手與比分'+compare,twoTeams(names,i => records(data?.sides[i].recent ?? [],nba)),'recent-10')))+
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

  function fullScope(data,names,market,scope) {
    return grid(...nbaAll.map(period => {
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
    }));
  }

  function basketballPeriods(data,names) {
    const transitionCaption = '看上半場與全場比分領先、平手或落後的搭配，對應半全場。';
    const render = period => {
      const rows = periodGroups(data,period);
      return heading(timeNames[period],'看這個時段的得失分和領先場數，對應分段不讓分、讓分與大小。',stats(names,rows)+distributions(names,segmentResults,rows.map(row => row?.result))+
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
      detail('半場到第四節末／含延長終場',transitionCaption,grid(...nbaAll.map((period,i) =>
        heading(timeNames[period],i === 0 ?
          '看上半場到第四節結束時的領先、平手或落後，對應半全場。' :
          '看上半場到含延長賽終場的領先、平手或落後，對應半全場。',transitions(names,details?.map((_,j) =>
          data.sides[j].scopes.season.transition[i]) ?? [])))),'nba-halftime-transitions')+
      detail('首節占比與最大領先','看首節得分占全場多少，以及比賽中一度領先幾分，可對照首節大小與最大領先。',comparison(names,[
        ['首節佔含延長終場總分的場均比例',...[0,1].map(i => {
          const row = details?.[i].firstQuarter;
          return row?.count >= 5 ? escape(row.values[0])+'・'+counter(row.count) : accumulating(row?.count);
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

  function teamScoreParity(data,names,parity) {
    return [...nbaAll,...nbaPeriods].map((period,i) => {
      const rows = periodGroups(data,period);
      const bounds = nbaAll.includes(period) ? ['99 分以下','100–109 分','110–119 分','120–129 分','130 分以上'] :
        period.startsWith('half') ? ['44 分以下','45–49 分','50–54 分','55–59 分','60 分以上'] :
          ['19 分以下','20–24 分','25–29 分','30–34 分','35 分以上'];
      const body = parity ? distributions(names,['合計雙數','合計單數','本隊雙數','本隊單數'],
        rows.map(row => row && {n:row.n,counts:[...row.parity.counts,...row.teamParity.counts]})) :
        comparison(names,[
          ['本隊場均得分',...rows.map(row => value(row?.for,row?.n))],
          ['本場對手同期場均失分',...rows.toReversed().map(row => value(row?.against,row?.n))],
        ])+distributions(names,bounds,rows.map(row => row?.teamScores));
      const description = parity ? '看這個時段的兩隊總分和各隊得分是單數或雙數，對應單雙。' :
        '看這個時段各隊的得分與對手的失分，對應隊伍大小。';
      return i < 2 ? heading(timeNames[period],description,body) :
        detail(timeNames[period],description,body,(parity ? 'parity-' : 'team-score-')+period);
    }).join('');
  }

  function marginBands(data,names) {
    const ranges = ['1–5 分','6–10 分','11–15 分','16–20 分','21–25 分','26 分以上'];
    return grid(...nbaAll.map(period => {
      const rows = periodGroups(data,period);
      return heading(timeNames[period],'看這個時間點比分較高的一隊多了幾分，對應勝分差。',comparison(names,[
        ...ranges.map((label,i) => ['本隊勝 '+label,...rows.map(row => count(row?.winning,i))]),
        ['同分',...rows.map(row => count(row?.winning,6))],
        ...ranges.map((label,i) => ['對手勝 '+label,...rows.map(row => count(row?.winning,i+7))]),
      ]));
    }));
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
          table(['參考門檻','高於','等於','低於'],player.thresholds,'pa-records') :
          note('本季得分分布・'+accumulating(player.count))),player.name)).join('') || note(empty));
  }

  function basketballSections(data,names,options) {
    const fullCaptions = {
      moneyline:'看全場哪隊得分較高，對應全場不讓分。',
      spread:'看比分加減讓分後哪隊較高或同分，對應全場讓分。',
      total:'看歷史總分有幾場超過本場分數線，對應全場大小。',
    };
    const full = markets.map(([market,title]) => [market,'全場'+title,fullCaptions[market],
      marketBlock(data,names,market,true)+note('延長賽口徑待確認。')+
      heading('本季總計','看本季已賽的全場比分統計，對應全場'+title+'。',fullScope(data,names,market,'season'))+
      detail('同主客場','看客隊在客場、主隊在主場的全場比分統計，對應全場'+title+'。',fullScope(data,names,market,'venue'),'nba-'+market+'-venue')+
      detail('近 10 場','看兩隊最近十場的全場比分統計，對應全場'+title+'。',fullScope(data,names,market,'recent'),'nba-'+market+'-recent')+
      (market === 'total' ? detail('節奏與攻守技術統計','看兩隊的回合數和每百回合得失分，補充全場大小的背景。',comparison(names,[
        ...['每 48 分鐘估計回合','每百回合得分','每百回合失分'].map((label,k) => [label,...[0,1].map(i =>
          value(data?.sides[i].nba.efficiency.values[k]?.toFixed(1),data?.sides[i].nba.efficiency.count))]),
        ...['投籃出手','罰球出手','進攻籃板','失誤'].map((label,k) => ['場均'+label,...[0,1].map(i =>
          value(data?.sides[i].nba.box.values[k],data?.sides[i].nba.box.n))]),
      ])+note('回合以投籃出手、失誤、部分罰球及進攻籃板估算。'),'nba-pace') : '')]);
    return [
      ['rest','休息與傷兵','看休息天數、密集賽程和缺陣名單，補充全場玩法背景。',basketballRest(data,names)],...full,
      ['tab-periods','半場與各節','看分段比分，對應半場和各節的不讓分、讓分與大小。',basketballPeriods(data,names)],
      ['team-score','隊伍得分','看各隊自己得了幾分和對手同期失了幾分，對應隊伍大小。',teamScoreParity(data,names,false)+missingMarket(['隊伍大小'])],
      ['parity','單雙','看合計或單隊得分是單或雙，對應全場、隊伍與分段單雙。',teamScoreParity(data,names,true)+missingMarket(['全場單雙','隊伍單雙','分段單雙'])],
      ['margin','勝分差','看比分較高的是哪隊、最後差幾分，對應勝分差。',marginBands(data,names)+missingMarket(['勝分差'])],
      ['highest','最高分節','看正規四節哪一節的兩隊合計得分最高，對應最高分節。',distributions(names,['首節','第二節','第三節','第四節','最高並列'],
        [0,1].map(i => data?.sides[i].scopes.season.highest),8)+note('只比正規四節的雙方合計分數。')+
        detail('最高分節逐場明細','逐場看哪一節合計得分最高，對應最高分節。',twoTeams(names,i => table(['日期','對手','最高節次'],
          (data?.sides[i].games ?? []).map(row => [date(row.start,false),teamName(row.opponent),
            row.highest?.map(index => timeNames['q'+(index+1)]).join('、') || empty]),'pa-records')),'highest-games')+
        missingMarket(['最高分節'])],
      ['tab-open','先得分','看過去哪隊拿到首分或先達指定分數，對應先得分。',basketballOpening(data,names)+missingMarket(['先得分'])],
      ['tab-recent','交鋒與近況','看過去對戰和各隊近期比分，補充全場玩法的背景。',commonHistory(data,names,true)],
      ['tab-lineup','陣容','看本場先發、陣容異動和球員紀錄，補充球員玩法的背景。',lineups(data,names)+(options.changes ?? '')+
        '<div id="tab-players">'+detail('球員逐場與本季分布','看球員近期表現和本季數據分布，對應球員數據玩法。',playerRecords(data,names),'nba-players')+'</div>'],
    ];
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
    const sections = nba ? basketballSections(data,names,options) : footballSections(data,names,options);
    const menu = '<nav class="pa-nav" aria-label="玩法目錄" tabindex="0">'+sections.map(([id,title]) =>
      '<a href="#'+escape(id)+'">'+title+'</a>').join('')+
      '<a href="?view=standings&amp;league='+encodeURIComponent(league.id)+'">積分榜</a></nav>';
    const meta = [leagueNames[league.id],stages[game.stage],statuses[game.status],
      game.timeValid === false ? '時間待確認' : date(game.start)+' 開賽',
      /^\d+$/.test(game.odds?.taiwan?.code ?? '') ? '運彩編號 '+escape(game.odds.taiwan.code) : '',
      options.venue].filter(Boolean).join('・');
    const title = options.compact ? 'h2' : 'h1';
    const summary = nba ? comparison(names,[['本季勝／負',...([0,1].map(i => {
      const result = data?.sides[i].scopes.season.periods.final.result;
      return result ? result.n < 5 ? accumulating(result.n) : result.counts[0]+' 勝・'+result.counts[2]+' 負' : empty;
    }))]]) : '';
    return '<div class="pa-layout"><header class="pa-header" data-pregame-section="header">'+
      '<p>'+meta+(game.neutralSite ? '・<span class="pa-neutral">中立場</span>' : '')+'</p>'+
      '<'+title+' aria-label="'+names.join(' 對 ')+'">'+teamLabel(names[0],'away')+' <span class="pa-vs">對</span> '+
      teamLabel(names[1],'home')+'</'+title+'>'+caption('這是本場賽前分析，下方依運彩玩法排列。')+
      '<p>'+(!nba ? '足球全場為 90 分鐘含補時。' : '全場並列第四節末、含延長終場。')+
      ' 歷史統計以本場開賽前完賽紀錄為準。</p>'+stamp(data?.updatedAt)+summary+menu+'</header>'+
      sections.map(args => section(...args)).join('')+
      (nba ? detail('計算與樣本','看各個玩法至少要有幾場已賽紀錄才會顯示比例。',ratioNote+
        note('一般項目滿五場、總分分布與最高分節滿八場、各場原線滿十場後顯示比例。'),'nba-samples') : '')+
      (options.compact ? '' : section('tab-live','比賽紀錄',nba ?
        '看本場各節和終場的實際比分，可對照全場與分段玩法。' :
        '看本場實際比分和進球紀錄，可對照全場與上半場玩法。',
        options.result || note(empty),options.result ? ' gd' : ''))+'</div>';
  }

  globalThis.Phase1Pregame = {render,caption};
})();
