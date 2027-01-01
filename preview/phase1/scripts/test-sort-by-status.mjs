import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const asset = file => readFile(new URL('../assets/' + file,import.meta.url),'utf8');
const [liveCode,detailCode,appCode] = await Promise.all(['live.js','detail.js','app.js'].map(asset));
const date = '2026-12-03';
const tomorrow = '2026-12-04';
const away = {id:'1',name:'客隊'};
const home = {id:'2',name:'主隊'};
const game = (id,status,time,day = date) => ({
  id:String(id), status, start:`${day}T${time}:00+08:00`, away, home, pregame:{},
  score:['live','final'].includes(status) ? [1,0] : null
});
const nba = [
  game(20,'final','10:00'), game(11,'scheduled','11:00'), game(15,'live','10:30'),
  game(17,'cancelled','11:30'), game(23,'scheduled','12:00'), game(9,'scheduled','11:00'),
  game(16,'final','08:00')
];
const football = [
  game(30,'unknown','13:00'), game(21,'live','09:00'), game(12,'scheduled','12:00'),
  game(29,'final','07:00'), game(19,'postponed','06:00')
];
const snapshot = {
  date, tomorrow, leagues:[
    {id:'nba',sport:'nba',games:[...nba,game(44,'final','07:00',tomorrow),game(43,'scheduled','12:00',tomorrow)]},
    {id:'eng.1',sport:'football',name:'英超',games:[...football,game(42,'postponed','08:00',tomorrow),game(41,'live','10:00',tomorrow)]}
  ]
};

function page() {
  const view = {};
  const context = vm.createContext({
    document:{currentScript:null,querySelector:() => null,querySelectorAll:() => [],getElementById:id => id === 'view' ? view : null},
    URL, URLSearchParams, location:{search:'?day=today',href:'https://example.test/'}, matchMedia:() => ({matches:false})
  });
  vm.runInContext(liveCode,context);
  vm.runInContext(detailCode,context);
  const bootstrap = appCode.lastIndexOf('\n  applyTheme();');
  assert.ok(bootstrap > 0);
  vm.runInContext(appCode.slice(0,bootstrap) + `
    globalThis.page = { applyEvents, render(snapshot, sport, day) {
      data = snapshot;
      Object.assign(state,{sport,day});
      renderView();
    } };
  })();`,context);
  return {...context.page,view};
}

function assertGroups(html, expected) {
  const groups = [...html.matchAll(/<section class="gsec"[^>]*><h2>([^<]+)<small>(\d+) 場<\/small><\/h2>([\s\S]*?)<\/section>/g)];
  assert.deepEqual(groups.map(([,label,count,body]) => [
    label, Number(count), [...body.matchAll(/<article [^>]*data-game="(\d+)"/g)].map(match => Number(match[1]))
  ]),expected.map(([label,ids]) => [label,ids.length,ids]));
}

const todayGroups = [['進行中',[21,15]],['未開賽',[9,11,12,23]],['延期／取消',[19,17,30]],['已結束',[29,16,20]]];

test('賽程比分按狀態分組，組內按開賽時間與編號排序，各篩選沿用同一順序', () => {
  const app = page();
  for (const [sport,day,expected] of [
    ['all','today',todayGroups],
    ['nba','today',[['進行中',[15]],['未開賽',[9,11,23]],['延期／取消',[17]],['已結束',[16,20]]]],
    ['football','today',[['進行中',[21]],['未開賽',[12]],['延期／取消',[19,30]],['已結束',[29]]]],
    ['all','tomorrow',[['進行中',[41]],['未開賽',[43]],['延期／取消',[42]],['已結束',[44]]]]
  ]) {
    app.render(snapshot,sport,day);
    assertGroups(app.view.innerHTML,expected);
  }
});

test('沒有延期、取消或未知場次時省略延期／取消分組', () => {
  const app = page();
  app.render(snapshot,'nba','tomorrow');
  assertGroups(app.view.innerHTML,[['未開賽',[43]],['已結束',[44]]]);
});

test('即時更新把完賽與剛開賽的場次立即移組，並更新各組場次數', () => {
  const app = page();
  app.render(snapshot,'all','today');
  assertGroups(app.view.innerHTML,todayGroups);

  const teams = [away,home];
  app.applyEvents(new Map([['15',{status:'final',score:[98,102],teams}]]));
  assertGroups(app.view.innerHTML,[['進行中',[21]],['未開賽',[9,11,12,23]],['延期／取消',[19,17,30]],['已結束',[29,16,20,15]]]);

  app.applyEvents(new Map([['12',{status:'live',score:[0,0],teams}]]));
  assertGroups(app.view.innerHTML,[['進行中',[21,12]],['未開賽',[9,11,23]],['延期／取消',[19,17,30]],['已結束',[29,16,20,15]]]);
});
