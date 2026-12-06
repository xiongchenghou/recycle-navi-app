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

/**
 * Q-14（2026-10-07・伝票 100791 の受付 ed4487d0 の形）: 新客がいま作られた直後に 2 回目の受付を出した。
 * returning=true・pcCustomerId あり・主档の車号は空（plate_no が無い）・display には車号と細項がある。
 * OCR 端の確認頁に、PC が選んだ車牌詳細（地名・分類・かな）が出ること。
 */
const draw = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
const display = { mode: 'PURCHASE', pcCustomerId: 47089, returning: true, plateNo: '247',
  plateRegion: '高知', plateClass: '430', plateKana: 'さ' };
const receipt = { id: 'known-new-receipt', plateNo: '247', customerId: 47089, step: 'PROFILE', status: 'IN_PROGRESS',
  displayJson: JSON.stringify(display) };
// 主档の控えは車号が空・細項は有る（生産の実測と同じ形）。身分証はまだ読めていない
const scan = { status: 'DONE', intakeId: 9, intakeSha256: 'b'.repeat(64), name: '資料の姓名', address: '架空住所',
  returning: { phone: '', plateNo: '', plateRegion: '高知', plateClass: '430', plateKana: 'さ' } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(draw as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,synthetic');
  api.step.mockResolvedValue({}); api.save.mockResolvedValue({});
  api.get.mockResolvedValue({ companies: [], selection: null, displayJson: receipt.displayJson });
  api.poll.mockResolvedValue({ session: receipt });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function show(idDocument: object) {
  api.current.mockResolvedValueOnce({ session: receipt, idDocument, version: 'v1' })
    .mockImplementation(() => new Promise(() => {}));
  render(<CounterTabletPage />);
  await waitFor(() => expect(screen.getByTestId('counter-row-plate')).toBeTruthy());
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  return screen.getByTestId('counter-row-plate-value').textContent ?? '';
}

it('🔴 主档の車号が空でも、PC が出した車号と細項（高知 430 さ）が確認頁に出る', async () => {
  const text = await show(scan);
  expect(text).toContain('高知'); expect(text).toContain('430'); expect(text).toContain('さ'); expect(text).toContain('247');
});
