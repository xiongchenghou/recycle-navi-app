// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForcePrintButton } from './ForcePrintButton';
import { useLayoutStore } from '../stores/useLayoutStore';

/* 新しい配置の右栏・状態行の右端の「署名なしで強制印刷」（大王 2026-11-25）。他の 3 つの置き場の見た目は変えない */
afterEach(() => { cleanup(); useLayoutStore.setState({ locale: 'ja-JP' }); });

describe('ForcePrintButton の rail', () => {
  it('絵なし・字は短い名前・title は全文（英語は狭い席に入る短い字）', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<ForcePrintButton variant="rail" onConfirm={vi.fn()} />);
    const b = screen.getByTestId('force-print-rail');
    expect(b.textContent).toBe('Force print');
    expect(b.title).toBe('Force print without signature');
    expect(b.className).toBe('rail-co__force');
    expect(b.querySelector('svg')).toBeNull();
  });

  it('確認の枠は右揃えで上へ・右栏の内側の幅。押すまで刷らない・押すと 1 回だけ', () => {
    useLayoutStore.setState({ locale: 'ja-JP' });
    const onConfirm = vi.fn();
    render(<ForcePrintButton variant="rail" onConfirm={onConfirm} />);
    fireEvent.click(screen.getByTestId('force-print-rail'));
    const pop = screen.getByTestId('force-print-confirm');
    for (const c of ['right-0', 'bottom-full', 'w-[386px]']) expect(pop.classList.contains(c), c).toBe(true);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('force-print-go'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('車番か顧客名が空なら押せない・枠も開かない', () => {
    render(<ForcePrintButton variant="rail" needsInput onConfirm={vi.fn()} />);
    fireEvent.click(screen.getByTestId('force-print-rail'));
    expect((screen.getByTestId('force-print-rail') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('force-print-confirm')).toBeNull();
  });

  it('他の置き場（底部条）は元のまま: 絵つき・全文・幅 520px', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    render(<ForcePrintButton variant="bar" onConfirm={vi.fn()} />);
    const b = screen.getByTestId('force-print-bar');
    expect(b.textContent).toBe('Force print without signature');
    expect(b.querySelector('svg')).not.toBeNull();
    fireEvent.click(b);
    expect(screen.getByTestId('force-print-confirm').classList.contains('w-[520px]')).toBe(true);
  });
});
