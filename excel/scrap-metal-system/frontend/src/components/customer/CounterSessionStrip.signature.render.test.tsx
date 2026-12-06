// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
const api = vi.hoisted(() => ({ session: vi.fn(), signature: vi.fn(), confirmation: vi.fn(), closeIpad: vi.fn() }));
vi.mock('../../api/counter', () => ({
  getCounterSession: api.session, getCounterSignature: api.signature,
  cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(), resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
  getCounterDetailConfirmation: api.confirmation, closeCounterIpad: api.closeIpad, getCounterDetailConfirmationSignature: vi.fn(),
}));
vi.mock('../../api/idDocuments', () => ({ scannerAgentApi: { status: vi.fn(async () => ({ data: { online: false } })) } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));
import CounterSessionStrip from './CounterSessionStrip';
const signed = (id = 's1', time = '2026-10-02T10:00:00') => ({ id, mode: 'PURCHASE', status: 'IN_PROGRESS', step: 'DETAILS', signedAt: time });
const image = (id = 's1', pngBase64 = 'CURRENT') => ({ meta: { id: 'g-'+id, sessionId: id, imageWidth: 10, imageHeight: 10, pointCount: 3, strokeCount: 1, hasPressure: false }, pngBase64 });
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.session.mockImplementation(async (id: string) => signed(id));
  api.signature.mockImplementation(async (id: string) => image(id));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.resetAllMocks(); });
it('compact PC strip shows the current signature directly and opens the original without collecting or dismissing', async () => {
  const collected = vi.fn(), dismissed = vi.fn();
  render(<CounterSessionStrip compact sessionId="s1" who="合成" onCollected={collected} onDismiss={dismissed} />);
  const thumb = await screen.findByTestId('counter-strip-signature-thumb');
  expect(thumb.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,CURRENT');
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(thumb);
  expect(screen.getByTestId('counter-strip-signature-large').getAttribute('src')).toBe('data:image/png;base64,CURRENT');
  expect(collected).not.toHaveBeenCalled(); expect(dismissed).not.toHaveBeenCalled();
});
it('a late signature for the previous reception cannot appear on the new unsigned customer', async () => {
  let previous!: (value: unknown) => void;
  api.signature.mockImplementationOnce(() => new Promise(resolve => { previous = resolve; }));
  api.session.mockImplementation(async (id: string) => id === 's1' ? signed(id) : { ...signed(id), signedAt: null });
  const view = render(<CounterSessionStrip sessionId="s1" who="前の合成客" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await waitFor(() => expect(api.signature).toHaveBeenCalledWith('s1'));
  view.rerender(<CounterSessionStrip sessionId="s2" who="次の合成客" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await waitFor(() => expect(api.session).toHaveBeenCalledWith('s2'));
  await act(async () => { previous(image('s1', 'OLD-CUSTOMER')); });
  expect(screen.queryByTestId('counter-strip-signature-thumb')).toBeNull();
  expect(screen.queryByTestId('counter-strip-signature-large')).toBeNull();
});
it('switching signed receptions and reopening the strip loads only that reception image', async () => {
  api.signature.mockImplementation(async (id: string) => image(id, id));
  const props = { compact: true, onCollected: vi.fn(), onDismiss: vi.fn() };
  const view = render(<CounterSessionStrip {...props} sessionId="s1" who="一人目" />);
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,s1'));
  view.rerender(<CounterSessionStrip {...props} sessionId="s2" who="二人目" />);
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,s2'));
  view.unmount();
  render(<CounterSessionStrip {...props} sessionId="s2" who="二人目" />);
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,s2'));
});
it('a temporary image read failure retries on the next normal reception poll', async () => {
  api.signature.mockRejectedValueOnce(new Error('temporary 503')).mockResolvedValue(image());
  render(<CounterSessionStrip sessionId="s1" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb')).toBeTruthy(), { timeout: 3000 });
  expect(api.signature).toHaveBeenCalledTimes(2);
});
it('a new reception revision refreshes a rewritten signature without copying another customer image', async () => {
  let step = 'DETAILS';
  api.session.mockImplementation(async () => ({ ...signed(), step }));
  api.signature.mockResolvedValueOnce(image('s1', 'FIRST')).mockResolvedValue(image('s1', 'REWRITTEN'));
  render(<CounterSessionStrip sessionId="s1" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,FIRST'));
  step = 'SIGNATURE';
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,REWRITTEN'), { timeout: 3000 });
  expect(api.signature).toHaveBeenCalledTimes(2);
});
it('a rewrite missed between step polls is refreshed while the current signature remains writable', async () => {
  let clock = 10000;
  const now = vi.spyOn(Date, 'now').mockImplementation(() => clock);
  api.signature.mockResolvedValueOnce(image('s1', 'FIRST')).mockResolvedValue(image('s1', 'REWRITTEN'));
  render(<CounterSessionStrip sessionId="s1" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,FIRST'));
  clock += 5001;
  await waitFor(() => expect(screen.getByTestId('counter-strip-signature-thumb').querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,REWRITTEN'), { timeout: 3000 });
  now.mockRestore();
});
it('SALE and unsigned visits never show or fetch a personal signature', async () => {
  api.session.mockResolvedValue({ ...signed(), mode: 'SALE' });
  const view = render(<CounterSessionStrip sessionId="s1" who="合成販売" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await screen.findByTestId('counter-strip-title');
  expect(api.signature).not.toHaveBeenCalled();
  api.session.mockResolvedValue({ ...signed('s2'), signedAt: null });
  view.rerender(<CounterSessionStrip sessionId="s2" who="未署名" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await waitFor(() => expect(api.session).toHaveBeenCalledWith('s2'));
  expect(screen.queryByTestId('counter-strip-signature-thumb')).toBeNull();
});

it('🔴 受付条は「お客様確認」の帯を載せる（明細を送った受付だけ・管理専用の帯には載せない）', async () => {
  api.session.mockImplementation(async (id: string) => ({ id, mode: 'SALE', status: 'IN_PROGRESS', step: 'DETAILS',
    details: { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 } }));
  api.confirmation.mockResolvedValue({ kind: 'SALE', confirmedAt: '2026-10-06T10:12:00', hasSignature: true, ipadShowing: true, stale: false });
  render(<CounterSessionStrip sessionId="s1" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  expect((await screen.findByTestId('counter-confirm-done')).textContent).toBe('お客様確認：済 10:12');
  expect(screen.getByTestId('counter-confirm-close')).toBeTruthy();
  cleanup();
  render(<CounterSessionStrip managementOnly sessionId="s1" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()} />);
  await screen.findByTestId('counter-strip');
  expect(screen.queryByTestId('counter-confirm-bar')).toBeNull();
});

