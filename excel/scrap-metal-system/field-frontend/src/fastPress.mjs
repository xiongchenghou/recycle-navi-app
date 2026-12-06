// Keys that must feel instant on the iPad (C7: the page keypad must react at once).
// A touch acts on pointerdown and shows the pressed look immediately; the click the browser sends
// after the finger lifts belongs to that same press and is swallowed. Mouse and keyboard keep acting on click.
//
// One press = one action (DT3 2026-10-12). Every touch/pen pointerdown registers its own press, keyed by its
// pointerId, on the element (not in this closure: the action re-renders the screen, so the click arrives at
// freshly created handlers). A click that names its pointer (Chrome sends click as a PointerEvent with the
// pointer's id) is matched to exactly that press; a click that names no known pointer takes the oldest open press
// of that element, and a touch's click with no open press here is still a touch's click, already acted on.
// A new pointerdown never touches an earlier press: that reset let the first press's late click type the digit
// again (adb 4 4 . 5 Enter → 44.45, 44.54, 444.5).
// No timer and no time window (I4): a gloved press held 900 ms – 3 s keeps its press until its click comes.
// A press ends with its click or its pointercancel; a mouse pointerdown ends them all (a mouse click follows).
// Keyboard activation (Enter/Space) reports detail 0 and always acts.
const presses = new WeakMap(); // element -> open touch presses, oldest first: [{ id }]
const TOUCH = new Set(['touch', 'pen']);
const open = el => { let list = presses.get(el); if (!list) { list = []; presses.set(el, list); } return list; };
const pointerOf = event => (Number.isInteger(event.pointerId) && event.pointerId >= 0 ? event.pointerId : null);
function sync(el) {
  // Visible mark for tests and debugging only; the presses above decide.
  if (open(el).length) el.dataset.touchPending = String(open(el).length); else delete el.dataset.touchPending;
}
function end(el, id) {
  const list = open(el), at = id === null ? 0 : list.findIndex(press => press.id === id);
  if (at >= 0 && at < list.length) list.splice(at, 1);
  sync(el);
}
export function fastPress(action) {
  const release = event => { delete event.currentTarget.dataset.pressed; };
  return {
    onPointerDown(event) {
      const el = event.currentTarget;
      if (event.pointerType === 'mouse') { open(el).length = 0; sync(el); return; }
      if (event.button > 0) return;
      el.dataset.pressed = '';
      const list = open(el);
      list.push({ id: pointerOf(event) });
      // A touch whose click never came (rare) leaves its press open; it can only ever absorb another touch's click,
      // never act. Keep the list bounded without any timing: far more presses than fingers are never all pending.
      if (list.length > 16) list.shift();
      sync(el);
      action();
    },
    // These are action keys, not selectable text or editable inputs. Keep a
    // browser long-press menu from taking over their active touch.
    onContextMenu(event) { event.preventDefault(); },
    onPointerUp: release,
    onPointerCancel(event) {
      release(event);
      // The browser sends no click for a cancelled touch: its press ends here.
      if (event.pointerType === 'mouse') return;
      const el = event.currentTarget, id = pointerOf(event), list = open(el);
      if (id !== null && list.some(press => press.id === id)) end(el, id);
      else if (list.length) { list.pop(); sync(el); }
    },
    onPointerLeave: release,
    onClick(event) {
      const el = event.currentTarget, list = open(el);
      if (event.detail === 0) { action(); return; } // keyboard
      if (list.length) { // a touch press's click: that very press if the click names it, else the oldest open one
        const id = pointerOf(event);
        end(el, id !== null && list.some(press => press.id === id) ? id : null);
        return;
      }
      if (TOUCH.has(event.pointerType)) return; // a touch's click with no open press here: it acted at pointerdown
      action(); // mouse (its pointerdown ended every touch press first)
    },
  };
}
