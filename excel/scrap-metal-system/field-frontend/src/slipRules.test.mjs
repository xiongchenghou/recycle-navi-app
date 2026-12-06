import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ITEMS_PER_SLIP, allocateItems, overflowCount, printState, markPrintUnknown, confirmPrinted, markNotPrinted, paymentGroups, groupPayable, addSupplementSlip, payGroup, closeBlockReason, openOfficeSteps, slipPrintBlockReason, mayRemoveSlip, removeSupplementSlip } from './slipRules.mjs';

const slip = (id, extra = {}) => ({ id, label: '個人名義', nameKey: 'A', itemNames: [], printed: false, paid: false, ...extra });
const items = n => Array.from({ length: n }, (_, i) => `品目${i + 1}`);

test('a formal slip holds at most 7 items; extra items need another slip (F2)', () => {
  assert.equal(MAX_ITEMS_PER_SLIP, 7);
  const one = allocateItems(items(9), [slip('SLIP-01')]);
  assert.equal(one[0].itemNames.length, 7);
  assert.equal(overflowCount(items(9), one), 2);
  const two = allocateItems(items(9), [slip('SLIP-01'), slip('SLIP-02', { supplement: true })]);
  assert.deepEqual(two.map(s => s.itemNames.length), [7, 2]);
  assert.equal(overflowCount(items(9), two), 0);
});

test('an unknown print result waits for a person to confirm paper came out (F8)', () => {
  const unknown = markPrintUnknown(slip('SLIP-02'));
  assert.equal(printState(unknown), 'unknown');
  const done = confirmPrinted(unknown, '内場・佐藤', '2026/9/25 10:20');
  assert.equal(printState(done), 'printed');
  assert.equal(done.printConfirmedBy, '内場・佐藤');
  assert.equal(printState(markNotPrinted(unknown)), 'waiting');
});

test('same-name supplementary slips are paid together once; other names separately (F13)', () => {
  const s1 = slip('SLIP-01', { printed: true });
  const s2 = slip('SLIP-02', { supplement: true, printed: false });
  const s3 = slip('SLIP-03', { nameKey: 'B', label: '会社名義', printed: true });
  const groups = paymentGroups([s1, s2, s3]);
  assert.deepEqual(groups.map(g => g.map(s => s.id)), [['SLIP-01', 'SLIP-02'], ['SLIP-03']]);
  assert.deepEqual(groupPayable(groups[0]), { ok: false, reason: 'SLIP-02 の印刷がまだです' });
  assert.deepEqual(groupPayable(groups[1]), { ok: true, reason: '' });
});

test('a same-name slip is added as a supplement of the first slip (F2/F13)', () => {
  const first = slip('SLIP-01', { label: '個人名義', nameKey: 'デモ顧客 A' });
  const [, added] = addSupplementSlip([first]);
  assert.deepEqual(added, { id: 'SLIP-02', label: '同名義・追加単', nameKey: 'デモ顧客 A', supplement: true, itemNames: [], printed: false, paid: false });
  assert.deepEqual(paymentGroups([first, added]).map(g => g.map(s => s.id)), [['SLIP-01', 'SLIP-02']]);
});

test('paying a group marks every slip in it paid, and only when all are printed (F13)', () => {
  const s1 = slip('SLIP-01', { printed: true });
  const s2 = slip('SLIP-02', { supplement: true, printed: true });
  const s3 = slip('SLIP-03', { nameKey: 'B', printed: true });
  assert.deepEqual(payGroup([s1, s2, s3], ['SLIP-01', 'SLIP-02']).map(s => s.paid), [true, true, false]);
  assert.throws(() => payGroup([s1, { ...s2, printed: false }], ['SLIP-01', 'SLIP-02']), /SLIP-02 の印刷がまだです/);
});

test('the visit cannot finish splitting while an item is on no formal slip (F2)', () => {
  const one = allocateItems(items(8), [slip('SLIP-01')]);
  assert.equal(closeBlockReason(items(8), one), 'あと 1 品目が正式単に入っていません。「同名義の追加単」で分けてください。');
  const two = allocateItems(items(8), addSupplementSlip(one));
  assert.equal(closeBlockReason(items(8), two), '');
  assert.equal(closeBlockReason(items(7), allocateItems(items(7), [slip('SLIP-01')])), '');
});

test('the 正式単・印刷 step stays open until every slip is printed (C-O10 stepper)', () => {
  assert.deepEqual(openOfficeSteps([slip('SLIP-01', { printed: true })]), []);
  assert.deepEqual(openOfficeSteps([slip('SLIP-01', { printed: true }), slip('SLIP-02', { supplement: true, printUnknown: true })]), [6]);
  assert.deepEqual(openOfficeSteps([slip('SLIP-01')]), [6]);
});

test('a supplement added after the first slip is paid is paid on its own; a paid slip is never paid again (F13)', () => {
  const first = slip('SLIP-01', { printed: true });
  const paidFirst = payGroup([first], ['SLIP-01']);
  const withSupplement = addSupplementSlip(paidFirst);
  assert.deepEqual(paymentGroups(withSupplement).map(g => g.map(s => s.id)), [['SLIP-01'], ['SLIP-02']]);
  assert.throws(() => payGroup(withSupplement, ['SLIP-01']), /SLIP-01 は付款済みです/);
  const printedSupplement = withSupplement.map(s => (s.id === 'SLIP-02' ? { ...s, printed: true } : s));
  assert.throws(() => payGroup(printedSupplement, ['SLIP-01', 'SLIP-02']), /SLIP-01 は付款済みです/);
  assert.deepEqual(payGroup(printedSupplement, ['SLIP-02']).map(s => s.paid), [true, true]);
});

test('slips paid together stay one group afterwards; slips paid separately stay apart (F13)', () => {
  const s1 = slip('SLIP-01', { printed: true });
  const s2 = slip('SLIP-02', { supplement: true, printed: true });
  const together = payGroup([s1, s2], ['SLIP-01', 'SLIP-02']);
  assert.deepEqual(paymentGroups(together).map(g => g.map(s => s.id)), [['SLIP-01', 'SLIP-02']]);
  const apart = payGroup(payGroup([s1], ['SLIP-01']).concat(s2), ['SLIP-02']);
  assert.deepEqual(paymentGroups(apart).map(g => g.map(s => s.id)), [['SLIP-01'], ['SLIP-02']]);
});

test('an empty formal slip cannot be printed; an unprinted empty supplement can be removed (F2/F7)', () => {
  const [first, extra] = allocateItems(items(3), addSupplementSlip([slip('SLIP-01')]));
  assert.equal(extra.itemNames.length, 0);
  assert.equal(slipPrintBlockReason(extra), '品目のない正式単は印刷できません');
  assert.equal(slipPrintBlockReason(first), '');
  assert.equal(mayRemoveSlip(extra), true);
  assert.equal(mayRemoveSlip(first), false);
  assert.equal(mayRemoveSlip({ ...extra, itemNames: ['品目1'] }), false);
  assert.equal(mayRemoveSlip({ ...extra, printed: true }), false);
  assert.equal(mayRemoveSlip({ ...extra, printUnknown: true }), false);
  assert.deepEqual(removeSupplementSlip([first, extra], 'SLIP-02').map(s => s.id), ['SLIP-01']);
  assert.throws(() => removeSupplementSlip([first, extra], 'SLIP-01'), /この追加単は取り消せません/);
});

test('a slip added after a removed one never reuses a live id (F2)', () => {
  const three = addSupplementSlip(addSupplementSlip([slip('SLIP-01', { itemNames: ['品目1'] })]));
  const removed = removeSupplementSlip(three, 'SLIP-02');
  assert.deepEqual(addSupplementSlip(removed).map(s => s.id), ['SLIP-01', 'SLIP-03', 'SLIP-04']);
});
