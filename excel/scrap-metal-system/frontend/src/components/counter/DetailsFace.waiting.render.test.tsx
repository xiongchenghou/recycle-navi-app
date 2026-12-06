// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';

/* ⚠️ 既定の言語は zh-CN（この試験環境）。客の画面は日本語なので明示する ——
   これを忘れると「品名」だけ通って「正味重量」で落ちる（両方 zh でも同じ字の欄が在る） */
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

/**
 * 裁定 71-10「明細待ちの画面は表の骨格で」（大王: 回る輪は素人くさい）。
 *
 * <h2>🔴 なぜこの画面が大事になったか</h2>
 *
 * <p>段を「署名 → 明細」へ並べ替えた（§7.2d-2・2026-09-20）ので、客は<b>ほぼ必ず</b>
 * 明細が届く前にこの頁へ着く。以前は 1 行の文字だけで、柱の大半が真っ白だった。</p>
 *
 * <p>⚠️ 断言は<b>「数字が届いても版面が動かない」</b>に寄せてある ——
 * 表頭・合計帯・釦が待ちの間から同じ席に居ることを見る。</p>
 */
const noop = () => {};
const ITEMS = [
  { productName: '銅パイプ', netWeight: '128.5 kg', unitPrice: '¥1,180', amount: '¥151,630' },
  { productName: 'タイヤ小', netWeight: '3 本', unitPrice: '¥1,300', amount: '¥3,900' },
];

describe('明細を待っている間', () => {
  it('🔴 実の表頭を出す（空の表でも輪でもない）', () => {
    render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    const waiting = screen.getByTestId('counter-details-waiting');
    // 表が届いたときと同じ 5 列（字が替わるだけで箱は動かない・裁定 111）
    expect(within(waiting).getAllByRole('columnheader').map((h) => h.textContent))
      .toEqual(['No.', '品名・重量の内訳', '正味', '単価 税込', '金額 税込']);
  });

  it('🔴 灰の帯が 7 行 × 5 列（No. を含む）出る', () => {
    const { container } = render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    expect(container.querySelectorAll('.counter-skeleton')).toHaveLength(7 * 5 + 1);  // +1 は合計の帯
    expect(within(screen.getByTestId('counter-details-waiting')).getAllByRole('row')).toHaveLength(8); // 表頭 + 7
  });

  it('🔴 行ごとに遅らせる —— 光が上から下へ流れる（「上から打っている」に見せる）', () => {
    const { container } = render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    const delays = [...container.querySelectorAll('tbody .counter-skeleton')]
      .map((el) => (el as HTMLElement).style.animationDelay);
    expect(delays.slice(0, 5)).toEqual(Array(5).fill('0ms'));
    expect(delays.slice(5, 10)).toEqual(Array(5).fill('150ms'));
    expect(delays.slice(10, 15)).toEqual(Array(5).fill('300ms'));
  });

  it('🔴 合計の帯も待ちの間から出す（数字が届いた瞬間に釦が下へ押し出されない）', () => {
    render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    const strip = screen.getByTestId('counter-details-total-waiting');
    expect(within(strip).getByText('お支払い額（税込）')).toBeTruthy();
  });

  it('🔴 <b>待てと言う</b>（骨格だけ出して黙らない）', () => {
    render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    expect(screen.getByText('係員が入力しています')).toBeTruthy();
    // 「全 0 件」は出さない ——「0 円で終わった」と読まれる
    expect(screen.queryByText(/全\s*0\s*件/)).toBeNull();
  });

  it('届いたら同じ席が件数に変わる（版面は動かない）', () => {
    render(<DetailsFace items={ITEMS} total="¥1" onConfirm={noop} onBack={noop} />);
    // 11-01 方案 D: 件数の席が青字の「ここが今日の明細です」に（席は同じ）
    expect(screen.getByTestId('counter-details-look-here').textContent).toBe('▼ ここが今日の明細です・全 2 品目');
    expect(screen.queryByText('係員が入力しています')).toBeNull();
  });

  it('進む釦は押せない（明細が無いのに「確認しました」は成立しない）', () => {
    render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    expect((screen.getByTestId('counter-details-ok') as HTMLButtonElement).disabled).toBe(true);
  });

  it('明細が届いたら帯は消え、数字と単位が出る', () => {
    const { container } = render(
      <DetailsFace items={ITEMS} total="¥155,530" onConfirm={noop} onBack={noop} />);
    expect(container.querySelectorAll('.counter-skeleton')).toHaveLength(0);
    expect(screen.queryByTestId('counter-details-waiting')).toBeNull();
    expect(screen.getAllByTestId('counter-details-net').map((c) => c.textContent)).toContain('3本');
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥155,530');
    expect((screen.getByTestId('counter-details-ok') as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('釦は左右（大王裁定 2026-09-20）', () => {
  it('戻るが左・進むが右（DOM の順がそのまま指の順）', () => {
    render(<DetailsFace items={ITEMS} total="¥1" onConfirm={noop} onBack={noop} />);
    const actions = screen.getByTestId('counter-actions');
    const buttons = within(actions).getAllByRole('button');
    expect(buttons).toHaveLength(2);
    expect(buttons[0].getAttribute('data-testid')).toBe('counter-details-back');
    expect(buttons[1].getAttribute('data-testid')).toBe('counter-details-ok');
  });

  it('一屏版面の操作帯は64pxを確保し、明細に高さを残す', () => {
    render(<DetailsFace items={ITEMS} total="¥1" onConfirm={noop} onBack={noop} />);
    expect(screen.getByTestId('counter-actions').style.minHeight)
      .toBe('var(--counter-primary-h, 72px)');
  });

  it('戻れない頁では進む釦だけを通し幅で出す', () => {
    render(<DetailsFace items={ITEMS} total="¥1" onConfirm={noop} onBack={null} />);
    const actions = screen.getByTestId('counter-actions');
    expect(within(actions).getAllByRole('button')).toHaveLength(1);
  });
});

describe('確定の後に明細を見ている客（全屏の機台・2026-11-07）', () => {
  it('backToMachine を渡したときだけ、確定の後でも戻る釦が出る', () => {
    const back = vi.fn();
    const { rerender } = render(<DetailsFace items={ITEMS} total="¥155,530" onConfirm={noop} onBack={noop} awaitingPc />);
    expect(screen.queryByTestId('counter-slot-back-to-machine')).toBeNull();
    expect(screen.queryByTestId('counter-details-back')).toBeNull();
    rerender(<DetailsFace items={ITEMS} total="¥155,530" onConfirm={noop} onBack={noop} awaitingPc backToMachine={back} />);
    fireEvent.click(screen.getByTestId('counter-slot-back-to-machine'));
    expect(back).toHaveBeenCalledTimes(1);
  });
});

describe('明細の撤回中（大王 2026-11-25「D 确认前随时撤回」・D 稿 ①）', () => {
  it('見出しの横と確定釦の上の理由が「係員が明細を直しています」（橙）に替わる。行は足さない', () => {
    const { container, rerender } = render(<DetailsFace items={[]} onConfirm={noop} onBack={noop} />);
    const before = container.querySelectorAll('*').length;
    expect(screen.getByTestId('counter-details-waiting-text').textContent).toBe('係員が入力しています');
    rerender(<DetailsFace items={[]} onConfirm={noop} onBack={noop} withdrawn />);
    const text = screen.getByTestId('counter-details-waiting-text');
    expect(text.textContent).toBe('係員が明細を直しています');
    expect(text.getAttribute('data-tone')).toBe('staff');
    expect(container.textContent).not.toContain('係員が入力しています');
    expect(container.querySelectorAll('*').length).toBe(before);
  });
});
