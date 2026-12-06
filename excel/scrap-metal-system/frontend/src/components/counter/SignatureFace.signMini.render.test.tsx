// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SignatureFace } from './CounterFaces';
import { hushCounterVoiceForSigning, resetCounterSignInk } from '../../utils/counterPageVoice';
import { SIGN_BOX_DEMO_FADE_MS, SIGN_BOX_DEMO_TOTAL_MS, SIGN_MINI_TOTAL_MS, SIGN_NUDGE_MS } from '../../utils/counterSignMiniDemo';
vi.mock('../../utils/counterPageVoice', async (orig) => ({ ...(await orig<typeof import('../../utils/counterPageVoice')>()), hushCounterVoiceForSigning: vi.fn(), resetCounterSignInk: vi.fn() }));
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/* 署名頁の案内 A（D 草稿 AHmg1BUZx5oQRxmDovgBJu・大王 2026-10-30）: 指のお手本は枠の中で一回・ペンは枠の上の小窓（2026-10-27） */
const ctx = () => ({ setTransform:vi.fn(), beginPath:vi.fn(), moveTo:vi.fn(), lineTo:vi.fn(), quadraticCurveTo:vi.fn(), arc:vi.fn(), fill:vi.fn(), stroke:vi.fn(), clearRect:vi.fn(), save:vi.fn(), restore:vi.fn(), scale:vi.fn() });
let sign = ctx(); let mini = ctx(); let preview = ctx();
beforeEach(() => {
  sign = ctx(); mini = ctx(); preview = ctx();
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
    return (this.dataset.testid==='counter-sign-preview' ? preview : this.closest('.counter-sign-mini') ? mini : sign) as unknown as CanvasRenderingContext2D;
  } as unknown as HTMLCanvasElement['getContext']);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,synthetic-signature');
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockReturnValue({ left:0, top:0, width:900, height:309, right:900, bottom:309, x:0, y:0, toJSON:()=>{} });
  vi.useFakeTimers();
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });
function pointer(type:string, id:number, x=50, y=50) {
  const event = new Event(type, { bubbles:true, cancelable:true });
  Object.defineProperties(event, { pointerId:{value:id}, clientX:{value:x}, clientY:{value:y}, pressure:{value:0.5}, pointerType:{value:'touch'} });
  fireEvent(screen.getByTestId('counter-sign-canvas'),event);
}
const face = () => render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}/>);

it('🔴 第一笔で配音を止める（新客も熟客も・大王 2026-11-06）。入っただけでは止めない・二笔目は呼ばない・出たら印を戻す', () => {
  vi.mocked(hushCounterVoiceForSigning).mockClear();
  vi.mocked(resetCounterSignInk).mockClear();
  const view = face();
  expect(hushCounterVoiceForSigning).not.toHaveBeenCalled();
  pointer('pointerdown', 1);
  expect(hushCounterVoiceForSigning).toHaveBeenCalledTimes(1);
  pointer('pointermove', 1, 120, 100); pointer('pointerup', 1);
  pointer('pointerdown', 2); pointer('pointerup', 2);
  expect(hushCounterVoiceForSigning).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(resetCounterSignInk).toHaveBeenCalled();
});

const line = () => screen.getByTestId('counter-sign-line');
const pad = () => screen.getByTestId('counter-sign-pad');

it('🔴 入った時に枠の中で指のお手本を一回（約 2.9 秒）。小窓は出さず、署名の canvas には何も描かない（裁定 3）', () => {
  face();
  const demo = screen.getByTestId('counter-sign-box-demo');
  expect(screen.queryByTestId('counter-sign-mini')).toBeNull();
  expect(demo.closest('[aria-hidden="true"]')).not.toBeNull();
  expect(demo.contains(screen.getByTestId('counter-sign-canvas'))).toBe(false);
  act(() => { vi.advanceTimersByTime(SIGN_BOX_DEMO_TOTAL_MS - 50); });
  expect(screen.getByTestId('counter-sign-box-demo')).toBeTruthy();
  act(() => { vi.advanceTimersByTime(100); });
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
  act(() => { vi.advanceTimersByTime(60_000); });
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
  expect(sign.stroke).not.toHaveBeenCalled();
  expect(sign.fill).not.toHaveBeenCalled();
});

it('🔴 大字の段: 入った→8 秒書かないと浅い青の地＋枠の光を強く→触れたら「同意して送信を押して」→手が止まれば「書き直す」に輪郭', () => {
  face();
  expect(line().dataset.phase).toBe('enter');
  expect(line().textContent).toBe('↓counterTablet.sign.lineEnter');
  expect(pad().dataset.nudge).toBe('no');
  act(() => { vi.advanceTimersByTime(SIGN_NUDGE_MS - 50); });
  expect(line().dataset.phase).toBe('enter');
  act(() => { vi.advanceTimersByTime(100); });
  expect(line().dataset.phase).toBe('nudge');
  expect(line().dataset.em).toBe('yes');
  expect(pad().dataset.nudge).toBe('yes');
  pointer('pointerdown', 1);
  expect(line().dataset.phase).toBe('writing');
  expect(line().dataset.arrow).toBe('next');
  expect(pad().dataset.nudge).toBe('no');
  expect(screen.getByTestId('counter-sign-clear').dataset.redo).toBe('no');
  pointer('pointermove', 1, 120, 100); pointer('pointerup', 1);
  act(() => { vi.advanceTimersByTime(1000); });
  expect(line().dataset.phase).toBe('done');
  expect(screen.getByTestId('counter-sign-clear').dataset.redo).toBe('yes');
});

it('🔴 書き直して 0 画に戻ると大字は入った段・8 秒は頭から数え直す（お手本は流さない）', () => {
  face();
  act(() => { vi.advanceTimersByTime(SIGN_NUDGE_MS + 10); });
  pointer('pointerdown', 1); pointer('pointermove', 1, 120, 100); pointer('pointerup', 1);
  act(() => { vi.advanceTimersByTime(1000); });
  fireEvent.click(screen.getByTestId('counter-sign-clear'));
  expect(line().dataset.phase).toBe('enter');
  expect(screen.getByTestId('counter-sign-clear').dataset.redo).toBe('no');
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
  act(() => { vi.advanceTimersByTime(SIGN_NUDGE_MS - 50); });
  expect(line().dataset.phase).toBe('enter');
  act(() => { vi.advanceTimersByTime(100); });
  expect(line().dataset.phase).toBe('nudge');
});

it('🔴 お手本の途中で触れたら 0.15 秒で淡く消える（書く邪魔をしない）', () => {
  face();
  act(() => { vi.advanceTimersByTime(800); });
  pointer('pointerdown', 1);
  expect(screen.getByTestId('counter-sign-box-demo').dataset.fading).toBe('yes');
  act(() => { vi.advanceTimersByTime(SIGN_BOX_DEMO_FADE_MS + 10); });
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
});

it('もう一度は「お手本を見る」（指・枠の中）か「ペンでも書けます」（ペン・小窓）だけ。押し直すと頭から', () => {
  face();
  act(() => { vi.advanceTimersByTime(SIGN_BOX_DEMO_TOTAL_MS + 10); });
  fireEvent.click(screen.getByTestId('counter-sign-pen-chip'));
  expect(screen.getByTestId('counter-sign-mini').dataset.kind).toBe('pen');
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
  act(() => { vi.advanceTimersByTime(SIGN_MINI_TOTAL_MS - 1000); });
  fireEvent.click(screen.getByTestId('counter-sign-show-example'));
  expect(screen.queryByTestId('counter-sign-mini')).toBeNull();
  const first = screen.getByTestId('counter-sign-box-demo');
  act(() => { vi.advanceTimersByTime(1000); });
  fireEvent.click(screen.getByTestId('counter-sign-show-example'));
  // 作り直して頭から（CSS の書く動き・淡出を引き継がない）
  expect(screen.getByTestId('counter-sign-box-demo')).not.toBe(first);
  act(() => { vi.advanceTimersByTime(SIGN_BOX_DEMO_TOTAL_MS - 50); });
  expect(screen.getByTestId('counter-sign-box-demo')).toBeTruthy();
  act(() => { vi.advanceTimersByTime(100); });
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
});

it('「お手本を見る」は利用目的の行に在り、署名枠の外', () => {
  face();
  const chip = screen.getByTestId('counter-sign-show-example');
  expect(screen.getByTestId('counter-sign-pad').contains(chip)).toBe(false);
  // 精修 v1 ⑥: 一画戻す・書き直すと同じ道具の組（同意文の行の右端）
  expect(screen.getByTestId('counter-sign-tools').contains(chip)).toBe(true);
  // 大王 11-06（方案 A）: 同意文とは別の行（道具の行）。同意文は一行まるごと
  expect(screen.getByTestId('counter-sign-toolrow').contains(screen.getByTestId('counter-sign-consent'))).toBe(false);
});

it('🔴 熟客（familiarQuiet・大王 10-28 v10）は入った時のお手本を流さない。大字の案内は同じ。「お手本を見る」を押せば流れる', () => {
  render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null} familiarQuiet/>);
  expect(screen.queryByTestId('counter-sign-box-demo')).toBeNull();
  expect(screen.queryByTestId('counter-sign-mini')).toBeNull();
  expect(line().dataset.phase).toBe('enter');
  fireEvent.click(screen.getByTestId('counter-sign-show-example'));
  expect(screen.getByTestId('counter-sign-box-demo')).toBeTruthy();
});
