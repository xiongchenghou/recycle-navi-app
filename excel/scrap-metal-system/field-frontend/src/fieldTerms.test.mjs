import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// D's unified terms (status/D-bubble-terms-20261006): one word per concept in every language and every copy source.
const files = ['FieldHomeCopy.mjs', 'FieldLiveCopy.mjs', 'FieldArrivalEntry.jsx', 'boardTransfer.mjs', 'messages.mjs']
  .map(name => [name, readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')]);
const all = files.map(([, text]) => text).join('\n');

test('the retired wordings are gone from every copy source', () => {
  assert.ok(!/(?<!重)新建来场/.test(all), 'retired wording still present: 新建来场'); // “重新建来场” (do not re-create) is a different phrase
  for (const old of ['发送内场', '已发送内场', 'To office', 'Gửi VP', 'Tạo lượt đến', 'Create arrival', 'New arrival', 'vào văn phòng', 'cho văn phòng'])
    assert.ok(!all.includes(old), `retired wording still present: ${old}`);
});

test('the agreed wordings are present (positive control for the search above)', () => {
  for (const word of ['新来场', '送内场', '已送内场', 'New visit', 'Send to office', 'Lượt xe mới', 'Gửi văn phòng', 'Đã gửi văn phòng'])
    assert.ok(all.includes(word), `agreed wording missing: ${word}`);
});
