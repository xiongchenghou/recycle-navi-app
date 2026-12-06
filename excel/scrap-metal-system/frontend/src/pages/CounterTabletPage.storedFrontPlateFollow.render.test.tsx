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
 * 🔴 大王 2026-11-06 問答卡: 旧写しを採用した後に PC が車牌を直したら、客は読み直さず・確認へ戻らず、iPad が新しい値になる。
 * 後端が返す形（採用の控えつきの display）を、版が変わった長ポーリングとして本物の画面へ流す。
 */
const draw = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
const before = { mode: 'PURCHASE', pcCustomerId: 47089, returning: true, plateNo: '333', plateRegion: '湘南', plateClass: '480', plateKana: 'き',
  storedFrontAdoption: { newIntakeId: 9, vehicleVersion: 'v1' }, storedFrontSourceContextRequired: true };
const session = (display: object, plateNo: string) => ({ id: 'stored-receipt', plateNo, customerId: 47089, step: 'PROFILE',
  status: 'IN_PROGRESS', displayJson: JSON.stringify(display) });
// 旧写しの読み取り結果。主档の控えは前回の車（333）のまま
const idDocument = { status: 'DONE', intakeId: 9, intakeSha256: 'b'.repeat(64), name: '合成 太郎', address: '架空住所',
  returning: { phone: '', plateNo: '333', plateRegion: '湘南', plateClass: '480', plateKana: 'き' } };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(draw as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,synthetic');
  api.step.mockResolvedValue({}); api.save.mockResolvedValue({});
  api.get.mockResolvedValue({ companies: [], selection: null, displayJson: JSON.stringify(before) });
  api.poll.mockResolvedValue({ session: session(before, '333') });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

async function showThenEdit(after: object, plateNo: string) {
  let release: (value: unknown) => void = () => {};
  // 長ポーリング: 版を名乗らなければ今の値を即答、手元が最新なら変わるまで待つ（本物の /counter-agent/session と同じ）
  let latest = { session: session(before, '333'), idDocument, version: 'v1' };
  api.current.mockImplementation((_id: string, version?: string | null) => version !== latest.version ? Promise.resolve(latest)
    : latest.version === 'v2' ? new Promise(() => {}) : new Promise(resolve => { release = resolve; }));
  render(<CounterTabletPage />);
  await waitFor(() => expect(screen.getByTestId('counter-row-plate')).toBeTruthy());
  await act(async () => { await new Promise(r => setTimeout(r, 30)); });
  const shown = screen.getByTestId('counter-row-plate-value').textContent ?? '';
  await act(async () => {
    latest = { session: session(after, plateNo), idDocument, version: 'v2' };
    release(latest);
    await new Promise(r => setTimeout(r, 30));
  });
  const value = () => screen.getByTestId('counter-row-plate-value').textContent ?? '';
  await waitFor(() => expect(value()).not.toBe(shown), { timeout: 4000 });
  return { shown, now: value() };
}

it('PC が詳細を直す（湘南→品川）: 読み直さず、同じ確認の行が新しい値になる', async () => {
  const { shown, now } = await showThenEdit({ ...before, plateRegion: '品川', storedFrontAdoption: { newIntakeId: 9, vehicleVersion: 'v2' } }, '333');
  expect(shown).toContain('湘南'); expect(now).toContain('品川'); expect(now).not.toContain('湘南'); expect(now).toContain('333');
  expect(api.capture).not.toHaveBeenCalled();
});

it('PC が車号を直す（333→444）: 詳細を空にしても前回の車の詳細を混ぜず、新しい番号が出る', async () => {
  const { plateRegion: _r, plateClass: _c, plateKana: _k, ...cleared } = before; void _r; void _c; void _k;
  const { shown, now } = await showThenEdit({ ...cleared, plateNo: '444', storedFrontAdoption: { newIntakeId: 9, vehicleVersion: 'v2' } }, '444');
  expect(shown).toContain('333'); expect(now).toContain('444'); expect(now).not.toContain('333'); expect(now).not.toContain('湘南');
  expect(api.capture).not.toHaveBeenCalled();
});
