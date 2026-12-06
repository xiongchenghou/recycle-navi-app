import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePlateNumber, hasPlateNumber, printBlockReason, isNoVehicle } from './plateRules.mjs';

test('plate numbers are stored as plain numbers without leading zeros (B13)', () => {
  assert.equal(normalizePlateNumber('0887'), '887');
  assert.equal(normalizePlateNumber('8359'), '8359');
  assert.equal(normalizePlateNumber(12), '12');
  assert.equal(normalizePlateNumber(' 5 '), '5');
  assert.equal(normalizePlateNumber('0000'), '0');
  assert.equal(normalizePlateNumber(''), '');
  assert.equal(normalizePlateNumber(null), '');
  assert.throws(() => normalizePlateNumber('12a'), /車号は 1〜4 桁の数字/);
  assert.throws(() => normalizePlateNumber('12345'), /車号は 1〜4 桁の数字/);
});

test('historical missing numbers remain distinguishable and block printing', () => {
  assert.equal(hasPlateNumber({ number: '' }), false);
  assert.equal(hasPlateNumber({ number: '887' }), true);
  assert.equal(printBlockReason({ plate: { region: '相模', number: '' } }), '印刷の前に車号を入れてください');
  assert.equal(printBlockReason({ plate: { number: '887' } }), '');
});

test('number 0 means "came without a car" (order system V113 / 裁定 C-3): it is a real value, printable, never empty', () => {
  assert.equal(normalizePlateNumber('0'), '0');
  assert.equal(normalizePlateNumber('000'), '0');
  assert.equal(isNoVehicle({ number: '0' }), true);
  assert.equal(isNoVehicle({ number: '0000' }), true);
  assert.equal(isNoVehicle({ number: '' }), false);
  assert.equal(isNoVehicle({ number: '10' }), false);
  assert.equal(hasPlateNumber({ number: '0' }), true);
  assert.equal(printBlockReason({ plate: { number: '0' } }), '');
  // empty still means "not asked yet" and blocks printing (B12)
  assert.equal(printBlockReason({ plate: { number: '' } }), '印刷の前に車号を入れてください');
});

// M5: the one "normalised number, or '' when it is not a number" helper.
test('plateNumberOrEmpty normalises or gives empty, never throws', async () => {
  const { plateNumberOrEmpty } = await import('./plateRules.mjs');
  assert.equal(plateNumberOrEmpty('0887'), '887');
  assert.equal(plateNumberOrEmpty('0'), '0');
  assert.equal(plateNumberOrEmpty(''), '');
  assert.equal(plateNumberOrEmpty('12345'), '');
  assert.equal(plateNumberOrEmpty(undefined), '');
});

test('required intake rejects blank numbers instead of creating an unnumbered visit', () => {
  for (const raw of ['', '  ', null, undefined]) {
    assert.throws(() => normalizePlateNumber(raw, { required: true }), /車号を入力してください/);
  }
  // Older records and empty drafts can still be inspected, not silently converted to 0.
  assert.equal(normalizePlateNumber(''), '');
});

test('required intake preserves 0, repeated plate numbers and numeric normalisation', () => {
  for (const [raw, expected] of [['0','0'], ['0000','0'], ['7','7'], ['7','7'], ['0887','887'], ['9999','9999']]) {
    assert.equal(normalizePlateNumber(raw, { required: true }), expected);
  }
  for (const raw of ['12345','-1','7.0','７','a']) {
    assert.throws(() => normalizePlateNumber(raw, { required: true }), /車号は 1〜4 桁の数字/);
  }
});
