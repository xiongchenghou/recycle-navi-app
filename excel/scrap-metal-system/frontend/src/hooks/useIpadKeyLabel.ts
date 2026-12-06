import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { ipadKeyLabel } from '../utils/orderShortcuts';

/** iPad へ跳ぶキーの字。大秤 ON の開単頁で F8 が読み取りになっている間は本人のキー、無ければ null（裁定 228） */
export function useIpadKeyLabel(): string | null {
  return useOrderShortcutStore((s) => ipadKeyLabel(s.bindings, s.gate));
}
