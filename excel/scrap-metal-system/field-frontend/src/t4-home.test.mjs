import test from 'node:test';
import assert from 'node:assert/strict';
import * as layout from './t4HomeLayout.mjs';
import * as drag from './boardDrag.mjs';

test('T4: DT3 landscape has eight 200×150 trucks fully visible without shrinking (the draft slotPos)', () => {
  // The zone's inner width on a 1200×719 DT3: 1200 − screen padding 2×14 − zone padding 2×22.
  const width = 1200 - 28 - 44, slots = Array.from({ length: 8 }, (_, i) => layout.t4SlotPosition(i, width));
  assert.deepEqual(slots.slice(0, 5), [{ x: 24, y: 24 }, { x: 264, y: 24 }, { x: 504, y: 24 }, { x: 744, y: 24 }, { x: 24, y: 210 }]);
  // 719 minus the head (60), zone margin (10), zone padding (2×18), title (38) and screen padding (2×12): room for two rows.
  for (const slot of slots) { assert.ok(slot.x + layout.CAR_W <= width); assert.ok(slot.y + layout.CAR_H <= 719 - 60 - 10 - 36 - 38 - 24); }
});

test('T4: portrait has two columns of full-size trucks inside the zone', () => {
  const width = 720 - 28 - 44;
  assert.deepEqual([0, 1, 2].map(i => layout.t4SlotPosition(i, width)), [{ x: 24, y: 24 }, { x: 264, y: 24 }, { x: 24, y: 210 }]);
  assert.ok(264 + layout.CAR_W <= width);
  assert.deepEqual(layout.t4SlotPosition(3, 0), { x: 24, y: 582 }, 'one column before the zone is measured');
});

test('T4 truck state and caption: green / blue / grey, never claiming an unverified state', () => {
  assert.deepEqual(layout.t4TruckState({ status: '現場作業中' }), { state: 'work', ja: '現場作業中' });
  assert.deepEqual(layout.t4TruckState({ status: '現場作業中', localCargo: [{}] }), { state: 'busy', ja: '入力中' });
  assert.deepEqual(layout.t4TruckState({ status: '内場待ち' }), { state: 'sent', ja: '送信済み' });
  assert.equal(layout.t4TruckState({ status: '現場作業中', evidenceStatus: 'checking', fieldStageLabel: '状態確認中' }).label, '状態確認中');
  assert.equal(layout.t4TruckCargo({ localCargo: [{ value: 85.2, unit: 'kg' }, { value: 63.2, unit: 'kg' }] }), '2 品目 · 148.4 kg');
  assert.equal(layout.t4TruckCargo({ localCargo: [{ value: 10, unit: 'kg' }, { value: 2, unit: 'kg' }] }), '2 品目 · 12.0 kg');
  assert.equal(layout.t4TruckCargo({ localCargo: [] }), '');
});

test('T4 whole truck starts at exactly 6px; shared PC/demo keeps the original 8px', () => {
  const start = { x: 20, y: 20 };
  assert.equal(drag.isDragMove(start, { x: 25.9, y: 20 }, 6), false);
  assert.equal(drag.isDragMove(start, { x: 26, y: 20 }, 6), true);
  assert.equal(drag.isDragMove(start, { x: 26, y: 20 }), false);
  assert.equal(drag.isDragMove(start, { x: 28, y: 20 }), true);
});

test('T4 drop outside the viewport clamps in one placement and does not overlap another truck', () => {
  const card = { width: 200, height: 206 };
  const area = { width: 1100, height: 550 };
  assert.deepEqual(drag.placeBubble({ x: 1700, y: 900 }, area, card, [], 8), { x: 900, y: 344 });
  const p = drag.placeBubble({ x: -100, y: -90 }, area, card, [{ x: 0, y: 0, ...card }], 8);
  assert.ok(p.x >= 208 || p.y >= 214);
});
