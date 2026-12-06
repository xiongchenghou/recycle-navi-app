// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { __clearCounterIdThumbCacheForTest, useCounterIdThumb } from '../../hooks/useCounterIdThumb';
import CounterSessionStrip from './CounterSessionStrip';

const image = vi.hoisted(() => vi.fn());
let sha = 'a'.repeat(64);
vi.mock('../../api/idDocuments', () => ({ idDocumentIntakeApi: { image }, scannerAgentApi: { status: vi.fn() } }));
vi.mock('../../api/counter', () => ({
  getCounterSession: vi.fn(async () => ({ id: 'visit', status: 'IN_PROGRESS', step: 'PROFILE', intakeId: 55, mode: 'PURCHASE',
    identityResolution: JSON.stringify({ outcome: 'AMBIGUOUS', pickedCustomerId: 11, candidates: [11], operatorChoiceCandidateIds: [11],
      documentResolution: { state: 'NEEDS_CHOICE', intakeId: 55, intakeSha256: sha, reason: '合成核対' } }) })),
  getCounterSignature: vi.fn(async () => null), cancelCounterSession: vi.fn(), collectCounterSession: vi.fn(),
  resumeCounterSession: vi.fn(), suspendCounterSession: vi.fn(),
}));
vi.mock('../../api/customers', () => ({ customerApi: { getById: vi.fn(async () => ({ data: { id: 11, name: '合成客', address: '合成住所' } })) } }));

function pendingImage() {
  let resolve!: (value: { data: { mime: string; imageBase64: string } }) => void;
  const promise = new Promise<{ data: { mime: string; imageBase64: string } }>(r => { resolve = r; });
  return { promise, resolve: (content: string) => resolve({ data: { mime: 'image/png', imageBase64: content } }) };
}
beforeEach(() => { sha = 'a'.repeat(64); image.mockReset(); __clearCounterIdThumbCacheForTest(); useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); __clearCounterIdThumbCacheForTest(); });

it('同intakeの新SHAでは古い画像・遅い画像を確認根拠にせず、現在の画像を再取得する', async () => {
  image.mockResolvedValueOnce({ data: { mime: 'image/png', imageBase64: 'OLD' } });
  const warm = renderHook(() => useCounterIdThumb(55));
  await waitFor(() => expect(warm.result.current).toContain('OLD')); warm.unmount();
  const first = pendingImage(), second = pendingImage();
  image.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  let poll!: () => void;
  const interval = globalThis.setInterval;
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((handler: TimerHandler, delay?: number) => {
    if (delay === 1500 && typeof handler === 'function') { poll = handler as () => void; return interval(() => {}, delay); }
    return interval(handler, delay);
  }) as typeof setInterval);
  const confirm = vi.fn();
  render(<CounterSessionStrip sessionId="visit" who="合成" onCollected={vi.fn()} onDismiss={vi.fn()}
    onConfirmDocumentCandidate={confirm} selectedCustomerId={11} />);
  fireEvent.click(await screen.findByTestId('counter-strip-document-candidate'));
  const staleButton = await screen.findByTestId('counter-document-choice-confirm');
  await waitFor(() => expect(image).toHaveBeenCalledTimes(2));
  expect((staleButton as HTMLButtonElement).disabled).toBe(true);
  expect(document.querySelector('img[src$="OLD"]')).toBeNull();
  sha = 'b'.repeat(64); await act(async () => { poll(); });
  await waitFor(() => expect(screen.queryByTestId('counter-document-choice-confirm')).toBeNull());
  fireEvent.click(staleButton); expect(confirm).not.toHaveBeenCalled();
  fireEvent.click(await screen.findByTestId('counter-strip-document-candidate'));
  await waitFor(() => expect(image).toHaveBeenCalledTimes(3));
  await act(async () => { first.resolve('LATE'); });
  expect((screen.getByTestId('counter-document-choice-confirm') as HTMLButtonElement).disabled).toBe(true);
  expect(document.querySelector('img[src$="LATE"]')).toBeNull();
  await act(async () => { second.resolve('CURRENT'); });
  await waitFor(() => expect((screen.getByTestId('counter-document-choice-confirm') as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByTestId('counter-document-choice-confirm'));
  await waitFor(() => expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ id: 11 }), expect.objectContaining({
    identityResolution: expect.stringContaining('b'.repeat(64)), intakeId: 55,
  })));
});
