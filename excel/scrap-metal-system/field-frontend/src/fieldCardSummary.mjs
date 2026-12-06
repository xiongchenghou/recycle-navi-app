// What THIS terminal knows about the readings it has recorded for a work, kept so the home card can read 「鉄くず 74 kg (+1)」.
// Display only: it is written from the verified rows the live screen showed and read back by the home; a work this terminal never
// opened (or whose log is gone) simply has no entry, and the card says nothing rather than guess.
const KEY = 'jinwa-field-card-summary-v1';
const num = text => { const value = Number(text); return Number.isFinite(value) ? value : null; };

// Recorded rows with an item and a weight, summed per item name (net when the verified row carries it, else gross).
export function summarizeRecordedRows(rows) {
  const byName = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.recorded !== true) continue;
    const name = typeof row.name === 'string' ? row.name.trim() : '';
    const gross = num(row.original?.gross);
    if (!name || gross === null || !(gross > 0)) continue;
    const net = num(row.net?.value);
    const unit = typeof row.original?.unit === 'string' && row.original.unit ? row.original.unit : 'kg';
    const entry = byName.get(name) || { name, value: 0, unit };
    entry.value += net !== null ? net : gross;
    byName.set(name, entry);
  }
  return [...byName.values()].map(entry => ({ ...entry, value: Math.round(entry.value * 1000) / 1000 }));
}
const read = () => { try { const value = JSON.parse(localStorage.getItem(KEY)); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
export const readCardSummaries = () => read();
export function writeCardSummary(workId, entries) {
  if (typeof workId !== 'string' || !workId) return;
  try {
    const all = read();
    if (entries && entries.length) all[workId] = entries; else delete all[workId];
    const keys = Object.keys(all);
    if (keys.length > 200) for (const key of keys.slice(0, keys.length - 200)) delete all[key];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* the card just shows no cargo line */ }
}

// Works this terminal knows to have an UNRECORDED draft row ("入力中" on the car). Display only, like the cargo above.
const PKEY = 'jinwa-field-inprogress-v1';
const readFlags = () => { try { const value = JSON.parse(localStorage.getItem(PKEY)); return value && typeof value === 'object' ? value : {}; } catch { return {}; } };
export const readInProgress = readFlags;
export function writeInProgress(workId, inProgress) {
  if (typeof workId !== 'string' || !workId) return;
  try {
    const all = readFlags();
    if (inProgress) all[workId] = 1; else delete all[workId];
    const keys = Object.keys(all);
    if (keys.length > 200) for (const key of keys.slice(0, keys.length - 200)) delete all[key];
    localStorage.setItem(PKEY, JSON.stringify(all));
  } catch { /* the card just shows no mark */ }
}
