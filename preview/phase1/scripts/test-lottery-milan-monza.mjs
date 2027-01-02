import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { pairLotteryGame } from './fetch-lottery-lines.mjs';
import { matchOdds, parseTaiwanList } from './odds.mjs';

const readJson = path => JSON.parse(readFileSync(new URL('../data/' + path, import.meta.url), 'utf8'));
const start = '2027-01-02T19:45:00.000Z';
const captured = '2027-01-02T10:30:00.000Z';
const game = (id, away, home, time = start) => ({
  league:'ita.1', espnId:id, start:time, status:'scheduled', away:{id:away}, home:{id:home}
});
const milan = game('401874986','103','4007');
const inter = game('401874793','110','4007');
const pair = (away, home, schedule = [milan]) =>
  pairLotteryGame({away,home,start},schedule,'ita.1',captured);

test('台灣運彩 AC米蘭、蒙扎與舊寫法都對應同一場', () => {
  for (const away of ['AC米蘭','AC 米蘭','AC Milan']) {
    for (const home of ['蒙扎','蒙札']) {
      assert.equal(pair(away,home).game,milan,away + ' @ ' + home);
    }
  }
  assert.equal(pair('蒙札','AC米蘭',[game('2','4007','103')]).game?.espnId,'2');
  assert.equal(pair('AC米蘭','蒙扎',[game('3','103','110')]).game,undefined);
  assert.equal(pair('蒙扎','AC米蘭').reason,'ESPN 與站方主客相反');
});

test('單寫米蘭依賽事 ESPN 隊伍編號區分 AC米蘭與國際米蘭', () => {
  assert.equal(pair('米蘭','蒙札',[milan]).game,milan);
  assert.equal(pair('米蘭','蒙扎',[inter]).game,inter);
  assert.equal(pair('蒙札','米蘭',[game('4','4007','110')]).game?.espnId,'4');
  assert.equal(pair('AC米蘭','國際米蘭',[inter]).game,undefined);
  assert.equal(pair('AC米蘭','蒙扎',[inter]).game,undefined);
  assert.equal(pair('國際米蘭','蒙扎',[milan]).game,undefined);

  const derby = game('5','103','110');
  assert.equal(pair('米蘭','國際米蘭',[derby]).game,derby);
  assert.equal(pair('AC米蘭','米蘭',[derby]).game,derby);
  assert.equal(pair('國際米蘭','AC米蘭',[derby]).game,undefined);

  assert.equal(pair('米蘭','蒙扎',[milan,inter]).reason,'有多筆 ESPN 賽程符合');
  assert.equal(pair('米蘭','米蘭',[derby]).game,undefined);
  assert.equal(pair('米蘭','未知球隊',[milan]).game,undefined);
  assert.equal(pair('米蘭','蒙扎',[game('6','104','4007')]).game,undefined);
  assert.equal(pair('米蘭','蒙扎',[game('7','103','4007','2027-01-03T11:30:00.000Z')]).game,undefined);
  assert.equal(matchOdds(milan,[{away:'米蘭',home:'Monza',start}],'ita.1','international'),null);
});

test('運彩賽事清單以 AC米蘭 和 蒙扎 解析後可配對', () => {
  const html = '<li><time datetime="' + start + '"></time><div><span class="events_league__test">足球 · 義大利甲級聯賽' +
    '<span> · 未開賽</span></span></div><span class="editorial_away__test">AC米蘭</span>' +
    '<span class="editorial_home__test">蒙扎</span><a data-event-details="true" href="/events/football/2027-01-03/jbot-ftb-2027-01-03-1027">賽事詳情</a></li>';
  const [row] = parseTaiwanList('<div data-event-details="false"></div>' + html).games;
  assert.ok(row);
  assert.equal(pairLotteryGame(row,[milan],row.league,captured).game,milan);
});

test('別名以 ESPN 編號記錄，顯示名稱跟台灣運彩一致', () => {
  const aliases = readJson('odds-team-aliases.json');
  const names = readJson('team-names.json').football;
  assert.deepEqual(Object.keys(aliases.footballByEspnId).sort(),['103','110','3751','4007']);
  assert.ok(aliases.footballByEspnId['3751'].aliases.includes('艾爾切'));
  assert.ok(aliases.footballByEspnId['103'].aliases.includes('AC米蘭'));
  assert.ok(aliases.footballByEspnId['4007'].aliases.includes('蒙札'));
  assert.deepEqual(aliases.ambiguousFootball['米蘭'],['103','110']);
  assert.equal(names['103'].taiwan,'AC米蘭');
  assert.equal(names['110'].taiwan,'國際米蘭');
  assert.equal(names['4007'].taiwan,'蒙扎');

  const script = fileURLToPath(new URL('./build-football-v2-batch.py',import.meta.url));
  const code = `import runpy, sys, json
sys.path.insert(0, sys.argv[2])
m = runpy.run_path(sys.argv[1])
n = m["Names"]()
print(json.dumps([n.team("103"), n.team("110"), n.team("4007"), n.team("86"), m["CITY_ZH"]["Milano"], m["zh_name"]("PSV恩荷芬")], ensure_ascii=False))
`;
  const result = spawnSync('python3',['-c',code,script,fileURLToPath(new URL('.',import.meta.url))],{encoding:'utf8',env:{...process.env,PYTHONDONTWRITEBYTECODE:'1'}});
  assert.equal(result.status,0,result.stderr);
  const values = JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.deepEqual(values.slice(0,3),['AC米蘭','國際米蘭','蒙扎']);
  assert.ok(values[3]);
  assert.deepEqual(values.slice(4),['米蘭','恩荷芬']);
});

test('塞爾提克與拓荒者的運彩隊名可以正常配對', () => {
  const nba = {league:'nba',espnId:'401910250',start:'2027-01-03T03:00:00.000Z',status:'scheduled',
    away:{key:'BOS',name:'塞爾提克'},home:{key:'POR',name:'拓荒者'}};
  for (const [away,home] of [['波士頓塞爾提克','波特蘭拓荒者'],['塞爾提克','拓荒者']]) {
    assert.equal(pairLotteryGame({away,home,start:nba.start},[nba],'nba',captured).game,nba);
  }
});
