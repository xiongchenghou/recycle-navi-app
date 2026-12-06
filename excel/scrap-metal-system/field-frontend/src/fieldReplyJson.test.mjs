import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFieldReplyJson } from './fieldReplyJson.mjs';

const snapshot = token => `{"result":{"kernel":{"result":{"state":{"lines":{"line-1":{"readings":{"read-1":{"recorded":{"value":${token}}}}}}}}}}}`;
test('snapshot parser preserves finite Recorded decimals without changing raw strings', () => {
  const value = parseFieldReplyJson(snapshot('53.5'), { snapshot: true });
  assert.equal(value.result.kernel.result.state.lines['line-1'].readings['read-1'].recorded.value, 53.5);
  const raw = parseFieldReplyJson('{"inputs":{"weight":"1000.","garbageWeight":"bad","deductionWeight":""},"xs":[null,true,false,0,9007199254740991]}');
  assert.deepEqual([...raw.xs], [null, true, false, 0, Number.MAX_SAFE_INTEGER]);
  assert.equal(raw.inputs.weight, '1000.'); assert.equal(raw.inputs.deductionWeight, '');
});
test('duplicate object keys including escaped aliases are never silently overwritten', () => {
  for (const text of ['{"a":1,"a":2}', '{"a":1,"\\u0061":2}', '{"x":{"a":0,"a":1}}']) assert.throws(() => parseFieldReplyJson(text));
});
test('ordinary numeric fields accept only canonical safe nonnegative N', () => {
  for (const token of ['-0', '-1', '1.0', '1e0', '9007199254740992', '01', '1e999', 'NaN']) assert.throws(() => parseFieldReplyJson(`{"seq":${token}}`));
});
test('Recorded numeric permission is exact path and requires explicit snapshot mode', () => {
  assert.throws(() => parseFieldReplyJson(snapshot('53.5')));
  for (const text of ['{"recorded":{"value":53.5}}', snapshot('1').replace('"value":1', '"seq":1e0'),
    snapshot('1').replace('"recorded":{"value":1}', '"inputs":{"value":53.5}')]) assert.throws(() => parseFieldReplyJson(text, { snapshot: true }));
});
test('Recorded Double domain stays distinct from N; negative or nonfinite values fail', () => {
  for (const token of ['0.0', '1.5e2', '1e100', '9007199254740992.0']) {
    const v = parseFieldReplyJson(snapshot(token), { snapshot: true }).result.kernel.result.state.lines['line-1'].readings['read-1'].recorded.value;
    assert.equal(v, Number(token));
  }
  for (const token of ['-0.5', '-1', '1e999']) assert.throws(() => parseFieldReplyJson(snapshot(token), { snapshot: true }));
});
test('reject trailing documents, commas, unfinished tokens and illegal whitespace', () => {
  for (const text of ['{} {}', '{"a":0,}', '[0,]', '"unterminated', '{"a":tru}', '\u00a0{}', '[1 2]']) assert.throws(() => parseFieldReplyJson(text));
});
test('reject unpaired Unicode but preserve NUL, BOM and supplementary Unicode strings', () => {
  assert.throws(() => parseFieldReplyJson('{"x":"\\ud800"}'));
  assert.throws(() => parseFieldReplyJson('{"\\udfff":0}'));
  assert.equal(parseFieldReplyJson('{"raw":"\\u0000\ufeff😀"}').raw, '\u0000\ufeff😀');
});
test('byte budgets and nesting limits apply to UTF8 rather than character count', () => {
  assert.throws(() => parseFieldReplyJson(JSON.stringify('界'.repeat(90000))));
  assert.equal(parseFieldReplyJson(JSON.stringify('界'.repeat(90000)), { snapshot: true }).length, 90000);
  assert.throws(() => parseFieldReplyJson('['.repeat(30) + '0' + ']'.repeat(30), { snapshot: true }));
});
test('decoded dictionaries are null-prototype and proto-looking keys cannot mutate prototypes', () => {
  const value = parseFieldReplyJson('{"__proto__":{"safe":1},"constructor":null}');
  assert.equal(Object.getPrototypeOf(value), null); assert.equal(Object.getPrototypeOf(value.__proto__), null);
  assert.equal(Object.hasOwn(value, '__proto__'), true); assert.equal({}.safe, undefined);
});
