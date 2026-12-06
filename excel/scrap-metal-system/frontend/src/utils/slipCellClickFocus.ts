/**
 * 明細の格の「入力欄の外の余白」を押したら、その格の入力欄へ焦点を入れる（PC 開単頁 /evolve 段 2）。
 *
 * <p>本番 10-26〜11-12・柜台 PC（B1）の死点击（押せる物に当たらなかった click）のうち、
 * 名前が「kg」（総重量・皮重・重量引の格）「/kg」（単価の格）「td」（品名・ダストの格）の物は
 * <b>6〜8 割が格の上下 10% の帯</b>に落ちていた（kg 202/316・td 163/194）。
 * 格は 67px・入力欄はそれより低いので、入力欄の上下のすき間を押すと何も起きない
 * ——「押したのに入らない」。その押し直しの分だけ手が止まる。</p>
 *
 * <p>やること: 押した点が本物の操作物（入力欄・釦・選択・リンク・label）でなく、明細の格（td）の中なら、
 * その格の<b>押せる状態の</b>入力欄（disabled・readOnly は除く）へ焦点を入れる。
 * 1 つの格に入力欄が 2 つある（ダスト＝率と kg）ときは、押した点に横で近い方。</p>
 *
 * <p>やらないこと: 修飾キー付き（Shift/Ctrl/⌘/Alt＝セル選択の手勢）・左以外の釦・文字を選んでいる最中・
 * 表頭（「品名」の見出しの死点击は中段に散らばっていて、入力欄を狙った形ではない＝何もしない場所として押されている）・
 * 表示だけの格（正味「---」）・閉じた格（ロック・外場が入力中・まだ使えない行）。見た目は 1px も変えない（裁定 111）。</p>
 */

/** これらの中を押したときは、その物自身に任せる（ここでは何もしない） */
const OWN_CONTROL = 'input, button, select, textarea, a, label, [role="button"], [contenteditable="true"], [contenteditable=""]';

export interface CellClickInput {
  button: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
}

/** 押した点から、焦点を入れるべき入力欄を決める。入れない場合は null */
export function cellClickFocusTarget(target: EventTarget | null, clientX: number, e: CellClickInput): HTMLInputElement | null {
  if (e.button !== 0 || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return null;
  if (!(target instanceof Element)) return null;
  if (target.closest(OWN_CONTROL)) return null;
  const td = target.closest('td');
  if (!td) return null;
  const doc = target.ownerDocument;
  const sel = doc?.defaultView?.getSelection?.();
  if (sel && !sel.isCollapsed && sel.toString() !== '') return null; // 文字を選んでいる（写すつもり）
  const inputs = Array.from(td.querySelectorAll<HTMLInputElement>('input[data-entry-field]'))
    .filter((i) => !i.disabled && !i.readOnly && i.type !== 'hidden' && i.closest('td') === td);
  if (inputs.length === 0) return null;
  if (inputs.length === 1) return inputs[0];
  let best = inputs[0];
  let bestD = Infinity;
  for (const i of inputs) {
    const r = i.getBoundingClientRect();
    const d = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
    if (d < bestD) { best = i; bestD = d; }
  }
  return best;
}

/** 焦点を入れ、カーソルを末尾へ（押した点の文字位置は無いので、打ち足せる位置に置く） */
export function focusCellInput(input: HTMLInputElement): void {
  input.focus();
  try {
    const n = input.value.length;
    input.setSelectionRange(n, n);
  } catch { /* setSelectionRange の効かない種類の欄は焦点だけ */ }
}
