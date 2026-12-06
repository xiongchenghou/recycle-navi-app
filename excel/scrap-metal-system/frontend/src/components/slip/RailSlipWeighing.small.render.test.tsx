// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { railWeighing } from '../../utils/railCheckout';
import RailSlipWeighing from './RailSlipWeighing';

// ② 小秤の単で退いた右栏の計量表（大王 2026-12-05 D 稿 7BtAJkyZ・数は虚構）
const w = railWeighing([{ productName: '銅線', grossWeight: '12.5', emptyWeight: '', netWeight: '12.5', unit: 'kg' }]);

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); });

describe('RailSlipWeighing ② 小秤の単', () => {
  it('rest で小秤の単: 札は「この伝票」・下の一行は「手入力 N 回・大秤は読んでいません」・呼び戻しは残す', () => {
    const { container } = render(<RailSlipWeighing weighing={w} mode="rest" small={{ typed: 1 }} onWake={vi.fn()} />);
    const root = screen.getByTestId('rail-slip-weighing');
    expect(root.dataset.small).toBe('');
    expect(container.querySelector('.rail-weigh__head span')?.textContent).toBe('この伝票');
    expect(container.querySelector('.rail-weigh__foot-src')?.textContent).toBe('手入力 1 回・大秤は読んでいません');
    expect(screen.getByTestId('rail-scale-wake')).toBeTruthy();
    // 行は 3 行のまま（裁定 111）
    expect(container.querySelectorAll('.rail-weigh__rows tr')).toHaveLength(3);
  });

  it('locked では小秤の単でも今までどおり（確定 · 読み取りなし）', () => {
    const { container } = render(<RailSlipWeighing weighing={w} mode="locked" small={{ typed: 1 }} />);
    expect(screen.getByTestId('rail-slip-weighing').dataset.small).toBeUndefined();
    expect(container.querySelector('.rail-weigh__head span')?.textContent).toBe('確定 · 読み取りなし');
  });

  it('小秤の単でなければ「計量終了」と来源の一行', () => {
    const { container } = render(<RailSlipWeighing weighing={w} mode="rest" onWake={vi.fn()} />);
    expect(screen.getByTestId('rail-slip-weighing').dataset.small).toBeUndefined();
    expect(container.querySelector('.rail-weigh__head span')?.textContent).toBe('計量終了');
    expect(container.querySelector('.rail-weigh__foot-src')?.textContent).not.toContain('大秤は読んでいません');
  });
});
