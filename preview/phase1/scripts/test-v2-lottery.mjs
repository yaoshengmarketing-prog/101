import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { formatLottery, syncV2Lottery, checkV2Lottery, checkHockeyV2Lottery } from './v2-lottery.mjs';
import { observedMarkets } from './nba-line-snapshots.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const start = '2027-01-03T14:00:00.000Z';
const capturedAt = '2027-01-02T10:00:00.000Z';
const now = Date.parse('2027-01-02T12:00:00.000Z');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-lottery-'));
  t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
  const dataDir = path.join(dir, 'preview/phase1/data');
  const write = (name, value) => {
    const file = name.startsWith('football/') ? path.join(dir, name) : path.join(dataDir, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  };
  const read = name => JSON.parse(fs.readFileSync(path.join(dataDir, name), 'utf8'));
  const football = (id, away = '103', home = '4007') => ({
    match: {id, leagueId: 'ita.1', scoreboard: {start},
      away: {id: away, name: 'AC米蘭'}, home: {id: home, name: '蒙扎'}},
    odds: {international: '國際盤內容', taiwan: ''},
    ats: {away: {text: '7 過 3 倒'}},
  });
  const snapshot = {
    eventId: '1', kickoffUTC: start, lotteryEventId: '1027', matchedHomeId: '4007', matchedAwayId: '103',
    officialTeams: {home: '蒙扎', away: 'AC米蘭'}, capturedAt,
    markets: [
      {play: '不讓分', threshold: null, odds: [{choice: '主勝', price: 3.4}, {choice: '和局', price: 3.2}, {choice: '客勝', price: 1.7}]},
      {play: '讓分', threshold: 1, odds: [{choice: '主勝', price: 1.75}, {choice: '客勝', price: 2.85}]},
      {play: '大小', threshold: 2.5, odds: [{choice: '大', price: 1.62}, {choice: '小', price: 1.82}]},
    ],
    source: 'https://www-talo-ssb-pr.sportslottery.com.tw/daily-coupons',
  };
  write('football/official-odds-snapshots.json', {1: snapshot, 3: {...snapshot, eventId: '3'}});
  write('football-v2/games/ita.1-1.json', football('1'));
  write('football-v2/games/ita.1-2.json', football('2'));
  write('football-v2/games/ita.1-3.json', football('3', '110', '4007'));
  write('football-v2-preview.json', football('1'));

  const basketball = id => ({
    game: {id, leagueId: 'nba', scoreboard: {start}, away: {key: 'BOS', name: '塞爾提克'}, home: {key: 'POR', name: '拓荒者'}},
    lines: {international: {status: '國際盤內容'}, taiwan: {status: '待公布'}},
  });
  write('basketball-v2/games/nba-10.json', basketball('10'));
  write('basketball-v2/games/nba-11.json', basketball('11'));
  const markets = {};
  for (const row of observedMarkets(
    {espnId: '10', start, away: {key: 'BOS'}, home: {key: 'POR'}},
    {spread: -5.5, total: 221.5, moneyline: {away: 2.1, home: 1.6}},
    'taiwan', 'taiwan-official', capturedAt)) {
    markets['taiwan/taiwan-official/' + row.market] = [{
      status: row.status, line: row.line, prices: row.prices, firstObservedAt: capturedAt, lastObservedAt: capturedAt,
    }];
  }
  write('nba-line-snapshots/2026.json', {schema: 1, season: 2026, games: {['10/' + start]: {start, away: 'BOS', home: 'POR', markets}}});

  const tennis = id => ({
    match: {id, taiwanDate: '2027/1/3', awayAliases: ['Coco Gauff'], homeAliases: ['Yulia Putintseva'], scoreboard: {}},
    jia: {name: '高芙'}, yi: {name: '普汀塞娃'}, odds: {taiwan: ''},
  });
  write('tennis-v2/games/wta-20.json', tennis('20'));
  const missingTennis = tennis('21');
  missingTennis.match.awayAliases = ['Other Player'];
  missingTennis.jia.name = '其他球員';
  write('tennis-v2/games/wta-21.json', missingTennis);
  write('lottery-raw/2027-01-03.json', {schema: 1, date: '2027-01-03', games: [{
    idfosporttype: 'TNS', idfoevent: '30', idfoeventtype: 'MATCH', tsstart: start,
    participantname_away: 'Putintseva, Yulia', participantname_home: 'Gauff, Coco',
    firstObservedAt: capturedAt, lastObservedAt: capturedAt,
    markets: [
      {name: 'Winner', ismainline: true, selections: [
        {name: 'Putintseva, Yulia', price: 4.5}, {name: 'Gauff, Coco', price: 1.1}]},
      {name: 'Game Handicap -5.5', line: -5.5, ismainline: true, selections: [
        {name: 'Putintseva, Yulia +5.5', price: 1.8}, {name: 'Gauff, Coco -5.5', price: 1.7}]},
    ],
  }]});

  const hockey = {
    match: {id: '40', away: {name: '佛羅里達美洲豹'}, home: {name: '納許維爾掠奪者'},
      scoreboard: {start, status: '未開賽'}},
    odds: {taiwan: '尚未開盤'},
  };
  write('hockey-v2/games/nhl-40.json', hockey);
  return {dir, dataDir, write, read, snapshot};
}

test('足球、籃球、網球讀取已擷取運彩盤，沒有盤口就留空，且不改統計', async t => {
  const f = fixture(t);
  assert.ok(checkV2Lottery(f.dataDir, {now}).length > 0);
  await syncV2Lottery(f.dataDir, {now});
  const expected = 'AC米蘭（客） -1、大小 2.5 球；獨贏 AC米蘭（客） 1.70、和局 3.20、蒙扎（主） 3.40';
  const first = f.read('football-v2/games/ita.1-1.json');
  assert.equal(first.odds.taiwan, expected);
  assert.equal(f.read('football-v2-preview.json').odds.taiwan, expected);
  assert.equal(first.odds.international, '國際盤內容');
  assert.deepEqual(first.ats, {away: {text: '7 過 3 倒'}});
  assert.equal(f.read('football-v2/games/ita.1-2.json').odds.taiwan, '');
  assert.equal(f.read('football-v2/games/ita.1-3.json').odds.taiwan, '', '隊伍不符不得套用');
  assert.equal(f.read('basketball-v2/games/nba-10.json').lines.taiwan.status,
    '拓荒者（主） -5.5、大小 221.5 分；獨贏 塞爾提克（客） 2.10、拓荒者（主） 1.60');
  assert.equal(f.read('basketball-v2/games/nba-11.json').lines.taiwan.status, '');
  assert.equal(f.read('tennis-v2/games/wta-20.json').odds.taiwan,
    '高芙（甲） -5.5；獨贏 高芙（甲） 1.10、普汀塞娃（乙） 4.50');
  assert.equal(f.read('tennis-v2/games/wta-21.json').odds.taiwan, '');
  assert.deepEqual(checkV2Lottery(f.dataDir, {now}), []);
  assert.deepEqual(await syncV2Lottery(f.dataDir, {now}), []);

  first.odds.taiwan = '';
  f.write('football-v2/games/ita.1-1.json', first);
  assert.ok(checkV2Lottery(f.dataDir, {now}).some(e => e.includes('ita.1-1.json')));
});

test('舊頁保存的較新運彩盤會更新單場頁，開賽後擷取的盤口不使用', async t => {
  const f = fixture(t);
  const game = {id: '2', start, away: {id: '103'}, home: {id: '4007'},
    odds: {taiwan: {spread: 0, total: 3, capturedAt}}};
  f.write('today.json', {leagues: [{id: 'ita.1', games: [game]}]});
  await syncV2Lottery(f.dataDir, {now, sportsOnly: true, hockey: false});
  assert.equal(f.read('football-v2/games/ita.1-2.json').odds.taiwan, '平手、大小 3 球');

  const later = {...f.snapshot, eventId: '1', capturedAt: start};
  f.write('football/official-odds-snapshots.json', {1: later});
  const first = f.read('football-v2/games/ita.1-1.json');
  first.odds.taiwan = '';
  f.write('football-v2/games/ita.1-1.json', first);
  await syncV2Lottery(f.dataDir, {now: Date.parse(start) + 1000, hockey: false});
  assert.equal(f.read('football-v2/games/ita.1-1.json').odds.taiwan, '');
  assert.equal(formatLottery({code: '1027'}, 'football', 'AC米蘭', '蒙扎'), '');
});

test('冰球可使用舊冰球頁保存的運彩盤口，漏顯示時檢查失敗', async t => {
  const f = fixture(t);
  const {teamKey} = await import('./hockey.mjs');
  f.write('hockey.json', {games: [{
    id: 'nhl-40', start,
    away: {key: teamKey('佛羅里達美洲豹')}, home: {key: teamKey('納許維爾掠奪者')},
    hockey: {taiwan: {code: '4401', availability: 'open', updatedAt: capturedAt,
      markets: {spread: {line: 1.5, prices: {away: 2.1, home: 1.7}}}}},
  }]});
  assert.ok((await checkHockeyV2Lottery(f.dataDir)).length > 0);
  await syncV2Lottery(f.dataDir, {now});
  assert.equal(f.read('hockey-v2/games/nhl-40.json').odds.taiwan.code, '4401');
  assert.deepEqual(await checkHockeyV2Lottery(f.dataDir), []);

  const context = {globalThis: null};
  context.globalThis = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(root, 'assets/hockey-markets.js'), 'utf8'), context);
  const html = context.HockeyMarkets.render(f.read('hockey-v2/games/nhl-40.json').odds.taiwan,
    ['佛羅里達美洲豹', '納許維爾掠奪者'], '台灣運彩盤', {lottery: true});
  assert.match(html, /佛羅里達美洲豹（客） -1.5/);
});

function renderContext() {
  const app = {innerHTML: '', setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector() {return null;}, querySelectorAll() {return [];}};
  const c = {
    window: null, URLSearchParams, console, __V2_PRERENDER__: true,
    location: {search: '', pathname: '/preview', href: 'http://127.0.0.1/preview'},
    localStorage: {getItem() {return 'light';}, setItem() {}},
    document: {title: '', head: {appendChild() {}}, body: app,
      getElementById(id) {return id === 'app' ? app : null;},
      querySelector() {return null;}, querySelectorAll() {return [];},
      addEventListener() {}, createElement() {return {setAttribute() {}, appendChild() {}};}},
  };
  c.window = c;
  c.globalThis = c;
  vm.createContext(c);
  return {c, app};
}

test('四種球的新版單場頁渲染已填入的運彩盤，缺少時不顯示未提供', () => {
  const sports = [
    ['football', ['v2-common.js', 'football-v2.js'], d => d.odds.taiwan,
      (d, v) => {d.odds.taiwan = v;}, (c) => c.FootballV2.render],
    ['basketball', ['v2-common.js', 'basketball-v2.js'], d => d.lines?.taiwan?.status,
      (d, v) => {d.lines.taiwan.status = v;}, (c) => c.BasketballV2.renderGame],
    ['tennis', ['v2-common.js', 'tennis-v2.js'], d => d.odds.taiwan,
      (d, v) => {d.odds.taiwan = v;}, (c) => c.TennisV2.render],
    ['hockey', ['v2-common.js', 'hockey-markets.js', 'hockey-v2.js'], d => d.odds.taiwan,
      (d, v) => {d.odds.taiwan = v;}, (c) => c.HockeyV2.render],
  ];
  for (const [sport, scripts, get, set, renderer] of sports) {
    const {c, app} = renderContext();
    for (const file of scripts) vm.runInContext(fs.readFileSync(path.join(root, 'assets', file), 'utf8'), c);
    const data = JSON.parse(fs.readFileSync(path.join(root, 'data', sport + '-v2-preview.json'), 'utf8'));
    const render = () => {
      app.innerHTML = '';
      const fn = renderer(c);
      if (sport === 'football') fn(data, {range: 'split'});
      else if (sport === 'tennis') fn(data, {range: data.jia.defaultSampleKey, missingGame: false});
      else if (sport === 'basketball') fn(data, app);
      else fn(data);
      return app.innerHTML;
    };
    if (sport !== 'hockey') {
      const teams = sport === 'football' ? [data.match.away.name, data.match.home.name]
        : sport === 'basketball' ? [data.game.away.name, data.game.home.name] : [data.jia.name, data.yi.name];
      set(data, formatLottery({spread: 1.25, total: 2.75, moneyline: {away: 1.71, home: 2.31}}, sport, ...teams));
      const html = render();
      assert.ok(html.includes('台灣運彩盤'), sport);
      assert.ok(html.includes(teams[0] + (sport === 'tennis' ? '（甲）' : '（客）') + ' -1.25'), sport);
      assert.ok(html.includes(teams[1] + (sport === 'tennis' ? '（乙）' : '（主）')), sport);
      set(data, '');
    } else {
      set(data, {code: '4401', availability: 'open', updatedAt: capturedAt,
        markets: {spread: {line: -1.5, prices: {away: 1.7, home: 2.1}}}});
      const html = render();
      assert.ok(html.includes('台灣運彩盤'), sport);
      assert.ok(html.includes(data.match.home.name), sport);
      assert.match(html, /（主） -1\.5/);
      set(data, '尚未開盤');
    }
    assert.equal(Boolean(get(data)) && sport !== 'hockey', false);
    const empty = render();
    assert.ok(!/台灣運彩盤<\/span>/.test(empty), sport + ' 缺少運彩盤時應隱藏該格');
    assert.ok(!/台灣運彩盤[^<]*<[^>]*>[^<]*未提供/.test(empty), sport);
  }
});

test('每日建置與每次預先產生 HTML 都會同步運彩盤', () => {
  const read = name => fs.readFileSync(path.join(root, 'scripts', name), 'utf8');
  assert.ok((read('build-football-v2-batch.py').match(/"v2-lottery\.mjs"/g) ?? []).length >= 2);
  assert.match(read('prerender-v2.mjs'), /await syncV2Lottery\(/);
  assert.match(read('check-required-sections.mjs'), /checkV2Lottery\(/);
});
