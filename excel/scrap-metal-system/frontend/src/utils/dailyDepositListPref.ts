/**
 * 現金日結の「入金」の一覧を開いておくか（大王 2026-09-27 09:0x「存入要可以展开也可以收起…我今天要入个 7 回 8 回的，存入这块太长了」）。
 *
 * <p>既定は畳む（見出しの「入金 N 件 ¥合計」だけ）。開け閉めは<b>人ごと</b>に憶える（同じ端末を複数人が使う）。
 * localStorage は無いことがある（プライベート窓・サイトデータ拒否）ので、読めなければ畳んだまま・書けなければ諦める。</p>
 */
const PREFIX = 'jinwa:daily-settlement:deposit-list-open:';

export function depositListPrefKey(who: string | number | null | undefined): string {
  const id = who == null || String(who).trim() === '' ? 'anon' : String(who).trim();
  return PREFIX + id;
}

export function readDepositListOpen(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1';
  } catch {
    return false;
  }
}

export function writeDepositListOpen(key: string, open: boolean): void {
  try {
    localStorage.setItem(key, open ? '1' : '0');
  } catch {
    /* 書けない環境。憶えるのを諦めるだけ */
  }
}
