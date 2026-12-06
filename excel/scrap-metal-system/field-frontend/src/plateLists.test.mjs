import test from 'node:test';
import assert from 'node:assert/strict';
import { plateKana, plateRegionGroups, plateRegions } from './plateLists.mjs';

test('plate kana never include お・し・へ・ん', () => {
  assert.equal(plateKana.length, 42);
  for (const k of ['お', 'し', 'へ', 'ん']) assert.equal(plateKana.includes(k), false, k);
  assert.equal(plateKana[0], 'あ');
  assert.equal(plateKana.at(-1), 'を');
});

test('regions keep the original 97-name order, split into 7 display groups', () => {
  assert.deepEqual(plateRegionGroups.map(g => g.label), ['地元・東京', '北海道・東北', '関東', '中部', '近畿', '中国・四国', '九州・沖縄']);
  assert.deepEqual(plateRegionGroups.map(g => g.names.length), [11, 15, 20, 19, 11, 11, 10]);
  assert.equal(plateRegions.length, 97);
  assert.equal(new Set(plateRegions).size, 97);
  assert.deepEqual(plateRegions.slice(0, 3), ['相模', '横浜', '湘南']);
  assert.equal(plateRegions.at(-1), '沖縄');
});
