import { unitOf } from './catalog.mjs';
import { nextReading } from './visitRecords.mjs';

// H2-Quick (D13 addition): a new customer arrives while a field worker is in the middle of a
// visit. 「＋ 新しい来場」 on a work page stores ONE return point here (the latest one wins),
// opens the new visit's plate entry, and the dark-green pill 「来場 N の…に戻る」 brings the
// worker back to exactly where they were. Nothing is saved to the visit by leaving: the typed
// weight stays in the per-visit draft, a half-done correction or vehicle page travels in the point.
//
// place = { page: 'home' | 'item' | 'weight' | 'records' | 'big-*', editing?: correction in progress,
//           vehicle?: { plate, vehicle, page, returnPage, regionGroup } of an open vehicle page,
//           big?: { load, from } on a 大秤 page (task-22): which load, and the page its back goes to }
const copy = value => value == null ? null : structuredClone(value);

export function captureReturnPoint(visit, place) {
  const point = { visitId: visit.id, callNumber: visit.callNumber, status: visit.status, page: place.page };
  if (place.editing) point.editing = copy(place.editing);
  if (place.vehicle) point.vehicle = copy(place.vehicle);
  if (place.big) point.big = copy(place.big);
  return point;
}

// The visit the point returns to, or null when it is gone (removed from the board meanwhile).
export function returnPointVisit(point, bubbles) {
  if (!point) return null;
  return bubbles.find(b => b.id === point.visitId && !b.archived) || null;
}

export function restoreReturnPoint(point) {
  return { visitId: point.visitId, page: point.page, editing: copy(point.editing), vehicle: copy(point.vehicle), ...(point.big ? { big: copy(point.big) } : {}) };
}

// Still the same field work it was when the worker left it (not sent, not taken over, not locked)?
const stillOpen = (point, visit, locks) => Boolean(visit && !visit.archived && visit.status === point.status && !locks.fieldLocked && !locks.editBlocked);

// Legacy truck-scale snapshots remain intact, but the field worker now only enters small-scale readings.
export function fieldResume(place) {
  if (place.page?.startsWith('big-') || place.vehicle?.returnPage?.startsWith('big-')) {
    return { ...place, page: 'home', editing: null, vehicle: null, big: null };
  }
  return place;
}

// Where the return pill / paused bubble actually lands. `locks` = visitLocks(visit, 'field', …).
// Taken over, sent or locked meanwhile → the visit detail, where the read-only reason is shown; the drafts stay
// (they live per visit in App), but no editor and no vehicle page open. Vehicle details locked on their own →
// the page underneath. null when the visit is off the board.
export function resumeTarget(point, visit, locks = {}) {
  if (!point || !visit || visit.archived) return null;
  const target = fieldResume({ visitId: point.visitId, callNumber: point.callNumber, status: point.status, ...restoreReturnPoint(point) });
  if (!stillOpen(point, visit, locks)) return { ...target, page: 'home', editing: null, vehicle: null, ...(target.big ? { big: null } : {}) };
  if (target.vehicle && locks.vehicleLocked) return { ...target, vehicle: null };
  return target;
}

// The bubble that reads 「⏸ 作業途中」 and returns on tap: only while the visit is still open field work
// (現場作業中). Otherwise the bubble looks and behaves as usual.
export function pausedBubble(point, visit, locks = {}) {
  return point && visit?.status === '現場作業中' && stillOpen(point, visit, locks) ? point.visitId : null;
}

const vehiclePageTitle = { number: '車号を変更', details: '車両の補足', region: '地名を選ぶ', kana: 'かなを選ぶ', kind: '分類番号を入れる', feature: '車の特徴を選ぶ', candidates: '車両の補足' };

// Japanese source strings (translated on display through i18n patterns).
// `draft` = the visit's unsaved item / weight (App drafts[visitId]).
export function describeReturnPoint(point, visit, draft = {}) {
  point = fieldResume(point);
  const n = point.callNumber;
  const kept = `来場 ${n} の入力は、途中のまま残っています`;
  if (point.vehicle) return { title: `来場 ${n} の車両情報に戻る`, detail: vehiclePageTitle[point.vehicle.page] || '車両の補足', note: kept };
  if (point.editing) {
    const { sourceName, index, originalWeight, draft: typed } = point.editing;
    const name = typed?.name || sourceName, weight = typed ? typed.weight : String(originalWeight);
    return { title: `来場 ${n} の修正に戻る`, detail: [`${name} ${index + 1} 回目`, weight && `${weight} ${unitOf(name)}`].filter(Boolean).join(' · '), note: kept };
  }
  if (point.page === 'weight') {
    const item = draft.item || '', weight = draft.weight || '', unit = unitOf(item);
    const reading = nextReading(visit?.items || [], item, weight).number;
    const detail = [item && `${item} ${reading} 回目`, weight && `${weight} ${unit}`].filter(Boolean).join(' · ') || '重量を入れる';
    const note = item && weight ? `来場 ${n} の ${reading} 回目 ${weight} ${unit} は、入れかけのまま残っています` : kept;
    return { title: `来場 ${n} の計量に戻る`, detail, note };
  }
  if (point.page === 'item') return { title: `来場 ${n} の品目選びに戻る`, detail: '品目を選ぶ', note: kept };
  return { title: `来場 ${n} に戻る`, detail: point.page === 'records' ? '計量・修正履歴' : '品目・重量', note: kept };
}

// INTEGRATION §6.1 #2: leaving the new visit's entry by the return pill creates the visit first
// when anything was entered (number — 0 included —, a plate field, a feature); otherwise nothing.
export function hasVisitInput(plate, vehicle) {
  if (['region', 'kind', 'kana', 'number'].some(key => String(plate?.[key] ?? '').trim())) return true;
  return Object.values(vehicle?.featureTags || {}).some(Boolean) || Boolean(vehicle?.featureNote?.trim());
}

// Top-left control of the vehicle entry (M4): the return pill on a new visit's number page (H2-Quick-NewVisit),
// back + 「＋ 新しい来場」 on an edited visit's pages except the candidate list (H2-Quick-FromWeight), else back.
export function vehicleEntryLead({ isNew, returnTo, page, quickNew }) {
  if (isNew && returnTo && page === 'number') return 'pill';
  if (!isNew && quickNew && page !== 'candidates') return 'quick-new';
  return 'back';
}

// Line under the V1 keypad: the grey pause note while a return point waits; a candidate message wins.
export function vehicleEntryNote({ isNew, returnTo, candidateMessage }) {
  return isNew && returnTo && !candidateMessage ? 'pause' : 'status';
}

// What App hands the vehicle entry (M4). All of it is field-only: the office never sees the return pill, ＋,
// the 候補未確認 check or a resumed vehicle page. `back` = the current return point description (or null).
export function vehicleEntryQuick({ modal, role, back, candidatesPending = false }) {
  const field = role === 'field', editing = field && modal === 'plate';
  return {
    returnTo: field && modal === 'new-vehicle' && back ? back : undefined,
    quickNew: editing,
    pendingCheck: editing && Boolean(candidatesPending),
    resume: editing,
  };
}

// Board tap (M4): the 「⏸ 作業途中」 bubble goes back to where the worker was; any other bubble opens as usual.
export function boardTapResumes(quickReturn, id) {
  return Boolean(quickReturn?.pausedId) && quickReturn.pausedId === id;
}
