import { describe, expect, it } from 'vitest';
import {
  priceNotifyChipSeatFree,
  NO_PRICE_NOTIFY, PRICE_NOTIFY_SHOWN_AFTER_MS, PRICE_NOTIFY_TEXT_VERSION, initialPriceNotifySwitch, latchPriceNotify, priceNotifyCanToggle, priceNotifyCardOn,
  priceNotifyChipOn, priceNotifyCovered, priceNotifyFailed, priceNotifyFor, priceNotifyLine, priceNotifyPopCanToggle, priceNotifyPopLine,
  priceNotifyPressed, priceNotifyResultUnknown, priceNotifySettled, type PriceNotifyLatch,
} from './counterPriceNotify';

const ASK = { mode: 'ASK' as const, state: 'NONE', phoneMasked: '090-****-0123' };
const CHIP = { mode: 'CHIP' as const, state: 'ON', phoneMasked: '080-****-2222' };

describe('306 第③便: 受付ごとに出し方を覚える', () => {
  it('最初に来た ASK／CHIP を覚える・null は覚えない', () => {
    const a = latchPriceNotify(NO_PRICE_NOTIFY, 's1', null);
    expect(a.mode).toBeNull();
    expect(a.sessionId).toBe('s1');
    const b = latchPriceNotify(a, 's1', ASK);
    expect(b).toEqual({ sessionId: 's1', mode: 'ASK', phoneMasked: '090-****-0123', serverState: 'NONE' });
  });

  it('🔴 同じ受付の間は入れ替えない（5 秒より前に ON → 後端は CHIP と言うがカードのまま＝裁定 111）', () => {
    const asked = latchPriceNotify(NO_PRICE_NOTIFY, 's1', ASK);
    expect(latchPriceNotify(asked, 's1', CHIP)).toBe(asked);
    expect(latchPriceNotify(asked, 's1', null)).toBe(asked);
    const chip = latchPriceNotify(NO_PRICE_NOTIFY, 's1', CHIP);
    expect(latchPriceNotify(chip, 's1', ASK).mode).toBe('CHIP');
  });

  it('🔴 受付が替わったら前の客の答えを使わない', () => {
    const asked = latchPriceNotify(NO_PRICE_NOTIFY, 's1', ASK);
    expect(latchPriceNotify(asked, 's2', null)).toEqual({ ...NO_PRICE_NOTIFY, sessionId: 's2' });
    expect(priceNotifyFor(asked, 's2')).toBe(NO_PRICE_NOTIFY);
    expect(priceNotifyFor(asked, null)).toBe(NO_PRICE_NOTIFY);
    expect(priceNotifyFor({ ...asked, sessionId: null } as PriceNotifyLatch, undefined)).toBe(NO_PRICE_NOTIFY);
    expect(priceNotifyFor(asked, 's1')).toBe(asked);
  });

  it('知らない mode は出さない扱い', () => {
    expect(latchPriceNotify(NO_PRICE_NOTIFY, 's1', { mode: null, state: 'ON', phoneMasked: null }).mode).toBeNull();
  });
});

describe('306 第③便: いまの画面で出すか', () => {
  const ask = latchPriceNotify(NO_PRICE_NOTIFY, 's1', ASK);
  const chip = latchPriceNotify(NO_PRICE_NOTIFY, 's1', CHIP);
  it('カードは確定して待つ間・ASK・販売でないときだけ', () => {
    expect(priceNotifyCardOn({ latch: ask, awaitingPc: true, sale: false })).toBe(true);
    expect(priceNotifyCardOn({ latch: ask, awaitingPc: false, sale: false })).toBe(false);
    expect(priceNotifyCardOn({ latch: ask, awaitingPc: true, sale: true })).toBe(false);
    expect(priceNotifyCardOn({ latch: chip, awaitingPc: true, sale: false })).toBe(false);
    expect(priceNotifyCardOn({ latch: NO_PRICE_NOTIFY, awaitingPc: true, sale: false })).toBe(false);
  });
  it('札は CHIP の客だけ・待つ間だけ', () => {
    expect(priceNotifyChipOn({ latch: chip, awaitingPc: true, sale: false })).toBe(true);
    expect(priceNotifyChipOn({ latch: chip, awaitingPc: false, sale: false })).toBe(false);
    expect(priceNotifyChipOn({ latch: ask, awaitingPc: true, sale: false })).toBe(false);
  });
  it('🔴 特典・機台・飲み物の大枠に覆われている間は「聞いた」を数えない', () => {
    const none = { perkOverlayOpen: false, slotStageVisible: false, drinkBigBox: false };
    expect(priceNotifyCovered(none)).toBe(false);
    expect(priceNotifyCovered({ ...none, perkOverlayOpen: true })).toBe(true);
    expect(priceNotifyCovered({ ...none, slotStageVisible: true })).toBe(true);
    expect(priceNotifyCovered({ ...none, drinkBigBox: true })).toBe(true);
  });
});

describe('306 第③便: スイッチ（OFF から・書けたときだけ ON）', () => {
  it('初めは OFF。サーバが ON と言った受付（送り直しの後に戻った）は ON', () => {
    expect(initialPriceNotifySwitch('NONE')).toEqual({ value: false, phase: 'idle', failedTo: null });
    expect(initialPriceNotifySwitch(null).value).toBe(false);
    expect(initialPriceNotifySwitch('ON').value).toBe(true);
    expect(priceNotifyLine(initialPriceNotifySwitch('NONE'))).toBe('off');
  });

  it('🔴 押したら保存中（まだ ON ではない）・保存中は押せない', () => {
    const p = priceNotifyPressed(initialPriceNotifySwitch('NONE'))!;
    expect(p.want).toBe(true);
    expect(p.next.value).toBe(false);
    expect(priceNotifyLine(p.next)).toBe('saving');
    expect(priceNotifyCanToggle(p.next)).toBe(false);
    expect(priceNotifyPressed(p.next)).toBeNull();
  });

  it('🔴 サーバが書けたときだけ ON・違う答えなら書けなかった扱い（値はサーバのまま）', () => {
    expect(priceNotifySettled(true, 'ON')).toEqual({ value: true, phase: 'idle', failedTo: null });
    expect(priceNotifyLine(priceNotifySettled(true, 'ON'))).toBe('on');
    const notWritten = priceNotifySettled(true, 'NONE');
    expect(notWritten).toEqual({ value: false, phase: 'fail', failedTo: true });
    expect(priceNotifyLine(notWritten)).toBe('failOn');
    expect(priceNotifySettled(false, 'OFF')).toEqual({ value: false, phase: 'idle', failedTo: null });
    expect(priceNotifyLine(priceNotifySettled(false, 'ON'))).toBe('failOff');
  });

  it('🔴 失敗は押す前の値へ戻して赤い一行・もう一度押せる', () => {
    const before = initialPriceNotifySwitch('NONE');
    const f = priceNotifyFailed(before, true);
    expect(f).toEqual({ value: false, phase: 'fail', failedTo: true });
    expect(priceNotifyCanToggle(f)).toBe(true);
    expect(priceNotifyPressed(f)!.want).toBe(true);
  });

  it('結果が分からない失敗だけ読み直す（応答のある失敗は読み直さない）', () => {
    expect(priceNotifyResultUnknown({ code: 'ECONNABORTED' })).toBe(true);
    expect(priceNotifyResultUnknown({ code: 'ERR_NETWORK' })).toBe(true);
    expect(priceNotifyResultUnknown({ request: {} })).toBe(true);
    expect(priceNotifyResultUnknown({ response: { status: 409 }, request: {} })).toBe(false);
    expect(priceNotifyResultUnknown(new Error('x'))).toBe(false);
    expect(priceNotifyResultUnknown(null)).toBe(false);
  });

  it('札の小窓は止めるだけ（止めた後は「止めました」・ON へは戻せない）', () => {
    const on = initialPriceNotifySwitch('ON');
    expect(priceNotifyPopLine(on)).toBe('hint');
    expect(priceNotifyPopCanToggle(on)).toBe(true);
    const saving = priceNotifyPressed(on)!;
    expect(saving.want).toBe(false);
    expect(priceNotifyPopLine(saving.next)).toBe('saving');
    expect(priceNotifyPopCanToggle(saving.next)).toBe(false);
    const stopped = priceNotifySettled(false, 'OFF');
    expect(priceNotifyPopLine(stopped)).toBe('stopped');
    expect(priceNotifyPopCanToggle(stopped)).toBe(false);
    const failed = priceNotifyFailed(on, false);
    expect(priceNotifyPopLine(failed)).toBe('fail');
    expect(priceNotifyPopCanToggle(failed)).toBe(true);
  });

  it('文言の版は後端と同じ字', () => {
    expect(PRICE_NOTIFY_TEXT_VERSION).toBe('price-notify-v1');
  });
});

describe('priceNotifyChipSeatFree', () => {
  it('札は見出しの席が空いているときだけ（帯が居れば出さない＝111）', () => {
    expect(priceNotifyChipSeatFree({ chipOn: true, asideTaken: false })).toBe(true);
    expect(priceNotifyChipSeatFree({ chipOn: true, asideTaken: true })).toBe(false);
    expect(priceNotifyChipSeatFree({ chipOn: false, asideTaken: false })).toBe(false);
  });
});

describe('306 第③便: 「聞いた」に数えるのはカードが隠れずに 5 秒（大王 Q2）', () => {
  const SOURCE = import.meta.glob('../components/counter/CounterPriceNotify.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  it('定数は 5000ms', () => {
    expect(PRICE_NOTIFY_SHOWN_AFTER_MS).toBe(5000);
  });
  it('カードの計時はこの定数を使う（数字を直書きしない）', () => {
    const src = Object.values(SOURCE)[0] ?? '';
    expect(Object.keys(SOURCE)).toHaveLength(1);
    expect(src.length).toBeGreaterThan(1000);
    expect(src).toMatch(/setTimeout\(\(\) => onShownRef\.current\(\), PRICE_NOTIFY_SHOWN_AFTER_MS\)/);
  });
});
