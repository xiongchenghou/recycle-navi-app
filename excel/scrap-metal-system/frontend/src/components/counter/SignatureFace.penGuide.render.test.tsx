// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SignatureFace } from './CounterFaces';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));

/* 「ペンを戻して」の合図（D 草稿 二-1・大王 2026-10-25）。ペンのお手本は SignatureFace.signMini.render.test.tsx */
const ctx = { setTransform:vi.fn(), beginPath:vi.fn(), moveTo:vi.fn(), lineTo:vi.fn(), quadraticCurveTo:vi.fn(), arc:vi.fn(), fill:vi.fn(), stroke:vi.fn(), clearRect:vi.fn() };
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,synthetic-signature');
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockReturnValue({ left:0, top:0, width:900, height:309, right:900, bottom:309, x:0, y:0, toJSON:()=>{} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function pointer(type:string, id:number, pointerType:string, x=50, y=50) {
  const event = new Event(type, { bubbles:true, cancelable:true });
  Object.defineProperties(event, { pointerId:{value:id}, clientX:{value:x}, clientY:{value:y}, pressure:{value:0.5}, pointerType:{value:pointerType} });
  fireEvent(screen.getByTestId('counter-sign-canvas'),event);
}
function stroke(id:number, pointerType:string) {
  pointer('pointerdown',id,pointerType,100,60); pointer('pointermove',id,pointerType,800,260); pointer('pointerup',id,pointerType,800,260);
}

it.each([
  ['指だけ', ['touch', 'touch'], false],
  ['ペンで書いた', ['pen'], true],
  ['ペンで書いてから指で書き足した', ['pen', 'touch'], true],
])('送信の直前に「ペンを使ったか」を知らせる: %s', (_label, types, used) => {
  const onPenUsage = vi.fn(); const submit = vi.fn();
  render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null} onPenUsage={onPenUsage}/>);
  types.forEach((t, i) => stroke(i + 1, t));
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(onPenUsage).toHaveBeenCalledWith(used);
});
