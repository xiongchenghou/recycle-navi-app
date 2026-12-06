/**
 * 開単頁「01 車両情報」の組の見出し・空白を押したら、車号の入力欄へ焦点を入れる（診断 11-14 UX-021・大王 11-16 問答卡）。
 *
 * <p>本番 11-14 に見出しの一帯が 11 回合 13 回押され、何も起きなかった（死点击）。多くは真下の車号の欄を狙った手。
 * 明細の格の余白（#1605・`slipCellClickFocus.ts`）と同じ作法で、押された点が<b>空白そのもの</b>のときだけ車号へ送る。</p>
 *
 * <p>空白と見なすのは、押された要素<b>自身</b>が {@link VEHICLE_GROUP_BLANK} に当たるときと、見出しの中（番号・文字）だけ。
 * 「祖先に空白の器がある」では判断しない —— 車号の欄を包む器の中には候補の一覧・預填の札・待ちの知らせが住んでおり、
 * それらの文字を押して車号へ跳ぶと選ぶ操作を奪う。</p>
 *
 * <p>やらないこと: 釦（クリアなど）・入力欄・label の上・修飾キー付き・左以外の釦・文字を選んでいる最中・
 * 車号が押せない（記入済みで disabled／readOnly）とき。見た目は 1px も変えない（裁定 111）。</p>
 */

/** 押された要素自身がこれに当たれば空白（見出しは中の子も含む・下の判断を見よ） */
export const VEHICLE_GROUP_BLANK = '.entry-form__vehicle-group, .entry-form__group-title, .entry-form__plate, .entry-form__plate-head, [data-vehicle-blank]';

export interface VehicleGroupClickInput {
  button: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** 押した点から、焦点を入れるべき車号の入力欄を決める。入れない場合は null */
export function vehicleGroupClickFocusTarget(
  target: EventTarget | null,
  plateInput: HTMLInputElement | null,
  e: VehicleGroupClickInput,
): HTMLInputElement | null {
  if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (!plateInput || plateInput.disabled || plateInput.readOnly) return null;
  if (!(target instanceof Element)) return null;
  if (target.closest('input, button, select, textarea, a, label, [role="button"]')) return null;
  const blank = target.matches(VEHICLE_GROUP_BLANK) || target.closest('.entry-form__group-title') !== null;
  if (!blank) return null;
  if (!target.closest('.entry-form__vehicle-group')) return null;
  const sel = target.ownerDocument?.defaultView?.getSelection?.();
  if (sel && !sel.isCollapsed && sel.toString() !== '') return null; // 文字を選んでいる（写すつもり）
  return plateInput;
}
