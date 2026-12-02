import test from 'node:test';
import assert from 'node:assert/strict';
import catalog from '../data/player-names.json' with { type:'json' };
import seed from './fixtures/nba-player-names.json' with { type:'json' };
import { localizedNbaList, localizedNbaName, playerNameKey } from './football-player-names.mjs';

test('NBA 譯名比對忽略大小寫、重音、標點與姓名後綴', () => {
  assert.equal(playerNameKey('Dennis Schroder'),playerNameKey('  DENNIS Schröder! '));
  assert.equal(localizedNbaName('Dennis Schröder'),seed['Dennis Schroder']);
  assert.equal(localizedNbaName('Dereck Lively'),seed['Dereck Lively II']);
  assert.equal(localizedNbaName('Dereck Lively II'),seed['Dereck Lively II']);
  assert.equal(localizedNbaName('Scotty Pippen JR'),seed['Scotty Pippen Jr.']);
});

test('NBA 傷兵譯名採用台灣寫法，同姓球員保留區別', () => {
  const samples = {
    'James Harden':'哈登',
    'Zach Edey':'周志豪',
    'Yang Hansen':'楊瀚森',
    'Jaylin Williams':'傑林·威廉斯',
    'Jalen Williams':'傑倫·威廉斯',
    'Cason Wallace':'卡森·華萊士',
    'Scotty Pippen Jr.':'皮朋'
  };
  const players = Object.keys(samples).map(name => ({ name,status:'缺陣' }));
  assert.deepEqual(localizedNbaList(players,{ name:'測試隊' }),Object.values(samples).map(name => ({ name,status:'缺陣' })));
});

test('NBA 先發保持球員順序，查無譯名時保留英文並依球隊記錄', () => {
  const missing = new Map(), team = { key:'MEM',name:'灰熊' };
  const name = 'Unmapped Prospect Jr.';
  assert.deepEqual(localizedNbaList(['Zach Edey',name,'周志豪'],team,missing),['周志豪',name,'周志豪']);
  assert.deepEqual(localizedNbaList([{ name,status:'待確認' }],team,missing),[{ name,status:'待確認' }]);
  assert.deepEqual([...missing.values()],['灰熊・Unmapped Prospect Jr.']);
});

test('NBA 對照檔保留種子英文名，譯名含漢字且正規化後無衝突', () => {
  assert.deepEqual(catalog.nba,{ ...seed, 'Jimmy Butler':seed['Jimmy Butler III'] });
  const index = new Map();
  for (const [name,translation] of Object.entries(catalog.nba)) {
    const key = playerNameKey(name);
    assert.ok(key);
    assert.match(translation,/\p{Script=Han}/u);
    assert.equal(index.get(key) ?? translation,translation,name);
    index.set(key,translation);
  }
});
