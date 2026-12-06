// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NameHandwritingEditor } from './NameHandwritingEditor';
import { recognizeHandwrittenName } from '../../api/counterHandwriting';
vi.mock('../../api/counterHandwriting', () => ({ recognizeHandwrittenName: vi.fn() }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const draw = { fillRect: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), quadraticCurveTo: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() };
const props = { sessionId: 'session-A', currentName: '読取り 姓名', onAdopt: vi.fn(), onBack: vi.fn() };
beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(draw as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,synthetic-ink');
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const hand = () => fireEvent.click(screen.getByTestId('handwriting-use-hand'));

it('keeps an unadopted keyboard draft after switching to handwriting and back', () => {
  render(<NameHandwritingEditor {...props} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '未採用 NAME' } });
  hand();
  fireEvent.click(screen.getByTestId('handwriting-keyboard'));
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('未採用 NAME');
  expect(props.onAdopt).not.toHaveBeenCalled();
});

it('starts the keyboard with the latest displayed name before the first manual edit', () => {
  const view = render(<NameHandwritingEditor {...props} />);
  view.rerender(<NameHandwritingEditor {...props} currentName="最新の表示姓名" />);
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('最新の表示姓名');
  expect(props.onAdopt).not.toHaveBeenCalled();
});

it('does not refill a deliberately emptied keyboard draft when switching input modes', () => {
  render(<NameHandwritingEditor {...props} />);
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '' } });
  hand();
  fireEvent.click(screen.getByTestId('handwriting-keyboard'));
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
  expect((screen.getByTestId('handwriting-adopt') as HTMLButtonElement).disabled).toBe(true);
  expect(props.onAdopt).not.toHaveBeenCalled();
});

it('🔴 キーボードが主（大王 10-16）: 開いた時点で原氏名入りの入力欄、手書き欄は押すまで出ない', () => {
  render(<NameHandwritingEditor {...props} />);
  const input = screen.getByRole('textbox') as HTMLInputElement;
  expect(input.value).toBe(props.currentName);
  expect(document.activeElement).toBe(input);
  expect(input.style.webkitTextFillColor).toBe('rgb(15, 23, 42)');
  expect(screen.queryByTestId('handwriting-canvas')).toBeNull();
  expect(screen.getByTestId('handwriting-keyboard-hint').textContent).toBe('counterTablet.handwriting.keyboardHint');
  expect(recognizeHandwrittenName).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: '手修正 NAME' } });
  fireEvent.click(screen.getByTestId('handwriting-adopt'));
  expect(props.onAdopt).toHaveBeenCalledWith('手修正 NAME');
});

it('✕ で全部消せる・Enter で採用（変換中の Enter は採用しない）', () => {
  render(<NameHandwritingEditor {...props} />);
  const input = screen.getByRole('textbox') as HTMLInputElement;
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  expect(props.onAdopt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('handwriting-keyboard-clear'));
  expect(input.value).toBe('');
  expect(screen.queryByTestId('handwriting-keyboard-clear')).toBeNull();
  fireEvent.change(input, { target: { value: '山田 太郎' } });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(props.onAdopt).toHaveBeenCalledWith('山田 太郎');
});

function write() {
  const el = screen.getByTestId('handwriting-canvas');
  fireEvent.pointerDown(el, { pointerId: 1, clientX: 10, clientY: 10 });
  fireEvent.pointerMove(el, { pointerId: 1, clientX: 30, clientY: 30 });
  fireEvent.pointerUp(el, { pointerId: 1 });
}

it('「手で書く」を押すと手書き欄になり、原氏名を見せる（入力欄は出ない）', () => {
  render(<NameHandwritingEditor {...props} />); hand();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByTestId('handwriting-canvas')).toBeTruthy();
  expect(screen.getByTestId('handwriting-original').textContent).toContain(props.currentName);
  expect((screen.getByTestId('handwriting-adopt') as HTMLButtonElement).disabled).toBe(true);
  expect(recognizeHandwrittenName).not.toHaveBeenCalled();
});

it('筆跡を書くたびには呼ばず、明示の読取り後も採用するまで氏名を変更しない', async () => {
  vi.mocked(recognizeHandwrittenName).mockResolvedValue('合成 JOHN');
  render(<NameHandwritingEditor {...props} />); hand(); write();
  expect(recognizeHandwrittenName).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('handwriting-read'));
  expect((await screen.findByTestId('handwriting-result')).textContent).toContain('合成 JOHN');
  expect(props.onAdopt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('handwriting-adopt'));
  expect(props.onAdopt).toHaveBeenCalledWith('合成 JOHN');
});

it('鍵盤から手書きへ戻っても筆跡を再描画し、消去と一画戻すを使える', () => {
  render(<NameHandwritingEditor {...props} />); hand(); write(); write();
  fireEvent.click(screen.getByTestId('handwriting-keyboard'));
  draw.stroke.mockClear();
  hand();
  expect(draw.stroke).toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('handwriting-undo'));
  expect((screen.getByTestId('handwriting-read') as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByTestId('handwriting-clear'));
  expect((screen.getByTestId('handwriting-read') as HTMLButtonElement).disabled).toBe(true);
});

it('同じ受付でも編集を閉じて再開したら旧応答を採用できない', async () => {
  let resolve!: (name: string) => void;
  vi.mocked(recognizeHandwrittenName).mockImplementation(() => new Promise(r => { resolve = r; }));
  const view = render(<NameHandwritingEditor {...props} />); hand(); write();
  fireEvent.click(screen.getByTestId('handwriting-read')); view.unmount();
  render(<NameHandwritingEditor {...props} />); hand();
  await act(async () => resolve('古い候補'));
  expect(screen.queryByTestId('handwriting-result')).toBeNull();
  expect(props.onAdopt).not.toHaveBeenCalled();
});

it('受付が替われば候補・筆跡・鍵盤の値・読取り状態を引き継がない', async () => {
  vi.mocked(recognizeHandwrittenName).mockResolvedValue('旧候補');
  const view = render(<NameHandwritingEditor {...props} />); hand(); write();
  fireEvent.click(screen.getByTestId('handwriting-read')); await screen.findByTestId('handwriting-result');
  fireEvent.click(screen.getByTestId('handwriting-keyboard'));
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '旧受付の下書き' } });
  view.rerender(<NameHandwritingEditor {...props} sessionId="session-B" currentName="新しい姓名" />);
  expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('新しい姓名');
  hand();
  expect(screen.queryByTestId('handwriting-result')).toBeNull();
  expect(screen.getByTestId('handwriting-original').textContent).toContain('新しい姓名');
  expect((screen.getByTestId('handwriting-adopt') as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByTestId('handwriting-read') as HTMLButtonElement).disabled).toBe(true);
});

it('読取り失敗後も筆跡を保ち、自動で再課金しない', async () => {
  vi.mocked(recognizeHandwrittenName).mockRejectedValue(new Error('synthetic network failure'));
  render(<NameHandwritingEditor {...props} />); hand(); write();
  fireEvent.click(screen.getByTestId('handwriting-read'));
  await screen.findByRole('alert');
  expect(recognizeHandwrittenName).toHaveBeenCalledTimes(1);
  expect((screen.getByTestId('handwriting-read') as HTMLButtonElement).disabled).toBe(false);
  expect((screen.getByTestId('handwriting-adopt') as HTMLButtonElement).disabled).toBe(true);
});

it('書いている最中は新しい区間だけ描き足し、点が増えても描き直す量が増えない（古い iPad で書くほど遅れない）', () => {
  render(<NameHandwritingEditor {...props} />); hand();
  const el = screen.getByTestId('handwriting-canvas');
  fireEvent.pointerDown(el, { pointerId: 1, clientX: 10, clientY: 10 });
  for (let i = 1; i <= 30; i++) fireEvent.pointerMove(el, { pointerId: 1, clientX: 10 + i * 5, clientY: 10 + i });
  vi.mocked(draw.fillRect).mockClear(); vi.mocked(draw.quadraticCurveTo).mockClear();
  fireEvent.pointerMove(el, { pointerId: 1, clientX: 200, clientY: 50 });
  // 31 点目の move は 1 区間だけ。全体を描き直すなら白で塗り潰し 31 区間を描く
  expect(draw.fillRect).not.toHaveBeenCalled();
  expect(draw.quadraticCurveTo).toHaveBeenCalledTimes(1);
  // 離した時は全体を描き直す（尾の 1 区間を正しい形で収める）
  fireEvent.pointerUp(el, { pointerId: 1 });
  expect(draw.fillRect).toHaveBeenCalledTimes(1);
});

it('🔴 手書き欄も束ねて届いた点を全部使い、スクリブルに筆を渡さない（署名欄と同じ・A 査読 P3）', () => {
  render(<NameHandwritingEditor {...props} />); hand();
  const el = screen.getByTestId('handwriting-canvas');
  for (const type of ['touchstart', 'touchmove']) {
    const t = new Event(type, { bubbles: true, cancelable: true });
    el.dispatchEvent(t);
    expect(t.defaultPrevented, type).toBe(true);
  }
  fireEvent.pointerDown(el, { pointerId: 1, clientX: 10, clientY: 10 });
  vi.mocked(draw.quadraticCurveTo).mockClear();
  const move = new Event('pointermove', { bubbles: true, cancelable: true });
  const s = (x: number) => ({ clientX: x, clientY: 20, pressure: 0, timeStamp: 0 });
  Object.defineProperties(move, { pointerId: { value: 1 }, clientX: { value: 40 }, clientY: { value: 20 }, getCoalescedEvents: { value: () => [s(20), s(30), s(40)] } });
  fireEvent(el, move);
  expect(draw.quadraticCurveTo).toHaveBeenCalledTimes(3);
});

it('🔴 手書きの頁が出ている間は画面の録画を止め、消えたら戻す（署名欄と同じ）', async () => {
  const { isScreenRecordingPaused } = await import('../../utils/counterScreenPause');
  const view = render(<NameHandwritingEditor {...props} />);
  expect(isScreenRecordingPaused()).toBe(true);
  view.unmount();
  expect(isScreenRecordingPaused()).toBe(false);
});
