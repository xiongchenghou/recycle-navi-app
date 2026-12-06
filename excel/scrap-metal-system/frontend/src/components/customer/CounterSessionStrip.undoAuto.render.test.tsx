// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CounterSessionStrip from './CounterSessionStrip';

const SHA = 'c'.repeat(64);
const state = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock('../../api/idDocuments', () => ({ idDocumentIntakeApi: { image: vi.fn() }, scannerAgentApi: { status: vi.fn() } }));
vi.mock('../../api/counter', () => ({
  getCounterSession: vi.fn(async () => state.session),
  getCounterSignature: vi.fn(async () => null), cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(),
  resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
}));
vi.mock('../../api/customers', () => ({ customerApi: { getById: vi.fn(async () => ({ data: { id: 7, name: '合成客' } })) } }));

const auto = (extra: Record<string, unknown> = {}) => ({
  id: 'visit', status: 'IN_PROGRESS', step: 'PROFILE', intakeId: 55, mode: 'PURCHASE', customerId: 7,
  identityResolution: JSON.stringify({
    outcome: 'ONE', customerId: 7, candidates: [], hints: [], reason: '車号と証明書の姓で一意に一致しました',
    documentResolution: { state: 'EXISTING', customerId: 7, intakeId: 55, intakeSha256: SHA, basis: 'PLATE_SURNAME', reason: 'r' },
  }),
  ...extra,
});
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('受付条の「別の人」釦（Q-20261008-01）', () => {
  it('自動認定の受付に釦が出て、押すと親へ 取消に必要な 3 つ を渡す', async () => {
    state.session = auto();
    const undo = vi.fn(async () => undefined);
    render(<CounterSessionStrip sessionId="visit" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} onUndoAutoRecognition={undo} />);
    expect(await screen.findByTestId('counter-strip-identity')).toHaveProperty('textContent', expect.stringContaining('車号＋姓で自動認定'));
    fireEvent.click(await screen.findByTestId('counter-strip-undo-auto'));
    await waitFor(() => expect(undo).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 'visit' }), { customerId: 7, intakeId: 55, intakeSha256: SHA }));
  });
  it('署名済みの受付には釦を出さない', async () => {
    state.session = auto({ signedAt: '2026-10-08T10:00:00' });
    render(<CounterSessionStrip sessionId="visit" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} onUndoAutoRecognition={vi.fn()} />);
    await screen.findByTestId('counter-strip-identity');
    expect(screen.queryByTestId('counter-strip-undo-auto')).toBeNull();
  });
  it('親が取消を渡さない呼び出し（管理だけの帯など）には釦を出さない', async () => {
    state.session = auto();
    render(<CounterSessionStrip sessionId="visit" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} />);
    await screen.findByTestId('counter-strip-identity');
    expect(screen.queryByTestId('counter-strip-undo-auto')).toBeNull();
  });
});
