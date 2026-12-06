import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeRecordedRows } from './fieldCardSummary.mjs';

const row = (name, gross, net, recorded = true, unit = 'kg') => ({ recorded, name, original: { gross, unit }, net: { value: net, unit } });
test('recorded rows with an item and a weight are summed per item name (net first)', () => {
  assert.deepEqual(summarizeRecordedRows([row('鉄くず', '50', '48'), row('鉄くず', '30', '30'), row('アルミ', '5', '5')]),
    [{ name: '鉄くず', value: 78, unit: 'kg' }, { name: 'アルミ', value: 5, unit: 'kg' }]);
});
test('drafts, rows without an item or a positive weight are not counted; nothing is guessed', () => {
  assert.deepEqual(summarizeRecordedRows([row('鉄くず', '50', '48', false), row('', '5', '5'), row('銅', '0', '0'), null, {}]), []);
  assert.deepEqual(summarizeRecordedRows(undefined), []);
});
