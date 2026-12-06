// B13: store plate numbers as plain numbers (no leading zeros). Display formatting stays in plateNumber.mjs.
// New intake requires a number; older records/empty drafts remain readable without one.
// 0 is the order system's "came without a car" mark (V113 / 裁定 C-3): a real, printable value.
// Empty means "not asked yet". The two must never be merged.
export function normalizePlateNumber(input, { required = false } = {}) {
  const text = String(input ?? '').trim();
  if (!text) {
    if (required) throw new Error('車号を入力してください。');
    return '';
  }
  if (!/^\d{1,4}$/.test(text)) throw new Error('車号は 1〜4 桁の数字で入れてください。');
  const value = Number(text);
  return String(value);
}
export const NO_VEHICLE_NUMBER = '0';
// The normalised number, or '' when the input is not a 1–4 digit number (never throws). The only copy (M5).
export const plateNumberOrEmpty = raw => { try { return normalizePlateNumber(raw); } catch { return ''; } };
export const isNoVehicle = plate => plateNumberOrEmpty(plate?.number) === NO_VEHICLE_NUMBER;
export const hasPlateNumber = plate => Boolean(normalizePlateNumber(plate?.number ?? ''));
export const printBlockReason = visit => hasPlateNumber(visit?.plate) ? '' : '印刷の前に車号を入れてください';
