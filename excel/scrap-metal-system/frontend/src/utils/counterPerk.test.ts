import { describe, expect, it } from 'vitest';
import {
  counterPerkTier, perkConfirmCue, perkOpenCue, perkPickTimeoutMs, perkSpecialMinYen,
  PERK_SPECIAL_CONFIRM_MS, PERK_SPECIAL_MIN_YEN, PERK_SPECIAL_OPEN_MS, PERK_SPECIAL_PICK_TIMEOUT_MS,
  type CounterPerkChoice,
} from './counterPerk';
import { CUES } from './counterPageVoice';
import { pcPerkAnnounce, PC_PERK_GENERIC } from './counterPerkPcVoice';

const purchase = (total: string, extra: Record<string, unknown> = {}) => JSON.stringify({
  items: [{ name: '銅', amount: total }], total, summary: { slipType: 'PURCHASE', taxRate: '10' }, ...extra,
});

describe('🔴 特典の下限は後台の値（V185・大王 2026-10-28「做成后台可调」・10 万円）', () => {
  it('下限 10 万: ¥100,000 ちょうどは special・¥99,999 は self・¥4,999 は none', () => {
    expect(counterPerkTier(purchase('¥100,000'), false, 100_000)).toBe('special');
    expect(counterPerkTier(purchase('¥99,999'), false, 100_000)).toBe('self');
    expect(counterPerkTier(purchase('¥50,000'), false, 100_000)).toBe('self');
    expect(counterPerkTier(purchase('¥4,999'), false, 100_000)).toBe('none');
  });

  it('盆の値を使う。盆が無い・値が無い・変な値なら 10 万円（読めないから飲み物を出さない、にはしない・大王 10-28 晚）', () => {
    expect(perkSpecialMinYen({ specialMinYen: 100_000 })).toBe(100_000);
    expect(perkSpecialMinYen({ specialMinYen: 30_000 })).toBe(30_000);
    expect(perkSpecialMinYen(null)).toBe(100_000);
    expect(perkSpecialMinYen(undefined)).toBe(100_000);
    expect(perkSpecialMinYen({})).toBe(100_000);
    expect(perkSpecialMinYen({ specialMinYen: 0 })).toBe(100_000);
    expect(perkSpecialMinYen({ specialMinYen: 4_999 })).toBe(100_000);
    expect(perkSpecialMinYen({ specialMinYen: 12_345.5 })).toBe(100_000);
    // 読めないときも 10 万円: ¥60,000 はふだんの飲み物・¥100,000 は特典
    expect(counterPerkTier(purchase('¥60,000'), false, perkSpecialMinYen(null))).toBe('self');
    expect(counterPerkTier(purchase('¥100,000'), false, perkSpecialMinYen(null))).toBe('special');
  });
});

describe('counterPerkTier — 下限を渡さなければ 10 万円（大王 2026-10-28 晚）', () => {
  it('¥100,000 ちょうどから special・¥99,999 と ¥50,000 は self・¥4,999 は none', () => {
    expect(PERK_SPECIAL_MIN_YEN).toBe(100_000);
    expect(counterPerkTier(purchase('¥100,000'))).toBe('special');
    expect(counterPerkTier(purchase('¥1,234,567'))).toBe('special');
    expect(counterPerkTier(purchase('¥99,999'))).toBe('self');
    expect(counterPerkTier(purchase('¥50,000'))).toBe('self');
    expect(counterPerkTier(purchase('¥5,000'))).toBe('self');
    expect(counterPerkTier(purchase('¥4,999'))).toBe('none');
  });

  it('続き伝票は束の合計で決める', () => {
    expect(counterPerkTier(purchase('¥120,000', {
      slips: [{ seq: 1, itemCount: 1, total: '¥60,000' }, { seq: 2, itemCount: 1, total: '¥60,000' }],
    }))).toBe('special');
  });

  it('販売・読めない便は none（飲み物の案内と同じ口径）', () => {
    expect(counterPerkTier(JSON.stringify({ mode: 'SALE', total: '¥90,000', summary: { slipType: 'SALE' } }))).toBe('none');
    expect(counterPerkTier(JSON.stringify({ total: '¥90,000' }))).toBe('none');
    expect(counterPerkTier('{壊れた')).toBe('none');
    expect(counterPerkTier(null)).toBe('none');
  });

  it('法人の快速は買取とみなす', () => {
    const quick = JSON.stringify({ items: [{ name: '銅' }], total: '¥190,000' });
    expect(counterPerkTier(quick)).toBe('none');
    expect(counterPerkTier(quick, true)).toBe('special');
  });
});

describe('特典の声', () => {
  it('開き: 全部飲み物なら「お飲み物」・他が混じれば「品」。どちらも「大切なお取引」から入る', () => {
    expect(perkOpenCue(true)).toBe('p17_special_open');
    expect(perkOpenCue(false)).toBe('p17_special_open_item');
    expect(CUES.p17_special_open.ja.phrase).toMatch(/^大切なお取引をありがとうございます。.*お飲み物/);
    expect(CUES.p17_special_open_item.ja.phrase).toMatch(/^大切なお取引をありがとうございます。.*品/);
    expect(CUES.p17_special_open_item.ja.phrase).not.toMatch(/飲み物/);
    expect(CUES.p17_special_open_item.en.phrase).not.toMatch(/drink/i);
  });

  const cases: [CounterPerkChoice, boolean | undefined, boolean, 'CASH' | 'SLIP', string | null][] = [
    ['PICK', true, false, 'CASH', 'p17_special_ok_cash'],
    ['PICK', true, false, 'SLIP', 'p17_special_ok_slip'],
    ['PICK', false, true, 'CASH', 'p17_special_ok_item_cash'],
    ['PICK', false, true, 'SLIP', 'p17_special_ok_item_slip'],
    ['OMAKASE', undefined, true, 'CASH', 'p17_special_ok_cash'],
    ['OMAKASE', undefined, false, 'SLIP', 'p17_special_ok_item_slip'],
    ['DECLINED', undefined, true, 'CASH', 'p17_special_no_cash'],
    ['DECLINED', undefined, false, 'SLIP', 'p17_special_no_slip'],
    [null, true, true, 'CASH', null],
  ];
  it.each(cases)('選んだ後: %s・飲み物=%s・開き飲み物=%s・%s → %s', (choice, pickedIsDrink, openAllDrink, pay, want) => {
    expect(perkConfirmCue({ choice, pickedIsDrink, openAllDrink, pay })).toBe(want);
  });

  it('PICK で分類が分からない（pickedIsDrink 無し）は「お品物」—— 飲み物と言い切らない', () => {
    expect(perkConfirmCue({ choice: 'PICK', openAllDrink: true, pay: 'CASH' })).toBe('p17_special_ok_item_cash');
  });

  it('🔴 現金だけ「代金」を言う・品の句は飲み物と言わない', () => {
    for (const c of ['p17_special_ok_cash', 'p17_special_ok_item_cash', 'p17_special_no_cash'] as const) {
      expect(CUES[c].ja.phrase).toMatch(/伝票と代金/);
      expect(CUES[c].en.phrase).toMatch(/payment/);
    }
    for (const c of ['p17_special_ok_slip', 'p17_special_ok_item_slip', 'p17_special_no_slip'] as const) {
      expect(CUES[c].ja.phrase).not.toMatch(/代金|お金/);
      expect(CUES[c].en.phrase).not.toMatch(/payment/);
    }
    for (const c of ['p17_special_ok_item_cash', 'p17_special_ok_item_slip', 'p17_special_no_cash', 'p17_special_no_slip'] as const) {
      expect(CUES[c].ja.phrase).not.toMatch(/飲み物/);
      expect(CUES[c].en.phrase).not.toMatch(/drink/i);
    }
  });

  it('計時: 選んだ後の画面は一番長い声（約 5.8 秒）より長く出す', () => {
    expect(PERK_SPECIAL_OPEN_MS).toBe(4_000);
    expect(PERK_SPECIAL_PICK_TIMEOUT_MS).toBe(10_000);
    expect(PERK_SPECIAL_CONFIRM_MS).toBeGreaterThanOrEqual(6_000);
  });
});

describe('PC の声（日本語だけ）', () => {
  it('選んだ特典に名前の声があればそれ・無ければ「お客様が、特典をお選びです。」', () => {
    expect(pcPerkAnnounce({ choice: 'PICK', perkId: 7, nameVoiceStatus: 'READY' })).toEqual({ kind: 'name', perkId: 7 });
    for (const st of ['NONE', 'PENDING', 'FAILED', null] as const) {
      expect(pcPerkAnnounce({ choice: 'PICK', perkId: 7, nameVoiceStatus: st })).toEqual({ kind: 'generic', ...PC_PERK_GENERIC });
    }
    expect(PC_PERK_GENERIC.phrase).toBe('お客様が、特典をお選びです。');
    expect(PC_PERK_GENERIC.url).toMatch(/pc-voice-perk-generic-ja\.mp3/);
  });

  it('おまかせ・結構です・時間切れは言わない', () => {
    for (const choice of ['OMAKASE', 'DECLINED', null] as const) {
      expect(pcPerkAnnounce({ choice, perkId: 7, nameVoiceStatus: 'READY' })).toBeNull();
    }
  });
});

describe('🔴 盆の秒数は後台の値（V226・大王 2026-11-23「下拉选秒数」）', () => {
  it('後台の秒数を ms にする', () => {
    expect(perkPickTimeoutMs({ pickTimeoutSec: 30 })).toBe(30_000);
    expect(perkPickTimeoutMs({ pickTimeoutSec: 60 })).toBe(60_000);
  });
  it('読めない・古い後端・5〜120 秒の外・小数は 10 秒（盆を出さない、にはしない）', () => {
    for (const tray of [null, undefined, {}, { pickTimeoutSec: 0 }, { pickTimeoutSec: 4 }, { pickTimeoutSec: 121 }, { pickTimeoutSec: 12.5 }]) {
      expect(perkPickTimeoutMs(tray as never)).toBe(PERK_SPECIAL_PICK_TIMEOUT_MS);
    }
    expect(PERK_SPECIAL_PICK_TIMEOUT_MS).toBe(10_000);
  });
});
