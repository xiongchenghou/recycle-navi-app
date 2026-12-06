// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CounterSession } from '../../api/counter';
import { useLayoutStore } from '../../stores/useLayoutStore';
const read = vi.hoisted(() => vi.fn());
vi.mock('../../api/counter', async orig => ({ ...await orig<typeof import('../../api/counter')>(), getCounterSession: read }));
import CounterSessionStrip from './CounterSessionStrip';
import PushDetailsButton from './PushDetailsButton';

const waiting = { id: 'session-1', status: 'IN_PROGRESS', step: 'DETAILS', details: { rev: 'r1', total: 90000 } } as CounterSession;
const confirmed = { ...waiting, status: 'COMPLETED', step: 'DONE', collectedAt: '2026-09-28T01:00:00',
  detailsConfirmedAt: '2026-09-28T01:00:01', details: { rev: 'r1', total: 90000, confirmedRev: 'r1', confirmedTotal: 90000 } } as CounterSession;
const noop = () => {};
function Connected({ sessionId = waiting.id }: { sessionId?: string }) {
  const [session, setSession] = useState<CounterSession | null>(null);
  return <><CounterSessionStrip sessionId={sessionId} who="架空のお客様" onCollected={noop} onDismiss={noop} onSessionRead={setSession} />
    <PushDetailsButton session={session?.id === sessionId ? session : null} gate={{ ready: true, reasonKey: null }} revision="r1" onPush={async () => {}} /></>;
}
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); vi.useFakeTimers(); read.mockReset(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('受付を読み続け、客の確認が届いたら表示する。遅れて届く古い未確認応答で戻さない', async () => {
  let oldResponse!: (s: CounterSession) => void;
  read.mockResolvedValueOnce(waiting).mockImplementationOnce(() => new Promise(r => { oldResponse = r; })).mockResolvedValue(confirmed);
  render(<Connected />);
  await act(async () => {});
  expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
  await act(async () => { vi.advanceTimersByTime(1500); });
  await act(async () => { vi.advanceTimersByTime(1500); });
  expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('confirmed');
  await act(async () => { oldResponse(waiting); });
  expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('confirmed');
});

it('受付切替後に旧受付の応答が返っても、新しい受付の確認表示に流し込まない', async () => {
  let oldResponse!: (s: CounterSession) => void;
  read.mockImplementationOnce(() => new Promise(r => { oldResponse = r; })).mockResolvedValue({ ...waiting, id: 'session-2' });
  const { rerender } = render(<Connected />);
  rerender(<Connected sessionId="session-2" />);
  await act(async () => {});
  expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
  await act(async () => { oldResponse(confirmed); });
  expect(screen.getByTestId('push-details').getAttribute('data-emphasis')).toBe('sent');
});
