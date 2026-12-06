import test from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY_NAME_CHIPS, ENTRY_NAME_MAX, ENTRY_POLL_MS, REGISTERED_SHOW_MS, canSubmitEntryName, entryPolls, initialEntryView, normalizeEntryName, showsCodePad, viewAfterEntry, viewAfterRegistered } from './fieldEntryView.mjs';

// D 草稿 v1（大王 2026-10-20 点頭）⑤〜⑩ の画面の判断
const key = { via: 'key' }, code = { via: 'code', code: '123456' };
const enroll = (choice, name = '外場 DT3') => ({ via: 'enroll', code: '123456', choice, name });

test('the draft numbers: 10 s re-ask, 6 s on ⑨, 32-character names, the two name chips', () => {
  assert.equal(ENTRY_POLL_MS, 10_000); assert.equal(REGISTERED_SHOW_MS, 6_000); assert.equal(ENTRY_NAME_MAX, 32);
  assert.deepEqual([...ENTRY_NAME_CHIPS], ['外場 DT3', '外場 予備']);
});

test('names are trimmed and squeezed like the backend; empty or over 32 cannot be sent', () => {
  assert.equal(normalizeEntryName('  外場   DT3 '), '外場 DT3');
  assert.equal(canSubmitEntryName('   '), false); assert.equal(canSubmitEntryName(''), false); assert.equal(canSubmitEntryName(null), false);
  assert.equal(canSubmitEntryName('x'.repeat(32)), true); assert.equal(canSubmitEntryName(' ' + 'x'.repeat(32) + ' '), true);
  assert.equal(canSubmitEntryName('x'.repeat(33)), false);
});

test('opening: a device with a key comes in with it, without a key it shows ⑤ 未登録', () => {
  assert.deepEqual(initialEntryView(true), { kind: 'entering', retrying: false });
  assert.deepEqual(initialEntryView(false), { kind: 'unregistered' });
});

test('a registration code asks ⑦; a today-only code skips ⑦ straight to the name', () => {
  assert.deepEqual(viewAfterEntry({ kind: 'choose', codeKind: 'REGISTER' }, code), { kind: 'choose', code: '123456' });
  assert.deepEqual(viewAfterEntry({ kind: 'choose', codeKind: 'TODAY' }, code), { kind: 'name', code: '123456', choice: 'TODAY', notice: null });
});

test('registering shows ⑨ first, then work or waiting; a plain join goes straight to work', () => {
  const done = viewAfterEntry({ kind: 'joined', registered: '外場 DT3' }, enroll('REGISTER'));
  assert.deepEqual(done, { kind: 'registered', name: '外場 DT3', then: 'joined' });
  assert.deepEqual(viewAfterRegistered(done), { kind: 'joined' });
  const later = viewAfterEntry({ kind: 'waiting', name: '外場 DT3', registered: '外場 DT3' }, enroll('REGISTER'));
  assert.deepEqual(viewAfterRegistered(later), { kind: 'waiting', name: '外場 DT3', retry: { kind: 'key' } });
  assert.deepEqual(viewAfterEntry({ kind: 'joined', registered: null }, code), { kind: 'joined' });
  assert.deepEqual(viewAfterRegistered({ kind: 'joined' }), { kind: 'joined' });
});

test('waiting re-asks with the key, or for today-only with the same code and name', () => {
  assert.deepEqual(viewAfterEntry({ kind: 'waiting', name: '外場 DT3', registered: null }, key), { kind: 'waiting', name: '外場 DT3', retry: { kind: 'key' } });
  assert.deepEqual(viewAfterEntry({ kind: 'waiting', name: null, registered: null }, enroll('TODAY', '予備')),
    { kind: 'waiting', name: '予備', retry: { kind: 'today', code: '123456', name: '予備' } });
  // 登録して入った端末の待ちは鍵で聞き直す（enroll を同じコードで送り直さない・#1010 A v_today：TODAY に限る条件を外すと赤くなる）
  assert.deepEqual(viewAfterEntry({ kind: 'waiting', name: '外場 DT3', registered: null }, enroll('REGISTER', '外場 DT3')),
    { kind: 'waiting', name: '外場 DT3', retry: { kind: 'key' } });
});

test('name refusals stay on ⑧ with the reason; refused codes go back to ⑥ with the reason', () => {
  assert.deepEqual(viewAfterEntry({ kind: 'nameTaken' }, enroll('REGISTER')), { kind: 'name', code: '123456', choice: 'REGISTER', notice: 'taken' });
  assert.deepEqual(viewAfterEntry({ kind: 'nameInvalid' }, enroll('TODAY')), { kind: 'name', code: '123456', choice: 'TODAY', notice: 'invalid' });
  assert.deepEqual(viewAfterEntry({ kind: 'todayOnlyCode' }, enroll('REGISTER')), { kind: 'name', code: '123456', choice: 'TODAY', notice: 'todayOnly' });
  assert.deepEqual(viewAfterEntry({ kind: 'bad' }, enroll('TODAY')), { kind: 'code', notice: 'bad' });
  assert.deepEqual(viewAfterEntry({ kind: 'locked' }, code), { kind: 'code', notice: 'locked' });
  assert.deepEqual(viewAfterEntry({ kind: 'unknown' }, code), { kind: 'code', notice: 'unknown' });
  assert.deepEqual(viewAfterEntry({ kind: 'notRegistered' }, key), { kind: 'unregistered' });
  assert.deepEqual(viewAfterEntry({ kind: 'retry' }, key), { kind: 'entering', retrying: true });
});

test('⑩ (connected today-only): anything that does not register says so on ⑥ instead of joining again', () => {
  const up = { upgrade: true };
  assert.deepEqual(viewAfterEntry({ kind: 'joined', registered: null }, code, up), { kind: 'code', notice: 'todayOnly' });
  assert.deepEqual(viewAfterEntry({ kind: 'choose', codeKind: 'TODAY' }, code, up), { kind: 'code', notice: 'todayOnly' });
  assert.deepEqual(viewAfterEntry({ kind: 'todayOnlyCode' }, enroll('REGISTER'), up), { kind: 'code', notice: 'todayOnly' });
  assert.deepEqual(viewAfterEntry({ kind: 'choose', codeKind: 'REGISTER' }, code, up), { kind: 'choose', code: '123456' });
  assert.deepEqual(viewAfterEntry({ kind: 'joined', registered: '外場 DT3' }, enroll('REGISTER'), up).kind, 'registered');
});

test('only waiting and a failed key entry re-ask; only ⑥ shows the keypad', () => {
  assert.equal(entryPolls({ kind: 'waiting' }), true);
  assert.equal(entryPolls({ kind: 'entering', retrying: true }), true);
  for (const kind of ['entering', 'unregistered', 'code', 'choose', 'name', 'registered', 'joined']) assert.equal(entryPolls({ kind, retrying: false }), false, kind);
  assert.equal(showsCodePad({ kind: 'code' }), true);
  for (const kind of ['unregistered', 'choose', 'name', 'registered', 'waiting', 'entering']) assert.equal(showsCodePad({ kind }), false, kind);
});
