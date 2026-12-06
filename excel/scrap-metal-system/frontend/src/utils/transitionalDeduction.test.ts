import { describe, it, expect } from 'vitest';
import {
  hasFullName, deductionReason, deductionApplies,
  deductionRatePercent, computeTransitionalDeduction, decideSlipDeduction,
  isShopSideReason, jstToday, DEDUCTION_TIERS, slipDeductionFace,
} from './transitionalDeduction';

describe('差し引きの門（誰に小札を出すか）', () => {
  it('姓だけは「氏名」として成り立たない', () => {
    expect(hasFullName('田中')).toBe(false);
    expect(hasFullName('小林')).toBe(false);
  });

  it('区切りの空白があるか 4 文字以上なら氏名とみなす（半角も全角も）', () => {
    expect(hasFullName('佐藤 太郎')).toBe(true);
    expect(hasFullName('佐藤　太郎')).toBe(true);
    expect(hasFullName('長谷川陽子')).toBe(true);
  });

  it('空・空白だけは氏名ではない', () => {
    expect(hasFullName(null)).toBe(false);
    expect(hasFullName('   ')).toBe(false);
  });

  it('買家が最優先（こちらが売る相手は仕入ですらない）', () => {
    expect(deductionReason({ salesPartner: true, name: '大西' })).toBe('SALES_PARTNER');
  });

  it('登録番号を持つ相手は外す（適格請求書が出るので会社は損しない）', () => {
    expect(deductionReason({ invoiceRegistration: 'T1234567890123', name: '鈴木' }))
      .toBe('HAS_INVOICE_REGISTRATION');
  });

  it('氏名か住所が欠けていれば対象', () => {
    expect(deductionApplies({ name: '田中', address: '東京都〇〇区1-2-3' })).toBe(true);
    expect(deductionApplies({ name: '佐藤 太郎', address: null })).toBe(true);
  });

  it('両方揃っていれば対象外', () => {
    expect(deductionReason({ name: '佐藤 太郎', address: '東京都〇〇区1-2-3' }))
      .toBe('INFORMATION_PROVIDED');
  });

  it('🔴 電話が無いことは理由にならない（判定に電話を持ち込めない形にしてある）', () => {
    // 電話の欄そのものが DeductionParty に無い。渡そうとしても判定は変わらない
    const party = { name: '佐藤 太郎', address: '東京都〇〇区1-2-3' };
    expect(deductionApplies({ ...party, ...({ phone: '' } as object) })).toBe(false);
  });

  it('顧客が特定できていない伝票は「揃っていない」側へ倒す', () => {
    expect(deductionApplies({ name: '田中', address: null })).toBe(true);
  });
});

describe('控除割合は取引日で引く（令和8年度改正後の 5 段）', () => {
  it('段は 5 つ。3 段（80/50/0）の表はもう古い', () => {
    expect(DEDUCTION_TIERS.map(t => t.ratePercent)).toEqual([80, 70, 50, 30]);
  });

  it.each([
    ['2026-09-17', 80],
    ['2026-09-30', 80],
    ['2026-10-01', 70],
    ['2028-09-30', 70],
    ['2028-10-01', 50],
    ['2030-09-30', 50],
    ['2030-10-01', 30],
    ['2031-09-30', 30],
    ['2031-10-01', 0],
  ])('%s → %i%%', (day, rate) => {
    expect(deductionRatePercent(day)).toBe(rate);
  });

  it('後端が返す "YYYY-MM-DD HH:mm:ss" でも日付だけ見る', () => {
    expect(deductionRatePercent('2026-09-30 23:59:59')).toBe(80);
    expect(deductionRatePercent('2026-10-01 00:00:00')).toBe(70);
  });
});

describe('引く額は方程式で解く（素朴な引き算ではない）', () => {
  it('¥147,515 を 80% で引くと 2,635 円（後端の実測値と同じ）', () => {
    const r = computeTransitionalDeduction(147515, '2026-09-17');
    expect(r.deduction).toBe(2635);
    expect(r.totalAfter).toBe(144880);
    expect(r.taxAfter).toBe(13171);
    expect(r.shortfallPercent).toBe(20);
  });

  it('🔴 素朴な「税 × 不足割合」だと 47 円ずれる', () => {
    const naive = Math.round((147515 * 10) / 110) * 0.2; // 13,410 の 20% = 2,682
    expect(Math.round(naive)).toBe(2682);
    expect(computeTransitionalDeduction(147515, '2026-09-17').deduction).toBe(2635);
  });

  it('引いた後は必ず 5 円の倍数（1 円玉を出さない）', () => {
    for (const total of [5, 1000, 12345, 87655, 147515, 999995]) {
      const r = computeTransitionalDeduction(total, '2026-09-17');
      expect(r.totalAfter % 5).toBe(0);
    }
  });

  it('合計が 0 以下なら何もしない（負の額を「引く」と客の受取が増える）', () => {
    expect(computeTransitionalDeduction(0, '2026-09-17').deduction).toBe(0);
    expect(computeTransitionalDeduction(-3000, '2026-09-17').deduction).toBe(0);
  });

  it('割合が 0% の日（2031-10-01 以降）は引く額がいちばん大きい', () => {
    const late = computeTransitionalDeduction(147515, '2031-10-01');
    const early = computeTransitionalDeduction(147515, '2026-09-17');
    expect(late.deduction).toBeGreaterThan(early.deduction);
    expect(late.shortfallPercent).toBe(100);
  });
});

describe('1 枚の伝票の決定', () => {
  const missing = { name: '田中', address: null };
  const base = {
    party: missing, transactionDate: '2026-09-17',
    totalIncludingTax: 147515, taxAmount: 13410,
  };

  it('🔴 押されていなければ 1 円も動かない —— 記録は「未提供」のまま残る', () => {
    const d = decideSlipDeduction({ ...base, slipType: 'PURCHASE', operatorApplied: false });
    expect(d.infoStatus).toBe('NOT_PROVIDED');
    expect(d.deduction).toBe(0);
    expect(d.totalAmount).toBe(147515);
    expect(d.ratePercent).toBeNull();
  });

  it('押したら実際に減る', () => {
    const d = decideSlipDeduction({ ...base, slipType: 'PURCHASE', operatorApplied: true });
    expect(d.deduction).toBe(2635);
    expect(d.totalAmount).toBe(144880);
    expect(d.taxAmount).toBe(13171);
    expect(d.ratePercent).toBe(80);
  });

  it('売りには掛からない（仕入税額控除の話なので）', () => {
    const d = decideSlipDeduction({ ...base, slipType: 'SALE', operatorApplied: true });
    expect(d.infoStatus).toBe('NOT_APPLICABLE');
    expect(d.totalAmount).toBe(147515);
  });

  it('揃っている客は押しても減らない', () => {
    const d = decideSlipDeduction({
      ...base, party: { name: '佐藤 太郎', address: '東京都〇〇区1-2-3' },
      slipType: 'PURCHASE', operatorApplied: true,
    });
    expect(d.infoStatus).toBe('PROVIDED');
    expect(d.deduction).toBe(0);
  });

  it('買家は押しても減らない', () => {
    const d = decideSlipDeduction({
      ...base, party: { salesPartner: true, name: '大西' },
      slipType: 'PURCHASE', operatorApplied: true,
    });
    expect(d.infoStatus).toBe('NOT_APPLICABLE');
    expect(d.deduction).toBe(0);
  });
});

describe('理由の 2 系統', () => {
  it('当店の都合だけが「既定で引かない」側', () => {
    expect(isShopSideReason('SHOP_BUSY')).toBe(true);
    expect(isShopSideReason('SYSTEM_DOWN')).toBe(true);
    expect(isShopSideReason('SHOP_OTHER')).toBe(true);
    expect(isShopSideReason('CUSTOMER_REFUSED')).toBe(false);
    expect(isShopSideReason('NO_ID_ON_HAND')).toBe(false);
    expect(isShopSideReason(null)).toBe(false);
  });
});

describe('取引日は JST で決める', () => {
  it('UTC では前日でも JST の日付を返す（RDS が UTC・00:00〜09:00 の穴）', () => {
    // 2026-09-17 00:30 JST ＝ 2026-09-16 15:30 UTC
    expect(jstToday(new Date('2026-09-16T15:30:00Z'))).toBe('2026-09-17');
  });
});

describe('小札を出すか（判断を JSX へ書かない）', () => {
  const missing = {
    customerName: '田中', customerAddress: null,
    customerInvoiceRegistration: '', customerIsSalesPartner: false,
  };
  const DAY = '2026-09-17';

  it('揃っていない客には「引ける額」を出す', () => {
    const f = slipDeductionFace(missing, 147515, DAY);
    expect(f).toEqual({ tone: 'available', cut: 2635, rate: 80 });
  });

  it('🔴 登録番号が未取得の間は出さない（番号持ちに一瞬だけ閃いて押せてしまう）', () => {
    expect(slipDeductionFace({ ...missing, customerInvoiceRegistration: undefined }, 147515, DAY))
      .toBeNull();
  });

  it('揃っている客・買家・番号持ちには出さない', () => {
    expect(slipDeductionFace({ ...missing, customerName: '佐藤 太郎', customerAddress: '東京都〇〇区1-2-3' }, 147515, DAY)).toBeNull();
    expect(slipDeductionFace({ ...missing, customerIsSalesPartner: true }, 147515, DAY)).toBeNull();
    expect(slipDeductionFace({ ...missing, customerInvoiceRegistration: 'T1234567890123' }, 147515, DAY)).toBeNull();
  });

  it('売り伝票・作廃には出さない', () => {
    expect(slipDeductionFace({ ...missing, slipType: 'SALE' }, 147515, DAY)).toBeNull();
    expect(slipDeductionFace({ ...missing, visualState: 'void' }, 147515, DAY)).toBeNull();
  });

  it('押した後は引いた額を出す', () => {
    const f = slipDeductionFace(
      { ...missing, applyTransitionalDeduction: true, deductionAmount: 2635, deductionRate: 80 },
      147515, DAY);
    expect(f).toEqual({ tone: 'applied', cut: 2635, rate: 80 });
  });

  it('🔴 固まっていれば、門を通らなくても鍵つきで出し続ける', () => {
    // 印刷後に顧客の住所が埋まっても、この伝票の決定は動かない（裁定 61-2）
    const f = slipDeductionFace({
      customerName: '佐藤 太郎', customerAddress: '東京都〇〇区1-2-3',
      customerInvoiceRegistration: '', deductionAmount: 2635, deductionRate: 80,
      deductionLockedAt: '2026-09-17 10:00:00',
    }, 144880, DAY);
    expect(f).toEqual({ tone: 'locked', cut: 2635, rate: 80 });
  });

  it('引かずに印刷した伝票には見せる物が無い', () => {
    expect(slipDeductionFace({ ...missing, deductionAmount: 0, deductionLockedAt: '2026-09-17 10:00:00' }, 147515, DAY))
      .toBeNull();
  });

  it('合計が 0 の白紙には出さない', () => {
    expect(slipDeductionFace(missing, 0, DAY)).toBeNull();
  });
});
