import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../data/player-names.json' with {type:'json'};
import { localizedInjuries, playerNameIndex } from './football-player-names.mjs';

test('傷兵譯名限同隊精確比對，正規化大小寫、重音、空白與標點', () => {
  const chelsea = {id:'363',name:'切爾西'}, palace = {id:'384',name:'水晶宮'}, barcelona = {id:'83',name:'巴塞隆納'};
  const localize = (name,team,missing) => localizedInjuries([{name,status:'缺陣'}],team,missing)[0];
  for (const name of ['João Pedro','Joao Pedro','   JOÃO--PEDRO  ']) {
    assert.deepEqual(localize(name,chelsea),{name:'若昂·佩德羅',status:'缺陣'});
  }
  assert.equal(localize('Sarr',palace).name,'薩爾');
  assert.equal(localize('Ismaïla Sarr',palace).name,'薩爾');
  assert.equal(localize('Sarr',chelsea).name,'Sarr');
  assert.equal(localize('Pedro',chelsea).name,'Pedro');
  const missing = new Map();
  assert.equal(localize('Unmapped Prospect',barcelona,missing).name,'Unmapped Prospect');
  localize('Unmapped Prospect',barcelona,missing);
  localize('Joao Pedro',palace,missing);
  assert.deepEqual([...missing.values()],['巴塞隆納・Unmapped Prospect','水晶宮・Joao Pedro']);
});

test('球員對照檔的中文名非空，正規化後的別名不得有衝突', () => {
  assert.ok(playerNameIndex(catalog.football).size > 0);
  for (const teams of [{363:{Name:' '}},{363:{Name:42}},{363:{'João Pedro':'甲','JOAO PEDRO':'乙'}},{Chelsea:{Name:'甲'}}]) {
    assert.throws(() => playerNameIndex(teams),/譯名/);
  }
  assert.equal(playerNameIndex({363:{'João Pedro':'甲','JOAO PEDRO':'甲'}}).get('363').size,1);
});
