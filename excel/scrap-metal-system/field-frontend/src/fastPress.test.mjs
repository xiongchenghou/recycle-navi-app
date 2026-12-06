import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fastPress as originalFastPress} from './fastPress.mjs';
const fastPress = process.env.FIELD65_CONTEXT_MUTATION==='missing-menu-prevention'
  ? (await import('data:text/javascript;base64,'+Buffer.from(readFileSync(new URL('./fastPress.mjs',import.meta.url),'utf8').replace('onContextMenu(event) { event.preventDefault(); }','onContextMenu(event) {}')).toString('base64'))).fastPress
  : originalFastPress;

const key = () => ({ dataset: {} });
const ev = (target, type, timeStamp, extra = {}) => ({ currentTarget: target, pointerType: type, button: 0, timeStamp, ...extra });

test('a touch acts on pointerdown, before the finger lifts', () => {
  let n = 0; const el = key();
  fastPress(() => n++).onPointerDown(ev(el, 'touch', 100));
  assert.equal(n, 1);
  assert.equal(el.dataset.pressed, '');
});

test('the click that follows a touch does not act a second time, even after a re-render made new handlers', () => {
  let n = 0; const el = key();
  fastPress(() => n++).onPointerDown(ev(el, 'touch', 100));
  const rerendered = fastPress(() => n++);
  rerendered.onPointerUp(ev(el, 'touch', 160));
  rerendered.onClick(ev(el, undefined, 170));
  assert.equal(n, 1);
  assert.equal('pressed' in el.dataset, false);
});

test('two quick touches on the same key count twice', () => {
  let n = 0; const el = key(); const h = fastPress(() => n++);
  h.onPointerDown(ev(el, 'touch', 100)); h.onPointerUp(ev(el, 'touch', 140)); h.onClick(ev(el, undefined, 145));
  h.onPointerDown(ev(el, 'touch', 220)); h.onPointerUp(ev(el, 'touch', 260)); h.onClick(ev(el, undefined, 265));
  assert.equal(n, 2);
});

test('mouse and keyboard still act on click', () => {
  let n = 0; const el = key(); const h = fastPress(() => n++);
  h.onPointerDown(ev(el, 'mouse', 100));
  assert.equal(n, 0);
  h.onClick(ev(el, undefined, 150));
  h.onClick(ev(el, undefined, 900)); // keyboard Enter: no pointer before it
  assert.equal(n, 2);
});

test('a cancelled touch (finger slid off) clears the pressed look', () => {
  const el = key(); const h = fastPress(() => {});
  h.onPointerDown(ev(el, 'pen', 100));
  h.onPointerCancel(ev(el, 'pen', 130));
  assert.equal('pressed' in el.dataset, false);
});

// I4 (round-2 review): gloved presses are long. Holding a key must never type it twice.
const press = (h, el, down, up, extra = {}) => {
  h.onPointerDown(ev(el, 'touch', down));
  h.onPointerUp(ev(el, 'touch', up));
  h.onPointerLeave(ev(el, 'touch', up + 1));
  h.onClick(ev(el, undefined, up + 5, { detail: 1, ...extra }));
};

test('a 900 ms hold acts once', () => {
  let n = 0; const el = key();
  press(fastPress(() => n++), el, 100, 1000);
  assert.equal(n, 1);
});

test('a 3 s hold acts once', () => {
  let n = 0; const el = key();
  press(fastPress(() => n++), el, 100, 3100);
  assert.equal(n, 1);
});

test('two quick taps act twice, and so do two long holds', () => {
  let n = 0; const el = key(); const h = fastPress(() => n++);
  press(h, el, 100, 140); press(h, el, 220, 260);
  assert.equal(n, 2);
  press(h, el, 400, 1600); press(h, el, 1700, 3000);
  assert.equal(n, 4);
});

test('a mouse click acts once, also after an earlier touch whose click never came', () => {
  let n = 0; const el = key(); const h = fastPress(() => n++);
  h.onPointerDown(ev(el, 'touch', 100)); // finger slid off: no click on this key
  assert.equal(n, 1);
  h.onPointerDown(ev(el, 'mouse', 5000));
  h.onClick(ev(el, undefined, 5100, { detail: 1 }));
  assert.equal(n, 2);
});

test('keyboard (click with detail 0) acts once, even while a touch mark is pending', () => {
  let n = 0; const el = key(); const h = fastPress(() => n++);
  h.onClick(ev(el, undefined, 100, { detail: 0 }));
  assert.equal(n, 1);
  h.onPointerDown(ev(el, 'touch', 200));
  h.onClick(ev(el, undefined, 900, { detail: 0 }));
  assert.equal(n, 3);
});

test('a cancelled touch does not swallow the next click', () => {
  let n = 0; const el = key(); const h = fastPress(() => n++);
  h.onPointerDown(ev(el, 'touch', 100));
  h.onPointerCancel(ev(el, 'touch', 130));
  h.onClick(ev(el, undefined, 3000, { detail: 1 }));
  assert.equal(n, 2);
});


test('long-press context menus on action keys are prevented without acting or clearing the pending touch', () => {
  let n = 0, prevented = false; const el = key(); const h = fastPress(() => n++);
  h.onPointerDown(ev(el, 'touch', 100));
  h.onContextMenu?.({currentTarget:el, preventDefault(){prevented=true;}});
  assert.equal(prevented, true, 'an action key cancels the browser menu default');
  assert.equal(n, 1); assert.equal('touchPending' in el.dataset, true);
  h.onPointerUp(ev(el, 'touch', 900)); h.onClick(ev(el, undefined, 910, {detail:1}));
  assert.equal(n, 1, 'the delayed click remains swallowed');
});


test('a hold with no click does not swallow the next touch', () => {
  let n=0; const el=key(); const h=fastPress(()=>n++);
  h.onPointerDown(ev(el,'touch',100));
  h.onContextMenu({currentTarget:el,preventDefault(){}});
  h.onPointerUp(ev(el,'touch',900));
  assert.equal('touchPending' in el.dataset,true,'retain the guard for a possible delayed click');
  h.onPointerDown(ev(el,'touch',1000)); h.onPointerUp(ev(el,'touch',1060));
  h.onClick(ev(el,undefined,1070,{detail:1}));
  assert.equal(n,2);
  // One press may still be open (no timing decides whose click never came); it never acts and never blocks a press,
  // and a mouse press ends it, so the mouse click acts.
  h.onPointerDown(ev(el,'touch',1200));h.onPointerUp(ev(el,'touch',1250));h.onClick(ev(el,undefined,1255,{detail:1}));
  assert.equal(n,3);
  h.onPointerDown(ev(el,'mouse',1400));h.onClick(ev(el,undefined,1450,{detail:1}));
  assert.equal(n,4);assert.equal('touchPending' in el.dataset,false);
});

// DT3 2026-10-12 (values silently written wrong): the same key pressed again before the first press's click arrived reset the
// first press's "swallow the next click" mark, so that late click typed the digit a second time. adb 4 4 . 5 Enter gave 44.45,
// 44.54 or 444.5 (7 of 8). Every pointerdown is one press; its own click (whenever it comes) is that press's, never another digit.
// No timing is involved: the events below carry timestamps only because real events do.
const keypad = () => { const typed = []; const els = {}; const handlers = {};
  const el = k => (els[k] ??= key());
  const h = k => (handlers[k] ??= fastPress(() => typed.push(k)));
  return { typed, down: (k, t, id) => h(k).onPointerDown(ev(el(k), 'touch', t, id === undefined ? {} : { pointerId: id })),
    up: (k, t, id) => h(k).onPointerUp(ev(el(k), 'touch', t, id === undefined ? {} : { pointerId: id })),
    cancel: (k, t, id) => h(k).onPointerCancel(ev(el(k), 'touch', t, id === undefined ? {} : { pointerId: id })),
    click: (k, t, extra = {}) => h(k).onClick(ev(el(k), undefined, t, { detail: 1, ...extra })) };
};
// A click as Chrome sends it (a PointerEvent naming its pointer) or as older engines do (a plain MouseEvent).
const CLICKS = { plain: () => ({}), pointer: id => ({ pointerType: 'touch', pointerId: id }) };
for (const [kind, extra] of Object.entries(CLICKS)) {
  test(`DT3 log d:4 d:4 c:4 d:. c:4 d:5 … types 44.5, never 44.45 (${kind} clicks)`, () => {
    const p = keypad();
    p.down('4', 0, 1); p.up('4', 20, 1);
    p.down('4', 45, 2); // within 50 ms, before the first press's click
    p.click('4', 60, extra(1));
    p.down('.', 90, 3); p.up('4', 95, 2);
    p.click('4', 100, extra(2)); // the second press's own click, late
    p.down('5', 130, 4); p.up('.', 131, 3); p.click('.', 140, extra(3)); p.up('5', 160, 4); p.click('5', 170, extra(4));
    p.down('Enter', 200, 5); p.up('Enter', 230, 5); p.click('Enter', 240, extra(5));
    assert.deepEqual(p.typed, ['4', '4', '.', '5', 'Enter']);
  });
  test(`every interleaving of two presses of one key types it exactly twice (${kind} clicks)`, () => {
    const orders = {
      'down-down-click-click': p => { p.down('k', 0, 1); p.down('k', 30, 2); p.up('k', 40, 1); p.click('k', 41, extra(1)); p.up('k', 60, 2); p.click('k', 61, extra(2)); },
      'down-click-down-click': p => { p.down('k', 0, 1); p.up('k', 20, 1); p.click('k', 21, extra(1)); p.down('k', 40, 2); p.up('k', 60, 2); p.click('k', 61, extra(2)); },
      'down-down-click (one click only)': p => { p.down('k', 0, 1); p.down('k', 30, 2); p.up('k', 40, 1); p.up('k', 50, 2); p.click('k', 51, extra(2)); },
      'down-down, no click at all': p => { p.down('k', 0, 1); p.down('k', 30, 2); p.up('k', 40, 1); p.up('k', 50, 2); },
      'down-down-click-click, clicks late after both releases': p => { p.down('k', 0, 1); p.up('k', 10, 1); p.down('k', 20, 2); p.up('k', 30, 2); p.click('k', 200, extra(1)); p.click('k', 210, extra(2)); },
      'three presses, clicks trail by two': p => { p.down('k', 0, 1); p.up('k', 5, 1); p.down('k', 10, 2); p.up('k', 15, 2); p.down('k', 20, 3); p.click('k', 25, extra(1)); p.up('k', 30, 3); p.click('k', 35, extra(2)); p.click('k', 40, extra(3)); },
    };
    for (const [name, run] of Object.entries(orders)) {
      const p = keypad(); run(p);
      const expected = name.startsWith('three') ? 3 : 2;
      assert.equal(p.typed.length, expected, name);
    }
  });
}
test('every key of the detail keypad and Enter: the DT3 interleaving never adds or drops a press', () => {
  for (const k of ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '+', '-', 'Backspace', 'Delete', 'Enter']) {
    const p = keypad();
    p.down(k, 0); p.up(k, 20); p.down(k, 45); p.click(k, 60); p.up(k, 95); p.click(k, 100);
    assert.deepEqual(p.typed, [k, k], k);
  }
});
test('a gloved hold of 900 ms to 3 s with another key pressed meanwhile still types each once', () => {
  const p = keypad();
  p.down('4', 0, 1); p.down('5', 400, 2); p.up('5', 450, 2); p.click('5', 455);
  p.up('4', 2900, 1); p.click('4', 2905);
  assert.deepEqual(p.typed, ['4', '5']);
});
test('keyboard Enter/Space (detail 0) always acts, also between a touch and its late click', () => {
  const p = keypad();
  p.down('Enter', 0, 1); p.click('Enter', 10, { detail: 0 }); p.up('Enter', 20, 1); p.click('Enter', 30);
  assert.deepEqual(p.typed, ['Enter', 'Enter']);
});
