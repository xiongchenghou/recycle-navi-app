import { describe, it, expect } from 'vitest';
import { isUrgentSlipNote, resolveSlipNote, slipTotalEmphasisClass, requiresRevenueStamp, shouldRemindRevenueStamp } from './slipNoteRow';
import type { SlipNoteInput } from './slipNoteRow';
import { translate, type TranslateParams, type TranslationKey } from '../i18n';
import { calcItemAmount, calcSlipTotals } from './calculation';
import { sumItemAmounts } from '../stores/useSlipTabStore';

// 文言は locale へ移った。断言は日本語のまま守るため、ja-JP の t を渡す（slipTypeGuard.test と同じ作法）
const jaT = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);

function input(patch: Partial<SlipNoteInput> = {}): SlipNoteInput {
  return {
    amountWarning: false,
    totalAmount: 30000,
    slipType: 'PURCHASE',
    paymentMethod: 'CASH',
    customerId: 100,
    visualState: '入力中',
    ...patch,
  };
}

describe('resolveSlipNote — 作廃伝票は「これから何をするか」を言わない', () => {
  // ⚠️ これが本命。取り消した取引に対する集金の指示は、現場が従うと実害が出る
  it('作廃では印紙代の徴収指示を出さない', () => {
    const note = resolveSlipNote(input({ visualState: 'void', amountWarning: true, totalAmount: 191187 }), jaT);
    expect(note).toBeNull();
  });

  it('作廃では買掛金の計上予告を出さない（起こらないことを予告しない）', () => {
    expect(resolveSlipNote(input({ visualState: 'void', paymentMethod: 'MONTHLY' }), jaT)).toBeNull();
  });

  it('作廃では販売の入金予告も出さない', () => {
    expect(resolveSlipNote(input({ visualState: 'void', slipType: 'SALE' }), jaT)).toBeNull();
  });

  it('作廃では顧客未登録の案内も出さない（もう選び直せない）', () => {
    expect(resolveSlipNote(input({ visualState: 'void', customerId: null }), jaT)).toBeNull();
  });

  // 広く止めると必要な指示まで消える。止めるのは作廃だけ
  it('印刷済では印紙代の指示を出す（印刷しただけの伝票は未徴収のことがある）', () => {
    const note = resolveSlipNote(input({ visualState: 'printed', amountWarning: true, totalAmount: 60000 }), jaT);
    expect(note?.text).toContain('印紙代');
    expect(note?.text).toContain('60,000');
  });

  it('記帳済でも出す（もう集めた分の再掲で、害が無い）', () => {
    expect(resolveSlipNote(input({ visualState: 'confirmed', amountWarning: true }), jaT)?.icon).toBe('⚠');
  });
});

describe('resolveSlipNote — 通常時の優先順位（1 行に 1 件だけ）', () => {
  it('印紙代が最優先（仕入・現金）', () => {
    const note = resolveSlipNote(input({ amountWarning: true, slipType: 'PURCHASE', paymentMethod: 'CASH', customerId: null }), jaT);
    expect(note?.text).toContain('印紙代');
    // 支払方法が未指定＝現金（POST /slips の既定と同じ）
    expect(resolveSlipNote(input({ amountWarning: true, paymentMethod: null }), jaT)?.text).toContain('印紙代');
  });

  it('🔴 振込・月結は 5 万以上でも印紙代を言わない（大王 10-31「只有现金才提」・後端の帳簿と同じ）', () => {
    for (const paymentMethod of ['TRANSFER', 'MONTHLY']) {
      const note = resolveSlipNote(input({ amountWarning: true, totalAmount: 60000, paymentMethod, customerId: 1 }), jaT);
      expect(note?.text ?? '').not.toContain('印紙代');
    }
  });

  /*
   * ⚠️ この it は **意図的に意味を反転させた**（2026-08-17 大王裁定）。
   *
   * 以前は「SALE でも印紙代が最優先」を固定していたが、それが誤りだった。
   * 印紙税は「金銭の受取書」に課されるもので、開単時に現金を渡すのは仕入だけ。
   * **紙(PdfService)は最初から販売を除外していて、画面だけが金額しか見ていなかった**
   * ＝ 従業員が売り先から取らなくてよい 200 円を取りに行く経路になっていた。
   */
  it('⭐ 販売では印紙代を案内しない（紙に印紙枠が無いのと揃える）', () => {
    const note = resolveSlipNote(input({ amountWarning: true, slipType: 'SALE', paymentMethod: 'MONTHLY', customerId: null }), jaT);
    expect(note?.text).not.toContain('印紙代');
    // 反証: 案内自体は出る（黙って何も出さない実装で通り抜けないこと）
    expect(note?.text).toContain('販売（入金）');
  });

  it('販売は買掛金の案内より先', () => {
    const note = resolveSlipNote(input({ slipType: 'SALE', paymentMethod: 'MONTHLY' }), jaT);
    expect(note?.text).toContain('販売（入金）');
  });

  it('月結・振込は買掛金へ計上すると言う', () => {
    expect(resolveSlipNote(input({ paymentMethod: 'MONTHLY' }), jaT)?.text).toContain('買掛金へ計上');
    expect(resolveSlipNote(input({ paymentMethod: 'TRANSFER' }), jaT)?.text).toContain('買掛金へ計上');
  });

  it('顧客未登録なら月結・振込が選べない理由を出す', () => {
    expect(resolveSlipNote(input({ customerId: null }), jaT)?.text).toContain('顧客登録済み');
  });

  it('現金・顧客登録済み・5万円以下なら何も出さない（行は空のまま高さを保つ）', () => {
    expect(resolveSlipNote(input(), jaT)).toBeNull();
  });

  it('金額は3桁区切りで出す', () => {
    expect(resolveSlipNote(input({ amountWarning: true, totalAmount: 191187 }), jaT)?.text).toContain('191,187');
  });
});

describe('slipTotalEmphasisClass — 作廃の金額は有効伝票と同じ顔をしない', () => {
  // 売掛金窓の査読指摘: 5万円超の作廃伝票を開くと、金額が有効伝票と1ピクセルも変わらない
  it('作廃は取消線（黄色の強調をやめる）', () => {
    expect(slipTotalEmphasisClass(191187, 'void')).toBe('line-through decoration-2 opacity-75');
  });

  it('作廃なら5万円以下でも取消線', () => {
    expect(slipTotalEmphasisClass(1000, 'void')).toContain('line-through');
  });

  it('通常の5万円以上は今までどおり黄色（印紙代の合図）', () => {
    expect(slipTotalEmphasisClass(60000, '入力中')).toBe('text-yellow-200');
  });

  // ⚠️ 2026-08-16 に意味を変えた。以前ここは「5万円ちょうどは強調しない」を固定していたが、
  // 印紙税の非課税は「5万円<b>未満</b>」なので、ちょうど5万円は課税＝印紙が要る。
  // 旧仕様のままだと、ちょうど5万円の伝票で印紙代を取り損ねる（紙にも枠が出なかった）。
  it('5万円ちょうども強調する — 印紙が要る側', () => {
    expect(slipTotalEmphasisClass(50000, '入力中')).toBe('text-yellow-200');
  });

  it('4万9999円は強調しない', () => {
    expect(slipTotalEmphasisClass(49999, '入力中')).toBe('');
  });

  it('印刷済・記帳済は今までどおり（作廃だけを変える）', () => {
    expect(slipTotalEmphasisClass(60000, 'printed')).toBe('text-yellow-200');
    expect(slipTotalEmphasisClass(60000, 'confirmed')).toBe('text-yellow-200');
  });

  it('新しい色相を足していない（配色憲法: 取消線は色ではない）', () => {
    expect(slipTotalEmphasisClass(191187, 'void')).not.toMatch(/text-(red|amber|orange|green|blue)/);
  });
});

describe('requiresRevenueStamp — 紙(StampDutyRule.java)と同じ境目', () => {
  it.each([
    [0, false],
    [9880, false],     // 大王が見た実例。ここに枠が刷られていた
    [49999, false],
    [50000, true],     // ★ 意味変更点
    [50001, true],
  ])('¥%s → %s', (amount, expected) => {
    expect(requiresRevenueStamp(amount)).toBe(expected);
  });

  it('金額が無いときは「要らない」側へ倒す', () => {
    expect(requiresRevenueStamp(undefined)).toBe(false);
    expect(requiresRevenueStamp(null)).toBe(false);
  });

  it('NaN は要らない側（壊れた値で枠を出さない）', () => {
    expect(requiresRevenueStamp(NaN)).toBe(false);
  });
});

describe('resolveSlipNote — 負の合計（2026-09-01 L-03）', () => {
  it('合計がマイナスなら最優先で警告注記（印紙・月結の注記より先）', () => {
    const note = resolveSlipNote({
      amountWarning: true, totalAmount: -3000, slipType: 'PURCHASE',
      paymentMethod: 'MONTHLY', customerId: 1, visualState: 'ready',
    }, jaT);
    expect(note?.text).toContain('合計がマイナス');
    expect(note?.icon).toBe('⚠');
  });

  it('作廃ではマイナスでも何も言わない（取り消した取引に指示を出さない）', () => {
    expect(resolveSlipNote({
      amountWarning: false, totalAmount: -3000, slipType: 'PURCHASE', visualState: 'void',
    }, jaT)).toBeNull();
  });

  it('0 円はマイナス扱いしない', () => {
    const note = resolveSlipNote({
      amountWarning: false, totalAmount: 0, slipType: 'PURCHASE', customerId: 1, visualState: 'ready',
    }, jaT);
    expect(note?.text ?? '').not.toContain('マイナス');
  });
});

/**
 * 5円未満切捨の説明（大王の裁定 2026-09-16）。
 *
 * 2026-08-21 の裁定で買いの合計は5円へ向下取整しているが、画面はそれを一言も
 * 言っていなかった。調整行（金額だけの行）が混ざると行の額と合計が最大4円ずれ、
 * **裁定した大王本人が計算バグとして報告した**。口径は据え置き、画面が黙っている
 * ほうを直す。
 */
describe('resolveSlipNote — 5円未満切捨の説明', () => {
  it('取整が起きた便は理由を出す（大王の実測: 12,345,678 の調整行 → 合計 12,345,675）', () => {
    const note = resolveSlipNote(input({ itemAmountSum: 12345678, totalAmount: 12345675 }), jaT);
    expect(note?.text).toContain('5円未満');
    expect(note?.text).toContain('3');
  });

  it('取整が起きていない便は今までどおり何も出さない（行は空のまま高さを保つ）', () => {
    expect(resolveSlipNote(input({ itemAmountSum: 30000, totalAmount: 30000 }), jaT)).toBeNull();
  });

  it('明細の和を渡さない呼び出し元の挙動は変わらない（既存経路を壊さない）', () => {
    expect(resolveSlipNote(input(), jaT)).toBeNull();
  });

  // ── 優先順位 ── 実害のある警告には譲り、予告にすぎない案内には勝つ
  it('印紙代の指示には譲る（集金の指示のほうが実害に近い）', () => {
    const note = resolveSlipNote(input({
      amountWarning: true, totalAmount: 12345675, itemAmountSum: 12345678,
    }), jaT);
    expect(note?.text).toContain('印紙代');
  });

  it('合計マイナスの警告にも譲る（金の向きが逆になる話のほうが先）', () => {
    const note = resolveSlipNote(input({ totalAmount: -5, itemAmountSum: -2 }), jaT);
    expect(note?.text).toContain('マイナス');
  });

  it('⭐ 月結の計上予告には勝つ — 画面に出ている数字の説明が先、予告は後', () => {
    const note = resolveSlipNote(input({
      paymentMethod: 'MONTHLY', itemAmountSum: 37118, totalAmount: 37115,
    }), jaT);
    expect(note?.text).toContain('5円未満');
    // 反証: 取整が無ければ今までどおり買掛金の予告が出る（この it が空回りしていないこと）
    expect(resolveSlipNote(input({ paymentMethod: 'MONTHLY' }), jaT)?.text).toContain('買掛金へ計上');
  });

  it('⭐ 顧客未登録の案内にも勝つ（大王の再現手順がまさにこの形）', () => {
    const note = resolveSlipNote(input({
      customerId: null, itemAmountSum: 37118, totalAmount: 37115,
    }), jaT);
    expect(note?.text).toContain('5円未満');
  });

  it('販売(SALE)は5円取整の対象外なので出さない — 従来の販売案内のまま', () => {
    const note = resolveSlipNote(input({
      slipType: 'SALE', itemAmountSum: 49000, totalAmount: 53900,
    }), jaT);
    expect(note?.text).toContain('販売（入金）');
    expect(note?.text).not.toContain('5円未満');
  });

  it('作廃では出さない（取り消した取引の金額を説明し直さない）', () => {
    expect(resolveSlipNote(input({
      visualState: 'void', itemAmountSum: 37118, totalAmount: 37115,
    }), jaT)).toBeNull();
  });
});

/**
 * タブの明細（文字列）から注記までを、途中に替え玉を置かず実コードで通す。
 * 純関数が個別に緑でも、**間の受け渡しが落ちていれば機能は一度も起きない**。
 */
describe('明細 → 合計 → 注記 の連結（替え玉なし）', () => {
  const emptyItem = {
    productId: null, productName: '', grossWeight: '', emptyWeight: '',
    dustRate: '', dustDeduction: '', weightDeduction: '', netWeight: '',
    unitPrice: '', amount: '', remark: '',
  };

  it('金額だけの調整行 12,345,678 を打つと「5円未満」の注記まで届く（大王の再現手順）', () => {
    const items = [{ ...emptyItem, productName: '運賃', amount: '12345678' }];
    const sum = sumItemAmounts(items);
    expect(sum).toBe(12345678);

    const { totalAmount } = calcSlipTotals('PURCHASE', sum);
    expect(totalAmount).toBe(12345675);

    const note = resolveSlipNote(
      input({ itemAmountSum: sum, totalAmount, customerId: null }), jaT);
    expect(note?.text).toContain('5円未満');
    expect(note?.text).toContain('3');
  });

  it('取引区分が未確定(null)のタブでも出す — 合計側は既に5円へ取整している', () => {
    const items = [{ ...emptyItem, productName: '運賃', amount: '37118' }];
    const sum = sumItemAmounts(items);
    const { totalAmount } = calcSlipTotals(null, sum);
    expect(totalAmount).toBe(37115);
    expect(resolveSlipNote(input({ slipType: null, itemAmountSum: sum, totalAmount }), jaT)?.text)
      .toContain('5円未満');
  });

  it('通常の「重量 × 単価」だけの伝票では注記が出ない（行が既に5円単位）', () => {
    // 1856kg × 20円 = 37,120（5の倍数）— 裁定の実例の通常行
    const amount = calcItemAmount(1856, 20, true);
    expect(amount).toBe(37120);

    const items = [{ ...emptyItem, productName: '鉄', amount: String(amount) }];
    const sum = sumItemAmounts(items);
    const { totalAmount } = calcSlipTotals('PURCHASE', sum);
    expect(totalAmount).toBe(37120);
    expect(resolveSlipNote(input({ itemAmountSum: sum, totalAmount }), jaT)).toBeNull();
  });
});

describe('shouldRemindRevenueStamp — 「印刷は成功しましたか？」の印紙代リマインド（Q-20260926-13）', () => {
  const base = { totalAmount: 52300, slipType: 'PURCHASE', slipStatus: 'SAVED' };

  it('仕入・5万円以上・有効 → 出す', () => {
    expect(shouldRemindRevenueStamp(base)).toBe(true);
  });

  it('ちょうど 5 万円も出す（境目は requiresRevenueStamp と同じ）', () => {
    expect(shouldRemindRevenueStamp({ ...base, totalAmount: 50000 })).toBe(true);
    expect(shouldRemindRevenueStamp({ ...base, totalAmount: 49999 })).toBe(false);
  });

  it('販売には出さない（2026-08-17 大王裁定・紙の PdfService と同じ）', () => {
    expect(shouldRemindRevenueStamp({ ...base, slipType: 'SALE' })).toBe(false);
  });

  it('🔴 現金だけ: 振込・月結・後日払いの 6 万は出さない・現金／未指定の 6 万は出す（大王 10-31）', () => {
    const six = { ...base, totalAmount: 60000 };
    expect(shouldRemindRevenueStamp({ ...six, paymentMethod: 'TRANSFER' })).toBe(false);
    expect(shouldRemindRevenueStamp({ ...six, paymentMethod: 'MONTHLY' })).toBe(false);
    expect(shouldRemindRevenueStamp({ ...six, paymentMethod: 'PAY_LATER' })).toBe(false);
    expect(shouldRemindRevenueStamp({ ...six, paymentMethod: 'CASH' })).toBe(true);
    expect(shouldRemindRevenueStamp({ ...six, paymentMethod: null })).toBe(true);
  });

  it('作廃には出さない（2026-08-08 の集金指示事故）', () => {
    expect(shouldRemindRevenueStamp({ ...base, slipStatus: 'VOID' })).toBe(false);
  });

  it('印刷済・記帳済の刷り直しでも出す（伝票の注記行と同じ規則）', () => {
    expect(shouldRemindRevenueStamp({ ...base, slipStatus: 'PRINTED' })).toBe(true);
    expect(shouldRemindRevenueStamp({ ...base, slipStatus: 'LEDGER_CONFIRMED' })).toBe(true);
  });

  it('区分・金額が分からないときは、区分未指定＝仕入扱い・金額無しは出さない', () => {
    expect(shouldRemindRevenueStamp({ ...base, slipType: undefined })).toBe(true);
    expect(shouldRemindRevenueStamp({ ...base, totalAmount: undefined })).toBe(false);
  });
});

describe('resolveSlipNote — 後日払い（大王 2026-09-27）', () => {
  it('今日は現金を渡さないと言う・予定日を紙と同じ形で出す', () => {
    const note = resolveSlipNote(input({ paymentMethod: 'PAY_LATER', payLaterDueDate: '2026-09-28' }), jaT);
    expect(note?.text).toBe('未払 ・ お支払予定日 9/28（月）（今日は現金を渡しません）');
  });

  it('5 万円以上でも開単の今日は印紙代の徴収を言わない（払う日に支払画面が言う）', () => {
    const note = resolveSlipNote(input({
      paymentMethod: 'PAY_LATER', payLaterDueDate: '2026-09-28', amountWarning: true, totalAmount: 68420,
    }), jaT);
    expect(note?.text).toContain('未払');
    expect(note?.text).not.toContain('印紙');
  });

  it('作廃では何も言わない・売りでは出さない', () => {
    expect(resolveSlipNote(input({ paymentMethod: 'PAY_LATER', payLaterDueDate: '2026-09-28', visualState: 'void' }), jaT)).toBeNull();
    expect(resolveSlipNote(input({ paymentMethod: 'PAY_LATER', payLaterDueDate: '2026-09-28', slipType: 'SALE' }), jaT)?.text ?? '')
      .not.toContain('未払');
  });
});

describe('resolveSlipNote — 単価未入力の行（大王 2026-09-27「有品名、有重量、有金额」）', () => {
  it('伝票に入らない行があれば件数を言う', () => {
    const note = resolveSlipNote(input({ unpricedCount: 2 }), jaT);
    expect(note?.text).toBe('単価未入力の行 2 件は伝票に入りません');
  });

  it('無ければ何も言わない（他の注記の邪魔をしない）', () => {
    expect(resolveSlipNote(input({ unpricedCount: 0 }), jaT)).toBeNull();
  });

  it('扣税の説明より先・印紙代の徴収とマイナス合計には譲る', () => {
    expect(resolveSlipNote(input({ unpricedCount: 1, deductionAmount: 1000, deductionRate: 20, taxAmount: 5000 }), jaT)?.text)
      .toBe('単価未入力の行 1 件は伝票に入りません');
    expect(resolveSlipNote(input({ unpricedCount: 1, amountWarning: true, totalAmount: 60000 }), jaT)?.text)
      .toContain('印紙代');
    expect(resolveSlipNote(input({ unpricedCount: 1, totalAmount: -100 }), jaT)?.text)
      .toContain('マイナス');
  });

  it('後日払いの「今日は現金を渡さない」には譲る（渡さない金の事故が先）', () => {
    expect(resolveSlipNote(input({ unpricedCount: 1, paymentMethod: 'PAY_LATER', payLaterDueDate: '2026-09-28' }), jaT)?.text)
      .toContain('未払');
  });

  it('作廃では言わない', () => {
    expect(resolveSlipNote(input({ unpricedCount: 1, visualState: 'void' }), jaT)).toBeNull();
  });
});

describe('isUrgentSlipNote — 一行化の幅でも「…」で切らない注記（備考欄一行化 10-19）', () => {
  it('印紙代の指示は切らない', () => {
    expect(isUrgentSlipNote(resolveSlipNote(input({ amountWarning: true, totalAmount: 60000 }), jaT))).toBe(true);
  });
  it('灰色・案内の注記は切ってよい／注記なしは false', () => {
    expect(isUrgentSlipNote(resolveSlipNote(input({ paymentMethod: 'MONTHLY' }), jaT))).toBe(false);
    expect(isUrgentSlipNote(resolveSlipNote(input({ customerId: null }), jaT))).toBe(false);
    expect(isUrgentSlipNote(resolveSlipNote(input(), jaT))).toBe(false);
  });
  it('dark: の赤だけでは判断しない（行頭か空白の後の text-red- を見る）', () => {
    expect(isUrgentSlipNote({ text: 'x', icon: '', cls: 'text-amber-600 dark:text-red-400' })).toBe(false);
  });
});
