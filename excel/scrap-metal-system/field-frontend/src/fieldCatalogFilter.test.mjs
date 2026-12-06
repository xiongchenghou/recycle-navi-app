import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCatalogItems } from './fieldCatalogFilter.mjs';

const items = [
  { productId: '101', name: 'アルミサッシ', categoryId: 'C1', category: 'アルミ', unitCode: 'kg' },
  { productId: '102', name: '銅線 ＶＶＦ', categoryId: 'C2', category: '銅', unitCode: 'kg' },
  { productId: '203', name: 'モーターA', categoryId: 'C3', category: '雑品', unitCode: '個' },
  { productId: '9', name: null, categoryId: null, category: null, unitCode: 'kg' },
];
const ids = list => list.map(p => p.productId);

test('no category and no query keeps every loaded item in order', () => assert.deepEqual(ids(filterCatalogItems(items, null, '')), ['101', '102', '203', '9']));
test('a category narrows by its id (null = all; the unclassified group is its own)', () => {
  assert.deepEqual(ids(filterCatalogItems(items, 'C2', '')), ['102']);
  assert.deepEqual(ids(filterCatalogItems(items, 'none', '')), ['9']);
});
test('the search matches name, category or product id, ignoring case and width (ＶＶＦ finds vvf)', () => {
  assert.deepEqual(ids(filterCatalogItems(items, null, 'vvf')), ['102']);
  assert.deepEqual(ids(filterCatalogItems(items, null, 'アルミ')), ['101']);
  assert.deepEqual(ids(filterCatalogItems(items, null, '雑品')), ['203']);
  assert.deepEqual(ids(filterCatalogItems(items, null, '203')), ['203']);
  assert.deepEqual(ids(filterCatalogItems(items, null, '  ')), ['101', '102', '203', '9']);
});
test('category and search combine; nothing matches → empty list, the input is never mutated', () => {
  const copy = structuredClone(items);
  assert.deepEqual(ids(filterCatalogItems(items, 'C1', '銅')), []);
  assert.deepEqual(items, copy);
});
