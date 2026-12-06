// Draggable divider between the two home zones (H2-Home-Resize, owner D1 09-25 「可以随意调整两边宽窄」).
// `share` = the work (left) zone's percentage of the zones row minus the 16 px gap. Default 3 : 2.
// Neither zone goes below ZONE_MIN, raised to what holds one bubble column at the current size
// (oneColumnWidth + the tray padding the zone body bleeds into). The share is kept as the person set
// it and re-clamped per screen, so a ratio stored on a wide screen is not rewritten by a narrow one.
import { oneColumnWidth } from './bubbleLayout.mjs';

export const DEFAULT_SHARE = 60, ZONE_GAP = 16, ZONE_MIN = 300, KEY_STEP = 5;
// .c-zone padding (10 + 10): the zone body's content box is the zone width minus this.
export const ZONE_CHROME = 20;
// Grab handle (fix round 1, coordinator ruling): only the zone-header band takes pointer / keyboard, so
// no bubble × can come near it. Offsets are from the top of the zones row (applied inline by ZoneDivider). The
// zone body (the only place a bubble or its × is drawn; it clips) starts 42 px down (.c-zone padding 10 + head 34
// + gap 6 − the 8 px it bleeds up); the handle ends ≥ 8 px above it and reaches up into the gap under the board
// header, which is 8 px taller for it (Task 19 I3). Both clearances are measured in the browser by the hit-test
// sweep (xHandle, headHandle), not mirrored here.
export const DIVIDER_HANDLE = { top: -10, width: 44, height: 44 };
const SNAPS = [60, 50], SNAP_TOLERANCE = 1.5, DOUBLE_TAP = { ms: 350, px: 24 };

const finite = n => typeof n === 'number' && Number.isFinite(n);

export function zoneMins(size = 'small') {
  const floor = waiting => Math.max(ZONE_MIN, oneColumnWidth(waiting, size) + ZONE_CHROME);
  return { left: floor(false), right: floor(true) };
}

export function shareBounds(total, mins) {
  return { min: mins.left / total * 100, max: (total - mins.right) / total * 100 };
}

const clampShare = (share, total, mins) => {
  const { min, max } = shareBounds(total, mins);
  return Math.max(min, Math.min(max, share));
};

// Pixel widths of the two zones for a share. When the row cannot hold both minimums, it is split in
// proportion to them (the zones then scroll/squeeze as before; nothing goes negative).
export function zoneWidths(share, total, mins) {
  const wanted = finite(share) ? share : DEFAULT_SHARE;
  if (!(total > 0)) return { left: 0, right: 0, share: wanted };
  if (mins.left + mins.right > total) {
    const left = total * mins.left / (mins.left + mins.right);
    return { left, right: total - left, share: left / total * 100 };
  }
  const { min, max } = shareBounds(total, mins);
  const s = clampShare(wanted, total, mins);
  const left = s === min ? mins.left : s === max ? total - mins.right : total * s / 100;
  return { left, right: total - left, share: s };
}

// Pointer drag: the share follows the finger from where it started (dx px since pointer down),
// snaps to 3 : 2 and 1 : 1 when within SNAP_TOLERANCE, then is clamped.
export function dragShare(startShare, dx, total, mins) {
  if (!(total > 0)) return startShare;
  const raw = startShare + dx / total * 100;
  const snap = SNAPS.find(s => Math.abs(raw - s) <= SNAP_TOLERANCE);
  return clampShare(snap ?? raw, total, mins);
}

// Keyboard on the separator: ← / → ±5 %, Home = 3 : 2. null = key not handled.
export function keyShare(share, key, total, mins) {
  const next = key === 'ArrowLeft' ? share - KEY_STEP : key === 'ArrowRight' ? share + KEY_STEP : key === 'Home' ? DEFAULT_SHARE : null;
  return next === null ? null : clampShare(next, total, mins);
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
// 「3 : 2」「1 : 1」「57 : 43」 — whole percentages reduced to their smallest terms.
export function ratioLabel(share) {
  const left = Math.round(share), right = 100 - left, g = gcd(left, right) || 1;
  return `${left / g} : ${right / g}`;
}

// Stored value (localStorage string) → share; anything unusable falls back to 3 : 2.
export function parseShare(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_SHARE;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : DEFAULT_SHARE;
}

export function isDoubleTap(previous, tap) {
  return !!previous && tap.t - previous.t <= DOUBLE_TAP.ms && Math.hypot(tap.x - previous.x, tap.y - previous.y) <= DOUBLE_TAP.px;
}
