// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SignatureFace } from './CounterFaces';
vi.mock('../../hooks/useMeasuredBox', () => ({ useMeasuredBox: () => [() => {}, { width: 980, height: 400 }] }));
vi.mock('../../i18n/useI18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const ctx = { setTransform:vi.fn(), beginPath:vi.fn(), moveTo:vi.fn(), lineTo:vi.fn(), quadraticCurveTo:vi.fn(), arc:vi.fn(), fill:vi.fn(), stroke:vi.fn(), clearRect:vi.fn() };
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype,'toDataURL').mockReturnValue('data:image/png;base64,synthetic-signature');
  vi.spyOn(HTMLCanvasElement.prototype,'getBoundingClientRect').mockReturnValue({ left:0, top:0, width:900, height:309, right:900, bottom:309, x:0, y:0, toJSON:()=>{} });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function pointer(type:string, id:number, x=50, y=50) {
  const event = new Event(type, { bubbles:true, cancelable:true });
  Object.defineProperties(event, { pointerId:{value:id}, clientX:{value:x}, clientY:{value:y}, pressure:{value:0.5}, pointerType:{value:'touch'} });
  fireEvent(screen.getByTestId('counter-sign-canvas'),event);
}

it('指一本だけを記録し、二本目の触点や終了で現在の署名を切らない', () => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成同意文" busy={false} onSubmit={submit} onBack={vi.fn()}/>);
  const canvas=screen.getByTestId('counter-sign-canvas') as HTMLCanvasElement;
  expect(canvas.style.width).toBe('950px');
  expect(canvas.style.userSelect).toBe('none');
  expect(canvas.closest('.counter-scroll-fade')).toBeNull();
  pointer('pointerdown',1); pointer('pointermove',1,100,80);
  pointer('pointerdown',2,800,280); pointer('pointermove',2,810,290); pointer('pointerup',2);
  // 書いている途中の「書き直す」は効かない（釦の顔は変えない —— 下の 10-10 の試験）
  fireEvent.click(screen.getByTestId('counter-sign-clear'));
  pointer('pointermove',1,150,100); pointer('pointerup',1);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0].strokes).toHaveLength(1);
  expect(submit.mock.calls[0][0].strokes[0]).toHaveLength(3);
  expect(submit.mock.calls[0][0].width).toBe(700);
  expect(submit.mock.calls[0][0].height).toBe(240);
});

it.each(['pointercancel','lostpointercapture'])('%s後は次の指で続きを書ける', type => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  pointer('pointerdown',1); pointer('pointermove',1,100,80); pointer(type,1);
  pointer('pointerdown',2,100,100); pointer('pointermove',2,150,130); pointer('pointerup',2);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  expect(submit.mock.calls[0][0].strokes).toHaveLength(2);
});

/* 🔴 大王 2026-10-10「可以加一画返回」・草稿 v3.2: 「一画戻す」は最後の一画だけ消し、残りを描き直す（全部消すのは「書き直す」） */
it('一画戻すは最後の一画だけを消し、残りの画で送信する（画が無いときは押せない）', () => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  const undo=() => screen.getByTestId('counter-sign-undo') as HTMLButtonElement;
  expect(undo().disabled).toBe(true);
  pointer('pointerdown',1,100,100); pointer('pointermove',1,400,200); pointer('pointerup',1);
  pointer('pointerdown',2,500,100); pointer('pointermove',2,800,250); pointer('pointerup',2);
  expect(undo().disabled).toBe(false);
  ctx.clearRect.mockClear();
  fireEvent.click(undo());
  expect(ctx.clearRect).toHaveBeenCalled();
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  expect(submit.mock.calls[0][0].strokes).toHaveLength(1);
  expect(submit.mock.calls[0][0].strokes[0][0].x).toBeLessThan(100);
});

/* 草稿 v3.2 M2: 小さすぎる署名は灰色の一行で頼むだけ。送信は止めない（老人・手の震える客を拦めない） */
it('小さな署名には案内を一行出すが送信できる・大きく書けば案内は消える', () => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  expect(screen.queryByTestId('counter-sign-small')).toBeNull();
  expect(screen.getByTestId('counter-sign-ways')).toBeTruthy();
  pointer('pointerdown',1,400,150); pointer('pointermove',1,410,155); pointer('pointerup',1);
  expect(screen.getByTestId('counter-sign-small').textContent).toBe('counterTablet.sign.small');
  expect(screen.queryByTestId('counter-sign-ways')).toBeNull();
  expect((screen.getByTestId('counter-sign-submit') as HTMLButtonElement).disabled).toBe(false);
  pointer('pointerdown',2,100,60); pointer('pointermove',2,800,260); pointer('pointerup',2);
  expect(screen.queryByTestId('counter-sign-small')).toBeNull();
  expect(screen.getByTestId('counter-sign-ways')).toBeTruthy();
});

/**
 * 🔴 大王 2026-10-14 柜台実機「签名栏一开始又大…笔或手一碰，立刻变成一个矮得多的框」。
 * 真因: 小さい署名の案内行を<b>出す時だけ足していた</b>ので、柱の高さが 1 行ぶん減り、
 * 柱の高さで決まる署名欄が書いている最中に縮んだ（書き直すで行が消えて元へ戻る）。
 * jsdom は配置を計算しないので、「欄の上下にある物の顔ぶれ（＝柱を取り合う物）が、
 * 触れる前・小さく書いた後・書き直した後で 1 つも変わらない」ことで守る。
 */
it('🔴 触れても・案内が出ても・書き直しても、署名欄の柱を取り合う物の顔ぶれが変わらない（欄が縮まない）', () => {
  render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={vi.fn()}/>);
  const pad = screen.getByTestId('counter-sign-pad');
  const shape = () => {
    const aside = screen.getByTestId('counter-sign-consent').parentElement!;
    return { aside: [...aside.children].map(el => el.getAttribute('data-testid') ?? el.tagName).join('|'),
      pad: `${pad.style.width}x${pad.style.height}` };
  };
  const before = shape();
  pointer('pointerdown',1,400,150); pointer('pointermove',1,410,155); pointer('pointerup',1);
  const hint = screen.getByTestId('counter-sign-small');
  expect(shape()).toEqual(before);
  // 案内は副文の行（「指で／ペンで」の席）に出る。行の高さは札と同じ 40px・折り返さない
  expect(hint.parentElement!.querySelector('h1')).toBeNull();
  expect(hint.parentElement!.firstElementChild!.tagName).toBe('P');
  expect(hint.className).toMatch(/\bh-10\b/);
  expect(hint.className).toMatch(/\btruncate\b/);
  fireEvent.click(screen.getByTestId('counter-sign-clear'));
  expect(shape()).toEqual(before);
  expect(screen.getByTestId('counter-sign-pad')).toBe(pad);
});


/**
 * 🔴 大王 2026-10-10 動画「签名的过程中，下面的确认按钮一直在乱跳」。
 * 送信・一画戻す・書き直す・もどるが「書いている間は押せない」を<b>見た目</b>（disabled）で言っていたので、
 * 一画ごとに灰色⇄青が入れ替わり、送信の合図（文言・脈動）も一画ごとに出し直していた。
 * 書いている途中の押下は<b>処理の側で</b>受け流す（掌の誤触から守るのは今までどおり）。
 */
it('🔴 書いている間も釦の顔は変えず、押されても送らない・消さない・戻らない', () => {
  const submit=vi.fn(), back=vi.fn();
  render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={back}/>);
  const button=(id:string)=>screen.getByTestId(id) as HTMLButtonElement;
  pointer('pointerdown',1,50,50); pointer('pointermove',1,300,120); pointer('pointermove',1,500,60); pointer('pointerup',1);
  expect(button('counter-sign-submit').disabled).toBe(false);
  const face={ label: button('counter-sign-submit').textContent, cue: button('counter-sign-submit').closest('[data-next-action]')?.getAttribute('data-cue-active') ?? null };
  pointer('pointerdown',2,100,100); pointer('pointermove',2,200,150);
  for (const id of ['counter-sign-submit','counter-sign-undo','counter-sign-clear','counter-sign-back'])
    expect(button(id).disabled, id).toBe(false);
  expect(button('counter-sign-submit').textContent).toBe(face.label);
  expect(button('counter-sign-submit').closest('[data-next-action]')?.getAttribute('data-cue-active') ?? null).toBe(face.cue);
  for (const id of ['counter-sign-submit','counter-sign-undo','counter-sign-clear','counter-sign-back']) fireEvent.click(button(id));
  expect(submit).not.toHaveBeenCalled();
  expect(back).not.toHaveBeenCalled();
  pointer('pointermove',2,260,170); pointer('pointerup',2);
  fireEvent.click(button('counter-sign-submit'));
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit.mock.calls[0][0].strokes).toHaveLength(2);
  expect(submit.mock.calls[0][0].strokes[1]).toHaveLength(3);
});

/**
 * 🔴 大王 2026-10-14「用 Apple Pencil 2 写…总有断档，断开」。
 * Pencil は毎秒 240 点を報告するが、pointermove は画面の周期で<b>束ねて</b>届く。
 * 束ねられた点（getCoalescedEvents）を捨てると速い画が折れ線になり途切れて見える。
 */
it('🔴 束ねて届いた点を全部記録する（Pencil の 240Hz を捨てない）', () => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  pointer('pointerdown',1,100,100);
  const move = new Event('pointermove', { bubbles:true, cancelable:true });
  // iOS 18.2 の束ねた点は pointerId を持たない —— 絞らずに全部拾うこと
  const sample = (x:number) => ({ clientX:x, clientY:120, pressure:0.4, timeStamp:0 });
  Object.defineProperties(move, { pointerId:{value:1}, clientX:{value:160}, clientY:{value:120}, pressure:{value:0.4}, pointerType:{value:'pen'},
    getCoalescedEvents:{ value:() => [sample(120), sample(140), sample(160)] } });
  fireEvent(screen.getByTestId('counter-sign-canvas'), move);
  pointer('pointerup',1);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  const stroke = submit.mock.calls[0][0].strokes[0];
  expect(stroke).toHaveLength(4);
  expect(stroke.map((p:{x:number}) => Math.round(p.x / 700 * 900))).toEqual([100,120,140,160]);
});

it('🔴 押して離すだけの画（点・濁点）も描く', () => {
  render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}/>);
  ctx.arc.mockClear();
  pointer('pointerdown',1,300,100); pointer('pointerup',1);
  expect(ctx.arc).toHaveBeenCalledTimes(1);
});

it('🔴 署名欄では touchstart/touchmove を止める（iPadOS のスクリブルに筆を渡さない）', () => {
  render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}/>);
  const canvas = screen.getByTestId('counter-sign-canvas');
  for (const type of ['touchstart','touchmove']) {
    const e = new Event(type, { bubbles:true, cancelable:true });
    canvas.dispatchEvent(e);
    expect(e.defaultPrevented, type).toBe(true);
  }
});

/* ───── 以下は A 査読 2026-10-14 P3: 変異させても緑だった 6 か所の守り ───── */

type Sample = { clientX:number; clientY:number; pressure:number; timeStamp:number };
function pen(type:string, x:number, y:number, ts:number, extra:{ coalesced?:Sample[]; predicted?:Sample[] } = {}) {
  const e = new Event(type, { bubbles:true, cancelable:true });
  Object.defineProperties(e, { pointerId:{value:1}, clientX:{value:x}, clientY:{value:y}, pressure:{value:0.5}, pointerType:{value:'pen'}, timeStamp:{value:ts},
    ...(extra.coalesced ? { getCoalescedEvents:{ value:() => extra.coalesced } } : {}),
    ...(extra.predicted ? { getPredictedEvents:{ value:() => extra.predicted } } : {}) });
  fireEvent(screen.getByTestId('counter-sign-canvas'), e);
}
const at = (x:number, ts:number):Sample => ({ clientX:x, clientY:120, pressure:0.5, timeStamp:ts });

/** 本描きと仮描きの層へ別々の偽 ctx を渡す（仮描きの層は data-testid で見分ける） */
function splitLayers() {
  const make = () => ({ ...ctx, lineTo:vi.fn(), moveTo:vi.fn(), quadraticCurveTo:vi.fn(), clearRect:vi.fn() });
  const main = make(), preview = make();
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockImplementation(function (this:HTMLCanvasElement) {
    return (this.dataset.testid === 'counter-sign-preview' ? preview : main) as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  return { main, preview };
}

it('🔴 予測点はどの層にも描かず記録にも入れない —— 先端は実際に来た点で止まる（大王 2026-10-29「一跳一跳」）', () => {
  const layers = splitLayers();
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  pen('pointerdown', 100, 120, 1000);
  pen('pointermove', 200, 120, 1016, { predicted:[at(890, 1030)] });
  const predictedX = 890 * 700 / 900;
  const hits = (fn:ReturnType<typeof vi.fn>) => fn.mock.calls.filter(c => Math.abs((c[0] as number) - predictedX) < 0.5).length;
  // 陽性対照: 仮描きの層には先端が実際に描かれている（実際の最後の点 x=200 まで）
  expect(layers.preview.lineTo.mock.calls.some(c => Math.abs((c[0] as number) - 200 * 700 / 900) < 0.5)).toBe(true);
  expect(hits(layers.preview.lineTo)).toBe(0);
  // 先端は実際の最後の点より先へ行かない
  expect(Math.max(...layers.preview.lineTo.mock.calls.map(c => c[0] as number))).toBeLessThanOrEqual(200 * 700 / 900 + 0.5);
  pen('pointerup', 200, 120, 1020);
  expect(hits(layers.main.lineTo)).toBe(0);
  expect(hits(layers.main.quadraticCurveTo)).toBe(0);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  const xs = submit.mock.calls[0][0].strokes[0].map((p:{x:number}) => p.x);
  expect(xs).toHaveLength(2);
  expect(xs.some((x:number) => Math.abs(x - predictedX) < 0.5)).toBe(false);
});

it('🔴 記録する座標・時刻・筆圧は桁を揃える（点が 4 倍でも送信量が後端の 1MB に届かない）', () => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  pen('pointerdown', 101, 103, 1000.123456);
  pen('pointermove', 157, 211, 1016.987654);
  pen('pointerup', 157, 211, 1020);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  for (const p of submit.mock.calls[0][0].strokes[0] as { x:number; y:number; t:number; p:number }[]) {
    expect(String(p.x).split('.')[1]?.length ?? 0, `x=${p.x}`).toBeLessThanOrEqual(1);
    expect(String(p.y).split('.')[1]?.length ?? 0, `y=${p.y}`).toBeLessThanOrEqual(1);
    expect(String(p.t).split('.')[1]?.length ?? 0, `t=${p.t}`).toBeLessThanOrEqual(1);
    expect(String(p.p).split('.')[1]?.length ?? 0, `p=${p.p}`).toBeLessThanOrEqual(3);
  }
});

it('🔴 束ねた点の時刻が前後しても記録の時刻は逆走せず、本体の事件より先へも跳ばない', () => {
  const submit=vi.fn(); render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}/>);
  pen('pointerdown', 100, 120, 1000);
  pen('pointermove', 180, 120, 1100, { coalesced:[at(120, 1050), at(140, 1020), at(160, 9999), at(180, 1080)] });
  pen('pointerup', 180, 120, 1110);
  fireEvent.click(screen.getByTestId('counter-sign-submit'));
  const ts = submit.mock.calls[0][0].strokes[0].map((p:{t:number}) => p.t);
  expect(ts).toEqual([0, 50, 50, 100, 100]);
});

it('🔴 署名欄が出ている間は画面の録画を止め、消えたら戻す（大王 2026-10-16「签名绝对不能卡」）', async () => {
  const { isScreenRecordingPaused } = await import('../../utils/counterScreenPause');
  const view = render(<SignatureFace consentText="合成" busy={false} onSubmit={vi.fn()} onBack={null}/>);
  expect(isScreenRecordingPaused()).toBe(true);
  view.unmount();
  expect(isScreenRecordingPaused()).toBe(false);
});
