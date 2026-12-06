// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const company = { name: '架空株式会社', phone: '045-000-9999' };
const display = { mode: 'PURCHASE', partyKind: 'CORPORATE', pcCustomerId: 22, company,
  plateNo: '1234', plateRegion: '相模', plateClass: '300', plateKana: 'わ', operatorDocumentChoiceVersion: 'choice-A',
  companyCheck: { state: 'CONFIRMED', companyId: 22 } };
const receipt = { id: 'same-receipt', plateNo: '1234', step: 'PROFILE', status: 'IN_PROGRESS', displayJson: JSON.stringify(display) };
const scan = { status: 'DONE', intakeId: 7, intakeSha256: 'a'.repeat(64), name: '資料Aの姓名', address: '架空住所' };
const selected = { companies: [{ id: 22, ...company }], selection: { kind: 'CORPORATE', companyId: 22,
  company, person: { name: scan.name, address: scan.address, phone: '09012345678' } }, displayJson: receipt.displayJson };
const draw = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
let nextPoll: ((response: unknown) => void) | undefined;

beforeEach(() => {
  vi.resetAllMocks(); nextPoll = undefined;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(draw as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,synthetic');
  api.poll.mockResolvedValue({ session: receipt });
  api.current.mockResolvedValueOnce({ session: receipt, idDocument: scan, version: 'v1' })
    .mockImplementation(() => new Promise(resolve => { nextPoll = resolve; }));
  api.get.mockResolvedValue({ ...selected, selection: null });
  api.select.mockResolvedValue(selected);
  api.confirm.mockResolvedValue(selected); api.step.mockResolvedValue({}); api.save.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

function write() {
  const hand = screen.queryByTestId('handwriting-use-hand');
  if (hand) fireEvent.click(hand);
  const canvas = screen.getByTestId('handwriting-canvas');
  fireEvent.pointerDown(canvas, { pointerId: 1, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 30, clientY: 30 });
  fireEvent.pointerUp(canvas, { pointerId: 1 });
}
async function openNameEditor() {
  render(<CounterTabletPage />);
  await waitFor(() => expect(screen.getByTestId('counter-row-name-edit')).toHaveProperty('disabled', false));
  fireEvent.click(screen.getByTestId('counter-row-name-edit'));
  expect(screen.getByTestId('handwriting-original').textContent).toContain(scan.name);
  await waitFor(() => expect(nextPoll).toBeTypeOf('function'));
}
async function changeChoice(version = 'choice-B', name = '新しい採用先の姓名') {
  const updated = { ...receipt, displayJson: JSON.stringify({ ...display, operatorDocumentChoiceVersion: version }) };
  api.get.mockResolvedValue({ ...selected, displayJson: updated.displayJson,
    selection: { ...selected.selection, person: { name, address: scan.address, phone: '09012345678' } } });
  await waitFor(() => expect(nextPoll).toBeTypeOf('function'));
  const resolve = nextPoll!; nextPoll = undefined;
  await act(async () => resolve({ session: updated, idDocument: scan, version }));
  await waitFor(() => expect(screen.getByText(name)).toBeTruthy());
}

it('the real page cannot apply a late handwritten candidate after the PC changes its choice within the same receipt', async () => {
  let finish!: (name: string) => void;
  api.recognize.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await openNameEditor(); write(); fireEvent.click(screen.getByTestId('handwriting-read'));
  await changeChoice();
  await act(async () => finish('旧資料の候補'));
  const adopt = screen.queryByTestId('handwriting-adopt') as HTMLButtonElement | null;
  if (adopt && !adopt.disabled) fireEvent.click(adopt);
  const shownName = screen.queryByTestId('counter-row-name-value') ?? screen.queryByTestId('handwriting-original');
  expect(shownName?.textContent).toContain('新しい採用先の姓名');
  expect(screen.queryByText('旧資料の候補')).toBeNull();
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
});

it('does not resurrect an old candidate when the PC chooses A, then B, then A again', async () => {
  let finish!: (name: string) => void;
  api.recognize.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await openNameEditor(); write(); fireEvent.click(screen.getByTestId('handwriting-read'));
  await changeChoice();
  await changeChoice('choice-A-again', scan.name);
  await act(async () => finish('旧Aの候補'));
  expect(screen.queryByText('旧Aの候補')).toBeNull();
  // 資料が替われば編集は鍵盤（既定）から開き直す
  expect((screen.getByTestId('handwriting-keyboard-input') as HTMLInputElement).value).toBe(scan.name);
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
});

it('the real page preserves an unadopted keyboard draft when only the input mode changes', async () => {
  await openNameEditor();
  fireEvent.change(screen.getByTestId('handwriting-keyboard-input'), { target: { value: '未採用の手入力' } });
  fireEvent.click(screen.getByTestId('handwriting-use-hand'));
  fireEvent.click(screen.getByTestId('handwriting-keyboard'));
  expect((screen.getByTestId('handwriting-keyboard-input') as HTMLInputElement).value).toBe('未採用の手入力');
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
});

it('can explicitly adopt a fresh candidate after a source change without confirming or saving the customer', async () => {
  await openNameEditor();
  await changeChoice();
  api.recognize.mockResolvedValue('新しい資料の候補');
  write(); fireEvent.click(screen.getByTestId('handwriting-read'));
  expect((await screen.findByTestId('handwriting-result')).textContent).toContain('新しい資料の候補');
  expect(screen.getByTestId('handwriting-original').textContent).toContain('新しい採用先の姓名');
  fireEvent.click(screen.getByTestId('handwriting-adopt'));
  expect(screen.getByTestId('counter-row-name-value').textContent).toContain('新しい資料の候補');
  expect(api.confirm).not.toHaveBeenCalled();
  expect(api.save).not.toHaveBeenCalled();
});
