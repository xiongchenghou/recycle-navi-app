// The plate page's draft while correcting an existing visit's plate (補改). Same shape as the work controller's plate draft
// (plate / plateParts / setPlate / setPlateParts / subscribe), so the one plate page draws both modes. Local and in memory:
// nothing is sent until the person saves, and then only through the work connection's amendPlate.
const blank = { region: '', kind: '', kana: '' };
export function createPlateDraft(plate) {
  let state = Object.freeze({ status: 'ready', error: '', plate: plate?.number ?? '',
    plateParts: Object.freeze({ region: plate?.region ?? '', kind: plate?.class ?? '', kana: plate?.kana ?? '' }) });
  const listeners = new Set();
  const publish = patch => { state = Object.freeze({ ...state, ...patch }); for (const f of [...listeners]) { try { f(); } catch { /* a consumer cannot undo a key */ } } };
  return {
    getSnapshot: () => state,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    setPlate(value) { if (typeof value === 'string' && /^[0-9]{0,4}$/.test(value)) publish({ plate: value }); },
    setPlateParts(parts) { publish({ plateParts: Object.freeze({ ...blank, ...parts }) }); },
    setSaving(saving) { publish({ status: saving ? 'saving' : 'ready' }); },
  };
}
// The wire form of a draft (blank parts are null). An empty 車番 keeps the visit's number (as the draft's savePlate does).
export function plateFromDraft(state, fallbackNumber) {
  const parts = state.plateParts || blank, orNull = value => (value ? value : null);
  return { number: state.plate || fallbackNumber, region: orNull(parts.region), class: orNull(parts.kind), kana: orNull(parts.kana) };
}
export const samePlate = (a, b) => ['number', 'region', 'class', 'kana'].every(key => (a?.[key] ?? null) === (b?.[key] ?? null));
