import { describe, expect, it } from 'vitest';
import {
  COUNTER_CUE_INITIAL_MS, COUNTER_CUE_STRONG_MS, COUNTER_CUE_VOICE_MS,
  counterCueLevel, counterNextActionBlocked, counterNextActionKey, counterNextActionReady,
} from './counterNextAction';

const idle = { serving: true, active: true, busy: false, registrationBusy: false,
  hasError: false, sourceConflict: false, restoring: false };
const ready = { cue: true, scoped: true, blocked: false, disabled: false,
  editing: false, hidden: false, handled: false };

describe('客に案内できる現在の操作', () => {
  it.each(['counter-yes', 'counter-scan-read', 'counter-profile-ok', 'counter-contact-ok',
    'counter-sign-submit', 'counter-details-ok'])('%s は釦の上の 1 行（案内・押せない理由）を持つ', target => {
    expect(counterNextActionKey(target)).toBeTruthy();
  });
  it.each(['counter-edit-save', 'counter-phone-done', 'counter-details-back',
    'counter-sign-clear', 'counter-not-me', 'constructor', '__proto__', 'unknown'])('%s は 1 行を持たない（頁の高さを変えない）', target => {
    expect(counterNextActionKey(target)).toBeNull();
  });
  it('🔴 手の合図は 1 行の有無に関係なく出せる（大王 10-11「所有需要客户点击的按钮」）。押させない釦（cue=false）にだけ出さない', () => {
    expect(counterNextActionReady(ready)).toBe(true);
    expect(counterNextActionReady({ ...ready, cue: false })).toBe(false);
  });
  it('正常な受付中だけ案内できる', () => {
    expect(counterNextActionBlocked(idle)).toBe(false);
    expect(counterNextActionReady(ready)).toBe(true);
  });
  it.each(['busy', 'registrationBusy', 'hasError', 'sourceConflict', 'restoring'] as const)
    ('%s が続く間は案内せず、解消後だけ再開できる', key => {
      expect(counterNextActionBlocked({ ...idle, [key]: true })).toBe(true);
      expect(counterNextActionBlocked({ ...idle, [key]: false })).toBe(false);
    });
  it.each(['serving', 'active'] as const)('%s でない画面には案内しない', key => {
    expect(counterNextActionBlocked({ ...idle, [key]: false })).toBe(true);
  });
  it.each(['blocked', 'disabled', 'editing', 'hidden', 'handled'] as const)
    ('%s の間は主操作でも案内しない', key => {
      expect(counterNextActionReady({ ...ready, [key]: true })).toBe(false);
    });
  it('専用画面以外の既存釦には案内を足さない', () => {
    expect(counterNextActionReady({ ...ready, scoped: false })).toBe(false);
  });
});

describe('青い主釦の強い合図（大王 10-28 草稿 v10・全客同じ）', () => {
  it('押せるようになってから 1 秒で三層、8 秒で強く、16 秒で声（草稿 v10 の時間軸）', () => {
    expect(COUNTER_CUE_INITIAL_MS).toBe(1_000);
    expect(COUNTER_CUE_STRONG_MS).toBe(8_000);
    expect(COUNTER_CUE_VOICE_MS).toBe(16_000);
    expect(counterCueLevel(0)).toBe('off');
    expect(counterCueLevel(999)).toBe('off');
    expect(counterCueLevel(1_000)).toBe('gentle');
    expect(counterCueLevel(7_999)).toBe('gentle');
    expect(counterCueLevel(8_000)).toBe('strong');
    // 声の後も強いまま（それ以上は強めない・声は 1 回だけ）
    expect(counterCueLevel(60_000)).toBe('strong');
  });
  it('押せない間（null）は何も出さない', () => {
    expect(counterCueLevel(null)).toBe('off');
  });
});
