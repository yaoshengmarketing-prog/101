import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import standings from '../assets/football-standings.js';
import {rememberStandingGame} from './football-standings-history.mjs';
import {browserAvailable} from './nba-post-card-html.mjs';

const id = 'eng.1';
const teams = Array.from({length:20},(_,i) => ({id:String(i + 1),name:['甲隊','乙隊'][i] ?? '球隊' + (i + 1)}));
const baseRow = (team,index) => ({rank:index + 1,team,played:0,wins:0,draws:0,losses:0,goalsFor:0,goalsAgainst:0,points:0,difference:0});
const kickoff = index => '2026-08-' + String(index + 1).padStart(2,'0') + 'T12:00:00Z';
const entries = [
  ['1',['1','2'],[2,0],[1,0],0],
  ['2',['1','2'],[1,1],[0,1],1],
  ['3',['1','2'],[0,2],[0,0],2],
  ['20',['2','1'],[2,3],[2,1],3],
  ['8',['2','1'],[0,0],[0,0],4],
  ['4',['2','1'],[1,0],null,5],
];
const archiveFor = rows => Object.fromEntries(rows.map(([key,teams,score,half,index]) =>
  [id + '/' + key,{teams,score,half,start:kickoff(index)}]));
function fixture(goalShift = 0) {
  const records = teams.map(baseRow);
  records[0] = {...records[0],rank:2,played:6,wins:2,draws:2,losses:2,goalsFor:6 + goalShift,goalsAgainst:6,difference:goalShift,points:7};
  records[1] = {...records[1],rank:1,played:6,wins:2,draws:2,losses:2,goalsFor:6,goalsAgainst:6 + goalShift,difference:-goalShift,points:8};
  const rows = structuredClone(entries);
  rows[0][2][0] += goalShift;
  return {records,archive:archiveFor(rows.toReversed())};
}
const report = fixture => standings.summarize(id,fixture.records,fixture.archive);
const league = {id,name:'英超'};
const options = {title:'英超',name:team => team.name,scope:'all',season:2026};
const css = readFileSync(new URL('../assets/home.css',import.meta.url),'utf8');

test('已賽、未賽、賽果、場均、大小、單雙、零封和半場分布按逐場比分重算', () => {
  const summary = report(fixture());
  const remaining = teams.length * 38 / 2 - entries.length;
  assert.deepEqual([summary.played,summary.remaining,summary.samples,summary.complete],[entries.length,remaining,entries.length,true]);
  assert.deepEqual(summary.outcomes,{home:2,draw:2,away:2});
  assert.deepEqual(summary.goals,{home:6,away:6});
  assert.deepEqual(summary.extras,{over:1,both:2,odd:2,oneGoal:2,homeClean:3,awayClean:2});
  assert.deepEqual(summary.goalBands,[2,3,1,0]);
  assert.deepEqual(summary.halves,{count:5,distribution:[2,2,0,1]});
  const changed = report(fixture(2));
  assert.deepEqual(changed.goals,{home:8,away:6});
  assert.equal(changed.extras.over,2);
  assert.deepEqual(changed.goalBands,[2,2,2,0]);
  assert.match(standings.render(league,summary,options),new RegExp(`<dt>未賽</dt><dd>${remaining} 場</dd>`));
  assert.match(standings.render(league,summary,options),/12 球<\/dd><dd class="fs-detail">場均 2\.00/);
  assert.match(standings.render(league,changed,options),/14 球<\/dd><dd class="fs-detail">場均 2\.33/);
});

test('歐冠未賽場數取自核對過的剩餘賽程，缺少對手清單時留白', () => {
  const champions = {id:'uefa.champions',name:'歐冠'};
  const clubs = Array.from({length:36},(_,i) => ({id:String(i+1),name:`球隊${i+1}`}));
  const records = clubs.map((team,i) => ({...baseRow(team,i),played:6}));
  const schedule = clubs.map((team,i) => ({team,remaining:2,opponents:[
    {team:clubs[(i+1)%clubs.length]}, {team:clubs[(i+clubs.length-1)%clubs.length]},
  ]}));
  const render = schedule => standings.render(champions,
    standings.summarize(champions.id,records,{},undefined,false,schedule),options);
  const remaining = schedule.reduce((count,row) => count+row.opponents.length,0)/2;
  assert.match(render(schedule),new RegExp(`<dt>未賽</dt><dd>${remaining} 場</dd>`));
  assert.match(render([{...schedule[0],opponents:null},...schedule.slice(1)]),/<dt>未賽<\/dt><dd>—<\/dd>/);
});

test('總榜保留名次與積分，主客榜用各自的賽果；攻防使用場均與並列', () => {
  const m = report(fixture());
  assert.equal(m.tables.all[0].team.name,'乙隊');
  assert.equal(m.tables.all[1].points,7);
  for (const scope of ['home','away']) {
    const [b,a] = m.tables[scope];
    assert.equal(b.rank,1);
    assert.equal(a.rank,1);
    assert.ok(b.tied && a.tied);
    assert.deepEqual([b.played,b.wins,b.draws,b.losses,b.goalsFor,b.goalsAgainst,b.points],[3,1,1,1,3,3,4]);
    assert.ok(m.extrema[scope].values.every(value => value === null));
    assert.equal(standings.table(id,m,{...options,scope}).match(/<small>並列<\/small>/g)?.length,2);
  }
  const shifted = report(fixture(2));
  assert.deepEqual(shifted.extrema.all.values.map(v => [v.value,v.teams[0].name]),
    [['1.33','甲隊'],['1.00','乙隊'],['1.00','甲隊'],['1.33','乙隊']]);
  assert.equal(shifted.extrema.home.eligible,0);
  assert.equal(shifted.extrema.away.eligible,0);
  assert.equal(shifted.extrema.all.eligible,2);
});

test('球隊已賽四場時，排名表仍列出戰績、積分與進失球', () => {
  const records = teams.map(baseRow);
  records[0] = {...records[0],played:4,wins:2,draws:2,points:8,goalsFor:5,goalsAgainst:3,difference:2};
  const matches = [[2,1],[1,1],[1,1],[1,0]].map((score,index) =>
    [String(index + 1),['1','2'],score,null,index]);
  const model = standings.summarize(id,records,archiveFor(matches));
  const html = standings.table(id,model,options);
  const row = html.split('<span class="fs-team">甲隊</span>')[1].split('</tr>')[0];
  const cells = [...row.matchAll(/<td(?: class="fs-points")?>(.*?)<\/td>/g)].map(([,cell]) => cell);
  assert.deepEqual(cells.slice(0,8),['4','2','2','0','8','5','3','2']);
  assert.equal(cells[8],'<span class="fs-sample">累積中</span>');
  assert.match(cells[9],/class="fs-form"/);
  assert.equal([...cells[9].matchAll(/role="img"/g)].length,4);
  assert.match(cells[9],/累積中/);
  assert.equal(cells.length,10);
  assert.doesNotMatch(html,/<th scope="col">備註<\/th>/);
  records[0] = {...records[0],played:null};
  const missingPlayed = standings.summarize(id,records,archiveFor(matches));
  assert.doesNotMatch(standings.table(id,missingPlayed,options),/<th scope="col">備註<\/th>/);
  assert.deepEqual(marketFor(model,'all'),Array.from({length:8},() => ['累積中',null]));
});

test('聯賽摘要攻防比較缺值時每格只顯示一次累積中', () => {
  const model = standings.summarize(id,teams.map(baseRow),archiveFor(entries.slice(0,4)));
  const html = standings.render(league,model,options);
  const extremes = html.split('<section class="fs-extremes">')[1].split('</section>')[0];
  const cells = [...extremes.matchAll(/<td>(.*?)<\/td>/g)].map(([,cell]) => cell);
  assert.deepEqual(cells,Array(12).fill('<span class="fs-sample">累積中</span>'));
  assert.match(html,/<dt>和局<\/dt><dd><span class="fs-sample">累積中<\/span><\/dd>/);
  assert.match(html,/<dt>大 2\.5 球（大小）<\/dt><dd><span class="fs-sample">累積中<\/span><\/dd>/);
  assert.match(html,/<dt>總進球<\/dt><dd><span class="fs-sample">累積中<\/span><\/dd>/);
});

function marketFor(model, scope) {
  const html = standings.table(id,model,{...options,mode:'market',scope});
  const row = html.split('<span class="fs-team">甲隊</span>')[1].split('</tr>')[0];
  return [...row.matchAll(/<td class="fs-market-value">(.+?)<\/td>/g)].map(([,content]) => {
    const [text,count] = content.split('<small>');
    return [text.replace(/<[^>]*>/g,''),count ? Number.parseInt(count,10) : null];
  });
}

test('盤路各欄按球隊的主場、客場與總場次計，半場使用自己的分母', () => {
  const model = report(fixture());
  const html = standings.table(id,model,{...options,mode:'market'});
  assert.deepEqual([...html.matchAll(/scope="col">([^<]+)/g)].map(([,label]) => label),
    ['排名','球隊','大於 2.5 球','兩隊都進球','零封','未進球','半場有進球','平均得球','平均失球','總進球單雙']);
  assert.deepEqual(marketFor(model,'all'),[
    ['16.7%',6],['33.3%',null],['33.3%',null],['50.0%',null],['60.0%',5],['1.00',null],['1.00',null],['單 33.3%／雙 66.7%',null],
  ]);
  for (const scope of ['home','away']) {
    assert.deepEqual(marketFor(model,scope),Array.from({length:8},() => ['累積中',null]));
  }
  const shifted = fixture(2);
  shifted.archive[id + '/4'].half = [1,0];
  const updated = report(shifted);
  assert.deepEqual(marketFor(updated,'all'),[
    ['33.3%',6],['33.3%',null],['33.3%',null],['50.0%',null],['66.7%',6],['1.33',null],['1.00',null],['單 33.3%／雙 66.7%',null],
  ]);
});

test('盤路最低五場且只計可核實的比分，官方場次較多時不補入分母', () => {
  const data = fixture();
  delete data.archive[id + '/1'];
  const model = report(data);
  assert.equal(model.tables.all[1].played,6);
  assert.deepEqual(marketFor(model,'all'),[
    ['20.0%',5],['40.0%',null],['20.0%',null],['60.0%',null],['累積中',null],['0.80',null],['1.20',null],['單 40.0%／雙 60.0%',null],
  ]);
  assert.deepEqual(marketFor(model,'home'),Array.from({length:8},() => ['累積中',null]));
  const html = standings.table(id,model,{...options,mode:'market'});
  const empty = html.split('<span class="fs-team">球隊3</span>')[1].split('</tr>')[0];
  assert.equal([...empty.matchAll(/累積中<\/span>/g)].length,8);
  assert.match(html,/每項未滿 5 場顯示累積中/);
});

test('近況依開球時間由新至舊，每個範圍只取五場，不以編號推斷日期', () => {
  const m = report(fixture());
  const a = scope => m.tables[scope].find(row => row.team.id === '1').form.map(row => row.result);
  assert.deepEqual(a('all'),['losses','draws','wins','losses','draws']);
  assert.deepEqual(a('home'),['losses','draws','wins']);
  assert.deepEqual(a('away'),['losses','draws','wins']);
  const html = standings.table(id,m,options);
  assert.match(html,/最新在左/);
  assert.match(html,/08\/06 負 0 比 1/);
  assert.match(standings.table(id,m,{...options,scope:'home'}),/近 5 場/);
});

test('摘要五輪、攻防各五場、近況五場是獨立門檻；缺半場與比分時有提示', () => {
  function drawRound(count) {
    const records = teams.map(baseRow);
    const archive = {};
    for (let i = 0; i < count; i++) {
      const home = i % 20, away = (home + 1 + 2 * Math.floor(i / 20)) % 20;
      for (const index of [home,away]) {
        records[index].played++;
        records[index].draws++;
        records[index].points++;
      }
      archive[id + '/' + i] = {teams:[teams[home].id,teams[away].id],score:[0,0],start:kickoff(i % 27),half:[0,0]};
    }
    return standings.summarize(id,records,archive);
  }
  const mark = /<h3>聯賽摘要<\/h3><span[^>]+>累積中/;
  assert.match(standings.render(league,drawRound(teams.length * 5 / 2 - 1),options),mark);
  assert.doesNotMatch(standings.render(league,drawRound(teams.length * 5 / 2),options),mark);
  const {records,archive} = fixture();
  delete archive[id + '/1'];
  const partial = standings.summarize(id,records,archive);
  assert.equal(partial.complete,false);
  assert.equal(partial.extrema.home.eligible,0);
  assert.match(standings.render(league,partial,options),/已有 5 場比分。逐場比分仍在核對/);
  assert.match(standings.render(league,partial,options),/上半場進球（半場大小） <span[^>]+>累積中/);
  assert.match(standings.table(id,partial,options),/近 5 場/);
  assert.ok(partial.tables.all[1].formIncomplete);
  assert.ok(partial.tables.home.find(row => row.team.id === '1').incomplete);
  for (const mode of ['ranking','market']) {
    const home = standings.table(id,partial,{...options,scope:'home',mode});
    assert.match(home,/主客比分仍在核對/);
    assert.doesNotMatch(home,/<small>[^<]*累積中<\/small>/);
  }
});

test('跳過別的聯賽、延後取得的賽果、季後賽與無效半場，舊資料仍保留可用比分', () => {
  const {records,archive} = fixture();
  archive['fra.1/3'] = archive[id + '/3'];
  archive[id + '/7'] = {...archive[id + '/3'],stage:'finals'};
  archive[id + '/2'].half = [7,0];
  delete archive[id + '/3'].start;
  const historical = standings.summarize(id,records,archive,kickoff(4),true);
  assert.equal(historical.samples,3);
  assert.equal(historical.halves.count,2);
  const current = standings.summarize(id,records,archive);
  assert.equal(current.samples,6);
  assert.ok(current.tables.all[1].formIncomplete);
  const europe = standings.summarize('uefa.europa',records,{
    'uefa.europa/1':archive[id + '/1'],
    'uefa.europa/2':{...archive[id + '/2'],stage:'league-phase'},
    'uefa.europa/3':{...archive[id + '/3'],stage:'knockout-round-playoffs'},
  });
  assert.equal(europe.samples,1);
});

test('賽制區間按當季各聯賽規則，主客場或未核對球季不著區間色', () => {
  const expected = {
    'eng.1':[20,[[1,4],[5,5],[6,6],[18,20]]],'esp.1':[20,[[1,4],[5,5],[6,6],[18,20]]],
    'ita.1':[20,[[1,4],[5,5],[6,6],[18,20]]],'ger.1':[18,[[1,4],[5,5],[6,6],[16,16],[17,18]]],
    'fra.1':[18,[[1,3],[4,4],[5,5],[6,6],[16,16],[17,18]]],'jpn.1':[20,[[18,20]]],
    'aus.1':[12,[[1,2],[3,6]]],'uefa.champions':[36,[[1,8],[9,24],[25,36]]],'uefa.europa':[36,[[1,8],[9,24],[25,36]]],
  };
  for (const [id,[teams,intervals]] of Object.entries(expected)) {
    const result = standings.zonesFor(id,2026,teams,'all');
    assert.deepEqual(result.map(([,first,last]) => [first,last]),intervals,id);
    assert.deepEqual(standings.zonesFor(id,2027,teams,'all'),[]);
    assert.deepEqual(standings.zonesFor(id,2026,teams,'home'),[]);
    assert.deepEqual(standings.zonesFor(id,2026,teams - 1,'all'),[]);
  }
});

test('排名與盤路的可見文字、標題與無障礙名稱均使用中文，並略去更新時間', () => {
  const model = report(fixture(2));
  for (const mode of ['ranking','market']) {
    const html = standings.render(league,model,{...options,mode,updatedAt:'2026-08-31T21:23Z'});
    const labels = [...html.matchAll(/(?:aria-label|title)="([^"]+)"/g)].map(([,label]) => label);
    assert.doesNotMatch([html.replace(/<[^>]*>/g,''),...labels].join(' '),/[A-Za-z]|贏|穩|賺|優勢|獲利|必勝|推薦下注|來源|勝率/);
    assert.doesNotMatch(html,/09\/01 05:23 更新/);
    assert.match(html,/data-stand-scope="all" aria-pressed="true">總</);
    assert.ok(html.indexOf('<table class="tbl fs-table">') < html.indexOf('<h3>聯賽摘要</h3>'));
    const anchor = html.match(/class="fs-jump" href="#([^"]+)">看聯賽摘要/)[1];
    assert.ok(html.includes(`class="fs-summary" id="${anchor}"`));
  }
  const home = standings.render(league,model,{...options,mode:'market',scope:'home'});
  assert.match(home,/data-stand-view="market" aria-pressed="true">盤路</);
  assert.match(home,/data-stand-scope="home" aria-pressed="true">主場</);
  assert.match(standings.render(league,model,options),/和局比例/);
});

test('近況使用實色大方塊，區間保留六像素粗條、整列底色、圖例與螢幕閱讀器標籤', () => {
  assert.match(css,/\.fs-card\{--fs-zone-tint:16%;--fs-zone-bar:6px/);
  assert.match(css,/\.fs-legend li\{[^}]+border-inline-start:var\(--fs-zone-bar\) solid var\(--stand-zone\)/);
  assert.match(css,/\.fs-table tbody tr\[class\*=stand-zone-\]\{--stand-row-bg:color-mix/);
  assert.match(css,/\.stand-grid \.tbl :is\(th,td\)\{background:var\(--stand-row-bg\)/);
  assert.match(css,/\.fs-form>span\[role=img\]\{[^}]+width:26px;height:26px;[^}]+color:#fff/);
  const html = standings.render(league,report(fixture()),options);
  for (const [key,label] of [['wins','勝'],['draws','和'],['losses','負']]) {
    assert.match(css,new RegExp(`\\.fs-form-${key}\\{background:#[0-9a-f]{6}\\}`));
    assert.match(html,new RegExp(`class="fs-form-${key}"[^>]+>${label}<`));
  }
  assert.match(html,/<li class="stand-zone-champions">第 1–4 名 歐冠區/);
  assert.match(html,/<span class="fs-position">（歐冠區）<\/span>/);
});

const require = createRequire(import.meta.url);
const chrome = process.env.CHROME_BIN || ['/usr/bin/google-chrome-stable','/usr/bin/google-chrome','/usr/bin/chromium'].find(existsSync);

test('足球榜表在 390px 可直接看見排名至失球，手機列高 40px、桌機 44px', {skip:!browserAvailable()}, async t => {
  const {chromium} = require('playwright-core');
  let browser;
  try {
    browser = await chromium.launch({executablePath:chrome});
  } catch (error) {
    if (/crashpad[^\n]*Operation not permitted|sandbox_host_linux[^\n]*Operation not permitted/.test(error.message)) {
      t.skip('執行環境的沙箱阻止 Chrome 啟動');
      return;
    }
    throw error;
  }
  t.after(() => browser.close());
  const page = await browser.newPage();
  const english = report(fixture());
  const europeId = 'uefa.champions';
  const europeRows = Array.from({length:36},(_,i) => baseRow({
    id:String(i + 1), name:i === 0 ? '聖彼得堡國際體育俱樂部' : '歐洲隊',
  },i));
  const europe = standings.summarize(europeId,europeRows,{});
  const visibleRanking = ['排名','球隊','賽','勝','和','負','分','得','失'];
  async function measure(id, model, mode) {
    await page.setContent(`<!doctype html><html lang="zh-Hant-TW"><head><style>${css}</style></head>
      <body><main class="wrap"><div class="view-standings stand-grid"><section class="card fs-card">
        ${standings.table(id,model,{...options,mode})}
      </section></div></main></body></html>`);
    await page.evaluate(() => document.fonts.ready);
    return page.locator('.fs-table-wrap').evaluate(wrap => {
      const table = wrap.querySelector('table');
      const width = wrap.getBoundingClientRect();
      const team = table.querySelector('tbody th');
      return {
        pageWidth:document.documentElement.scrollWidth,
        margins:[width.left,innerWidth - width.right],
        rowHeights:[...table.rows].map(row => row.getBoundingClientRect().height),
        visible:[...table.tHead.rows[0].cells]
          .filter(cell => cell.getBoundingClientRect().right <= width.right - 1)
          .map(cell => cell.innerText.trim()),
        teamWidth:team.getBoundingClientRect().width,
        longestTeam:Math.max(...[...table.querySelectorAll('.fs-team')].map(name => {
          const text = document.createRange();
          text.selectNodeContents(name);
          if (text.getClientRects().length !== 1) throw new Error('隊名折行');
          return text.getBoundingClientRect().width;
        })),
        mainSize:parseFloat(getComputedStyle(team).fontSize),
        smallSizes:[...table.querySelectorAll('small, .fs-sample')].map(el => parseFloat(getComputedStyle(el).fontSize)),
        position:[...table.querySelectorAll('.fs-position')].map(el => ({
          width:el.offsetWidth,height:el.offsetHeight,clip:getComputedStyle(el).clipPath,
        })),
        form:[...table.querySelectorAll('.fs-form > [role=img]')].map(el => [el.offsetWidth,el.offsetHeight]),
      };
    });
  }
  for (const width of [390,1280]) {
    await page.setViewportSize({width,height:844});
    for (const mode of ['ranking','market']) {
      const standard = await measure(id,english,mode);
      assert.ok(standard.position.length);
      assert.ok(standard.position.every(({width,height,clip}) => width === 1 && height === 1 && clip === 'inset(50%)'));
      const zoneLabel = /乙隊\s*（歐冠區）/;
      const zoneRow = page.getByRole('rowheader',{name:zoneLabel});
      assert.equal(await zoneRow.count(),1);
      assert.match(await zoneRow.ariaSnapshot(),zoneLabel);
      assert.ok(standard.form.every(([w,h]) => w === 26 && h === 26));
      const longNames = await measure(europeId,europe,mode);
      assert.ok(longNames.teamWidth > standard.teamWidth + 40);
      for (const layout of [standard,longNames]) {
        assert.ok(layout.teamWidth - layout.longestTeam >= 9 && layout.teamWidth - layout.longestTeam <= 11,
          `球隊欄寬 ${layout.teamWidth}、最寬隊名 ${layout.longestTeam}`);
        assert.equal(layout.pageWidth,width);
        assert.ok(layout.rowHeights.every(height => Math.abs(height - (width === 390 ? 40 : 44)) <= 2));
        assert.equal(layout.mainSize,width === 390 ? 14 : 16);
        assert.ok(layout.smallSizes.every(size => size >= 13));
      }
      if (width === 390) {
        const columns = mode === 'ranking' ? visibleRanking : ['排名','球隊','大於 2.5 球','兩隊都進球'];
        for (const layout of [standard,longNames]) {
          assert.deepEqual(layout.margins,[9,9]);
          assert.deepEqual(layout.visible.slice(0,columns.length),columns);
        }
        if (mode === 'ranking') {
          assert.deepEqual(await page.locator('abbr[title]').evaluateAll(labels => labels.map(el => [el.innerText,el.title])),
            [['賽','已賽'],['分','積分'],['得','進球'],['失','失球'],['淨','淨勝球']]);
        }
      }
    }
  }
});

test('資料產生器保存比分方向、半場與日期，只補已有比分的日期時不寫入不同結果', () => {
  const previous = {[id + '/33']:{teams:['1','2'],score:[3,2],firstGoal:'1'}};
  const game = {id:'33',status:'final',home:teams[0],away:teams[1],score:[2,3],start:kickoff(0),periodScores:{firstHalf:[1,2]}};
  assert.equal(rememberStandingGame(previous,league,game,{datesOnly:true}),true);
  assert.deepEqual(previous[id + '/33'],{teams:['1','2'],score:[3,2],firstGoal:'1',start:kickoff(0),half:[2,1]});
  assert.equal(rememberStandingGame(previous,league,{...game,score:[0,1]},{datesOnly:true}),false);
  assert.equal(rememberStandingGame(previous,league,{...game,status:'live'}),false);
  assert.equal(rememberStandingGame(previous,{id:'aus.1'},{...game,stage:'finals'}),false);
  assert.equal(rememberStandingGame(previous,{id:'uefa.europa',europe:true},{...game,stage:'qualifying'}),false);
});
