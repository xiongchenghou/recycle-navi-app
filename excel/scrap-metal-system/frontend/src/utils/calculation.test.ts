import { describe, it, expect } from 'vitest';
import {
  calcDustDeduction,
  calcNetWeight,
  calcItemAmount,
  calcTax,
  calculateLine,
  calcSaleTax,
  calcSlipTotals,
  calcDustRateFromDeduction,
  fiveYenRoundingCut,
  roundAdjustmentAmount,
} from './calculation';

/**
 * 後端 SlipServiceCalculationTest と同一のケースを前端でも固定する。
 * 金額計算は前後端で1円もズレてはならない。
 */

describe('calcDustDeduction — ダスト引 = Round(基礎重量×率/100, 2)', () => {
  it('233kg × 5% = 11.65', () => {
    expect(calcDustDeduction(233, 5, 0)).toBe(11.65);
  });
  it('123.4kg × 3% = 3.70 (3.702 → 四捨五入)', () => {
    expect(calcDustDeduction(123.4, 3, 0)).toBe(3.7);
  });
  it('23.5kg × 3% = 0.71 (0.705 の .5 境界は HALF_UP)', () => {
    // 浮動小数点では 0.705×100 = 70.4999... になるため fixFloat が必須
    expect(calcDustDeduction(23.5, 3, 0)).toBe(0.71);
  });
  it('ダスト率0 → 0', () => {
    expect(calcDustDeduction(100, 0, 0)).toBe(0);
  });
  it('負のダスト率 → 0', () => {
    expect(calcDustDeduction(100, -5, 0)).toBe(0);
  });

  // 🔴 丸めは一回だけ。後端 SlipServiceCalculationTest#testDustDeductionIsRoundedOnlyOnce と同じ表 ——
  // 片方だけ変えないこと。かつて後端は scale 4 → scale 2 の二段で、1 行目は画面 ¥95,480 / DB ¥95,475 に割れた。
  // 単価 100・買い(5円取整あり)。右端は二段だった頃の後端のダスト引。
  it.each([
    // 総重量, 率,  ダスト引, 正味,   金額      // 二段
    [1010.9, 5.55, 56.1, 954.8, 95480],     // 56.11 → ¥95,475
    [313.3, 5.15, 16.13, 297.17, 29715],    // 16.14
    [348.3, 7.65, 26.64, 321.66, 32165],    // 26.65
    [333.6, 4.9985, 16.67, 316.93, 31690],  // 16.68（kg から逆算した 4 桁の率）
  ])('%skg × 率 %s → ダスト %s / 正味 %s / ¥%s（二段丸めにならない）', (gross, rate, dust, net, amount) => {
    expect(calculateLine(gross, 0, rate, 0, 100, true)).toEqual({ dustDeduction: dust, netWeight: net, amount });
  });
});

/**
 * kg から率への逆算。現場は「この山は 50kg くらい泥」と重さで見当をつけることがある。
 *
 * 守るべき性質は 1 つ: <b>逆算した率で kg を計算し直すと、入れた kg に戻る</b>こと。
 * 保存されるのは率のまま（kg は派生値）なので、ここが閉じていないと
 * 打った数字と伝票に載る数字が食い違う。
 */
describe('calcDustRateFromDeduction — kg から率を逆算（往復が閉じること）', () => {
  it('割り切れる場合: 1000kg のうち 120kg → 12%', () => {
    expect(calcDustRateFromDeduction(1000, 120)).toBe(12);
  });

  it('割り切れない場合でも往復する: 900kg のうち 100kg', () => {
    const rate = calcDustRateFromDeduction(900, 100);
    expect(rate).toBe(11.1111);
    // 逆算した率で計算し直すと、入れた 100kg に戻る
    expect(calcDustDeduction(900, rate, 0)).toBe(100);
  });

  it('循環小数でも往復する: 333kg のうち 50kg', () => {
    const rate = calcDustRateFromDeduction(333, 50);
    expect(calcDustDeduction(333, rate, 0)).toBe(50);
  });

  it('小さい基礎重量でも往復する: 7kg のうち 1kg', () => {
    const rate = calcDustRateFromDeduction(7, 1);
    expect(calcDustDeduction(7, rate, 0)).toBe(1);
  });

  it('小数の基礎重量でも往復する: 123.4kg のうち 3.7kg', () => {
    const rate = calcDustRateFromDeduction(123.4, 3.7);
    expect(calcDustDeduction(123.4, rate, 0)).toBe(3.7);
  });

  it('全部ダスト → 100%', () => {
    expect(calcDustRateFromDeduction(500, 500)).toBe(100);
  });

  it('基礎重量を超える kg でも率は 100% で頭打ち（後端 MAX_DUST_RATE と同じ域）', () => {
    expect(calcDustRateFromDeduction(100, 150)).toBe(100);
  });

  it('基礎重量 0 → 0（ゼロ除算を作らない）', () => {
    expect(calcDustRateFromDeduction(0, 50)).toBe(0);
  });

  it('kg が 0 / 負 → 0', () => {
    expect(calcDustRateFromDeduction(100, 0)).toBe(0);
    expect(calcDustRateFromDeduction(100, -5)).toBe(0);
  });
});

describe('calcNetWeight — 正味 = 総 - 皮 - ダスト - 重量引（負は0にクランプ）', () => {
  it('100 - 20 - 4 - 6 = 70', () => {
    expect(calcNetWeight(100, 20, 4, 6)).toBe(70);
  });
  it('皮重 > 総重量 → 0 (後端は保存拒否、前端は0表示)', () => {
    expect(calcNetWeight(50, 100, 0, 0)).toBe(0);
  });
});

describe('calcItemAmount — 金額 = FLOOR(正味×単価)', () => {
  it('100kg × 120円 = 12000', () => {
    expect(calcItemAmount(100, 120)).toBe(12000);
  });
  it('99.9kg × 333円 = 33266 (33266.7 切り捨て)', () => {
    expect(calcItemAmount(99.9, 333)).toBe(33266);
  });
  it('0.29kg × 100円 = 29 (浮動小数点 28.999...996 を補正 — 後端BigDecimalと一致)', () => {
    expect(calcItemAmount(0.29, 100)).toBe(29);
  });
  it('切り捨てであり四捨五入ではない: 10.9 → 10', () => {
    expect(calcItemAmount(1.09, 10)).toBe(10);
  });
  it('applyFiveYenRounding 省略時は従来どおり1円floorのまま（既定 false）', () => {
    // floor(95.3×25)=2382 のまま。既定値を変えると欠番補完(SlipRecoveryModal)の
    // プレビューが後端(createFromVba経路・取整なし)の保存結果とズレる
    expect(calcItemAmount(95.3, 25)).toBe(2382);
  });
});

describe('calcItemAmount — 5円取整（買いのみ・大王の裁定 2026-08-21）', () => {
  it('applyFiveYenRounding=true: 95.3kg×25円=2382.5→floor2382→5円floorで2380（後端と同一ケース）', () => {
    expect(calcItemAmount(95.3, 25, true)).toBe(2380);
  });
  it('applyFiveYenRounding=true: すでに5の倍数なら変わらない', () => {
    expect(calcItemAmount(100, 25, true)).toBe(2500);
  });
  it('applyFiveYenRounding=false を明示しても従来どおり', () => {
    expect(calcItemAmount(95.3, 25, false)).toBe(2382);
  });
});

describe('calcTax — 消費税 = Round(合計×10/110)', () => {
  it.each([
    [10000, 909],
    [11000, 1000],
    [5000, 455],
    [0, 0],
  ])('合計 %d 円 → 税 %d 円', (total, tax) => {
    expect(calcTax(total)).toBe(tax);
  });
});

describe('calcSaleTax — 販売(外税) = Round(税抜合計 × 税率 / 100)', () => {
  it('鉄 ¥49/kg(税抜) × 1000kg → 税抜49,000 の 10% = 4,900', () => {
    expect(calcSaleTax(49000, 10)).toBe(4900);
  });
  it('同じ取引の 8%(軽減) 版 = 3,920', () => {
    expect(calcSaleTax(49000, 8)).toBe(3920);
  });
  it('税率0% は 0 円（免税・非課税の相手）', () => {
    expect(calcSaleTax(49000, 0)).toBe(0);
  });
  it('税率未指定は会社既定10%', () => {
    expect(calcSaleTax(49000)).toBe(4900);
    expect(calcSaleTax(49000, undefined)).toBe(4900);
    expect(calcSaleTax(49000, null)).toBe(4900);
  });
  it('域外の税率(負値・100超)は会社既定に落とす（後端 normalizeRate と同じ）', () => {
    expect(calcSaleTax(49000, -1)).toBe(4900);
    expect(calcSaleTax(49000, 101)).toBe(4900);
  });
  it('丸めは伝票につき1回 — 15円の行が3つなら 5円（行ごとに丸めた 6円ではない）', () => {
    // 行ごと: round(1.5)=2 が3つで6円 / 伝票: round(45×10/100 = 4.5) = 5円 ← 正
    expect(calcSaleTax(15, 10) * 3).toBe(6);
    expect(calcSaleTax(45, 10)).toBe(5);
  });
  it('小数税率でも後端(BigDecimal)と一致する', () => {
    // 12345 × 8.5 / 100 = 1049.325 → 1049
    expect(calcSaleTax(12345, 8.5)).toBe(1049);
  });
});

describe('calcSlipTotals — 伝票の合計と税（totalAmount は常に税込）', () => {
  it('販売: 税抜49,000 → 税4,900 / 税込53,900', () => {
    expect(calcSlipTotals('SALE', 49000, 10)).toEqual({ totalAmount: 53900, taxAmount: 4900 });
  });
  it('販売 8%: 税抜49,000 → 税3,920 / 税込52,920', () => {
    expect(calcSlipTotals('SALE', 49000, 8)).toEqual({ totalAmount: 52920, taxAmount: 3920 });
  });
  it('販売の税率未指定は会社既定10%', () => {
    expect(calcSlipTotals('SALE', 49000)).toEqual({ totalAmount: 53900, taxAmount: 4900 });
  });
  it('仕入は従来どおり内税（明細和がそのまま税込、税は逆算）', () => {
    expect(calcSlipTotals('PURCHASE', 11000)).toEqual({ totalAmount: 11000, taxAmount: 1000 });
    expect(calcSlipTotals('PURCHASE', 10000)).toEqual({ totalAmount: 10000, taxAmount: 909 });
  });
  it('仕入の合計は5円へ向下取整してから税を逆算する（大王の裁定 2026-08-21）'
    + ' — useSlipTabStore の recalcTotals はここで常に取整する（タブは常にWeb経路のため）', () => {
    // 明細和37118 → 5円floorで37115 → 税 = round(37115×10/110) = 3374
    expect(calcSlipTotals('PURCHASE', 37118)).toEqual({ totalAmount: 37115, taxAmount: 3374 });
  });
  it('仕入では税率を渡しても無視される（内税10%固定 — VBA 由来）', () => {
    expect(calcSlipTotals('PURCHASE', 11000, 8)).toEqual({ totalAmount: 11000, taxAmount: 1000 });
  });
  it('区分未指定(undefined)は仕入扱い（既定 PURCHASE）', () => {
    expect(calcSlipTotals(undefined, 11000)).toEqual({ totalAmount: 11000, taxAmount: 1000 });
  });
  it('どちらの方式でも 税抜額 = totalAmount - taxAmount で取れる', () => {
    const sale = calcSlipTotals('SALE', 49000, 10);
    expect(sale.totalAmount - sale.taxAmount).toBe(49000);
    const purchase = calcSlipTotals('PURCHASE', 11000);
    expect(purchase.totalAmount - purchase.taxAmount).toBe(10000);
  });
  it('0円伝票はどちらも 0', () => {
    expect(calcSlipTotals('SALE', 0, 10)).toEqual({ totalAmount: 0, taxAmount: 0 });
    expect(calcSlipTotals('PURCHASE', 0)).toEqual({ totalAmount: 0, taxAmount: 0 });
  });
});

describe('calculateLine — 一行完全計算（後端 create フローと同値）', () => {
  it('総233 皮0 ダスト5% 単価50: ダスト11.65 正味221.35 金額11067', () => {
    const r = calculateLine(233, 0, 5, 0, 50);
    expect(r.dustDeduction).toBe(11.65);
    expect(r.netWeight).toBe(221.35);
    expect(r.amount).toBe(11067); // floor(221.35×50 = 11067.5)
  });
  it('総100 皮20 ダスト0 重量引6 単価120: 正味74 金額8880', () => {
    const r = calculateLine(100, 20, 0, 6, 120);
    expect(r.dustDeduction).toBe(0);
    expect(r.netWeight).toBe(74);
    expect(r.amount).toBe(8880);
  });
  it('applyFiveYenRounding=true: 総95.3 皮0 単価25 → 金額は5円floorで2380'
    + '（SlipForm/MobileSlipItemCard は常にこの引数を渡す — 画面と保存を一致させるため）', () => {
    const r = calculateLine(95.3, 0, 0, 0, 25, true);
    expect(r.amount).toBe(2380);
  });
});

/**
 * 頁脚が「なぜ合計が明細の和より少ないのか」を操作者へ説明するための派生値。
 *
 * 大王が 2026-09-16 に -3円 を計算バグとして報告した — 裁定した本人が
 * 誤読したということは、現場にはもっと分からない。口径(5円向下取整)は
 * 裁定どおり据え置き、画面が黙っているほうを直す（大王の裁定 2026-09-16）。
 */
describe('fiveYenRoundingCut — 5円取整で切り捨てられた額（画面説明用）', () => {
  it('大王の実測そのまま: 調整行 12,345,678 だけの伝票は 3円 切り捨てられている', () => {
    expect(fiveYenRoundingCut('PURCHASE', 12345678, 12345675)).toBe(3);
  });

  it('裁定の実例そのまま: 明細の和 37,118 → 合計 37,115 は 3円', () => {
    expect(fiveYenRoundingCut('PURCHASE', 37118, 37115)).toBe(3);
  });

  it('取整が起きていない便は 0 —（通常行だけの伝票。画面には何も出さない）', () => {
    expect(fiveYenRoundingCut('PURCHASE', 37120, 37120)).toBe(0);
  });

  it('販売(SALE)は5円取整の対象外なので常に 0 — 合計は税を足した額で和より多い', () => {
    expect(fiveYenRoundingCut('SALE', 49000, 53900)).toBe(0);
  });

  it('控除だけの伝票（和が負）でも切り捨て額は正の数で出る: -2 → -5 は 3円', () => {
    expect(fiveYenRoundingCut('PURCHASE', -2, -5)).toBe(3);
  });

  it('⚠️ 5円取整では説明できない差は 0 を返して黙る — 画面で嘘をつかないため', () => {
    // 合計が別の理由（後端の別口径・旧伝票の据え置き等）で和と違うとき、
    // それを「5円未満切捨」と名乗ってはいけない。差 118 は取整では作れない。
    expect(fiveYenRoundingCut('PURCHASE', 37118, 37000)).toBe(0);
  });

  it('⚠️ 取整されていない合計（VBA由来の伝票など）も 0 — 和と合計が同じなら説明すべき差が無い', () => {
    expect(fiveYenRoundingCut('PURCHASE', 37118, 37118)).toBe(0);
  });
});

describe('roundAdjustmentAmount — 調整行（金額だけの行）の 5円取整', () => {
  // 大王の裁定 2026-09-16: 調整行も通常行と同じ 5円取整を通す。
  // ⚠️ ここが素通しに戻ると、行に出ている金額と伝票合計が違う数字になる
  //    （合計側は無条件に取整するため）。実際に 2026-09-16 までそうなっていた。

  it('端数のある額は 5円単位へ切り捨てる（運賃 3,003 円 → 3,000 円）', () => {
    expect(roundAdjustmentAmount(3003, 'PURCHASE')).toBe(3000);
    expect(roundAdjustmentAmount(12345678, 'PURCHASE')).toBe(12345675);
  });

  it('既に 5 の倍数なら 1 円も動かさない', () => {
    expect(roundAdjustmentAmount(3000, 'PURCHASE')).toBe(3000);
    expect(roundAdjustmentAmount(0, 'PURCHASE')).toBe(0);
  });

  // 🔴 控除（負の調整行）が本命の用途。-∞方向へ丸めるので「より多く引く」側に倒れる。
  //    これは「不能亏＝買いは少なく払う方向」という 2026-08-21 の裁定と同じ向き。
  //    ⚠️ 0 方向への丸め（-3000）に変えると、会社が損する側へ倒れる。
  it('控除（負の額）は -∞方向へ丸める＝引く額が増える側', () => {
    expect(roundAdjustmentAmount(-3003, 'PURCHASE')).toBe(-3005);
    expect(roundAdjustmentAmount(-1, 'PURCHASE')).toBe(-5);
    expect(roundAdjustmentAmount(-3000, 'PURCHASE')).toBe(-3000);
  });

  it('販売(SALE)は 5円取整の対象外なので触らない', () => {
    expect(roundAdjustmentAmount(3003, 'SALE')).toBe(3003);
    expect(roundAdjustmentAmount(-3003, 'SALE')).toBe(-3003);
  });

  // 行と合計が一致することがこの修正の目的そのもの。
  // 取整済みの額だけで組んだ伝票は、合計側の取整で 1 円も減らないはず。
  it('取整後の額は、合計側の取整を通しても変化しない（行＝合計が成り立つ）', () => {
    for (const raw of [3003, 12345678, 99999999, 1, 7]) {
      const rounded = roundAdjustmentAmount(raw, 'PURCHASE');
      const totals = calcSlipTotals('PURCHASE', rounded);
      expect(totals.totalAmount, `行 ${rounded} が合計で変わっている`).toBe(rounded);
    }
  });
});

describe('calculateLine — 外場/後端の十進厳密値と 0.01kg もズレない（大王 2026-10-18）', () => {
  it('総重 2169.2・皮重 935.9・率 65% → ダスト 801.65（浮動小数だと 801.64 になり得た組合せ）', () => {
    expect(calculateLine(2169.2, 935.9, 65, 0, 1)).toMatchObject({ dustDeduction: 801.65, netWeight: 431.65 });
  });
  it('0.1kg 刻み・率 0.1% 刻みの乱数 2 万組が BigInt の HALF_UP 厳密値と完全一致', () => {
    let seed = 12345; // Math.imul で 32 ビット整数のまま回す（* だと 2^53 を超えて低位が落ち、値が偏る）
    const rnd = (m: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % m;
    };
    for (let i = 0; i < 20000; i++) {
      const t = rnd(30000), b = rnd(30000), r = rnd(1001);
      const dust = (BigInt(b) * BigInt(r) * 2n + 100n) / 200n; // 0.01kg 単位
      const got = calculateLine((t + b) / 10, t / 10, r / 10, 0, 1);
      expect(got.dustDeduction).toBe(Number(dust) / 100);
      expect(got.netWeight).toBe(Math.max(0, b * 10 - Number(dust)) / 100);
    }
  });
});

describe('変異検証で漏れていた境目（金額・税の核・2026-11-18）', () => {
  it('税率は 0〜100 を受け付け、範囲外・NaN は既定 10%（後端 SlipTaxCalculator.normalizeRate と同じ）', () => {
    expect(calcSaleTax(1000, 100)).toBe(1000);
    expect(calcSaleTax(1000, 0)).toBe(0);
    expect(calcSaleTax(1000, 100.01)).toBe(100);
    expect(calcSaleTax(1000, -1)).toBe(100);
    expect(calcSaleTax(1000, Number.NaN)).toBe(100);
    expect(calcSaleTax(1000, null)).toBe(100);
  });

  it('🔴 仕入の内税は 5 円取整の後の額から逆算する（取整前の額から逆算すると 1 円ずれる）', () => {
    // 1009 → 1005。1005×10/110 = 91.36 → 91（取整前の 1009 なら 91.73 → 92）
    expect(calcSlipTotals('PURCHASE', 1009)).toEqual({ totalAmount: 1005, taxAmount: 91 });
  });

  it('販売は 5 円取整をしないので「取整で切った額」は常に 0', () => {
    expect(fiveYenRoundingCut('SALE', 1004, 1000)).toBe(0);
    expect(fiveYenRoundingCut('PURCHASE', 1004, 1000)).toBe(4);
  });
});
