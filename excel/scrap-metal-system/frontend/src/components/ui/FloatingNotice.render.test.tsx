// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FloatingNotice from './FloatingNotice';

afterEach(() => { cleanup(); document.getElementById('floating-notice-stack')?.remove(); });

describe('FloatingNotice: 流れの外に積む（最高指示 111）', () => {
  it('body 直下の共通の器へ出し、2 枚出ても同じ器に縦に並ぶ（重ならない）', () => {
    const { container } = render(<div><FloatingNotice><p>読み込めませんでした</p></FloatingNotice><FloatingNotice><p>もう一枚</p></FloatingNotice></div>);
    const host = document.getElementById('floating-notice-stack') as HTMLElement;
    expect(host.parentElement).toBe(document.body);
    expect(host.className.split(/\s+/)).toEqual(expect.arrayContaining(['fixed', 'flex-col']));
    expect(host.querySelectorAll('[data-floating-notice]')).toHaveLength(2);
    expect(container.querySelector('[data-floating-notice]')).toBeNull();
  });

  it('× で閉じられる', () => {
    render(<FloatingNotice><p>停止中</p></FloatingNotice>);
    expect(screen.getByText('停止中')).toBeTruthy();
    fireEvent.click(screen.getByTestId('floating-notice-close'));
    expect(screen.queryByText('停止中')).toBeNull();
  });

  it('条件が偽なら何も出さない（空の札・× を残さない）。閉じた後に条件が消えてまた立てば再び出る', () => {
    const Host = ({ on }: { on: boolean }) => <FloatingNotice>{on && <p>再試行してください</p>}</FloatingNotice>;
    const { rerender } = render(<Host on={false} />);
    expect(document.querySelectorAll('[data-floating-notice]')).toHaveLength(0);
    rerender(<Host on />);
    fireEvent.click(screen.getByTestId('floating-notice-close'));
    expect(screen.queryByText('再試行してください')).toBeNull();
    rerender(<Host on={false} />);
    rerender(<Host on />);
    expect(screen.getByText('再試行してください')).toBeTruthy();
  });
});
