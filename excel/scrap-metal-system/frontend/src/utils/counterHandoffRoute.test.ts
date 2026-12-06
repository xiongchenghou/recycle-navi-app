import { describe, expect, it } from 'vitest';
import { HANDOFF_ROUTE_LABEL, resolveHandoffRoute, reuseChipForReason, reuseChipIsReread, type HandoffPreview } from './counterHandoffRoute';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';

/** 大王 2026-12-06「像开盲盒」: 押す前に iPad の道を書く。後端の答えを字に直すだけで、自分では判断しない */
const ok = (over: Partial<HandoffPreview> = {}): HandoffPreview =>
  ({ customerId: 7, testMode: false, eligible: true, reason: null, phonePresent: true, ...over });
const base = { slipType: 'PURCHASE', kind: 'INDIVIDUAL', customerId: 7, testMode: false };

describe('resolveHandoffRoute', () => {
  it('販売は明細だけ・法人は会社名から（答えを待たない）', () => {
    expect(resolveHandoffRoute({ ...base, slipType: 'SALE', preview: null })).toEqual({ route: 'DETAILS' });
    expect(resolveHandoffRoute({ ...base, kind: 'CORPORATE', preview: null })).toEqual({ route: 'COMPANY' });
  });
  it('客を選んでいない（新客・手打ちの名前）は証明書を読む', () => {
    expect(resolveHandoffRoute({ ...base, customerId: null, preview: null })).toEqual({ route: 'SCAN' });
  });
  it('写しが使える老客はそのまま確認・主档に電話が無ければ「電話なし」', () => {
    expect(resolveHandoffRoute({ ...base, preview: ok() })).toEqual({ route: 'CONFIRM' });
    expect(resolveHandoffRoute({ ...base, preview: ok({ phonePresent: false }) })).toEqual({ route: 'CONFIRM', chip: 'NO_PHONE' });
  });
  it('使えない老客は証明書を読む＋理由の小札（4 種）', () => {
    const scan = (reason: string) => resolveHandoffRoute({ ...base, preview: ok({ eligible: false, reason }) });
    expect(scan('FRONT_EXPIRED')).toEqual({ route: 'SCAN', chip: 'EXPIRED' });
    expect(scan('FRONT_EXPIRY_UNKNOWN')).toEqual({ route: 'SCAN', chip: 'EXPIRY_UNKNOWN' });
    expect(scan('MASTER_PROFILE_INCOMPLETE')).toEqual({ route: 'SCAN', chip: 'NO_ADDRESS' });
    expect(scan('NO_STORED_FRONT')).toEqual({ route: 'SCAN', chip: 'UNVERIFIED' });
    expect(scan('MATERIAL_NOT_REVIEWED')).toEqual({ route: 'SCAN', chip: 'UNVERIFIED' });
    expect(scan('SOMETHING_NEW')).toEqual({ route: 'SCAN', chip: 'UNVERIFIED' });
  });
  it('🔴 答えが無い・別の客・別の回（テスト）なら書かない（推測しない・釦は今までの字）', () => {
    expect(resolveHandoffRoute({ ...base, preview: null })).toBeNull();
    expect(resolveHandoffRoute({ ...base, preview: ok({ customerId: 8 }) })).toBeNull();
    expect(resolveHandoffRoute({ ...base, preview: ok({ testMode: true }) })).toBeNull();
  });
});

describe('理由の小札', () => {
  it('使える（理由なし）は小札なし・読んだことの無い写しは「要読取」、他は「要再読取」', () => {
    expect(reuseChipForReason(null)).toBeUndefined();
    expect(reuseChipIsReread('NO_STORED_FRONT')).toBe(false);
    expect(reuseChipIsReread('FRONT_EXPIRED')).toBe(true);
  });
});

describe('釦の字は短く（大王 12-06 卡答 A「精简，不要写过长的整句」）', () => {
  // 開単頁の確認区は 375px 固定で釦の中身は 257px。前置き「OCR へ渡す・」＋小札＋テスト札は日 327px・英 347px で溢れた（Codex #1942・実測）
  it.each([['ja-JP', jaJP], ['zh-CN', zhCN], ['en-US', enUS]] as const)('%s: 道の字に「OCR へ渡す」を前置きしない', (_l, table) => {
    const send = table['counterHandoff.send'];
    for (const key of Object.values(HANDOFF_ROUTE_LABEL)) {
      expect(table[key]).not.toContain(send);
      expect(table[key].length).toBeLessThanOrEqual(13);
    }
  });
});
