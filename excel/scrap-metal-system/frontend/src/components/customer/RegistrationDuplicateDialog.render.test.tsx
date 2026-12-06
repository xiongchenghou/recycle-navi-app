// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RegistrationDuplicateDialog from './RegistrationDuplicateDialog';
import type { Customer } from '../../types';

vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, string | number>) => (p ? `${k}:${Object.values(p).join(',')}` : k), lang: 'ja-JP', setLang: () => {} }),
}));

afterEach(cleanup);

const A = { id: 11, name: '架空工業 株式会社', plateNo: '1111', address: '架空県架空市1-2-3', plateRegion: '品川', lastVisitAt: '2026-09-30T10:00:00', totalTransactions: 42 } as Customer;
const B = { id: 12, name: '架空工業', plateNo: '2222', totalTransactions: 3, lastTransactionAt: '2026-08-12T09:00:00' } as Customer;
const C = { id: 13, name: 'カクウコウギョウ' } as Customer;
/** 両方ある客: 全期間の lastVisitAt（退避前）が、9/1 以降だけの lastTransactionAt より優先される */
const D = { id: 14, name: '両方ある会社', totalTransactions: 7, lastVisitAt: '2026-03-05T10:00:00', lastTransactionAt: '2026-09-20T10:00:00' } as Customer;

const view = (candidates: Customer[], over: Partial<Parameters<typeof RegistrationDuplicateDialog>[0]> = {}) => {
  const fns = { onUse: vi.fn(), onCreateNew: vi.fn(), onBack: vi.fn() };
  render(<RegistrationDuplicateDialog registration="T1234567890123" enteredName="架空工業株式会社" candidates={candidates} {...fns} {...over} />);
  return fns;
};

/**
 * 🔴 BOARD #98 ⑤・D の草稿（大王 2026-10-06「两条都要，按推荐做」）:
 * 多家でも先頭を選ばない／一屏に実心の主ボタンは多くて 1 つ／「それでも新しい会社として登録…」は弱い文字リンク＋二次確認／
 * 候補に「最終取引・伝票件数」／今回入力した会社名を対照に出す。
 */
describe('RegistrationDuplicateDialog', () => {
  it('候補を全部並べ、番号と「今回入力した会社名」を見せる（先頭だけにしない）', () => {
    view([A, B]);
    const list = screen.getByTestId('registration-duplicate-list');
    expect(within(list).getAllByTestId('registration-duplicate-candidate')).toHaveLength(2);
    expect(list.textContent).toContain('架空工業 株式会社');
    expect(list.textContent).toContain('架空県架空市1-2-3');
    expect(screen.getByRole('dialog').textContent).toContain('T1234567890123');
    expect(screen.getByTestId('registration-duplicate-entered').textContent).toContain('架空工業株式会社');
  });

  it('🔴 「この会社を使う」は押した行の客だけを渡す（先頭を自動で選ばない）', () => {
    const { onUse } = view([A, B]);
    const rows = screen.getAllByTestId('registration-duplicate-candidate');
    fireEvent.click(within(rows[1]).getByTestId('registration-duplicate-use'));
    expect(onUse).toHaveBeenCalledTimes(1);
    expect(onUse).toHaveBeenCalledWith(B);
  });

  it('🔴 主ボタンの出し分け: 1 社だけならその「使う」が実心の主ボタン、多社なら全部描線（実心は 0）で件数の知らせが出る', () => {
    view([A]);
    expect(screen.getByTestId('registration-duplicate-use').className).toContain('bg-blue-600');
    expect(screen.queryByTestId('registration-duplicate-many')).toBeNull();
    cleanup();
    view([A, B, C]);
    const uses = screen.getAllByTestId('registration-duplicate-use');
    expect(uses).toHaveLength(3);
    for (const b of uses) {
      expect(b.className).not.toContain('bg-blue-600');
      expect(b.className).toContain('border-blue');
    }
    expect(screen.getByTestId('registration-duplicate-many').textContent).toContain('3');
  });

  it('候補の最終取引・伝票件数（無いときは「取引なし」、車牌・住所が無いときもそう書く）', () => {
    view([A, B, C]);
    const rows = screen.getAllByTestId('registration-duplicate-candidate');
    // lastVisitAt（全期間）を lastTransactionAt（9/1 以降）より先に使う
    expect(rows[0].textContent).toContain('slip.registrationDuplicate.lastVisit:09/30,42');
    expect(rows[1].textContent).toContain('slip.registrationDuplicate.lastVisit:08/12,3');
    expect(rows[2].textContent).toContain('slip.registrationDuplicate.noTrade');
    expect(rows[2].textContent).toContain('slip.registrationDuplicate.noPlate');
  });

  it('🔴 日付は全期間の lastVisitAt を優先（9/1 以降だけの lastTransactionAt を先に使うと、退避前に最後に来た客の日付を取り違える）', () => {
    view([D]);
    expect(screen.getByTestId('registration-duplicate-candidate').textContent).toContain('slip.registrationDuplicate.lastVisit:03/05,7');
  });

  it('🔴 「それでも新しい会社として登録…」は一度では効かない: 二次確認カード（後果を言う・主ボタンは「戻って選ぶ」）→ 琥珀の確定で初めて onCreateNew', () => {
    const { onCreateNew, onBack } = view([A, B]);
    const link = screen.getByTestId('registration-duplicate-create-new');
    expect(link.className).toContain('underline');
    fireEvent.click(link);
    expect(onCreateNew).not.toHaveBeenCalled();
    expect(screen.getByTestId('registration-duplicate-confirm').textContent).toContain('slip.registrationDuplicate.confirmBody:T1234567890123,2,3');
    expect(screen.getByTestId('registration-duplicate-confirm-back').className).toContain('bg-blue-600');
    const create = screen.getByTestId('registration-duplicate-confirm-create');
    expect(create.className).toContain('amber');
    expect(create.className).not.toContain('red');
    fireEvent.click(create);
    expect(onCreateNew).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('確認カードの「戻って選ぶ」と Esc は候補の一覧へ戻る（閉じ込めない・全体は閉じない）', () => {
    const { onCreateNew, onBack } = view([A]);
    fireEvent.click(screen.getByTestId('registration-duplicate-create-new'));
    fireEvent.click(screen.getByTestId('registration-duplicate-confirm-back'));
    expect(screen.getByTestId('registration-duplicate-list')).toBeTruthy();
    fireEvent.click(screen.getByTestId('registration-duplicate-create-new'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByTestId('registration-duplicate-list')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    expect(onCreateNew).not.toHaveBeenCalled();
  });

  it('「戻る」と、一覧での Esc は onBack（弾窓の約束）', () => {
    const { onBack } = view([A]);
    fireEvent.click(screen.getByTestId('registration-duplicate-back'));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onBack).toHaveBeenCalledTimes(2);
  });
});
