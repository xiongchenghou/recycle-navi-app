// The order in which THIS terminal showed a work's detail rows, kept on the device so a reload shows the same order at once.
// Display only (like the home card summaries): until the reading journal is read back after a reload, the only other order
// available is the server list, which is sorted by line id (random UUIDs) — DT3 showed shuffled rows in 7 of 9 reloads.
// The kept order only grows; a creation number seen later never moves a row that was already shown.
const KEY = 'jinwa-field-row-order-v1';
const MAX_WORKS = 100, MAX_ROWS = 400;
const readAll = () => { try { const value = JSON.parse(localStorage.getItem(KEY)); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } };
export function readRowOrder(workId) {
  const list = readAll()[workId];
  return Array.isArray(list) ? list.filter(key => typeof key === 'string') : [];
}
// kept: the order already kept; numbered: the keys of this terminal's local drafts in creation-number order.
// A new key goes right after the nearest earlier numbered key that is kept; with none, right before the nearest later one that
// is; with neither, at the END: a row created now is newer than every row already kept. (DT3 2026-10-12: after working on
// another visit this visit's drafts are retired, so on return `numbered` holds only the new row — putting it at the front drew
// it as row 1 for good.)
export function mergeRowOrder(kept, numbered) {
  const out = [...kept];
  let last = -1;
  numbered.forEach((key, i) => {
    const at = out.indexOf(key);
    if (at >= 0) { last = Math.max(last, at); return; }
    if (last >= 0) { out.splice(last + 1, 0, key); last += 1; return; }
    const later = numbered.slice(i + 1).map(k => out.indexOf(k)).filter(n => n >= 0);
    if (later.length) { const before = Math.min(...later); out.splice(before, 0, key); last = before; return; }
    out.push(key); last = out.length - 1;
  });
  return out;
}
export function writeRowOrder(workId, numbered) {
  if (typeof workId !== 'string' || !workId || !Array.isArray(numbered) || !numbered.length) return;
  try {
    const all = readAll(), before = Array.isArray(all[workId]) ? all[workId] : [];
    const next = mergeRowOrder(before, numbered).slice(-MAX_ROWS);
    if (next.length === before.length && next.every((key, i) => key === before[i])) return;
    delete all[workId]; all[workId] = next;
    const works = Object.keys(all);
    if (works.length > MAX_WORKS) for (const old of works.slice(0, works.length - MAX_WORKS)) delete all[old];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* the order then comes from the journal once it is read back, as before */ }
}
