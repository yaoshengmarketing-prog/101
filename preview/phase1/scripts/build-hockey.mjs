import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { day } from './sports.mjs';
import { updateHockey, phase1Requester } from './build-phase1.mjs';

const {values} = parseArgs({options:{
  at:{type:'string'}, output:{type:'string'}, audit:{type:'string'}, capture:{type:'string'},
  'data-dir':{type:'string'}, 'verified-goalies':{type:'string'},
}});
const stamp = new Date(values.at ?? Date.now()).toISOString();
const dataDir = values['data-dir'] ?? (values.output ? dirname(values.output) : fileURLToPath(new URL('../data/',import.meta.url)));
const requests = [];
const projections = values['verified-goalies'] ? JSON.parse(await readFile(values['verified-goalies'],'utf8')) : undefined;
const result = await updateHockey({date:day(stamp),stamp,request:phase1Requester(fetch,stamp,requests,300),
  dataDir,file:values.output ?? join(dataDir,'hockey.json'),captureFile:values.capture,projections});
if (values.audit) await writeFile(values.audit,JSON.stringify({...result?.audit,requests},null,2)+'\n');
if (!result) throw new Error('冰球賽程尚未取得，已保留上次成功快照');
console.log(`${result.snapshot.date} 至 ${result.snapshot.tomorrow} 台北賽程，${result.snapshot.games.length} 場，${result.audit.checks.filter(row => row.scoreCheck === 'verified').length} 場雙源比分`);
