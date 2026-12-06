// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import HonninEntryLink from './HonninEntryLink';
import { useAuthStore } from '../../stores/useAuthStore';

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

function mount(target: Parameters<typeof HonninEntryLink>[0]['target'], guard?: (go: () => void) => void) {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <Routes><Route path="*" element={<><HonninEntryLink target={target} guard={guard} /><Where /></>} /></Routes>
    </MemoryRouter>,
  );
}

afterEach(() => { cleanup(); useAuthStore.setState({ role: null }); });

describe('「この人の本人確認書」入口（大王 2026-11-21）', () => {
  it('🔴 操作員には出ない（行き先は管理者だけの頁）', () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    mount({ slipNo: 100123 });
    expect(screen.queryByTestId('honnin-entry-link')).toBeNull();
  });

  it('管理者: 伝票番号で法定台帳の「探して選ぶ」へ飛ぶ', () => {
    useAuthStore.setState({ role: 'ADMIN' });
    mount({ slipNo: 100123 });
    fireEvent.click(screen.getByTestId('honnin-entry-link'));
    expect(screen.getByTestId('where').textContent).toBe('/legal-ledger?honninSlip=100123');
  });

  it('🔴 宿主の門（未保存の確認）を通す。門が止めたら動かない', () => {
    useAuthStore.setState({ role: 'ADMIN' });
    const guard = vi.fn();
    mount({ customerId: 42 }, guard);
    fireEvent.click(screen.getByTestId('honnin-entry-link'));
    expect(guard).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('where').textContent).toBe('/history');
    act(() => { (guard.mock.calls[0][0] as () => void)(); });
    expect(screen.getByTestId('where').textContent).toBe('/legal-ledger?honninCustomer=42');
  });
});
