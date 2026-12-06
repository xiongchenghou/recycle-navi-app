// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import MonthButton from './MonthButton';
import { LanguageProvider } from '../../i18n/LanguageProvider';

function Host({ initial = '2026-10', max, onChange }: { initial?: string; max?: string; onChange?: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <LanguageProvider>
      <MonthButton value={v} max={max} ariaLabel="月を選ぶ" testId="mb" onChange={next => { setV(next); onChange?.(next); }}>{v}</MonthButton>
    </LanguageProvider>
  );
}

afterEach(cleanup);

describe('MonthButton', () => {
  it('原生の month 入力を持たず、押すと月盤が開いて選ぶと値が変わり閉じる', () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    expect(document.querySelector('input')).toBeNull();
    expect(screen.queryByTestId('date-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('mb'));
    const panel = screen.getByTestId('date-panel');
    fireEvent.click(panel.querySelector('button[data-month="3"]')!);
    expect(onChange).toHaveBeenCalledWith('2026-03');
    expect(screen.queryByTestId('date-panel')).toBeNull();
    expect(screen.getByTestId('mb').textContent).toBe('2026-03');
  });

  it('同じ月を選び直しても onChange を呼ばない（日結の未保存確認を無駄に出さない）', () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} />);
    fireEvent.click(screen.getByTestId('mb'));
    fireEvent.click(screen.getByTestId('date-panel').querySelector('button[data-month="10"]')!);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('max より先の月は押せない', () => {
    render(<Host max="2026-10" />);
    fireEvent.click(screen.getByTestId('mb'));
    const panel = screen.getByTestId('date-panel');
    expect((panel.querySelector('button[data-month="11"]') as HTMLButtonElement).disabled).toBe(true);
    expect((panel.querySelector('button[data-month="10"]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('提示も釦も無いので、月盤の下に空の足を残さない', () => {
    render(<Host />);
    fireEvent.click(screen.getByTestId('mb'));
    expect(screen.getByTestId('date-panel')).toBeTruthy();
    expect(screen.queryByTestId('date-panel-hint')).toBeNull();
  });

  it('Escape は親へ漏らさず閉じて釦へ光標を戻す', async () => {
    const parent = vi.fn();
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    render(<div onKeyDown={parent}><Host /></div>);
    fireEvent.click(screen.getByTestId('mb'));
    const panel = screen.getByTestId('date-panel');
    await waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByTestId('date-panel')).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId('mb'));
    expect(parent).not.toHaveBeenCalled();
  });

  it('矢印で月を移れる', async () => {
    render(<Host />);
    fireEvent.click(screen.getByTestId('mb'));
    const panel = screen.getByTestId('date-panel');
    await waitFor(() => expect((document.activeElement as HTMLElement).dataset.month).toBe('10'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect((document.activeElement as HTMLElement).dataset.month).toBe('11');
    expect(panel).toBeTruthy();
  });

  it('disabled なら開かない', () => {
    render(<LanguageProvider><MonthButton value="2026-10" disabled ariaLabel="x" testId="mb" onChange={() => undefined}>x</MonthButton></LanguageProvider>);
    fireEvent.click(screen.getByTestId('mb'));
    expect(screen.queryByTestId('date-panel')).toBeNull();
  });

  it('🔴 鍵盤だけで別の年へ行ける（PageUp／PageDown・枡に焦点が残る・押せない年へは行かない）', () => {
    const onChange = vi.fn();
    render(<Host initial="2026-10" max="2026-12" onChange={onChange} />);
    fireEvent.click(screen.getByTestId('mb'));
    const panel = screen.getByTestId('date-panel');
    const focused = () => document.activeElement as HTMLElement;
    expect(focused().dataset.month).toBe('10');
    fireEvent.keyDown(focused(), { key: 'PageUp' });
    expect(panel.textContent).toContain('2025');
    expect(focused().dataset.month).toBe('10');
    fireEvent.keyDown(focused(), { key: 'Enter' });
    fireEvent.click(focused());
    expect(onChange).toHaveBeenCalledWith('2025-10');
    fireEvent.click(screen.getByTestId('mb'));
    expect(focused().dataset.month).toBe('10');
    fireEvent.keyDown(focused(), { key: 'PageDown' });
    fireEvent.keyDown(focused(), { key: 'PageDown' });
    expect(screen.getByTestId('date-panel').textContent).toContain('2026');
    expect(screen.getByTestId('date-panel').textContent).not.toContain('2027');
    expect(focused().dataset.month).toBe('10');
  });

  it('🔴 めくった先で今の枡が押せないなら、押せる枡へ焦点を移す（押せない枡に残ると鍵盤が止まる）', () => {
    render(<Host initial="2026-10" max="2027-03" onChange={() => {}} />);
    fireEvent.click(screen.getByTestId('mb'));
    const focused = () => document.activeElement as HTMLButtonElement;
    expect(focused().dataset.month).toBe('10');
    fireEvent.keyDown(focused(), { key: 'PageDown' });
    expect(screen.getByTestId('date-panel').textContent).toContain('2027');
    expect(focused().disabled).toBe(false);
    expect(focused().dataset.month).toBe('1');
  });

  it('🔴 年盤でも PageUp／PageDown の後は 12 年ずれた同じ位置の枡に焦点が残る', () => {
    render(<Host initial="2026-10" onChange={() => {}} />);
    fireEvent.click(screen.getByTestId('mb'));
    fireEvent.click(within(screen.getByTestId('date-panel')).getByRole('button', { name: /2026/ }));
    const focused = () => document.activeElement as HTMLElement;
    // 頁の先頭から外しておく（先頭のままだと、位置を覚えなくても入れ直しの既定で同じ枡に当たる）
    fireEvent.keyDown(focused(), { key: 'ArrowRight' });
    const before = Number(focused().dataset.year);
    expect(before).toBeGreaterThan(0);
    expect(focused().previousElementSibling).not.toBeNull();
    fireEvent.keyDown(focused(), { key: 'PageUp' });
    expect(Number(focused().dataset.year)).toBe(before - 12);
    fireEvent.keyDown(focused(), { key: 'PageDown' });
    expect(Number(focused().dataset.year)).toBe(before);
  });
});
