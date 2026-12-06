// 描画テスト専用の小道具（本番のコードからは読まない）。
import { fireEvent, screen } from '@testing-library/react';

// 紙のメモ版（大王 11-12 問答卡）で明細の 1 行は 品名｜重さ｜✕ だけになった（11-10 の「▸ 引く」の子行 tr.fm-sub は無くなった）。
// 皮重・ダスト・重量引は重さの格を押して開く鍵盤の「引く」の札から打つ（openDedField）。

/** 行に出ている字 */
export function rowText(row: Element): string {
  return row.textContent ?? '';
}

/**
 * 皮重・ダスト・重量引の鍵盤を開く: 行（空行でもよい）の重さの格を押す→鍵盤の「引く」の札→3 枚から 1 枚。
 * 「引く」の札を押すと最初は皮重（皮重ならそのまま）
 */
export function openDedField(row: Element, field: 'tare' | 'dust' | 'deduction'): void {
  const cell = (row.querySelector('input[data-wcell]') ?? row.querySelector('[data-testid="field-blank-gross"]')) as HTMLElement | null;
  if (!cell) throw new Error('この行に重さの格が無い');
  fireEvent.pointerDown(cell); fireEvent.click(cell);
  fireEvent.click(screen.getByTestId('field-pad-tab-ded'));
  if (field !== 'tare') fireEvent.click(screen.getByTestId(`field-pad-ded-${field}`));
}

/** 品名の層の大分類の枡の箱。手袋版 ③ で大分類は首頁（いつもの 12 枡）の「全部の品目（分類から）」の中へ移った。まだ首頁なら押して開く */
export function catsBox(): HTMLElement {
  if (!screen.queryByTestId('field-cats')) fireEvent.click(screen.getByTestId('field-usual-all'));
  return screen.getByTestId('field-cats');
}
