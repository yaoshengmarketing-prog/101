// 離線重播 2026-12-05 的既有錄製資料。只讀 Flashscore 與 ESPN 欄位。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import live from '../assets/live.js';

const path = process.argv[2];
assert.ok(path,'請提供 samples-tonight.jsonl 路徑');
const fixtures = [
  { key:'CHE-LIV',league:'eng.1',kickoff:'12:30',goals:[[0,1],[0,3]] },
  { key:'RAC-DEP',league:'esp.1',kickoff:'13:00',goals:[[0,1]] },
  { key:'MON-COM',league:'ita.1',kickoff:'14:00',goals:[[0,1]] },
  { key:'LEV-GLA',league:'ger.1',kickoff:'14:30',goals:[[1,0]] },
  { key:'LEI-MAI',league:'ger.1',kickoff:'14:30',goals:[[1,0]] }
];
const samples = new Map();
for (const line of (await readFile(path,'utf8')).trimEnd().split('\n')) {
  const sample = JSON.parse(line);
  if (!/^(?:fs_|espn_)/.test(sample.src)) continue;
  if (!samples.has(sample.src)) samples.set(sample.src,[]);
  samples.get(sample.src).push(sample);
}
for (const source of samples.values()) source.sort((left,right) => left.t_recv - right.t_recv);

function flashscore(sample, fixture, start) {
  const data = sample.status === 200 && !sample.err ? sample.data?.[fixture.key] : null;
  if (!data) return null;
  // 錄製檔已拆欄位。重組這次比分解析器會用到的欄位，讓每筆樣本走正式解析。
  const body = `DA÷2¬DB÷${data.stage ?? ''}¬DC÷${start / 1000}¬DE÷${data.home ?? ''}¬DF÷${data.away ?? ''}¬A1÷¬~`;
  try { return live.parseFlashscoreMatch(body,start); } catch { return null; }
}

function espn(sample, fixture, teams) {
  const data = sample.status === 200 && !sample.err ? sample.data?.[fixture.key] : null;
  if (!data) return null;
  const state = data.status === 'FT' ? 'post' : /^\d|^HT$/.test(data.status ?? '') ? 'in' : 'pre';
  const event = { id:fixture.key, competitions:[{
    status:{ type:{ state },displayClock:data.clock },
    competitors:teams.map((id,i) => ({ homeAway:i ? 'home' : 'away', score:i ? data.home : data.away, team:{id} }))
  }] };
  return live.parse({ events:[event] },'football').get(fixture.key);
}

const firstSeen = (stream, score, read) => stream.find(sample => String(read(sample)) === String(score))?.t_recv;
function readAt(stream) {
  let index = -1;
  return now => {
    while (stream[index + 1]?.t_recv <= now) index++;
    const sample = stream[index];
    return sample && now - sample.t_recv <= live.interval ? sample : null;
  };
}

const result = [];
for (const fixture of fixtures) {
  const start = Date.parse(`2026-12-05T${fixture.kickoff}:00Z`);
  const game = { score:null,status:'scheduled',away:{id:'1'},home:{id:'2'} };
  const flash = samples.get('fs_' + fixture.key);
  const boards = samples.get('espn_' + fixture.league);
  assert.ok(flash?.length && boards?.length,fixture.key);
  const readFlash = sample => sample && flashscore(sample,fixture,start);
  const readEspn = sample => sample && espn(sample,fixture,['1','2']);
  const nextFlash = readAt(flash);
  const nextEspn = readAt(boards);
  const seen = new Map();
  const espnOnly = new Map();
  let prior = null;
  // 絕對時間的 5 秒整點讀取最近一個輪詢間隔內的樣本。錄製中斷時維持最近一次畫面。
  const first = Math.ceil(Math.min(flash[0].t_recv,boards[0].t_recv) / live.interval) * live.interval;
  const last = Math.min(flash.at(-1).t_recv,boards.at(-1).t_recv);
  for (let now = first; now <= last; now += live.interval) {
    const event = readEspn(nextEspn(now));
    const selected = live.selectFlashscore(game,event,readFlash(nextFlash(now)),prior,now);
    if (event?.score && !espnOnly.has(String(event.score))) espnOnly.set(String(event.score),now);
    if (selected?.score && live.classify('football',prior,selected).kind === 'goal' &&
        !seen.has(String(selected.score))) seen.set(String(selected.score),now);
    if (selected) prior = selected;
  }
  for (const score of fixture.goals) {
    const rawFlash = firstSeen(flash,score,readFlash);
    const rawEspn = firstSeen(boards,score,sample => readEspn(sample)?.score);
    const replayFlash = seen.get(String(score));
    const replayEspn = espnOnly.get(String(score));
    assert.ok(rawFlash < rawEspn && replayFlash < replayEspn,`${fixture.key} ${score} 應由 Flashscore 路徑先顯示`);
    result.push({ match:fixture.key, score:[...score].reverse().join(':'), rawSeconds:(rawEspn - rawFlash) / 1000,
      replaySeconds:(replayEspn - replayFlash) / 1000 });
  }
}
assert.equal(result.length,6);
console.table(result);
const mean = field => (result.reduce((sum,row) => sum + row[field],0) / result.length).toFixed(3);
console.log(`通過 ${result.length}/6 球。原始平均領先 ${mean('rawSeconds')} 秒，5 秒重播平均領先 ${mean('replaySeconds')} 秒。`);
