import { describe, expect, it } from 'vitest';
import { scaleRestBandView } from './scaleRestBand';
import type { RailWeighing } from './railCheckout';

// 元の配置の秤台条の灰の条（大王 11-19 旧版草稿 Q1「A」・Q2）。数は伝票の明細だけから（秤の読み値は使わない）
const w = (over: Partial<RailWeighing> = {}): RailWeighing => ({
  gross: 1200, tare: 200, deduct: 12.5, net: [{ unit: 'kg', quantity: 987.5 }], lines: 2, source: { scale: 1, manual: 1 }, ...over,
});

describe('scaleRestBandView', () => {
  it('直せる伝票（rest）は「もう一度量る」あり・鎖定（locked）は無し', () => {
    expect(scaleRestBandView(w(), 'rest').wake).toBe(true);
    expect(scaleRestBandView(w(), 'locked').wake).toBe(false);
  });

  it('読み値の格は kg の正味。他の単位は moreNet へ（式の後ろに足す）', () => {
    const v = scaleRestBandView(w({ net: [{ unit: '本', quantity: 4 }, { unit: 'kg', quantity: 987.5 }] }), 'rest');
    expect(v.net).toEqual({ unit: 'kg', quantity: 987.5 });
    expect(v.moreNet).toEqual([{ unit: '本', quantity: 4 }]);
  });

  it('kg が無ければ最初の単位・明細が空なら 0 kg', () => {
    expect(scaleRestBandView(w({ net: [{ unit: '台', quantity: 3 }] }), 'rest').net).toEqual({ unit: '台', quantity: 3 });
    const empty = scaleRestBandView(w({ net: [] }), 'locked');
    expect(empty.net).toEqual({ unit: 'kg', quantity: 0 });
    expect(empty.moreNet).toEqual([]);
  });

  it('② 小秤の単: 直せる伝票（rest）だけ「手入力 N 回」を持つ・鎖定や渡さない時は null', () => {
    expect(scaleRestBandView(w(), 'rest', { typed: 3 }).small).toEqual({ typed: 3 });
    expect(scaleRestBandView(w(), 'locked', { typed: 3 }).small).toBeNull();
    expect(scaleRestBandView(w(), 'rest').small).toBeNull();
  });

  it('来源・行数・総重量・皮重・引きはそのまま渡す（開き直した伝票の来源 null も）', () => {
    const v = scaleRestBandView(w({ source: null }), 'rest');
    expect([v.gross, v.tare, v.deduct, v.lines, v.source]).toEqual([1200, 200, 12.5, 2, null]);
  });
});
