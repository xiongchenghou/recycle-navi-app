import test from 'node:test';
import assert from 'node:assert/strict';
import { fitReadoutFontSize } from './readoutFit.mjs';

test('short readings use the available box instead of staying at the old small size', () => {
  const size = fitReadoutFontSize({ width: 392, height: 300, numberWidthAt100: 64, unitWidth: 35 });
  assert.ok(size > 140 && size <= 176);
});

test('six-digit truck values and their unit fit the same row without clipping', () => {
  const size = fitReadoutFontSize({ width: 392, height: 300, numberWidthAt100: 420, unitWidth: 35 });
  assert.ok(size * 4.2 + 35 + 12 <= 392);
  assert.ok(size > 70);
});

test('decimal or unfinished input is sized from its measured text, not converted to a number', () => {
  const size = fitReadoutFontSize({ width: 240, height: 132, numberWidthAt100: 360, unitWidth: 48 });
  assert.equal(size, 50);
});

test('a shorter resized box constrains the numeric line height', () => {
  const size = fitReadoutFontSize({ width: 392, height: 40, numberWidthAt100: 64, unitWidth: 35 });
  assert.ok(size * 1.15 <= 40);
});

test('very long existing small-scale input remains measurable without inventing a length limit', () => {
  const size = fitReadoutFontSize({ width: 392, height: 300, numberWidthAt100: 18540, unitWidth: 35 });
  assert.ok(Number.isFinite(size) && size > 0);
  assert.ok(size * 185.4 + 35 + 12 <= 392.000001);
});
