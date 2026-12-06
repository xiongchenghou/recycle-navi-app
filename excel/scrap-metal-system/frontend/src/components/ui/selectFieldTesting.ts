import { fireEvent, waitFor } from '@testing-library/react';
import { pickSelectMenu } from './selectMenuTesting';

/**
 * 描画テスト用: 原生 select を SelectField へ替えた画面のテストを、操作の意味を変えずに動かす。
 * import するだけで `fireEvent.change(下拉, { target: { value } })` が「開いて、その値の選択肢を押す」になる
 * （選択肢が無ければ投げるので、原生より厳しい）。
 */
const nativeChange = fireEvent.change;
fireEvent.change = ((el: Element, init?: { target?: { value?: unknown } }) => {
  if (el instanceof HTMLButtonElement && el.getAttribute('role') === 'combobox') {
    pickSelectMenu(el, String(init?.target?.value ?? ''));
    return true;
  }
  return nativeChange(el, init);
}) as typeof fireEvent.change;

/** 閉じた下拉も含め、画面に読み込まれている選択肢の名前（席取りの字から読む） */
export function menuOptionLabels(root: ParentNode = document.body): string[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-reserve]')).map(el => el.dataset.reserve ?? '');
}

/** その名前の選択肢が読み込まれるまで待つ（原生の `findByRole('option')` の代わり） */
export async function waitForMenuOption(name: string | RegExp, root?: ParentNode): Promise<void> {
  await waitFor(() => {
    const labels = menuOptionLabels(root);
    if (!labels.some(l => (typeof name === 'string' ? l === name : name.test(l)))) throw new Error(`選択肢 ${String(name)} が無い: ${labels.join(' / ')}`);
  });
}
