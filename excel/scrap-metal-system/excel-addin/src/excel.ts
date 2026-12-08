/** Excel の中で動いているか（Office.js と Excel の名前空間が両方ある） */
export function inExcel(): boolean {
  const O = (globalThis as any).Office;
  return !!O?.context?.host && typeof (globalThis as any).Excel !== 'undefined';
}
