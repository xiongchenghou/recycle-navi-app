import { normalizeForSearch } from './cashLedgerTable';

/** これより多い選択肢に検索欄を出す（36px×8 行＝一覧の高さ 288px にちょうど入る数・草稿 Q5H12HDiUehjaxayZPRVqz） */
export const SEARCH_THRESHOLD = 8;

interface MenuOptionLike {
  label: string;
  disabled?: boolean;
  search?: string;
}

/** 検索語に当たる選択肢を元の並び順で返す（index は元の一覧の位置）。名前と読み・コードを見る */
export function filterMenuOptions<O extends MenuOptionLike>(options: readonly O[], query: string): { option: O; index: number }[] {
  const all = options.map((option, index) => ({ option, index }));
  const q = normalizeForSearch(query);
  if (!q) return all;
  return all.filter(({ option }) => normalizeForSearch(`${option.label} ${option.search ?? ''}`).includes(q));
}

/** from の次（dir 方向）の選べる項目の位置。端で回る。選べる物が 1 つも無ければ -1 */
export function nextEnabledIndex(options: readonly { disabled?: boolean }[], from: number, dir: 1 | -1): number {
  const n = options.length;
  for (let step = 1; step <= n; step += 1) {
    const i = ((from + dir * step) % n + n) % n;
    if (!options[i].disabled) return i;
  }
  return -1;
}
