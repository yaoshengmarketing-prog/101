#!/usr/bin/env node
// 直接列舉已保存的運彩來源；不使用單場頁的配對程式。
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const here=path.dirname(fileURLToPath(import.meta.url));
const defaultDir=path.resolve(here,'../data');
const daily=/^\d{4}-\d{2}-\d{2}\.json$/;
const sports={FBL:'football',BKB:'basketball',HKY:'hockey',TNS:'tennis',UFB:'nfl'};
const labels={football:'足球',basketball:'籃球',hockey:'冰球',tennis:'網球',nfl:'美式足球',
 DAR:'飛鏢',RBU:'橄欖球',VBL:'排球',FSL:'五人制足球',HBL:'手球',MMA:'綜合格鬥',BAD:'羽球',BVB:'沙灘排球',TBT:'桌球'};
const str=v=>String(v??'').trim();
const join=parts=>parts.join('/');
function key(v){
 let s=str(v).normalize('NFKC').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 if(s.includes(',')){const [last,...first]=s.split(',');s=first.join(' ')+' '+last;}
 return s.replace(/[^\p{L}\p{N}]/gu,'').replace(/^aleksandrshevchenko$/,'alexandershevchenko');
}
function day(v){
 const t=Date.parse(v);
 return Number.isFinite(t)?new Date(t+8*3600000).toISOString().slice(0,10):'';
}
function pageDay(g){
 const m=/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(str(g.taiwanDate));
 return m?[m[1],m[2].padStart(2,'0'),m[3].padStart(2,'0')].join('-'):day(g.scoreboard?.start??g.start);
}
const shown=v=>typeof v==='string'
 ?Boolean(v.trim())&&!/^(未提供|待公布|尚未開盤|暫無資料|[-–—]+)$/.test(v.trim())
 :Boolean(v&&typeof v==='object'&&v.markets&&Object.keys(v.markets).length);
const hasMarket=v=>Boolean(v&&typeof v==='object'&&(
 Number.isFinite(v.spread)||Number.isFinite(v.total)||Number.isFinite(v.line)||
 Object.values(v.moneyline??{}).some(p=>Number(p)>1)||
 Object.values(v.prices??{}).some(p=>Number(p)>1)||
 (v.markets&&Object.keys(v.markets).length)));
const intersects=(a,b)=>[...a].some(x=>b.has(x));

export function lotteryCoverage(dataDir=defaultDir,options={}){
 dataDir=path.resolve(dataDir);
 const now=options.now??Date.now(),cache=new Map();
 const absolute=f=>{
  if(!cache.has(f)){
   try{cache.set(f,JSON.parse(fs.readFileSync(f,'utf8')));}
   catch(e){if(e.code==='ENOENT')cache.set(f,null);else throw e;}
  }
  return cache.get(f);
 };
 const read=f=>absolute(path.join(dataDir,f));
 const list=(dir,pattern=daily)=>{
  try{return fs.readdirSync(path.join(dataDir,dir)).filter(f=>pattern.test(f)).sort().map(f=>dir+'/'+f);}
  catch(e){if(e.code==='ENOENT')return [];throw e;}
 };
 const reference=f=>read(f)??absolute(path.join(defaultDir,f))??{};
 const catalog=reference('team-names.json'),extra=reference('odds-team-aliases.json');
 const footballAliases=absolute(path.join(here,'lottery-football-teams.json'))??{};
 const tennisAliases=absolute(path.join(here,'tennis-lottery-aliases.json'))?.players??{};
 const groups={football:[],basketball:[],hockey:[],tennis:[],nfl:[]};
 for(const [cat,sport] of [['football','football'],['nba','basketball'],['nhl','hockey'],['nfl','nfl']]){
  for(const [id,r] of Object.entries(catalog[cat]??{}))
   groups[sport].push({id,names:new Set([r.english,r.sourceName,r.taiwan,...(r.aliases??[]),
    ...(sport==='football'?[]:[id])].map(key).filter(Boolean))});
 }
 const fb=id=>{
  let g=groups.football.find(x=>x.id===String(id));
  if(!g){g={id:String(id),names:new Set()};groups.football.push(g);}
  return g;
 };
 for(const [n,id] of Object.entries({...footballAliases,...(extra.taiwan??{})}))fb(id).names.add(key(n));
 for(const [id,r] of Object.entries(extra.footballByEspnId??{}))for(const n of r.aliases??[])fb(id).names.add(key(n));
 for(const [english,r] of Object.entries(tennisAliases))
  groups.tennis.push({id:english,names:new Set([english,r.site,...(r.lottery??[])].map(key).filter(Boolean))});

 const aliasIndex={};
 for(const [sport,rows] of Object.entries(groups)){
  aliasIndex[sport]=new Map();
  for(const g of rows)for(const n of g.names){
   if(!aliasIndex[sport].has(n))aliasIndex[sport].set(n,[]);
   aliasIndex[sport].get(n).push(g);
  }
 }
 function expand(sport,names){
  const out=new Set(names.map(key).filter(Boolean));
  for(const n of [...out]){
   const found=aliasIndex[sport]?.get(n)??[];
   if(found.length===1)for(const alias of found[0].names)out.add(alias);
  }
  return out;
 }

 const pages=[];
 for(const sport of ['football','basketball','hockey','tennis']){
  for(const file of list(sport+'-v2/games',/\.json$/)){
   const d=read(file),g=sport==='basketball'?d?.game:d?.match;
   if(!g||g.id==null)continue;
   const sides=[0,1].map(i=>{
    if(sport==='tennis'){
     const s=i?'yi':'jia';
     return expand(sport,[d[s]?.name,...(g[i?'homeAliases':'awayAliases']??[])]);
    }
    const t=g[i?'home':'away']??{};
    const names=[t.name,t.english,t.sourceName];
    if(sport==='hockey'||sport==='basketball'&&g.leagueId==='nba')names.push(t.key);
    if(sport==='hockey')names.push(...(g[i?'homeAliases':'awayAliases']??[]));
    const out=expand(sport,names);
    if(sport==='football'&&t.id!=null)for(const n of fb(t.id).names)out.add(n);
    return out;
   });
   const value=sport==='basketball'?d.lines?.taiwan?.status:d.odds?.taiwan;
   pages.push({sport,file,id:str(g.id),league:str(g.leagueId),date:pageDay(g),
    start:g.scoreboard?.start??g.start,a:sides[0],b:sides[1],shown:shown(value),
    code:value&&typeof value==='object'?str(value.code):''});
  }
 }
 const range=rows=>{
  const dates=rows.map(p=>p.date).filter(Boolean).sort();
  return dates.length?[dates[0],dates[dates.length-1]]:null;
 };
 const window=range(pages);
 const windows=Object.fromEntries(['football','basketball','hockey','tennis'].map(s=>[s,range(pages.filter(p=>p.sport===s))]));
 const inWindow=(sport,date)=>{
  const w=windows[sport]??window;
  return Boolean(w&&date&&date>=w[0]&&date<=w[1]);
 };
 const captured=[];
 function add(e){
  const date=day(e.start);
  if(!inWindow(e.sport,date))return;
  if(e.capturedAt){
   const t=Date.parse(e.capturedAt);
   if(Number.isFinite(t)&&(t>now||t>=Date.parse(e.start)))return;
  }
  captured.push({...e,date,away:str(e.away),home:str(e.home),code:str(e.code)});
 }

 for(const file of list('lottery-raw')){
  for(const r of read(file)?.games??[]){
   if(!r)continue;
   const valid=(r.markets??[]).some(m=>!m?.is4inrunning&&(m?.selections??[]).some(s=>
    Number(s?.price)>1||(s?.currentpriceup!=null&&Number(s.currentpriceup)>=0&&Number(s.currentpricedown)>0)));
   if(!valid)continue;
   add({sport:sports[r.idfosporttype]??str(r.idfosporttype)??'其他',start:r.tsstart,
    away:r.participantname_away,home:r.participantname_home,league:str(r.tournamentname),
    code:r.listcode,event:str(r.idfoevent),source:file,capturedAt:r.firstObservedAt??r.lastObservedAt});
  }
 }
 const footballFile=options.footballFile??path.resolve(dataDir,'../../../football/official-odds-snapshots.json');
 for(const [id,r] of Object.entries(absolute(footballFile)??{})){
  if(!Array.isArray(r?.markets)||!r.markets.length)continue;
  add({sport:'football',start:r.kickoffUTC,id:str(r.eventId??id),away:r.officialTeams?.away,home:r.officialTeams?.home,
   awayId:r.matchedAwayId,homeId:r.matchedHomeId,code:r.lotteryEventId,
   source:'football/official-odds-snapshots.json',capturedAt:r.capturedAt});
 }
 for(const file of list('nba-line-snapshots',/^\d{4}\.json$/)){
  for(const [id,r] of Object.entries(read(file)?.games??{})){
   const obs=Object.entries(r?.markets??{}).filter(([m])=>m.startsWith('taiwan/'))
    .flatMap(([,rows])=>Array.isArray(rows)?rows:[]).filter(o=>o.status==='available'&&hasMarket(o));
   if(!obs.length)continue;
   add({sport:'basketball',id:id.split('/')[0],start:r.start,league:'NBA',
    away:catalog.nba?.[r.away]?.taiwan??r.away,home:catalog.nba?.[r.home]?.taiwan??r.home,
    source:file,capturedAt:obs.map(o=>o.firstObservedAt??o.lastObservedAt).filter(Boolean).sort()[0]});
  }
 }
 for(const file of list('hockey-lottery')){
  for(const r of read(file)?.games??[]){
   if(shown(r.taiwan))add({sport:'hockey',id:str(r.id).replace(/^nhl-/,''),start:r.start,league:'NHL',
    away:catalog.nhl?.[r.teams?.[0]]?.taiwan??r.teams?.[0],home:catalog.nhl?.[r.teams?.[1]]?.taiwan??r.teams?.[1],
    code:r.taiwan.code,source:file});
  }
 }
 for(const r of read('hockey.json')?.games??[]){
  if(shown(r.hockey?.taiwan))add({sport:'hockey',id:str(r.id).replace(/^nhl-/,''),start:r.start,league:'NHL',
   away:r.away?.name,home:r.home?.name,code:r.hockey.taiwan.code,source:'hockey.json'});
 }
 for(const file of ['today.json',...list('daily'),...list('football-preview')]){
  if(file!=='today.json'&&window){
   const d=Date.parse(path.basename(file,'.json'));
   if(d<Date.parse(window[0])-2*86400000||d>Date.parse(window[1])+2*86400000)continue;
  }
  for(const l of read(file)?.leagues??[]){
   const sport=l.sport==='nba'?'basketball':str(l.sport);
   for(const g of l.games??[]){
    const t=g.odds?.taiwan;
    if(hasMarket(t))add({sport,id:str(g.id??g.espnId),leagueId:str(l.id),start:g.start,
     away:g.away?.name??g.away?.key,home:g.home?.name??g.home?.key,code:t.code,
     league:str(l.name),source:file,capturedAt:t.capturedAt});
   }
  }
 }
 for(const file of list('odds-history',/-\d{4}\.json$/)){
  const h=read(file),league=str(h?.league);
  const sport=league==='nba'?'basketball':league==='nfl'?'nfl':'football';
  for(const r of h?.games??[]){
   if(!r?.taiwan||!inWindow(sport,day(r.start)))continue;
   const t=[r.taiwan.close,r.taiwan.open].find(hasMarket);
   if(t)add({sport,id:str(r.id),leagueId:league,start:r.start,league,code:r.taiwan.code,
    away:sport==='basketball'?(catalog.nba?.[r.away]?.taiwan??r.away):r.away,
    home:sport==='basketball'?(catalog.nba?.[r.home]?.taiwan??r.home):r.home,
    source:file,capturedAt:t.capturedAt});
  }
 }

 for(const e of captured){
  const a=expand(e.sport,[e.away]),b=expand(e.sport,[e.home]);
  if(e.sport==='football'){
   if(e.awayId!=null)for(const n of fb(e.awayId).names)a.add(n);
   if(e.homeId!=null)for(const n of fb(e.homeId).names)b.add(n);
  }
  e.pages=pages.filter(p=>{
   if(p.sport!==e.sport)return false;
   const timeMatch=Math.abs(Date.parse(p.start)-Date.parse(e.start));
   if(e.id)return p.id===e.id&&(!e.leagueId||!p.league||p.league===e.leagueId)&&
    (p.date===e.date||timeMatch<=3*3600000);
   if(p.date!==e.date)return false;
   return (intersects(p.a,a)&&intersects(p.b,b))!==(intersects(p.a,b)&&intersects(p.b,a));
  });
 }

 // 不同來源保存同一場時，可利用同日的運彩編號合併；只接受唯一頁面。
 const byCode=new Map();
 for(const e of captured){
  if(!e.code||!e.pages.length)continue;
  const k=join([e.sport,e.date,e.code]);
  if(!byCode.has(k))byCode.set(k,[]);
  byCode.get(k).push(e);
 }
 for(const e of captured){
  if(e.pages.length||!e.code)continue;
  const candidates=(byCode.get(join([e.sport,e.date,e.code]))??[])
   .filter(r=>Math.abs(Date.parse(r.start)-Date.parse(e.start))<=15*60000);
  const found=new Map(candidates.flatMap(r=>r.pages).map(p=>[p.file,p]));
  if(found.size===1)e.pages=[...found.values()];
 }

 // 不依賴配對程式，合併不同來源保存的同一場比賽。
 const parent=captured.map((_,i)=>i);
 const find=i=>{while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}return i;};
 const close=(x,y,minutes)=>Math.abs(Date.parse(x.start)-Date.parse(y.start))<=minutes*60000;
 const conflicts=(x,y)=>{
  if(x.sport!==y.sport)return false;
  if(x.event&&y.event&&x.event!==y.event)return true;
  if(x.pages.length===1&&y.pages.length===1&&x.pages[0].file!==y.pages[0].file)return true;
  if(x.id&&y.id&&x.id!==y.id&&(x.leagueId??'')===(y.leagueId??''))return true;
  return false;
 };
 const members=new Map(captured.map((_,i)=>[i,[i]]));
 const unite=(i,j)=>{
  let x=find(i),y=find(j);
  if(x===y)return;
  if(members.get(x).length<members.get(y).length)[x,y]=[y,x];
  if(members.get(x).some(a=>members.get(y).some(b=>conflicts(captured[a],captured[b]))))return;
  parent[y]=x;
  members.get(x).push(...members.get(y));
  members.delete(y);
 };
 const index=new Map();
 captured.forEach((e,i)=>{
  const keys=[];
  if(e.pages.length===1)keys.push('page/'+e.pages[0].file);
  if(e.event)keys.push(join(['event',e.sport,e.event]));
  if(e.id)keys.push(join(['id',e.sport,e.date,e.id]));
  if(e.code)keys.push(join(['code',e.sport,e.date,e.code]));
  const a=expand(e.sport,[e.away]),b=expand(e.sport,[e.home]);
  if(a.size&&b.size){
   const ends=[...a].flatMap(x=>[...b].map(y=>[x,y].sort().join('|')));
   for(const n of new Set(ends))keys.push(join(['name',e.sport,e.date,n]));
  }
  for(const k of new Set(keys)){
   for(const j of index.get(k)??[]){
    const other=captured[j];
    if(e.sport!==other.sport)continue;
    if(k.startsWith('page/')||k.startsWith('event/')){unite(i,j);continue;}
    if(k.startsWith('id/')&&e.leagueId&&other.leagueId&&e.leagueId!==other.leagueId)continue;
    if(close(e,other,15))unite(i,j);
   }
   if(!index.has(k))index.set(k,[]);
   index.get(k).push(i);
  }
 });
 const rows=[...members.values()].map(ids=>{
  const entries=ids.map(i=>captured[i]);
  const representative=entries.find(e=>e.event)??entries[0];
  const found=new Map(entries.flatMap(e=>e.pages).map(p=>[p.file,p]));
  return {...representative,pages:[...found.values()],sources:[...new Set(entries.map(e=>e.source))]};
 });
 const missing=[],counts={};
 for(const e of rows){
  counts[e.sport]??={captured:0,shown:0,missing:0};
  counts[e.sport].captured++;
  if(e.pages.some(p=>p.shown))counts[e.sport].shown++;
  else{
   counts[e.sport].missing++;
   missing.push({sport:e.sport,sportLabel:labels[e.sport]??e.sport,date:e.date,away:e.away,home:e.home,
    league:e.league??'',code:e.code,sources:e.sources,pages:e.pages.map(p=>p.file)});
  }
 }
 missing.sort((a,b)=>a.date.localeCompare(b.date)||a.sport.localeCompare(b.sport)||a.away.localeCompare(b.away));
 return {windows,window,total:rows.length,missing,counts};
}

export function coverageMessage(e){
 return [e.date,e.sportLabel+(e.league?'／'+e.league:''),e.code?'運彩 '+e.code:'',
  e.away+'（客） @ '+e.home+'（主）'].filter(Boolean).join(' ')+
  (e.pages.length?' → 單場頁未顯示：'+e.pages.join('、'):' → 找不到顯示此盤口的單場頁');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 const dir=process.argv[2]&&!process.argv[2].startsWith('--')?process.argv[2]:defaultDir;
 const report=lotteryCoverage(dir);
 if(process.argv.includes('--json'))console.log(JSON.stringify(report,null,2));
 else{
  console.log('運彩盤覆蓋：已擷取 '+report.total+' 場，未顯示 '+report.missing.length+' 場',report.counts);
  console.log('日期範圍',report.windows);
  for(const e of report.missing)console.log(coverageMessage(e));
 }
}
