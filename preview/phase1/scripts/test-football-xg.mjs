import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, commitPlan, verify } from './build-phase1.mjs';
import { footballCsv } from './football-pregame-sources.mjs';
import { collectFootballXg, fotmobMatchXg, gameXg } from './football-xg.mjs';

const read = (file,folder = 'football-xg') =>
  readFile(new URL('./fixtures/' + folder + '/' + file,import.meta.url),'utf8');
const wrap = json => '<script id="__NEXT_DATA__" type="application/json">' + json + '</script>';
const team = id => ({ id:String(id) });
const games = {
  'eng.1':{ away:team(384),home:team(363) },
  'esp.1':{ away:team(1068),home:team(83) },
};
const now = new Date('2026-12-02T08:00:00Z');
const leagues = { 47:'eng.1',87:'esp.1' };
const paths = { epl:'eng.1','la-liga':'esp.1' };
const incoming = /\/match\/(\d+)$/;
const tables = /\/(expected_goals(?:_conceded)?_team)\.json$/;

function sourceFile(url) {
  const path = new URL(url).pathname;
  const overview = path.match(/^\/leagues\/(\d+)\/overview\//);
  const totals = path.match(tables);
  const match = path.match(incoming);
  const table = path.match(/^\/xg-statistics\/(.+)$/);
  if (overview && leagues[overview[1]]) return 'fm_' + leagues[overview[1]] + '_league.json';
  if (totals) return 'fm_' + leagues[path.split('/')[2]] + '_' + totals[1] + '.json';
  if (match) return 'fm_match_' + match[1] + '.json';
  if (table && paths[table[1]]) return 'xgscore_table_' + paths[table[1]] + '.html';
  return null;
}

async function sourceText(file) {
  const content = await read(file);
  return /_league\.json$|^fm_match_/.test(file) ? wrap(content) : content;
}

async function fixtureBatch(league,{ unavailable = [], csvFilter = rows => rows, cache = {}, batch, extraSeason } = {}) {
  const calls = [], selections = [];
  const request = async (_item,_source,url,decode,parse,options) => {
    const file = sourceFile(url);
    calls.push(file);
    if (file?.startsWith('fm_match_') || file?.endsWith('_league.json')) {
      assert.match(options.headers['User-Agent'],/Mozilla.*Chrome/);
      assert.ok(!url.includes('#'));
    }
    return { data:file && !unavailable.includes(file) ? parse(decode(await sourceText(file))) : null };
  };
  request.recordSelection = (item,selection) => selections.push({item,selection});
  const division = league === 'eng.1' ? 'E0' : 'SP1';
  const batches = new Map([[2026,batch ?? [games[league]]]]);
  if (extraSeason) batches.set(2025,[games[league]]);
  const results = await collectFootballXg({ league,batches,asOf:+now,request,
    cacheFor:year => year === 2026 ? cache : {},csv:async year => {
      const rows = csvFilter(footballCsv(await read('fd_' + division + '.csv'),division));
      return year === 2026 ? rows : rows.map(row => ({...row,start:row.start.replace(/^2026/,'2025')}));
    } });
  return { result:results.get(2026) ?? null, results, calls, selections, cache };
}

const sample = value => value && [value.played,Number(value.xg.toFixed(2)),Number(value.xga.toFixed(2))];
const rows = (game,result) => gameXg(game,result)?.map(({season,venue,recent}) => [season,venue,recent].map(sample));

test('四隊逐場 xG 的本季、主客、近五場及場數符合驗收，已快取的場次不重抓', async () => {
  const expected = {
    'eng.1':[[[12,1.39,2.10],[6,1.27,2.18],[5,1.44,2.08]],[[12,1.32,1.59],[6,1.51,1.49],[5,1.19,1.70]]],
    'esp.1':[[[14,1.84,1.07],[8,1.83,0.89],[5,2.05,1.20]],[[14,3.28,1.06],[7,3.37,0.93],[5,2.47,1.17]]],
  };
  for (const [league,game] of Object.entries(games)) {
    const { result,calls,selections,cache } = await fixtureBatch(league);
    assert.deepEqual(rows(game,result),expected[league]);
    assert.deepEqual(selections,[{item:league + '.football.xg.overview.2026',selection:league + '.football.xg.2026'}]);
    assert.equal(calls.filter(file => file.startsWith('fm_match_')).length,league === 'eng.1' ? 24 : 27);
    assert.equal(Object.keys(cache).length,league === 'eng.1' ? 24 : 27);
    const reused = await fixtureBatch(league,{ cache });
    assert.deepEqual(reused.result,result);
    assert.ok(!reused.calls.some(file => file.startsWith('fm_match_')));
  }
});

test('一隊逐場資料缺一場整批退到 CSV，CSV 不足整批退到聯賽表，聯賽表缺少任一隊則整批省略', async () => {
  const league = 'eng.1', game = games[league];
  const unavailable = ['fm_match_5795365.json'];
  const backup = await fixtureBatch(league,{ unavailable });
  const csvOnly = await fixtureBatch(league,{ unavailable:['fm_eng.1_league.json'] });
  assert.deepEqual(backup.result,csvOnly.result);
  assert.equal(backup.selections[0].item,'eng.1.football.csv.2026');
  assert.equal(rows(game,backup.result)[1][0][0],12);
  assert.ok(!backup.calls.includes('xgscore_table_eng.1.html'));

  const csvFilter = data => data.filter(row => row.homeId !== '384' && row.awayId !== '384');
  const third = await fixtureBatch(league,{ unavailable,csvFilter });
  assert.deepEqual(rows(game,third.result),[[[12,1.42,2.16],null,null],[[12,1.42,1.66],null,null]]);
  assert.equal(third.selections[0].item,'eng.1.football.xg.table.2026');
  const absent = await fixtureBatch(league,{ unavailable,csvFilter,batch:[game,{away:team(359),home:team(360)}] });
  assert.equal(absent.result,null);
  assert.deepEqual(absent.selections,[]);

  const spanish = await fixtureBatch('esp.1',{ unavailable:['fm_esp.1_league.json'],csvFilter:() => [] });
  assert.ok(spanish.result[1068].season);
  assert.equal(spanish.result[1068].away,null);
});

test('同一聯賽的賽程跨賽季時，各隊仍使用同一個來源', async () => {
  const { results, selections } = await fixtureBatch('eng.1',{extraSeason:true});
  assert.equal(results.size,2);
  assert.deepEqual(selections.map(row => row.item),['eng.1.football.csv.2026','eng.1.football.csv.2025']);
});

test('單場保留合法零值，空值、缺欄、空 stats、異常範圍或非數字整場略過', () => {
  const content = rawStats => ({content:{stats:{Periods:{All:{stats:[{stats:[
    {key:'expected_goals',rawStats},
  ]}]}}}}});
  assert.deepEqual(fotmobMatchXg(content([{value:'0'},{value:'1.23'}])),{homeXg:0,awayXg:1.23});
  for (const value of [undefined,null,'',' ',false,NaN,Infinity,'-0.1','9','1.23 xG']) {
    assert.equal(fotmobMatchXg(content([{value},{value:1}])),null);
  }
  assert.equal(fotmobMatchXg(content([{value:1}])),null);
  assert.equal(fotmobMatchXg(content()),null);
  assert.equal(fotmobMatchXg({content:{stats:{Periods:{All:{stats:[]}}}}}),null);
  const [valid,missing] = footballCsv('Date,HomeTeam,AwayTeam,FTHG,FTAG,HxG,AxG\n' +
    '01/11/2026,Chelsea,Arsenal,0,0,0,1.5\n02/11/2026,Chelsea,Arsenal,0,0,,1.5','E0');
  assert.equal(valid.homeXg,0);
  assert.equal(missing.homeXg,undefined);
});

test('每聯賽最多補抓 40 場，重跑接續回填並且同場只存一次', async () => {
  const page = JSON.parse(await read('fm_eng.1_league.json'));
  const props = page.props.pageProps;
  const example = props.fixtures.allMatches[0];
  props.fixtures.allMatches = Array.from({length:43},(_,index) => ({
    ...example,id:String(index + 1),pageUrl:'/matches/fixture#' + (index + 1),
    home:{id:'8455'},away:{id:'9826'},
  }));
  props.fixtures.allMatches.push({...props.fixtures.allMatches[0]},{...example,id:'100',home:{id:'9825'},away:{id:'10260'}});
  const calls = [];
  const request = async (_item,_source,url,decode,parse) => {
    const id = new URL(url).pathname.match(incoming)?.[1];
    if (id) {
      calls.push(id);
      const data = JSON.parse(await read('fm_match_5795365.json'));
      data.props.pageProps.general.matchId = id;
      return {data:parse(decode(wrap(JSON.stringify(data))))};
    }
    if (url.match(tables)) return {data:parse({TopLists:[{StatList:[
      {TeamId:8455,MatchesPlayed:43},{TeamId:9826,MatchesPlayed:43},
    ]}]})};
    if (url.includes('/overview/')) return {data:parse(props)};
    return {data:null};
  };
  const cache = {};
  const run = async () => (await collectFootballXg({league:'eng.1',batches:new Map([[2026,[games['eng.1']]]]),
    asOf:+now,request,cacheFor:() => cache,csv:async () => null})).get(2026);
  assert.equal(await run(),undefined);
  assert.equal(calls.length,40);
  assert.equal((await run())[363].season.played,43);
  assert.equal(calls.length,43);
  assert.equal(new Set(calls).size,43);
  assert.ok(!calls.includes('100'));
});

test('建置寫入無來源標籤的 xG 數字、請求紀錄與逐場快取，開賽後凍結且不抓 xG', async () => {
  const root = await mkdtemp(join(tmpdir(),'phase1-xg-'));
  try {
    const calls = [];
    const fetcher = async url => {
      calls.push(url);
      const address = new URL(url);
      if (address.pathname.endsWith('/scoreboard')) {
        if (address.pathname.includes('/eng.1/') && address.searchParams.get('dates') === '20261202') {
          return new Response(await read('sb_eng.1.json','football-pregame'));
        }
        return Response.json({events:[]});
      }
      const file = sourceFile(url);
      if (file) return new Response(await sourceText(file));
      return new Response(null,{status:503});
    };
    const dataDir = join(root,'data'), baselineDir = join(root,'baseline');
    const first = await build({dataDir,fetcher,interval:0,now});
    const game = data => data.today.leagues.find(league => league.id === 'eng.1').games[0];
    const xg = game(first).pregame.football.xg;
    assert.equal(xg[1].season.played,12);
    assert.doesNotMatch(JSON.stringify(xg),/FotMob|football-data|xGscore|source/i);
    assert.equal(first.report.requests.find(row => row.selectedFor === 'eng.1.football.xg.2026')?.source,'FotMob');
    assert.equal(calls.filter(url => url.endsWith('/2627/E0.csv')).length,1);
    await verify(dataDir);

    const archive = join('football-xg','2026.json');
    const saved = await readFile(join(dataDir,archive),'utf8');
    assert.deepEqual(Object.keys(JSON.parse(saved)['5795365']),['homeId','awayId','start','homeXg','awayXg']);
    calls.length = 0;
    const frozen = await build({dataDir,fetcher,interval:0,now:new Date(game(first).start)});
    assert.equal(game(frozen).pregame.locked,true);
    assert.deepEqual(game(frozen).pregame.football.xg,xg);
    assert.ok(!calls.some(url => /\/match\/|expected_goals|xg-statistics/.test(url)));
    assert.equal(await readFile(join(dataDir,archive),'utf8'),saved);
    await cp(dataDir,baselineDir,{recursive:true});
    await rm(join(baselineDir,archive));
    assert.equal(await commitPlan({dataDir,baselineDir}),'full');
  } finally {
    await rm(root,{recursive:true,force:true});
  }
});
