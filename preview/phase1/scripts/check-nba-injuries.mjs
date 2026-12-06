import { readFile } from 'node:fs/promises';
import catalog from '../data/team-names.json' with {type:'json'};
import { day, espnInjuries, espnSite, nbaTeamKey, officialInjuries, officialReportUrls, pdfToText } from './sports.mjs';
import { nbaPlayerKey } from './nba-pregame.mjs';

const [pdfArg,espnArg] = process.argv.slice(2);
const asOf = new Date();
const espnAddress = espnSite + '/basketball/nba/injuries';
const taipeiTime = value => new Intl.DateTimeFormat('zh-Hant-TW',{
  timeZone:'Asia/Taipei', dateStyle:'medium', timeStyle:'short', hourCycle:'h23'
}).format(new Date(value));

async function load(address) {
  if (!address.startsWith('https://')) return readFile(address);
  const response = await fetch(address,{signal:AbortSignal.timeout(15000)});
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}

async function reportAt(addresses) {
  const failures = [];
  for (const address of addresses) {
    try { return {address,report:officialInjuries(pdfToText(await load(address)))}; }
    catch (error) { failures.push(`${address}（${error.message}）`); }
  }
  throw new Error(`找不到可核對的 NBA 官方報告\n${failures.join('\n')}`);
}

const [{address,report},payload] = await Promise.all([
  reportAt(pdfArg ? [pdfArg] : officialReportUrls(asOf)),
  load(espnArg ?? espnAddress).then(JSON.parse),
]);
const espn = espnInjuries(payload,{includeReported:true});
const matchLabel = group => group.matchup.split('@').map(key => catalog.nba[nbaTeamKey(key)]?.taiwan ?? '待定').join(' 對 ');
const rows = [], uncovered = [];
let compared = 0, same = 0, teams = 0;
for (const group of report.groups) {
  const keys = group.matchup.split('@').map(nbaTeamKey);
  for (const key of keys) {
    const team = catalog.nba[key];
    if (!team) continue;
    const official = group.teams.get(key);
    const other = group.teams.get(keys.find(value => value !== key));
    const fallback = espn[team.english];
    const label = `${group.date.slice(5).replace('-','/')} ${matchLabel(group)}｜${team.taiwan}`;
    const gaps = [];
    if (official?.pending || !official && !other?.entries) gaps.push('官方未提交');
    if (!fallback) gaps.push('ESPN 未回傳該隊');
    if (gaps.length) { uncovered.push(`- ${label}（${gaps.join('、')}）`); continue; }
    teams++;
    const a = new Map([...(official?.entries ?? []),...(official?.available ?? []).map(name => ({name,status:'可出賽'}))]
      .map(row => [nbaPlayerKey(row.name),row]));
    const b = new Map(fallback.map(row => [nbaPlayerKey(row.name),row]));
    for (const player of new Set([...a.keys(),...b.keys()])) {
      const x = a.get(player), y = b.get(player);
      compared++;
      if (x?.status === y?.reported && !y?.commentStatus) { same++; continue; }
      const espnStatus = y ? y.reported + (y.commentStatus ? `（文字說明為${y.commentStatus}）` : '') : '未列名';
      rows.push(`| ${label} | ${(x ?? y).name} | ${x?.status ?? '未列名'} | ${espnStatus} |`);
    }
  }
}

console.log(`# NBA 傷兵第二來源核對

核對時間為台北時間 ${taipeiTime(asOf)}。NBA 官方報告發布於台北時間 ${taipeiTime(report.publishedAt)}，賽程表的日期為美東比賽日。

官方報告有 ${report.groups.length} 場。逐場比對 ${teams} 筆球隊名單、${compared} 筆球員狀態，其中 ${same} 筆一致，${rows.length} 筆不一致或只有一方列名。另有 ${uncovered.length} 筆球隊名單缺一方資料。ESPN 回傳的是當時的球隊傷兵名單，同一天不同場次的官方報告仍逐場對照。姓名比對忽略重音、標點和世代後綴，並將 NBA 的 Hansen Yang 與 ESPN 的 Yang Hansen 合為同一人。

公開頁以該場 NBA 官方已提交的最新報告為準。缺報告或球隊尚未提交時，先查 ESPN，整份 ESPN 抓不到才退回 CBS。ESPN 欄位和文字互相矛盾時，備援顯示「待確認」。異動只在同一場、同一隊、同一來源的前後兩次名單之間比對。

## 不一致或只列在一方的球員

| 美東日期、對戰與球隊 | 球員 | NBA 官方 | ESPN 傷兵欄位 |
| --- | --- | --- | --- |
${rows.join('\n') || '| — | 本次沒有不一致 | — | — |'}

## 缺一方名單的球隊

${uncovered.join('\n') || '本次列出的球隊都有可核對名單。'}

資料讀取於台北 ${day(asOf)}。來源為 [NBA 官方報告](${address}) 與 [ESPN 傷兵資料](${espnArg ?? espnAddress})。
`);
