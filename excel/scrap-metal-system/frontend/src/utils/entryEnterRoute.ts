/**
 * 開単頁の明細の Enter の行き先（Excel 風の入力主経路）。判断はここだけ —— SlipForm はこれを呼んでフォーカスを動かすだけ。
 *
 * 列: 品名(0)・総重量(1)・皮重(2)・ダスト%(3)・重量引(4)・単価(5)・金額(6: 単価の逆算)
 *
 * <ul>
 *   <li>品名 → 同じ行の総重量</li>
 *   <li>🔴 <b>総重量 → 次の行の総重量</b>（大王 2026-09-26/27「总重栏按回车跳到下一行同一栏」Q-20260927-02）。
 *       ↓キーではなく Enter そのもの。計量した重さを縦に続けて打つため</li>
 *   <li>細目（皮重・ダスト%・重量引）→ 右隣、重量引 → 単価</li>
 *   <li>単価・金額 → 次の行の品名（従来どおり）</li>
 *   <li>Shift+Enter は従来の逆方向（変えていない）</li>
 * </ul>
 *
 * <p>🔴 <b>最後の行から次の行へ出るとき、その行に何か入っていれば（品名だけでも）行を足してそこへ進む</b>
 * （大王 2026-09-27 10:1x「7 行以后可以持续往下」・10:3x「只要我输入了产品或者任意内容，都要能再往下添加」）。
 * 8 行目からは続きの伝票になる（BOARD #34）。何も入っていない最後の行では足さない（押し続けて空行が増えない）。
 * 保存・印刷は保存できる行だけを取るので、重量の無い行が在っても紙には出ない。</p>
 */
export type EnterRoute =
  | { kind: 'cell'; row: number; col: number }
  | { kind: 'addRow'; col: number }
  | { kind: 'customer' }
  | { kind: 'stay' };

const FORWARD: Record<number, [number, number]> = {
  0: [0, 1], 1: [1, 1], 2: [0, 3], 3: [0, 4], 4: [0, 5], 5: [1, 0], 6: [1, 0],
};
const BACKWARD: Record<number, [number, number]> = {
  0: [-1, 5], 1: [0, 0], 2: [0, 1], 3: [0, 2], 4: [0, 3], 5: [0, 1], 6: [0, 5],
};

export function enterRoute(input: {
  row: number; col: number; shift: boolean; rowCount: number;
  /** 今の行に入力が在るか（保存される行か） */
  rowHasInput: boolean;
}): EnterRoute {
  const [dRow, toCol] = (input.shift ? BACKWARD : FORWARD)[input.col] ?? [0, input.col];
  const toRow = input.row + dRow;
  if (toRow < 0) return { kind: 'customer' };
  if (toRow >= input.rowCount) {
    return input.rowHasInput ? { kind: 'addRow', col: toCol } : { kind: 'stay' };
  }
  return { kind: 'cell', row: toRow, col: toCol };
}

/** 行に何か入っているか（品名・重量・単価・金額のどれか）。保存できる行かどうかではない */
export function rowHasAnyInput(it: {
  productName?: string | null; grossWeight?: string | number | null; emptyWeight?: string | number | null;
  unitPrice?: string | number | null; amount?: string | number | null;
} | undefined): boolean {
  if (!it) return false;
  return [it.productName, it.grossWeight, it.emptyWeight, it.unitPrice, it.amount]
    .some(v => v != null && String(v).trim() !== '');
}

/** 最後の行の最後の欄（金額・列 6）から Tab で出るとき行を足すか（入力の在る行だけ・Shift+Tab は足さない） */
export function tabAddsRow(input: { row: number; col: number; shift: boolean; rowCount: number; rowHasInput: boolean }): boolean {
  return !input.shift && input.col === 6 && input.row === input.rowCount - 1 && input.rowHasInput;
}
