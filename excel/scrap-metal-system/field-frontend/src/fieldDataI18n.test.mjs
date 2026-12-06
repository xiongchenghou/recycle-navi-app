import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REGION_NAMES, KANA_ROMAJI, regionLabel, kanaLabel, productLabel, productNames } from './fieldDataI18n.mjs';
import { decodeFieldCatalogReply } from './fieldCatalogReply.mjs';

// 大王 2026-10-12: product names, plate regions and kana follow the screen's language (「整个换成当前语言」). Display only.
// The region and kana sets are read from the PC's plateValidation.ts (the one source FieldArrivalPlateData adapts).
const pc = readFileSync(new URL('../../frontend/src/utils/plateValidation.ts', import.meta.url), 'utf8');
const block = pc.slice(pc.indexOf('export const PLATE_REGIONS'), pc.indexOf('];', pc.indexOf('export const PLATE_REGIONS')));
const allPlateRegions = [...new Set([...block.matchAll(/regions: \[([^\]]*)\]/g)].flatMap(m => [...m[1].matchAll(/'([^']+)'/g)].map(x => x[1])))];
const plateKana = [...pc.match(/VALID_PLATE_KANA = '([^']+)'/)[1]];
test('every plate region has English / Vietnamese romaji and simplified Chinese; Japanese is unchanged', () => {
  assert.equal(allPlateRegions.length, 139);
  for (const region of allPlateRegions) {
    const names = REGION_NAMES[region];
    assert.ok(names, region);
    assert.match(names.en, /^[A-Z][a-z]+(-[A-Z][a-z]+)?$/, `${region} → ${names.en}`);
    assert.equal(names.vi, names.en);
    assert.ok(names.zh && !/[ぁ-ゟ]/.test(names.zh), `${region} → ${names.zh}`);
    assert.equal(regionLabel('ja', region), region);
  }
  assert.equal(regionLabel('en', '相模'), 'Sagami'); assert.equal(regionLabel('vi', '相模'), 'Sagami');
  assert.equal(regionLabel('zh', '習志野'), '习志野'); assert.equal(regionLabel('zh', 'いわき'), '磐城');
  assert.equal(regionLabel('vi', '未知'), '未知', 'a name not in the table is shown as it is');
  assert.equal(regionLabel('vi', null), null);
});
test('every plate kana has romaji in English, Vietnamese and Chinese; Japanese shows kana', () => {
  const kana = plateKana;
  assert.equal(kana.length, 42);
  for (const k of kana) { assert.match(KANA_ROMAJI[k], /^[a-z]+$/, k); for (const l of ['en', 'vi', 'zh']) assert.equal(kanaLabel(l, k), KANA_ROMAJI[k]); assert.equal(kanaLabel('ja', k), k); }
  assert.equal(kanaLabel('vi', 'さ'), 'sa'); assert.equal(kanaLabel('en', 'を'), 'wo'); assert.equal(kanaLabel('zh', 'ち'), 'chi');
});
test('product names follow nameEn / nameVi / nameZh and fall back to the Japanese name when absent or blank', () => {
  const p = { name: '真鍮', nameEn: 'Brass', nameVi: 'Đồng thau', nameZh: '黄铜' };
  assert.deepEqual(['ja', 'en', 'vi', 'zh'].map(l => productLabel(l, p)), ['真鍮', 'Brass', 'Đồng thau', '黄铜']);
  assert.equal(productLabel('vi', { name: '真鍮' }), '真鍮', 'backend not yet shipped');
  assert.equal(productLabel('vi', { name: '真鍮', nameVi: '  ' }), '真鍮'); assert.equal(productLabel('en', { name: '真鍮', nameEn: null }), '真鍮');
  assert.deepEqual(productNames(p), { nameEn: 'Brass', nameVi: 'Đồng thau', nameZh: '黄铜' });
});
const item = extra => ({ productId: '201', name: '真鍮', categoryId: 'c1', category: '銅', unitCode: 'kg', unitState: 'RESOLVED', defaultWeightDeductionRaw: '0', masterRevision: 'a'.repeat(64), ...extra });
const reply = items => ({ wireVersion: 'field-catalog/1', kind: 'catalog', result: { items, nextToken: null } });
test('the catalog takes the translated names when the backend sends them, and still works without them', () => {
  assert.deepEqual({ ...decodeFieldCatalogReply(reply([item({ nameEn: 'Brass', nameVi: 'Đồng thau', nameZh: null })])).items[0] },
    item({ nameEn: 'Brass', nameVi: 'Đồng thau', nameZh: null }));
  assert.equal(decodeFieldCatalogReply(reply([item()])).items[0].name, '真鍮');
  assert.throws(() => decodeFieldCatalogReply(reply([item({ nameVi: 3 })])), TypeError);
  assert.throws(() => decodeFieldCatalogReply(reply([item({ nameFr: 'x' })])), TypeError, 'other keys stay refused');
});

// Translated names change without masterRevision (1.3: namesRevision, a hash of the three names only). The field shows the new
// names after a quiet re-read and never treats a recorded reading as changed or sends anything for it.
import { createFieldCatalogReceiver } from './fieldCatalogReceiver.mjs';
import { projectLiveReadings } from './fieldLivePresentation.mjs';
const rev = c => c.repeat(64);
test('the catalog decoder takes namesRevision (null or a 64-hex hash)', () => {
  assert.equal(decodeFieldCatalogReply(reply([item({ nameEn: null, nameVi: null, nameZh: null, namesRevision: null })])).items[0].namesRevision, null);
  assert.equal(decodeFieldCatalogReply(reply([item({ nameVi: 'Đồng thau', nameEn: null, nameZh: null, namesRevision: rev('b') })])).items[0].namesRevision, rev('b'));
  assert.throws(() => decodeFieldCatalogReply(reply([item({ namesRevision: 'x' })])), TypeError);
});
test('a changed namesRevision updates the shown name as an overlay; the items, their identity and masterRevision stay', async () => {
  let vi = 'Đồng thau', names = rev('b'), reads = 0;
  const client = { readCatalog: async () => { reads++; return { items: [item({ nameEn: null, nameVi: vi, nameZh: null, namesRevision: names })], nextToken: null }; } };
  let t = 0; const catalog = createFieldCatalogReceiver({ client, now: () => t }); await catalog.loadFirst();
  const held = catalog.getSnapshot().items[0];
  let published = 0; catalog.subscribe(() => published++);
  t = 60000; assert.equal(await catalog.refreshNames(), false, 'unchanged: nothing published'); assert.equal(published, 0);
  vi = 'Đồng thau vàng'; names = rev('c');
  t = 120000; assert.equal(await catalog.refreshNames(), true);
  const s = catalog.getSnapshot();
  assert.strictEqual(s.items[0], held, 'the item a pick relies on is the same object');
  assert.equal(s.items[0].masterRevision, 'a'.repeat(64));
  assert.equal(productLabel('vi', { ...held, ...s.names[held.productId] }), 'Đồng thau vàng');
  assert.equal(reads, 3);
});
test('a recorded reading stays verified when only the names changed (no dirty, no new name check)', () => {
  const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
  const source = fixture.readingSources.find(s => s.recordedSource);
  const product = { productId: source.recordedSource.productId, name: '真鍮', nameVi: 'cũ', masterRevision: source.recordedSource.masterRevision, unitCode: 'kg' };
  const rows = projectLiveReadings({ work: { workId: fixture.workId, view: fixture }, catalogItems: [product], catalogNames: { [product.productId]: { nameVi: 'mới', namesRevision: rev('d') } } });
  const row = rows.find(r => r.scope.readingId === source.readingId);
  assert.equal(row.recorded, true); assert.equal(row.nameUnverified, false); assert.equal(row.name, '真鍮'); assert.equal(row.names.nameVi, 'mới');
});

// #782 (1.3) adds these four keys to every catalog item; the decoder refused unknown keys, so the field catalog would have
// failed as soon as the backend shipped. Field first, backend after.
test('catalog items with the four name keys pass, without them pass, wrong types are refused, other keys still refused', () => {
  const four = { nameEn: 'Brass', nameVi: 'Đồng thau', nameZh: '黄铜', namesRevision: 'f'.repeat(64) };
  assert.deepEqual({ ...decodeFieldCatalogReply(reply([item(four)])).items[0] }, item(four));
  assert.deepEqual({ ...decodeFieldCatalogReply(reply([item({ nameEn: null, nameVi: null, nameZh: null, namesRevision: null })])).items[0] }, item({ nameEn: null, nameVi: null, nameZh: null, namesRevision: null }));
  assert.equal(decodeFieldCatalogReply(reply([item()])).items[0].name, '真鍮', 'backend not yet shipped');
  assert.equal(decodeFieldCatalogReply(reply([item({ ...four, nameVi: 'ệ'.repeat(200) })])).items[0].nameVi.length, 200, '200 characters is the limit');
  for (const bad of [{ nameEn: 3 }, { nameVi: true }, { nameZh: {} }, { nameEn: '' }, { nameVi: 'ệ'.repeat(201) }, { nameZh: '\ud800' },
    { namesRevision: 1 }, { namesRevision: 'abc' }, { namesRevision: 'F'.repeat(64) }, { namesRevision: '' }, { nameFr: 'x' }])
    assert.throws(() => decodeFieldCatalogReply(reply([item({ ...four, ...bad })])), TypeError, JSON.stringify(bad));
});

// A P3: opening every detail re-read the whole catalog for its names. At most once a minute (a full load counts as one).
test('refreshNames reads the catalog at most once a minute', async () => {
  let reads = 0, t = 0;
  const catalog = createFieldCatalogReceiver({ now: () => t, client: { readCatalog: async () => { reads++; return { items: [item({ nameEn: null, nameVi: null, nameZh: null, namesRevision: null })], nextToken: null }; } } });
  await catalog.loadFirst(); assert.equal(reads, 1);
  t = 1000; await catalog.refreshNames(); t = 30000; await catalog.refreshNames(); t = 59999; await catalog.refreshNames();
  assert.equal(reads, 1, 'within a minute of the load: no read');
  t = 60000; await catalog.refreshNames(); assert.equal(reads, 2);
  t = 90000; await catalog.refreshNames(); assert.equal(reads, 2);
  t = 120001; await catalog.refreshNames(); assert.equal(reads, 3);
});
