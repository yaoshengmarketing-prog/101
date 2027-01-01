import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { americanPrice, archiveNbaLine, archiveOdds, espnMarket, freezeOdds, matchOdds, nbaRates,
  parseTaiwanList, parseTaiwanMarket, pinnacleMarkets, reverseMarket } from './odds.mjs';
import { build, commitPlan, verify } from './build-phase1.mjs';

const read = path => readFile(new URL(path,import.meta.url),'utf8');
const fixture = name => read('./fixtures/' + name);
const json = async name => JSON.parse(await fixture(name));
const provenance = {source:'ESPN',url:'https://example.test/scoreboard'};
const scheduled = (id,start,away,home) => ({id,start,away,home,status:'scheduled',score:null,provenance,pregame:{}});
const pistons = scheduled('401910076','2026-12-03T00:00Z',
  {key:'MEM',name:'灰熊',sourceName:'Memphis Grizzlies'},{key:'DET',name:'活塞',sourceName:'Detroit Pistons'});
const madrid = scheduled('401882698','2026-12-02T18:00Z',
  {id:'86',key:'real madrid',name:'皇家馬德里'},{id:'89',key:'real sociedad',name:'皇家社會（皇家蘇斯達）'});
const leagues = {
  nba:{id:'nba',sport:'nba',name:'NBA',games:[pistons],standings:{value:[],provenance}},
  'esp.1':{id:'esp.1',sport:'football',name:'西甲',games:[madrid]}
};
const today = {date:'2026-12-03',tomorrow:'2026-12-04',leagues:Object.values(leagues)};
const local = async code => parseTaiwanMarket(await fixture('esl-event-' + (code === '309' ? 'nba-' : '') + code + '.html'),code);
const international = async id => pinnacleMarkets(await json(`pinnacle-${id}-matchups.json`),await json(`pinnacle-${id}-markets.json`));

test('運彩清單辨認聯賽、台北日期、客主順序與兩種分頁', async () => {
  const basketball = parseTaiwanList(await fixture('esl-list-basketball.html'));
  const football = parseTaiwanList(await fixture('esl-list-football.html'));
  assert.deepEqual(basketball.games.find(row => row.code === '309'),{
    path:'/events/basketball/2026-12-03/jbot-nba-2026-12-03-309', league:'nba', date:'2026-12-03',
    code:'309', start:'2026-12-03T00:00:00.000Z', away:'曼斐斯灰熊', home:'底特律活塞', final:false
  });
  assert.ok(basketball.nextFinished.endsWith('pastOffset=20'));
  assert.ok(football.next.endsWith('offset=20'));
  assert.ok(football.nextFinished.endsWith('pastOffset=20'));
  assert.equal(matchOdds(madrid,football.games,'esp.1','taiwan').row.code,'1014');
});

test('運彩用列標籤取主客、不讓分與大小盤，保留開盤，跳過破折號和未開玩法', async () => {
  assert.deepEqual(await local('309'),{
    code:'309',spread:-8.5,moneyline:{home:1.26,away:2.6},spreadPrice:{home:1.76,away:1.66},
    open:{spread:-8.5,moneyline:{home:1.23,away:2.8}}
  });
  const taiwan = await local('1014');
  assert.deepEqual(taiwan,{
    code:'1014',spread:1,total:3.5,moneyline:{home:4.7,away:1.3},spreadPrice:{home:2.55,away:1.85},
    totalPrice:{over:1.58,under:1.86},open:{spread:1,total:3.5,moneyline:{home:4.75,away:1.3}}
  });
  const html = await fixture('esl-event-1014.html');
  const rows = [...html.matchAll(/<tr><th scope="row">(?:客隊|主隊|和局)<\/th>[\s\S]*?<\/tr>/g)].slice(0,3);
  const reordered = html.slice(0,rows[0].index) + rows.toReversed().map(([row]) => row).join('') +
    html.slice(rows.at(-1).index + rows.at(-1)[0].length);
  assert.deepEqual(parseTaiwanMarket(reordered,'1014'),taiwan);
});

test('只配對三小時內、雙方皆認得的賽事，反向賽事翻轉兩期讓分與主客賠率', async () => {
  const {games} = parseTaiwanList(await fixture('esl-list-football.html'));
  const row = games.find(game => game.code === '1014');
  assert.equal(matchOdds(madrid,[{...row,away:'未知隊伍'}],'esp.1','taiwan'),null);
  assert.equal(matchOdds(madrid,[{...row,start:'2026-12-02T21:00:01Z'}],'esp.1','taiwan'),null);
  assert.equal(matchOdds(madrid,[{...row,away:'皇馬',start:'2026-12-02T21:00:00Z'}],'esp.1','taiwan').row.code,'1014');
  assert.equal(matchOdds(madrid,[row,{...row,code:'1000'}],'esp.1','taiwan'),null);
  assert.equal(matchOdds(madrid,[{...row,home:row.away,away:row.home}],'esp.1','taiwan').reversed,true);
  const reversed = reverseMarket(await local('1014'));
  assert.equal(reversed.spread,-1);
  assert.equal(reversed.open.spread,-1);
  assert.deepEqual(reversed.moneyline,{home:1.3,away:4.7});
  assert.deepEqual(reversed.open.moneyline,{home:1.3,away:4.75});
  assert.deepEqual(reversed.spreadPrice,{home:1.85,away:2.55});
  assert.deepEqual(reversed.totalPrice,{over:1.58,under:1.86});
});

test('國際只取主賽事的全場主盤，賠率轉為兩位十進位', async () => {
  const nba = await international(487), football = await international(1980);
  const result = matchOdds(pistons,nba,'nba','international').row.odds;
  assert.equal(result.spread,-6.5);
  assert.equal(result.total,216.5);
  assert.ok(result.spreadPrice.home > 1);
  assert.deepEqual([-110,259,0,'—'].map(americanPrice),[1.91,3.59,undefined,undefined]);
  assert.equal(football.find(row => row.home === 'Bournemouth' && row.away === 'Brighton').odds.moneyline.draw,3.59);
  assert.equal(matchOdds(madrid,football,'esp.1','international'),null);
  const matchups = await json('pinnacle-487-matchups.json');
  const markets = await json('pinnacle-487-markets.json');
  const main = matchups.find(row => row.id === markets[0].matchupId);
  assert.deepEqual(pinnacleMarkets([{...main,parentId:123},{...main,units:'Corners'}],markets),[]);
  assert.equal(pinnacleMarkets([main],markets.map(row => ({...row,period:1})))[0].odds,undefined);
  assert.equal(pinnacleMarkets([main],markets.map(row => ({...row,isAlternate:true})))[0].odds,undefined);
});

test('備援可解析主隊受讓、大小與和局，運彩與國際分別回退及凍結', async () => {
  const intl = espnMarket([{provider:{name:'Draft Kings'}},{provider:{name:'DraftKings'},
    spread:-1.5,overUnder:3.5,homeTeamOdds:{moneyLine:125},awayTeamOdds:{favorite:true,moneyLine:-115},drawOdds:190}]);
  assert.deepEqual(intl,{spread:1.5,total:3.5,moneyline:{home:2.25,away:1.87,draw:2.9}});
  const taiwan = await local('1014');
  assert.deepEqual(freezeOdds(null,{international:intl},false),{international:intl});
  assert.deepEqual(freezeOdds({taiwan},{international:intl},false),{taiwan,international:intl});
  assert.deepEqual(freezeOdds({taiwan},{taiwan:{spread:-12},international:intl},true),{taiwan});
  assert.equal(freezeOdds(null,{taiwan,international:intl},true),undefined);
});

test('運彩停開且沒有先前盤時保留目前資料', () => {
  const incoming = {taiwan:{suspended:['moneyline']}};
  assert.deepEqual(freezeOdds({},incoming,false),incoming);
});

test('運彩停開且代碼相同時沿用舊價', () => {
  const moneyline = {home:1.8,away:2.1};
  const prior = {taiwan:{code:'1014',moneyline}};
  const incoming = {taiwan:{code:'1014',suspended:['moneyline']}};
  assert.deepEqual(freezeOdds(prior,incoming,false),{taiwan:{...incoming.taiwan,moneyline}});
});

test('運彩停開且代碼不同時保留目前資料', () => {
  const prior = {taiwan:{code:'1014',moneyline:{home:1.8,away:2.1}}};
  const incoming = {taiwan:{code:'1015',suspended:['moneyline']}};
  assert.deepEqual(freezeOdds(prior,incoming,false),incoming);
});

test('歷史只記一次開盤、更新收盤與比分，NBA 同一對手的後續賽事仍可計入', async () => {
  const history = [], games = [];
  const taiwan = await local('309');
  archiveOdds(history,{...pistons,odds:{taiwan,international:{total:215}}},'nba');
  const game = {...pistons,id:'替代賽事編號',status:'final',score:[110,120],odds:{taiwan,international:{total:218}}};
  archiveOdds(history,game,'nba');
  assert.equal(history.length,1);
  assert.deepEqual(history[0].international,{open:{total:215},close:{total:218}});
  assert.deepEqual(history[0].taiwan.open,taiwan.open);
  assert.deepEqual(history[0].score,[110,120]);
  archiveNbaLine(games,game);
  archiveNbaLine(games,{...game,id:pistons.id});
  archiveNbaLine(games,{...game,id:'另一天',start:'2026-12-07T00:00:00Z'});
  assert.equal(games.length,2);
  const stats = nbaRates({...game,start:'2026-12-08T00:00:00Z'},history);
  assert.equal(stats.taiwan,undefined);
  assert.deepEqual(stats.international[1].total,{percent:100,samples:1});
});

test('建置透過統一請求取得盤口，失敗回退，完賽跨日保存與驗證封存', async () => {
  const root = await mkdtemp(join(tmpdir(),'phase1-odds-'));
  const dataDir = join(root,'data'), baselineDir = join(root,'baseline');
  const dates = new Map([['nba',pistons],['esp.1',madrid]]);
  let mode = 'open';
  const basketball = (await fixture('esl-list-basketball.html')).replaceAll('丹佛金塊','測試未收錄隊伍');
  const football = await fixture('esl-list-football.html');
  const nba = await fixture('esl-event-nba-309.html'), soccer = await fixture('esl-event-1014.html');
  const fetcher = async url => {
    const address = new URL(url);
    if (address.pathname.endsWith('/scoreboard')) {
      const game = dates.get(address.pathname.split('/').at(-2));
      const final = mode === 'final' && game === pistons;
      return Response.json({events:game && address.searchParams.get('dates') === '20261203' ? [{
        id:game.id,date:game.start,competitions:[{
          status:{type:{state:final ? 'post' : 'pre'}},
          odds:[{provider:{name:'DraftKings'},spread:-4,total:3.5,overUnder:3.5}],
          competitors:['away','home'].map((homeAway,i) => ({
            homeAway,team:{id:game[homeAway].id ?? game[homeAway].key,abbreviation:game[homeAway].key,
              displayName:game[homeAway].sourceName || game[homeAway].key},score:String(110 + i * 10)
          }))
        }]
      }] : []});
    }
    if (address.hostname === 'www.esportslottery.com.tw' && address.pathname === '/events' &&
        !address.searchParams.has('offset')) return new Response(address.searchParams.get('sport') === 'basketball' ? basketball : football);
    if (mode !== 'unavailable' && address.hostname === 'www.esportslottery.com.tw') {
      if (url.endsWith('-309')) return new Response(nba);
      if (url.endsWith('-1014')) return new Response(soccer);
    }
    if (mode !== 'unavailable' && url.includes('/leagues/487/')) {
      return new Response(await fixture(url.endsWith('/matchups') ? 'pinnacle-487-matchups.json' : 'pinnacle-487-markets.json'));
    }
    return new Response(null,{status:503});
  };
  const run = now => build({dataDir,fetcher,interval:0,now:new Date(now)});
  const game = (snapshot,id) => snapshot.leagues.find(league => league.id === id).games[0];
  try {
    const first = await run('2026-12-02T15:00:00Z');
    const firstNba = game(first.today,'nba').odds;
    const {capturedAt:nbaAt,...nbaMarket} = firstNba.taiwan;
    assert.ok(Date.parse(nbaAt) >= Date.parse('2026-12-02T15:00:00Z'));
    assert.deepEqual(nbaMarket,await local('309'));
    assert.equal(firstNba.international.total,216.5);
    assert.equal(firstNba.international.source,'pinnacle');
    const {capturedAt:footballAt,...footballMarket} = game(first.today,'esp.1').odds.taiwan;
    assert.ok(Date.parse(footballAt) >= Date.parse('2026-12-02T15:00:00Z'));
    assert.deepEqual(footballMarket,await local('1014'));
    assert.equal(game(first.today,'esp.1').odds.international.total,3.5);
    assert.ok(first.report.requests.some(row => row.item === 'nba.odds.markets' && row.status === 'ok'));
    assert.deepEqual(first.report.missingOddsTeams,['nba 運彩 測試未收錄隊伍']);
    assert.ok(first.report.requests.some(row => row.item.startsWith('esp.1.odds.taiwan.') && row.status === 'ok'));
    const snapshot = async () => JSON.parse(await readFile(join(dataDir,'nba-line-snapshots','2026.json'),'utf8'));
    const [saved] = Object.values((await snapshot()).games);
    assert.equal(saved.markets['taiwan/taiwan-scoreboard/spread'][0].line,-8.5);
    assert.equal(saved.markets['international/pinnacle/total'][0].line,216.5);
    mode = 'unavailable';
    const failed = await run('2026-12-02T16:01:00Z');
    assert.deepEqual(game(failed.today,'nba').odds.taiwan,firstNba.taiwan);
    assert.equal(game(failed.today,'nba').odds.international.spread,-4);
    const afterFallback = await snapshot();
    const [fallback] = Object.values(afterFallback.games);
    assert.deepEqual(fallback.markets['taiwan/taiwan-scoreboard/spread'],saved.markets['taiwan/taiwan-scoreboard/spread']);
    assert.equal(fallback.markets['international/espn-draftkings/spread'][0].line,-4);
    const kickoff = await run('2026-12-03T00:00:00Z');
    // NBA 賽前資料沿用既有規則（狀態變更才凍結）；盤口在表定開賽後即凍結。
    assert.deepEqual(game(kickoff.today,'nba').odds,game(failed.today,'nba').odds);
    mode = 'final';
    await run('2026-12-03T16:30:00Z');
    assert.deepEqual(await snapshot(),afterFallback);
    await verify(dataDir);
    const history = JSON.parse(await readFile(join(dataDir,'odds-history','nba-2026.json'),'utf8'));
    assert.equal(history.games.length,1);
    assert.deepEqual(history.games[0].score,[110,120]);
    assert.equal(history.games[0].international.open.spread,-6.5);
    assert.equal(history.games[0].international.close.spread,-4);
    assert.equal(history.games[0].international.source,'espn-draftkings');
    const lines = JSON.parse(await readFile(join(dataDir,'nba-lines','2026.json'),'utf8'));
    assert.equal(lines.games.length,1);
    assert.equal(lines.games[0].spread,-8.5);
    await cp(dataDir,baselineDir,{recursive:true});
    await rm(join(baselineDir,'odds-history','nba-2026.json'));
    assert.equal(await commitPlan({dataDir,baselineDir}),'full');
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});

test('首頁、進行中篩選、積分榜、快速查看與圖卡省略來源與取得時間', async () => {
  const context = {
    URL,URLSearchParams,location:{search:'?day=today',href:'https://example.test/'},
    document:{currentScript:{dataset:{}},querySelector:() => null,getElementById:() => null},
    matchMedia:() => ({})
  };
  for (const name of ['format','detail']) runInNewContext(await read(`../assets/${name}.js`),context);
  const code = await read('../assets/app.js');
  runInNewContext(code.slice(0,code.lastIndexOf('\n  applyTheme();')) + `
    globalThis.render = (snapshot,game,league,football,footballLeague) => {
      data = snapshot;
      coverRates.nba = {teams:{[game.home.key]:{
        spread:{all:{wins:17,losses:6,pushes:1,percent:74}},
        total:{all:{wins:9,losses:14,pushes:0,percent:39}},
      }}};
      const days = leagueDays(snapshot.date), card = {};
      const home = listHtml(snapshot.date,days);
      state.liveOnly = true;
      renderExport(card);
      return [home,listHtml(snapshot.date,days),standingsPage(),peekHtml(game,league),card.innerHTML,peekHtml(football,footballLeague)];
    };
  })();`,context);
  const game = {...pistons,status:'live',score:[110,120],odds:{taiwan:await local('309'),international:{spread:-6.5,total:216.5}}};
  const snapshot = {...today,leagues:today.leagues.map(league => league.id === 'nba' ?
    {...league,games:league.games.map(row => row.id === game.id ? game : row)} : league)};
  const football = {...madrid,odds:{taiwan:await local('1014'),
    international:{spread:1.25,total:3.5,moneyline:{home:4.9,away:1.35,draw:3.6}}},
    internationalOpen:{spread:1,total:3}};
  const views = context.render(snapshot,game,leagues.nba,football,leagues['esp.1']);
  for (const html of views) assert.doesNotMatch(html,/資料來源|ESPN|FotMob|football-data|平博|Pinnacle|運彩戰情室|DraftKings|更新於|資料時間|每 30 秒/);
  assert.match(views[0],/<th scope="row">運彩<\/th><td><span class="market-value"><span class=\"market-team\">活塞<\/span> <b>-8\.5<\/b><\/span><\/td>/);
  assert.match(views[3],/運彩 活塞 -8.5｜不讓分 主 1.26 客 2.60/);
  assert.match(views[1],/<th scope="row">國際<\/th><td><span class="market-value"><span class=\"market-team\">活塞<\/span> <b>-6\.5<\/b><\/span> <span class="market-result">（目前活塞過盤）<\/span><\/td><td class="market-total"><span class="market-value"><b>216\.5<\/b><\/span> <span class="market-result">目前 230 分<\/span><\/td>/);
  assert.doesNotMatch(views[3],/讓分過盤率／大分開出率（本季）/);
  assert.doesNotMatch(views[3],/運彩（參考）[\s\S]*累積中/);
  assert.match(views[0],/運彩編號 309/);
  assert.match(views[4],/<span class="status status-scheduled">未開賽<\/span>/);
  assert.match(views[5],/盤口對照[\s\S]*運彩 #1014 皇家馬德里 -1｜大小 3.5｜不讓分 主 4.70 客 1.30（開盤 主 4.75 客 1.30）/);
  assert.match(views[5],/國際 皇家馬德里 -1.25（開盤 -1）｜大小 3.5（開盤 3）｜不讓分 主 4.90 客 1.35 和 3.60/);
});
