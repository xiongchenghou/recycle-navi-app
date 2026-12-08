/** 数値欄の読み取り。全角数字・カンマ可。空は 0、数でなければ NaN（欄を赤くする） */
export function parseNum(s: string): number {
  const t = s.normalize('NFKC').replace(/[,\s]/g, '');
  if (t === '') return 0;
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
