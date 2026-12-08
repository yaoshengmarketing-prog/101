import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {historicalMarket, matchFootballArchive, matchNbaArchive, parseFootballArchive,
  parseNbaClosingPage, parseSteamClosing, sameBackfillFixture, steamFinal} from './odds-backfill-data.mjs';
import {cachedBackfillRequest} from './odds-backfill-fetch.mjs';
import {runOddsBackfill} from './odds-backfill.mjs';
import {venueMarkets} from './pregame-markets.mjs';

const fixture = name => readFile(new URL('./fixtures/odds-backfill/'+name,import.meta.url),'utf8');
const football = {id:'100',league:'eng.1',start:'2026-08-22T17:30Z',away:'388',home:'359',score:[0,1]};
const nba = {id:'200',league:'nba',start:'2026-12-08T01:00Z',away:'GS',home:'NO',score:[111,112]};
const archive = (game,close,open) => ({...game,lineKind:'main',source:'fixture-provider',international:{close,open}});
const temp = async t => {
  const dir = await mkdtemp(join(tmpdir(),'phase1-backfill-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  return dir;
};

test('足球只取標記的終盤主線，英國夏令時間換算正確，保留主隊 -0.75 與大小 2.75',async () => {
  const [row,...remaining] = parseFootballArchive(await fixture('football.csv'),'2026/27');
  assert.equal(remaining.length,0);
  assert.equal(row.start,'2026-08-22T17:30:00.000Z');
  assert.deepEqual(row.score,[0,1]);
  assert.equal(row.quotes.spread.line,-0.75);
  assert.deepEqual(row.quotes.spread.close,{home:1.88,away:2.02});
  assert.equal(row.quotes.total.line,2.75);
  assert.equal(row.quotes.total.open,undefined);
  const paired = matchFootballArchive([row],[football]);
  assert.equal(paired.matched.get(football.id).game,football);
  for (const [changes,reason] of [
    [{away:'Coventry City II'},'unknown_team'],
    [{start:'2026-08-23T17:30Z'},'no_fixture'],
    [{score:[1,0]},'score_mismatch'],
  ]) {
    const result = matchFootballArchive([{...row,...changes}],[football]);
    assert.equal(result.matched.size,0);
    assert.equal(result.conflicts[0].reason,reason);
  }
  assert.equal(matchFootballArchive([row,row],[football]).matched.size,0);
});

test('NBA 終盤只讀全場指定莊家，客隊讓分換成主隊正值，以美東日期和含延長終場核對',async () => {
  const html = await fixture('nba.html');
  const [row] = parseNbaClosingPage(html,'2026-12-07');
  assert.deepEqual(row,{date:'2026-12-07',away:'GS',home:'NO',score:[111,112],quotes:{
    spread:{line:2.5,close:{home:1.8,away:2}},total:{line:235,close:{over:2,under:1.8333}},
  }});
  assert.equal(matchNbaArchive([row],[nba]).matched.size,1);
  assert.equal(matchNbaArchive([{...row,date:'2026-12-08'}],[nba]).conflicts[0].reason,'no_fixture');
  assert.equal(matchNbaArchive([{...row,score:[109,110]}],[nba]).conflicts[0].reason,'score_mismatch');
  assert.equal(parseNbaClosingPage(html,'2026-12-07','DraftKings')[0].quotes.spread.line,3.5);
  const wrong = html.replace('<td>+2.5</td>','<td>-2.5</td>');
  assert.equal(parseNbaClosingPage(wrong,'2026-12-07')[0].quotes.spread,undefined);
  assert.throws(() => parseNbaClosingPage(html,'2026-12-08'),/日期不符/);
});

test('終盤擷取時間須在開賽前，驗證比分須屬同一個已完賽外部場次',() => {
  const id = 'ab'.repeat(16);
  const row = {match_id:id,kickoff_time:'2026-08-22T17:30:00',home_team:'Arsenal',away_team:'Coventry City',
    asian_handicap:{captured_at:'2026-08-22T17:29:00',close_line:-0.75,close_home_price:1.9,close_away_price:2.0},
    totals:{captured_at:'2026-08-22T17:30:00',close_line:2.75,close_over_price:1.9}};
  const [candidate] = parseSteamClosing({matches:[row]});
  assert.equal(candidate.quotes.spread.line,-0.75);
  assert.equal(candidate.quotes.total,undefined);
  const summary = {match_id:id,finished:true,score:{home:1,away:0}};
  assert.deepEqual(steamFinal(summary,id),[0,1]);
  assert.equal(steamFinal(summary,'wrong'),null);
  assert.equal(steamFinal({...summary,finished:false},id),null);
});

test('逐玩法先取 live 收盤／開盤，再取比分相符的主線回補，維持半過及半走',() => {
  const live = archive(football,{spread:1.7,total:2.5,suspended:['total']},{spread:-0.75});
  const backfill = archive(football,{spread:-2.5,total:0.75});
  assert.deepEqual([historicalMarket(live,backfill,'spread').line,historicalMarket(live,backfill,'total').line],[-0.75,0.75]);
  assert.equal(historicalMarket(live,{...backfill,lineKind:'fixed_2.5'},'total'),null);
  assert.equal(sameBackfillFixture({...backfill,score:[1,0]},football),false);
  const result = venueMarkets([{odds:live,backfill,scores:{full:[1,0]}}],0,'full');
  assert.deepEqual(result.spread.favorite,{n:1,counts:[0,1,0,0,0]});
  assert.deepEqual(result.total,{n:1,counts:[0,1,0,0,0]});
  assert.deepEqual(venueMarkets([{odds:live,backfill,scores:{full:[1,0]}}],1,'full')
    .spread.underdog,{n:1,counts:[0,0,0,1,0]});
});

test('回補入口只寫完賽缺線的玩法，試跑不寫，重跑不下載已有線的比賽',async t => {
  const dir = await temp(t);
  const {home,away,start,score} = nba;
  const history = {games:{[nba.id]:{start,teams:[away,home],totals:score.map(value => [value])}}};
  await mkdir(join(dir,'nba-tipoff'));
  await mkdir(join(dir,'odds-history'));
  await writeFile(join(dir,'nba-tipoff','2026.json'),JSON.stringify(history));
  const archiveFile = join(dir,'odds-history','nba-2026.json');
  const original = JSON.stringify({games:[archive(nba,{spread:2})]});
  await writeFile(archiveFile,original);
  const file = join(dir,'odds-backfill','nba-2026.json');
  let calls = 0;
  const html = await fixture('nba.html');
  const args = {dataDir:dir,since:'2026-12-07',league:'nba',now:new Date('2026-12-08T04:00Z'),log:() => {},
    request:async url => {
      assert.match(url,/date=2026-12-07&sport=NBA$/);
      calls++;
      return {body:html,fetchedAt:'2026-12-08T04:00Z'};
    }};
  await runOddsBackfill({...args,dryRun:true});
  await assert.rejects(readFile(file),{code:'ENOENT'});
  await runOddsBackfill(args);
  const content = await readFile(file,'utf8');
  assert.deepEqual(JSON.parse(content).games[0].international,{close:{total:235,totalPrice:{over:2,under:1.8333}}});
  assert.deepEqual(JSON.parse(content).games[0].phases,{total:'close'});
  await runOddsBackfill(args);
  assert.equal(await readFile(file,'utf8'),content);
  assert.equal(await readFile(archiveFile,'utf8'),original);
  assert.equal(calls,2);
});

test('同一 URL 先用本機快取，再送條件請求，來源擋下時停止該主機',async t => {
  const cache = await temp(t);
  const headers = [];
  const fetcher = async (url,config) => {
    headers.push(config.headers);
    return headers.length === 1 ? new Response('saved',{headers:{etag:'"fake"',
      'last-modified':'Fri, 04 Dec 2026 05:00:00 GMT'}}) : new Response(null,{status:headers.length === 2 ? 304 : 403});
  };
  const get = cachedBackfillRequest(cache,{fetcher,interval:0});
  const url = 'https://example.test/archive';
  const first = await get(url,'text/csv');
  assert.equal(first.body,'saved');
  assert.equal((await get(url,'text/csv')).body,'saved');
  assert.equal((await get(url,'text/csv',0)).fetchedAt,first.fetchedAt);
  assert.equal(headers.length,2);
  assert.match(headers[0]['User-Agent'],/Yuncai101OddsBackfill/);
  assert.equal(headers[1]['If-None-Match'],'"fake"');
  assert.equal(headers[1]['If-Modified-Since'],'Fri, 04 Dec 2026 05:00:00 GMT');
  await assert.rejects(get(url,'text/csv',0),/HTTP 403/);
  await assert.rejects(get('https://example.test/other','text/csv'),/已停止/);
  assert.equal(headers.length,3);
});

test('足球工作單使用正確賽季，逐玩法核對兩份終盤，差異只略過該玩法',async t => {
  const dir = await temp(t);
  await mkdir(join(dir,'football-history'));
  await writeFile(join(dir,'football-history','2026.json'),JSON.stringify({
    ['eng.1/'+football.id]:{teams:[football.home,football.away],start:football.start,score:[1,0]},
  }));
  const csv = await fixture('football.csv');
  const steam = {matches:[{match_id:'ab'.repeat(16),kickoff_time:'2026-08-22T17:30:00',
    away_team:'Coventry City',home_team:'Arsenal',
    asian_handicap:{close_line:-0.5,captured_at:'2026-08-22T17:28:00',close_home_price:1.9},
    totals:{close_line:2.75,captured_at:'2026-08-22T17:28:00',close_over_price:1.9},
  }]};
  const request = async url => ({
    body:url.endsWith('/premier-league-2026-27.csv') ? csv : JSON.stringify(steam),
    fetchedAt:'2026-08-23T00:00Z',
  });
  await runOddsBackfill({dataDir:dir,league:'eng.1',dryRun:false,request,log:() => {},
    now:new Date('2026-08-23T00:00Z')});
  const {games} = JSON.parse(await readFile(join(dir,'odds-backfill','eng.1-2026.json'),'utf8'));
  assert.deepEqual(games[0].international,{close:{total:2.75,totalPrice:{over:1.92,under:1.94}}});
});
