import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {tennisMatches,tennisNameKey,tennisPlayer,sameTennisPlayer} from './tennis-lottery-match.mjs';
import {lotteryCoverage} from './check-lottery-coverage.mjs';
import {setAdjacentJsonField} from './json-field.mjs';

const data={
 match:{id:'test',taiwanDate:'2027/1/3',awayAliases:['Felix Auger-Aliassime'],homeAliases:['Flavio Cobolli']},
 jia:{name:'阿利亞辛'},yi:{name:'科博利'},odds:{taiwan:''}
};
const row=(away='菲利克斯.奧格-阿里辛',home='弗拉維奧.科博利',start='2027-01-03T09:00:00Z')=>({
 idfosporttype:'TNS',idfoevent:'1',idfoeventtype:'MATCH',tsstart:start,
 participantname_away:away,participantname_home:home,
 firstObservedAt:'2027-01-02T00:00:00Z',
 markets:[{name:'1x2',selections:[{price:1.5}]}]
});

test('網球姓名正規化點、連字號、空白與英文姓名順序',()=>{
 assert.equal(tennisNameKey('Felix Auger-Aliassime'),tennisNameKey('Auger Aliassime, Felix'));
 assert.equal(tennisNameKey('菲利克斯.奧格-阿里辛'),tennisNameKey('菲利克斯 · 奧格 阿里辛'));
 assert.equal(tennisMatches(data,'2027-01-03',[row()]).length,1);
 assert.equal(tennisMatches(data,'2027-01-03',[row('F. Auger-Aliassime','Cobolli, Flavio')]).length,1);
 const reverse=tennisMatches(data,'2027-01-03',[row('弗拉維奧.科博利','菲利克斯.奧格-阿里辛')]);
 assert.equal(reverse.length,1);
 assert.equal(reverse[0].reversed,true);
});

test('網球只有雙方球員與台灣日期都一致才配對',()=>{
 for(const r of [
  row('菲利克斯.奧格-阿里辛','亞瑟.費利'),
  row('荷格.魯內','弗拉維奧.科博利'),
  row(undefined,undefined,'2027-01-02T15:59:00Z'),
  row(undefined,undefined,'2027-01-03T16:00:00Z'),
  row('Cobolli, Flavio','Cobolli, Flavio'),
  row('Felix Auger-Aliassime / Arthur Fils','Flavio Cobolli'),
  row('Hugo Auger-Aliassime','Flavio Cobolli'),
  row('Auger-Aliassime','Cobolli'),
  row(undefined,undefined,'invalid'),
 ])assert.equal(tennisMatches(data,'2027-01-03',[r]).length,0,JSON.stringify(r));
 assert.equal(tennisMatches(data,'2027-01-03',[row(undefined,undefined,'2027-01-02T16:00:00Z')]).length,1);
 assert.equal(tennisMatches(data,'',[row()]).length,0);
 const p=tennisPlayer(data,'jia');
 assert.equal(p.lottery,'菲利克斯.奧格-阿里辛');
 assert.equal(sameTennisPlayer(p,'Arthur Fils'),false);
});

test('獨立運彩覆蓋檢查直接列出未顯示的已擷取比賽',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lottery-coverage-'));
 const write=(name,value)=>{
  const f=path.join(dir,name);
  fs.mkdirSync(path.dirname(f),{recursive:true});
  fs.writeFileSync(f,JSON.stringify(value));
 };
 try{
  const unknown={...row('選手甲','選手乙'),idfoevent:'2',idfosporttype:'DAR',listcode:'9'};
  const outside={...row(),idfoevent:'3',tsstart:'2027-01-10T09:00:00Z'};
  write('tennis-v2/games/test.json',data);
  write('lottery-raw/2027-01-03.json',{games:[row(),row(),unknown,outside]});
  const options={now:Date.parse('2027-01-02T12:00:00Z'),footballFile:path.join(dir,'none.json')};
  let report=lotteryCoverage(dir,options);
  assert.equal(report.total,2);
  assert.equal(report.missing.length,2);
  assert.deepEqual(report.missing.find(e=>e.sport==='tennis').pages,['tennis-v2/games/test.json']);
  assert.deepEqual(report.missing.find(e=>e.sport==='DAR').pages,[]);
  write('tennis-v2/games/test.json',{...data,odds:{taiwan:'大小 23.5 局'}});
  report=lotteryCoverage(dir,options);
  assert.equal(report.missing.length,1);
  assert.equal(report.missing[0].sport,'DAR');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('新增與刪除運彩姓名對照時保留其他原始資料',()=>{
 const original='{\n  "odds": {\n    "total": 21.50,\n    "taiwan": "大小 23.5 局"\n  }\n}\n';
 const added=setAdjacentJsonField(original,['odds'],'taiwan','taiwanNames',{jia:'菲利克斯·奧格-阿里辛'});
 assert.equal(JSON.parse(added).odds.taiwanNames.jia,'菲利克斯·奧格-阿里辛');
 assert.ok(added.includes('21.50'));
 const removed=setAdjacentJsonField(added,['odds'],'taiwan','taiwanNames',null);
 assert.equal(JSON.parse(removed).odds.taiwanNames,undefined);
 assert.equal(JSON.parse(removed).odds.taiwan,'大小 23.5 局');
 assert.ok(removed.includes('21.50'));
});
