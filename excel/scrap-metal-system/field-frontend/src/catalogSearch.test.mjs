import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog } from './catalog.mjs';
import { searchCatalog } from './catalogSearch.mjs';

test('search spans categories while keeping the original master objects and units', () => {
  const results = searchCatalog(catalog, '　タイヤ　', '鉄類');
  assert.ok(results.length > 0); assert.ok(results.every(row => row.unit === '本'));
  assert.ok(results.every(row => catalog.includes(row)));
});
test('empty search preserves the selected category and unknown text does not invent a product', () => {
  assert.deepEqual(searchCatalog(catalog, '', '銅類'), catalog.filter(row => row.category === '銅類'));
  assert.deepEqual(searchCatalog(catalog, 'no-master-product', '銅類'), []);
});
test('translated names and full-width ASCII are supported without changing master IDs or names', () => {
  const sample = [{ name: 'H鋼', category: '鉄類', unit: 'kg' }];
  assert.equal(searchCatalog(sample, 'ｈ', 'another')[0], sample[0]);
  assert.equal(searchCatalog(sample, 'Steel', 'another', name => name === 'H鋼' ? 'H Steel' : name)[0], sample[0]);
});
