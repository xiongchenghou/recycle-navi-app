import { describe, it, expect } from 'vitest';
import { capSeconds, describeCounterTimings, longPollIsDerivedFromOffline } from './counterTimings';
import type { CounterTimings } from '../api/counter';

const PROD: CounterTimings = {
  sessionExpiresMinutes: 10,
  offlineAfterSeconds: 40,
  longPollCapMillis: 35_000,
};

describe('受付端末の秒数を画面の言葉へ直す', () => {
  it('3 行とも「数字」と「それが何の数字か」を対で持つ（数字だけ並べない）', () => {
    const rows = describeCounterTimings(PROD);
    expect(rows).toHaveLength(3);
    for (const r of rows) {
      expect(r.value, `${r.key} の値が数字でない`).toBeTypeOf('number');
      expect(r.labelKey).toMatch(/^counterDevice\.timing\./);
      expect(r.hintKey, `${r.key} に「何の数字か」が無い`).toMatch(/Hint$/);
    }
  });

  it('現場が困る順に並べる（切れた → 離線 → 遅い）', () => {
    expect(describeCounterTimings(PROD).map((r) => r.key)).toEqual(['expires', 'offline', 'longPoll']);
  });

  it('本番の設定（10 分 / 40 秒 / 上限 35 秒）がそのまま出る', () => {
    const [expires, offline, longPoll] = describeCounterTimings(PROD);
    expect(expires.value).toBe(10);
    expect(offline.value).toBe(40);
    expect(longPoll.value).toBe(35);
  });

  it('🔴 上限のミリ秒は切り捨て —— 「これ以上待たない」を多めに見せない', () => {
    expect(capSeconds(35_999)).toBe(35);
    expect(capSeconds(1_000)).toBe(1);
    expect(capSeconds(999)).toBe(0);
  });
});

describe('長ポーリングの上限が離線判定から導かれているか', () => {
  it('本番の値では導かれている（35s < 40s）', () => {
    expect(longPollIsDerivedFromOffline(PROD)).toBe(true);
  });

  it('🔴 上限が離線判定に達していたら「導かれている」と言わない —— 言うと嘘の説明になる', () => {
    expect(longPollIsDerivedFromOffline({ ...PROD, longPollCapMillis: 40_000 })).toBe(false);
    expect(longPollIsDerivedFromOffline({ ...PROD, longPollCapMillis: 60_000 })).toBe(false);
  });

  it('後端が安全代を変えても前端は壊れない（式を写していない）', () => {
    // 安全代 10 秒でも 1 秒でも「導かれている」は成立する
    expect(longPollIsDerivedFromOffline({ ...PROD, longPollCapMillis: 30_000 })).toBe(true);
    expect(longPollIsDerivedFromOffline({ ...PROD, longPollCapMillis: 39_000 })).toBe(true);
  });
});

/* 大王 2026-09-26 00:2x「默认3分钟，后台可调节」: 受付の無操作タイムアウトは画面で変えられる（V121）。 */
import { describeCounterTimings as describeForEdit, parseIdleMinutesInput } from './counterTimings';

describe('受付の無操作タイムアウトの入力', () => {
  it('1〜60 の整数だけ受け取る（全角数字も）', () => {
    expect(parseIdleMinutesInput('3')).toBe(3);
    expect(parseIdleMinutesInput(' 60 ')).toBe(60);
    expect(parseIdleMinutesInput('５')).toBe(5);
  });

  it('範囲外・小数・空・文字は null（保存させない）', () => {
    for (const bad of ['0', '61', '2.5', '', 'abc', '-3']) {
      expect(parseIdleMinutesInput(bad), bad).toBeNull();
    }
  });

  it('画面で変えられるのは受付のタイムアウトの行だけ（離線・待つ上限はサーバの設定のまま）', () => {
    const rows = describeForEdit({ sessionExpiresMinutes: 3, offlineAfterSeconds: 40, longPollCapMillis: 25000 });
    expect(rows.filter((r) => r.editable).map((r) => r.key)).toEqual(['expires']);
  });
});
