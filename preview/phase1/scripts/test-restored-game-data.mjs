import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import '../assets/nba-tabs.js';
import '../assets/pregame.js';

const read = path => JSON.parse(readFileSync(new URL('../data/'+path,import.meta.url)));
const {leagues} = read('today.json');
const {render} = globalThis.Phase1Pregame;
const tabs = globalThis.Phase1NbaTabs;
const completed = league => league.games.find(game => game.status === 'final');

test('完賽頁首顯示實際比分，進行中更新標記，未開賽保留時間', () => {
  for (const league of [leagues.find(row => row.sport === 'nba' && completed(row)),
    leagues.find(row => row.sport === 'football' && completed(row)?.periodScores?.secondHalf)]) {
    assert.ok(league);
    const game = completed(league);
    const header = render(game,league,null).split('</header>')[0];
    assert.match(header,/>完賽</);
    const score = game.regulationScore ?? game.score;
    for (const [i,side] of ['away','home'].entries()) {
      assert.ok(header.includes('data-score-side="'+side+'">'+score[i]+'</strong>'));
    }
    if (league.sport === 'football') {
      assert.ok(header.includes('上半場 '+game.periodScores.firstHalf.join('：')));
      assert.ok(header.includes('下半場 '+game.periodScores.secondHalf.join('：')));
    } else {
      const [wins,losses] = game.currentRecords?.[0]?.value ?? game.pregame.sides[0].record.value;
      assert.ok(header.includes(wins+'勝'+losses+'敗'));
    }
    assert.match(render({...game,status:'live'},league,null),/>進行中</);
    const scheduled = render({...game,status:'scheduled'},league,null).split('</header>')[0];
    assert.match(scheduled,/台北時間/);
    assert.doesNotMatch(scheduled,/pa-match-score/);
  }
});

test('足球加時及點球小字保留正規比分，按點球結果顯示勝方', () => {
  const away = {name:'甲隊'}, home = {name:'乙隊'};
  const game = {away,home,status:'final',score:[2,2],extended:true,regulationScore:[1,1],
    periodScores:{firstHalf:[1,0],secondHalf:[0,1],extraTime:[1,1],shootout:[3,4]}};
  const header = render(game,{id:'uefa.champions',sport:'football'},null).split('</header>')[0];
  assert.match(header,/data-score-side="away">1<.*data-score-side="home">1</);
  assert.match(header,/乙隊獲勝.*加時 2：2.*點球 3：4/);
});

test('NBA 使用季資料產生四個堆疊區塊，詳細內容不依賴運彩盤', () => {
  const league = leagues.find(row => row.sport === 'nba' && completed(row));
  const game = completed(league);
  const archive = read('nba-tipoff/'+tabs.seasonOf(game.start)+'.json');
  const catalog = read('team-names.json').nba;
  const players = read('nba-tipoff/player-names.json');
  const names = ['客隊','主隊'];
  const sections = game => tabs.stackedSections(game,archive,catalog,players,names,{stacked:[]});
  const html = render(game,league,null,{nbaSections:() => sections(game)});
  assert.deepEqual(sections(game),sections({...game,odds:{...game.odds,taiwan:{total:9999}}}));
  for (const key of ['players','recent','open','periods']) assert.ok(html.includes('id="nba-detail-'+key+'"'));
  for (const label of ['出場分鐘','進攻效率','防守效率','跳球勝率','先到分數與尾分','得失分分布']) {
    assert.ok(html.includes(label),label);
  }
  assert.doesNotMatch(html,/role="tablist"/);
});

test('足球使用現有對賽往績、預期進失球、國際盤過盤率及本場統計', () => {
  const league = leagues.find(row => row.sport === 'football' && row.games.some(game =>
    game.pregame?.football?.meetings?.length && game.pregame.football.xg?.some(row => row?.season?.played >= 5)));
  const game = league?.games.find(game => game.pregame?.football?.meetings?.length &&
    game.pregame.football.xg?.some(row => row?.season?.played >= 5));
  assert.ok(game);
  const html = render(game,league,null);
  const football = game.pregame.football;
  const row = football.xg.find(row => row?.season?.played >= 5).season;
  assert.match(html,/對賽往績/);
  assert.ok(html.includes([football.meetings[0].awayGoals,football.meetings[0].homeGoals].join('：')));
  assert.match(html,/場均預期進球.*場均預期失球/);
  assert.ok(html.includes(row.xg.toFixed(2)) && html.includes(row.xga.toFixed(2)));
  assert.match(html,/國際盤亞盤過盤率.*進球習慣/);
  const final = league.games.find(row => row.status === 'final' && row.stats?.value);
  assert.match(render(final,league,null),/射門.*射正.*控球.*進球與牌/);
});

test('缺資料仍顯示頁首，NBA 與足球明細可以留空或顯示累積中', () => {
  const game = {away:{name:'甲隊'},home:{name:'乙隊'},start:'2026-12-01T08:00:00Z',status:'final'};
  const nbaSections = names => tabs.stackedSections(game,null,{},null,names,{stacked:[]});
  assert.match(render(game,{id:'nba'},null,{nbaSections}),/完賽.*球員近 5 次出賽.*累積中/);
  assert.match(render(game,{id:'eng.1'},null),/進球與牌.*累積中/);
});
