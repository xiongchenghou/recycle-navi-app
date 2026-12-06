// @vitest-environment jsdom
//
// ConfirmDialog.render.test.tsx と同じ理由でこの1ファイルだけ jsdom。
// このダイアログは取引区分の誤選択を止める最後の関卡なので、
// ①倒计时による自動確認が無いこと ②取消ボタンの背景色が bg-white に汚染されていないこと
// ③初期焦点が「やめる」にあること ④IME 変換中の Escape で閉じないこと、を機械で固定する。

import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import SlipTypeConfirmDialog from './SlipTypeConfirmDialog';
import { buildSlipTypeConfirmCopy, type SlipTypeGuardT } from '../utils/slipTypeGuard';
import { translate, type TranslationKey } from '../i18n';

// copy は props で渡す設計なのでダイアログ自体は locale を読まない。
// このテストの断言は従来どおり日本語の copy を組んで見る。
const jaT: SlipTypeGuardT = (key: TranslationKey, params?: Record<string, string | number>) =>
  translate('ja-JP', key, params);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const saleCopy = buildSlipTypeConfirmCopy({ mode: 'switch', target: 'SALE', customerName: '西田工業' }, jaT);
const purchaseCopy = buildSlipTypeConfirmCopy({ mode: 'switch', target: 'PURCHASE', customerName: '柳沢商店' }, jaT);

describe('前提: copy の内容がそのまま出る', () => {
  it('title / lines / confirmLabel / cancelLabel が見える', () => {
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByText(saleCopy.title)).toBeTruthy();
    for (const line of saleCopy.lines) {
      expect(screen.getByText(line)).toBeTruthy();
    }
    expect(screen.getByText(saleCopy.confirmLabel)).toBeTruthy();
    expect(screen.getByText(saleCopy.cancelLabel)).toBeTruthy();
  });

  it('open=false では何も描かない', () => {
    const { container } = render(<SlipTypeConfirmDialog open={false} copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    expect(container.innerHTML).toBe('');
  });

  it('copy=null では何も描かない', () => {
    const { container } = render(<SlipTypeConfirmDialog open copy={null} onConfirm={() => {}} onCancel={() => {}} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('方向で確認ボタンの色が変わる', () => {
  it('販売(sale)は橙', () => {
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    const btn = screen.getByText(saleCopy.confirmLabel);
    expect(btn.className).toContain('bg-orange-600');
  });
  it('仕入(purchase)は青', () => {
    render(<SlipTypeConfirmDialog open copy={purchaseCopy} onConfirm={() => {}} onCancel={() => {}} />);
    const btn = screen.getByText(purchaseCopy.confirmLabel);
    expect(btn.className).toContain('bg-blue-600');
  });
});

describe('取消ボタンは bg-white に汚染されていない', () => {
  it('className に bg-white を含まない', () => {
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    const btn = screen.getByText(saleCopy.cancelLabel);
    expect(btn.className).not.toContain('bg-white');
  });
});

describe('初期焦点は「やめる」にある', () => {
  it('50ms 後に焦点が移る', async () => {
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    const btn = screen.getByText(saleCopy.cancelLabel);
    await waitFor(() => expect(document.activeElement).toBe(btn));
  });
});

describe('Escape とクリック操作', () => {
  it('勾選して確定した時だけ省略を保存する。取消では保存しない', () => {
    const onConfirm = vi.fn();
    const onDontAskAgain = vi.fn();
    const onCancel = vi.fn();
    const { rerender } = render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={onConfirm}
      onCancel={onCancel} dontAskAgainLabel="次から表示しない" onDontAskAgain={onDontAskAgain} />);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText(saleCopy.cancelLabel));
    expect(onDontAskAgain).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
    rerender(<SlipTypeConfirmDialog open={false} copy={saleCopy} onConfirm={onConfirm} onCancel={onCancel} />);
    rerender(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={onConfirm} onCancel={onCancel}
      dontAskAgainLabel="次から表示しない" onDontAskAgain={onDontAskAgain} />);
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByText(saleCopy.confirmLabel));
    expect(onDontAskAgain).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('保存時の確認には省略チェックを出さない', () => {
    const saveCopy = buildSlipTypeConfirmCopy({ mode: 'save', target: 'SALE', customerName: '西田工業' }, jaT);
    render(<SlipTypeConfirmDialog open copy={saveCopy} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
  it('Escape で onCancel が呼ばれる', () => {
    const onCancel = vi.fn();
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={onCancel} />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('IME 変換中(isComposing)の Escape では閉じない', () => {
    const onCancel = vi.fn();
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={onCancel} />);
    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('確定ボタンのクリックで onConfirm が呼ばれる', () => {
    const onConfirm = vi.fn();
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={onConfirm} onCancel={() => {}} />);
    fireEvent.click(screen.getByText(saleCopy.confirmLabel));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('オーバーレイのクリックで onCancel が呼ばれる', () => {
    const onCancel = vi.fn();
    const { container } = render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={onCancel} />);
    const overlay = container.querySelector('[role="presentation"]');
    expect(overlay).toBeTruthy();
    fireEvent.click(overlay!);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('倒计时による自動確認を持たない（回帰の固定）', () => {
  it('「秒」という文字列を含まない', () => {
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    expect(document.body.textContent).not.toMatch(/秒/);
  });

  it('setInterval を1つも登録しない', () => {
    const spy = vi.spyOn(window, 'setInterval');
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it('放置しても onConfirm は自然発火しない', () => {
    vi.useFakeTimers();
    const onConfirm = vi.fn();
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={onConfirm} onCancel={() => {}} />);
    vi.advanceTimersByTime(60_000);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('低いビューポートでもタイトル・ボタンへ到達できる（2026-08-24 実機で発覚した回帰の固定）', () => {
  // MobileBottomNav の固定フッターは `fixed bottom-0 inset-x-0 z-50`。このダイアログが
  // 同じ z-50 だと、DOM 順で後にマウントされるナビが勝って背が高い時にボタンの下半分を覆う
  // （短い ConfirmDialog 等は高さがナビまで届かないので同じ地雷を踏まずに済んでいた）。
  it('外枠の z-index が 50 より大きい（ナビと同点にしない）', () => {
    const { container } = render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    const overlay = container.firstElementChild as HTMLElement;
    const match = overlay.className.match(/\bz-\[(\d+)\]/) ?? overlay.className.match(/\bz-(\d+)\b/);
    expect(match, `z-index クラスが見つからない: ${overlay.className}`).toBeTruthy();
    expect(Number(match![1])).toBeGreaterThan(50);
  });

  it('ダイアログ本体が max-h と overflow-y-auto を持つ（内容が長くて画面より高くても自分の中でスクロールする）', () => {
    render(<SlipTypeConfirmDialog open copy={saleCopy} onConfirm={() => {}} onCancel={() => {}} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog.className).toMatch(/max-h-\[/);
    expect(dialog.className).toContain('overflow-y-auto');
    expect(dialog.className).not.toContain('overflow-hidden');
  });
});
