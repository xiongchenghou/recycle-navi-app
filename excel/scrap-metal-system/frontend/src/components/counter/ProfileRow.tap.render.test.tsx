// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';

/**
 * Q-20260926-15: ご確認の頁で<b>行そのもの（値の字・空いた所）を押しても</b>編集が開く。
 * 客は最初に値の字を押す —— 右端の小さな釦しか効かないと、押しても何も起きず止まってしまう。
 * 行の部品は 1 つ（ProfileRow）なので、氏名・住所・電話・職業・年齢・担当者の欄がまとめて直る。
 * ナンバーの行（PlateRow）も同じ。
 */

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));

beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

function face() {
  return render(
    <ProfileFace
      name="架空 太郎"
      address="架空県架空市1-2-3"
      phone="09000000000"
      plate={{ region: '', plateClass: '', kana: '', plateNo: '8888' }}
      fromIdDoc={false}
      onChangeName={() => {}}
      onChangeAddress={() => {}}
      onChangePhone={() => {}}
      onConfirm={() => {}}
      onBack={null}
    />
  );
}

describe('ご確認の行は、どこを押しても編集が開く', () => {
  it('🔴 氏名の値の字を押すと編集が開く', () => {
    face();
    expect(screen.queryByTestId('counter-edit-input')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-row-name-value'));
    expect(screen.queryByTestId('handwriting-canvas')).toBeNull();
    expect(screen.getByTestId('handwriting-keyboard-input')).toBeTruthy();
  });

  it('🔴 電話の行を押すと電話の鍵盤が開く', () => {
    face();
    fireEvent.click(screen.getByTestId('counter-row-phone'));
    expect(screen.getByTestId('counter-phone-pad')).toBeTruthy();
  });

  it('🔴 ナンバーの値を押しても何も開かない（客はナンバーを入れない・直さない・大王 2026-10-18）', () => {
    face();
    fireEvent.click(screen.getByTestId('counter-row-plate-value'));
    expect(screen.queryByTestId('counter-plate-pad')).toBeNull();
    expect(screen.queryByTestId('counter-vehicle-source')).toBeNull();
  });

  it('住所の行は修正カードを郵便番号から開き、部分訂正は原住所のまま・閉じれば何も変えない', () => {
    face();
    fireEvent.click(screen.getByTestId('counter-row-address-edit'));
    expect(screen.getByTestId('address-picker')).toBeTruthy();
    expect(screen.getByTestId('address-code')).toBeTruthy();
    expect(screen.queryByTestId('counter-edit-input')).toBeNull();
    fireEvent.click(screen.getByTestId('address-partial-edit'));
    expect(screen.getByTestId('counter-address-edit-input')).toHaveProperty('value', '架空県架空市1-2-3');
    fireEvent.click(screen.getByTestId('counter-edit-cancel'));
    expect(screen.getByTestId('counter-row-address-value').textContent).toBe('架空県架空市1-2-3');
    expect(screen.getByTestId('counter-row-name-value').textContent).toBe('架空 太郎');
    expect(screen.getByTestId('counter-row-phone-value').textContent?.replace(/\D/g, '')).toBe('09000000000');
  });

  it('個人の確認頁（版4）: 名前は「見出し｜値｜修正」の 1 行・行 104px／ナンバーは一覧の上の灰色の 1 行', () => {
    face();
    const nameRow = screen.getByTestId('counter-row-name').className.split(/\s+/);
    for (const c of ['grid', 'grid-cols-[150px_minmax(0,1fr)_auto]', 'min-h-[104px]']) expect(nameRow).toContain(c);
    const plate = screen.getByTestId('counter-row-plate');
    expect(plate.getAttribute('data-layout')).toBe('line');
    expect(screen.getByTestId('counter-profile-list').contains(plate)).toBe(false);
  });

  it('陽性対照: 右端の釦も今までどおり効く', () => {
    face();
    fireEvent.click(screen.getByTestId('counter-row-name-edit'));
    expect(screen.getByTestId('handwriting-original').textContent).toContain('架空 太郎');
    expect(screen.getAllByTestId('handwriting-keyboard-input')).toHaveLength(1);
  });
});
