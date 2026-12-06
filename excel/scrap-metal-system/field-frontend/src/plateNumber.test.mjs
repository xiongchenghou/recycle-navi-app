import test from 'node:test';
import assert from 'node:assert/strict';
import {formatPlateNumber} from './plateNumber.mjs';
test('Japanese serial display: hyphen only for four digits',()=>{
  for(const [input,expected] of [['8359','83-59'],['887','・887'],['87','・・87'],['7','・・・7'],['',''],['83-59','83-59']])assert.equal(formatPlateNumber(input),expected);
});

test('number 0 (came without a car) is shown as a plain 0, like the order system screens and paper',()=>{
  assert.equal(formatPlateNumber('0'),'0');
  assert.equal(formatPlateNumber('0000'),'0');
  assert.equal(formatPlateNumber('7'),'・・・7');
});
