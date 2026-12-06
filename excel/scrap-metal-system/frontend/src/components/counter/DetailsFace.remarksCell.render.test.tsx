// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const noop = () => {};
const row = { productName: '上銅', grossWeight: '100.0kg', netWeight: '100.0kg', unitPrice: '¥580', amount: '¥58,000' };
const LONG = '運賃の説明\n' + '長い検証備考。'.repeat(50);
/** jsdom は寸法 0 なので「席 60px・本文はそれより高い」を作る */
const overflowing = () => {
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(60);
  vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400);
};

/** 裁定 232〔仮番〕③: 備考は合計区の左半へ。長い物は行で切って「全文を見る」 */
describe('DetailsFace: 備考の席', () => {
  it('🔴 備考は合計区の中に在る（表の下に 1 行挿し込んで箱を押さない・裁定 111）', () => {
    render(<DetailsFace items={[row]} total="¥58,000" remarks="短い備考" onConfirm={noop} onBack={noop} />);
    const receipt = screen.getByTestId('counter-details-receipt');
    expect(within(receipt).getByTestId('counter-details-remarks').textContent).toContain('短い備考');
  });

  it('🔴 待ち→到着の後でも全文は body 直下に開く（入場の動きの層に閉じ込められると確定釦が透けて押せる）', () => {
    overflowing();
    const { rerender } = render(<DetailsFace items={[]} revision="r1" onConfirm={noop} onBack={noop} />);
    rerender(<DetailsFace items={[row]} total="¥58,000" revision="r2" remarks={LONG} onConfirm={noop} onBack={noop} />);
    const receipt = screen.getByTestId('counter-details-receipt');
    expect(receipt.classList.contains('counter-face-in')).toBe(true);
    fireEvent.click(screen.getByTestId('counter-details-remarks-full'));
    const sheet = screen.getByTestId('counter-details-remarks-sheet');
    expect(sheet.parentElement).toBe(document.body);
    expect(receipt.contains(sheet)).toBe(false);
  });

  it('短い備考に「全文を見る」は出ない', () => {
    render(<DetailsFace items={[row]} total="¥58,000" remarks="短い備考" onConfirm={noop} onBack={noop} />);
    expect(screen.queryByTestId('counter-details-remarks-full')).toBeNull();
  });

  it('🔴 長い備考は行で切り、全文は DOM に残し、釦で読めて閉じられる', () => {
    overflowing();
    render(<DetailsFace items={[row]} total="¥58,000" remarks={LONG} onConfirm={noop} onBack={noop} />);
    const cell = screen.getByTestId('counter-details-remarks');
    expect(cell.textContent).toContain(LONG);
    fireEvent.click(screen.getByTestId('counter-details-remarks-full'));
    const sheet = screen.getByTestId('counter-details-remarks-sheet');
    expect(sheet.textContent).toContain(LONG);
    fireEvent.click(screen.getByTestId('counter-details-remarks-close'));
    expect(screen.queryByTestId('counter-details-remarks-sheet')).toBeNull();
  });

  it('外を押しても閉じる・中を押しても閉じない', () => {
    overflowing();
    render(<DetailsFace items={[row]} total="¥58,000" remarks={LONG} onConfirm={noop} onBack={noop} />);
    fireEvent.click(screen.getByTestId('counter-details-remarks-full'));
    const sheet = screen.getByTestId('counter-details-remarks-sheet');
    fireEvent.click(within(sheet).getByRole('heading'));
    expect(screen.getByTestId('counter-details-remarks-sheet')).toBeTruthy();
    fireEvent.click(sheet);
    expect(screen.queryByTestId('counter-details-remarks-sheet')).toBeNull();
  });

  it('🔴 赤字の調整（運賃など）も同じ席に出て消えない', () => {
    render(<DetailsFace items={[row]} total="¥58,000" summary={{ slipType: 'PURCHASE', adjustment: '運賃 ¥-500 を差し引きました' }} onConfirm={noop} onBack={noop} />);
    expect(screen.getByTestId('counter-details-adjustment').textContent).toContain('運賃 ¥-500');
  });

  it('備考も調整も無い便に席を出さない', () => {
    render(<DetailsFace items={[row]} total="¥58,000" onConfirm={noop} onBack={noop} />);
    expect(screen.queryByTestId('counter-details-remarks')).toBeNull();
  });
});
