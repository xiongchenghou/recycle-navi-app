// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ poll: vi.fn(), current: vi.fn(), get: vi.fn(), select: vi.fn(),
  confirm: vi.fn(), step: vi.fn(), save: vi.fn(), capture: vi.fn(), recognize: vi.fn() }));
vi.mock('../api/counterAgent', async original => ({ ...await original<object>(),
  getCounterCredential: () => 'synthetic-key', getCounterDeviceName: () => 'TEST ONLY', getCounterShiftMode: () => 'TEST',
  pollCounterSession: api.poll, fetchCurrentCounterSession: api.current, getCounterRegistration: api.get,
  selectCounterRegistration: api.select, confirmCounterRegistration: api.confirm,
  markCounterStep: api.step, saveCounterDeclared: api.save,
}));
vi.mock('../api/counterHandwriting', () => ({ recognizeHandwrittenName: api.recognize }));
vi.mock('../hooks/useCounterScanner', () => ({ useCounterScanner: () => ({ videoRef: { current: null },
  camera: 'READY', streamVerdict: null, capture: api.capture, open: vi.fn() }) }));
vi.mock('../utils/counterArrivalVoice', () => ({ unlockCounterVoice: vi.fn() }));
vi.mock('../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 880, height: 400 }] }));
vi.mock('../stores/useCompanySettingsStore', () => ({ useCompanySettingsStore: (select: (x: unknown) => unknown) =>
  select({ fetch: () => Promise.resolve(), settings: { companyName: 'TEST ONLY' } }) }));
import CounterTabletPage from './CounterTabletPage';

/** Q-14（2026-10-07 大王）: 新客（顧客なし）・車牌詳細を選んでから渡した受付の確認頁に、車牌詳細が出る */
const draw = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
const scan = { status: 'DONE', intakeId: 7, intakeSha256: 'a'.repeat(64), name: '資料の姓名', address: '架空住所' };
function receiptOf(display: object) {
  return { id: 'new-customer-receipt', plateNo: '0247', step: 'PROFILE', status: 'IN_PROGRESS', displayJson: JSON.stringify(display) };
}
const withDetails = { mode: 'PURCHASE', pcCustomerId: null, plateNo: '0247', plateRegion: '相模', plateClass: '480', plateKana: 'た' };
const onlyNo = { mode: 'PURCHASE', pcCustomerId: null, plateNo: '0247' };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(draw as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,synthetic');
  api.step.mockResolvedValue({}); api.save.mockResolvedValue({});
  api.get.mockResolvedValue({ companies: [], selection: null, displayJson: '{}' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function showProfile(display: object) {
  const receipt = receiptOf(display);
  api.poll.mockResolvedValue({ session: receipt });
  api.current.mockResolvedValueOnce({ session: receipt, idDocument: scan, version: 'v1' })
    .mockImplementation(() => new Promise(() => {}));
  render(<CounterTabletPage />);
  await waitFor(() => expect(screen.getByTestId('counter-row-plate')).toBeTruthy());
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
}

it('🔴 車牌詳細つきで渡した新客の確認頁に、地名・分類・かなが出る', async () => {
  await showProfile(withDetails);
  const text = screen.getByTestId('counter-row-plate-value').textContent ?? '';
  expect(text).toContain('相模'); expect(text).toContain('480'); expect(text).toContain('た'); expect(text).toContain('0247');
});

it('車号だけで渡した新客の確認頁は、車号だけを出し、詳細は空（任意）', async () => {
  await showProfile(onlyNo);
  const text = screen.getByTestId('counter-row-plate-value').textContent ?? '';
  expect(text).toContain('0247'); expect(text).not.toContain('相模');
});
