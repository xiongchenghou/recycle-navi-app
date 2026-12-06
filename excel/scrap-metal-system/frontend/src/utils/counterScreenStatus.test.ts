import { describe, expect, it } from 'vitest';
import type { ScreenStatus } from '../api/counterScreen';
import { bannerFace, formatGb, formatSigningClock, nextSigningSince, parseQuotaGb, usageTone, watchBadge } from './counterScreenStatus';

const GB = 1024 ** 3;
const st = (p: Partial<ScreenStatus>): ScreenStatus => ({
  state: 'RECORDING', enabled: true, usedBytes: 0, quotaBytes: 2 * GB, percent: 0, warn: false, retentionHours: 48, ...p,
});

describe('OCR 画面の録画：画面に何を出すか（草稿 v1）', () => {
  it('90% 未満は横幅を出さない・90% で琥珀・上限で赤', () => {
    expect(bannerFace(st({ percent: 89 }))).toBeNull();
    expect(bannerFace(st({ percent: 92, warn: true }))).toEqual({ level: 'warn', percent: 92 });
    expect(bannerFace(st({ state: 'FULL', percent: 103, warn: true }))).toEqual({ level: 'full', percent: 100 });
  });
  it('管理者が止めている間は、容量が満ちていても横幅を出さない', () => {
    expect(bannerFace(st({ state: 'DISABLED', enabled: false, percent: 100, warn: true }))).toBeNull();
    expect(bannerFace(null)).toBeNull();
  });
  it('観覧窓の札と幕', () => {
    expect(watchBadge(st({}))).toBe('recording');
    expect(watchBadge(st({ state: 'FULL' }))).toBe('full');
    expect(watchBadge(st({ state: 'DISABLED', enabled: false }))).toBe('off');
    expect(watchBadge(null)).toBe('unknown');
  });
  it('帯の色', () => {
    expect(usageTone(st({ percent: 50 }))).toBe('ok');
    expect(usageTone(st({ percent: 90, warn: true }))).toBe('warn');
    expect(usageTone(st({ state: 'FULL', percent: 100 }))).toBe('full');
  });
  it('容量の入力は 0.1〜100 GB だけ通す', () => {
    expect(parseQuotaGb('2')).toBe(2 * GB);
    expect(parseQuotaGb('0.1')).toBe(Math.round(0.1 * GB));
    expect(parseQuotaGb('0.05')).toBeNull();
    expect(parseQuotaGb('101')).toBeNull();
    expect(parseQuotaGb('')).toBeNull();
    expect(parseQuotaGb('abc')).toBeNull();
  });
  it('GB の表記', () => {
    expect(formatGb(0.42 * GB)).toBe('0.42 GB');
    expect(formatGb(12.34 * GB)).toBe('12.3 GB');
  });
});

describe('観る側の「署名中」', () => {
  const sign = { type: 5, data: { tag: 'signing', payload: {} } };
  const end = { type: 5, data: { tag: 'signing-end', payload: {} } };
  it('印で入り、終わりの印か全体スナップショットで抜ける', () => {
    expect(nextSigningSince(null, [sign], 1000)).toBe(1000);
    expect(nextSigningSince(1000, [sign], 5000)).toBe(1000); // 入った時刻は動かさない
    expect(nextSigningSince(1000, [{ type: 5, data: { tag: 'heartbeat' } }], 5000)).toBe(1000);
    expect(nextSigningSince(1000, [end], 5000)).toBeNull();
    expect(nextSigningSince(1000, [{ type: 2 }], 5000)).toBeNull();
    expect(nextSigningSince(null, [{ type: 3 }], 5000)).toBeNull();
  });
  it('秒は 0:SS で跳ねる', () => {
    expect(formatSigningClock(0)).toBe('0:00');
    expect(formatSigningClock(12_900)).toBe('0:12');
    expect(formatSigningClock(75_000)).toBe('1:15');
    expect(formatSigningClock(-5)).toBe('0:00');
  });
});
