// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';

/** 草稿 E（Q-17）: 客が確認した後は明細を出したまま、待てと言い、もう押させない */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
afterEach(cleanup);

const ITEMS = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];

function face(awaitingPc: boolean) {
  const onConfirm = vi.fn();
  render(
    <DetailsFace items={ITEMS as never} total="¥18,600" onConfirm={onConfirm} onBack={() => {}} awaitingPc={awaitingPc} />
  );
  return onConfirm;
}

describe('明細確認の後（PC 待ち）', () => {
  it('🔴 見出しは「ありがとうございました」・副文は「この画面のまま待つ」・明細は出したまま', () => {
    face(true);
    expect(screen.getByText('counterTablet.details.thanks')).toBeTruthy();
    expect(screen.getByText('counterTablet.details.awaitingSlip')).toBeTruthy();
    expect(screen.getByTestId('counter-details-table')).toBeTruthy();
  });

  it('🔴 操作帯は「確認済み」の非操作表示・確認釦と戻るは出さない', () => {
    face(true);
    expect(screen.getByTestId('counter-details-confirmed').textContent).toContain('counterTablet.details.confirmed');
    expect(screen.queryByTestId('counter-details-ok')).toBeNull();
    expect(screen.queryByTestId('counter-details-back')).toBeNull();
  });

  it('🔴 印刷が出た後は同じ行が秒読みに替わる（行は増えない・裁定 253〔仮番〕・111）', () => {
    render(<DetailsFace items={ITEMS as never} total="¥18,600" onConfirm={() => {}} onBack={() => {}} awaitingPc autoCloseSeconds={24} />);
    const line = screen.getByTestId('counter-details-closing-line');
    expect(line.textContent).toBe('counterTablet.details.closesIn');
    expect(line.className).toContain('tabular-nums');
    expect(screen.queryByText('counterTablet.details.awaitingSlip')).toBeNull();
    expect(screen.getByRole('status').querySelectorAll('p')).toHaveLength(2);
    // 飲み物・特典の帯が無いときは浮いた札を出さない（二重に言わない）
    expect(screen.queryByTestId('counter-details-closes-in-pill')).toBeNull();
  });
  it('確認前は秒が届いていても何も言わない', () => {
    render(<DetailsFace items={ITEMS as never} total="¥18,600" onConfirm={() => {}} onBack={() => {}} autoCloseSeconds={24} />);
    expect(screen.queryByTestId('counter-details-closing-line')).toBeNull();
    expect(screen.queryByTestId('counter-details-closes-in-pill')).toBeNull();
  });

  it('陽性対照: 確認前は従来どおり押せて戻れる', () => {
    face(false);
    expect((screen.getByTestId('counter-details-ok') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('counter-details-back')).toBeTruthy();
    expect(screen.queryByText('counterTablet.details.thanks')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('確認後は元の操作帯で礼と待機を伝え、再確認を要求しない', () => {
    const onConfirm = face(true);
    const card = screen.getByRole('status');
    expect(card.textContent).toContain('counterTablet.details.thanks');
    expect(card.textContent).toContain('counterTablet.details.awaitingSlip');
    expect(screen.getByTestId('counter-actions').contains(card)).toBe(true);
    card.click();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('PC待ちを解除するとカードが消え、前の確認表示を残さない', () => {
    const props = { items: ITEMS as never, total: '¥18,600', onConfirm: vi.fn(), onBack: vi.fn() };
    const view = render(<DetailsFace {...props} awaitingPc />);
    expect(screen.getByRole('status')).toBeTruthy();
    view.rerender(<DetailsFace {...props} awaitingPc={false} />);
    expect(screen.queryByRole('status')).toBeNull();
    expect((screen.getByTestId('counter-details-ok') as HTMLButtonElement).disabled).toBe(false);
  });

  it('🔴 買取の現金は「お支払いと伝票は係員が…」・同じ 1 行の席（大王 11-10 Q3）', () => {
    render(<DetailsFace items={ITEMS as never} total="¥18,600" onConfirm={() => {}} onBack={() => {}} awaitingPc paymentMethod="CASH" />);
    expect(screen.getByTestId('counter-details-closing-line').textContent).toBe('counterTablet.details.awaitingCash');
    expect(screen.getByRole('status').querySelectorAll('p')).toHaveLength(2);
  });

  it('🔴 支払の句は頁が決めた closingPay を先に読む（伝票の paymentMethod が現金でなくても、頁が現金と決めたら現金の句・A 審 #1560）', () => {
    const props = { items: ITEMS as never, total: '¥18,600', onConfirm: () => {}, onBack: () => {}, awaitingPc: true };
    const view = render(<DetailsFace {...props} paymentMethod="MONTHLY" closingPay="CASH" />);
    expect(screen.getByTestId('counter-details-closing-line').textContent).toBe('counterTablet.details.awaitingCash');
    view.rerender(<DetailsFace {...props} paymentMethod="CASH" closingPay="SLIP" />);
    expect(screen.getByTestId('counter-details-closing-line').textContent).toBe('counterTablet.details.awaitingSlip');
  });
});
