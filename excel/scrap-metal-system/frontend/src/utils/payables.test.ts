import { describe, it, expect } from 'vitest';
import {
  resolveSlipTypeForCustomer, validateAllocations,
  paymentMethodSortRank, buildLedgerRunningTotals, splitLedgerByCash,
  normalizeLedgerPaymentMethod, isSettledInCash,
  isDetachedPayable, selectPayableTargets, shouldShowPayableBanner} from './payables';


// ========== validateAllocations ==========

describe('validateAllocations — 手動充当バリデーション', () => {
  const rows = (a: string | number, b: string | number) => [
    { payableId: 1, remaining: 10000, input: a },
    { payableId: 2, remaining: 5000, input: b },
  ];

  it('行金額が残高を超える → その行にエラー', () => {
    const r = validateAllocations(20000, rows(10001, 0));
    expect(r.rowErrors[1]).toBe('残高を超えています');
    expect(r.valid).toBe(false);
  });

  it('充当合計が支払金額を超える → 全体エラー', () => {
    const r = validateAllocations(12000, rows(10000, 5000));
    expect(r.totalError).toBe('充当合計が支払金額を超えています');
    expect(r.valid).toBe(false);
    expect(r.totalAllocated).toBe(15000);
  });

  it('支払金額と充当合計が一致 → valid、余り 0', () => {
    const r = validateAllocations(15000, rows(10000, 5000));
    expect(r.valid).toBe(true);
    expect(r.remainder).toBe(0);
    expect(r.totalAllocated).toBe(15000);
  });

  it('充当合計 < 支払金額 → 余りが前払へ', () => {
    const r = validateAllocations(20000, rows(10000, 5000));
    expect(r.valid).toBe(true);
    expect(r.remainder).toBe(5000);
  });

  it('空入力は 0 扱い（全額前払）', () => {
    const r = validateAllocations(8000, rows('', ''));
    expect(r.valid).toBe(true);
    expect(r.totalAllocated).toBe(0);
    expect(r.remainder).toBe(8000);
  });

  it('負数 → 行エラー', () => {
    const r = validateAllocations(10000, rows(-100, 0));
    expect(r.rowErrors[1]).toBe('0以上を入力してください');
    expect(r.valid).toBe(false);
  });

  it('小数 → 行エラー（整数円のみ）', () => {
    const r = validateAllocations(10000, rows(100.5, 0));
    expect(r.rowErrors[1]).toBe('整数で入力してください');
    expect(r.valid).toBe(false);
  });

  it('数値でない文字列 → 行エラー', () => {
    const r = validateAllocations(10000, rows('abc', 0));
    expect(r.rowErrors[1]).toBe('数値を入力してください');
    expect(r.valid).toBe(false);
  });

  it('ちょうど残高いっぱいの充当は許可（境界値）', () => {
    const r = validateAllocations(15000, rows(10000, '5000'));
    expect(r.rowErrors[1]).toBeUndefined();
    expect(r.rowErrors[2]).toBeUndefined();
    expect(r.valid).toBe(true);
  });
});

// ========== validateAllocations — 前払プール（prepaidPool 第3引数） ==========

describe('validateAllocations — 前払残高を使用（現金+前払の合算キャップ）', () => {
  const rows = (a: string | number, b: string | number) => [
    { payableId: 1, remaining: 10000, input: a },
    { payableId: 2, remaining: 5000, input: b },
  ];

  it('現金を超えても 現金+前払 以内なら valid（現金のみでは不可だった充当）', () => {
    // 支払 10000 + 前払 5000 = 15000 まで充当可能
    const r = validateAllocations(10000, rows(10000, 5000), 5000);
    expect(r.totalError).toBeNull();
    expect(r.valid).toBe(true);
    expect(r.totalAllocated).toBe(15000);
  });

  it('現金+前払 を超える → 前払込みの全体エラーメッセージ', () => {
    const r = validateAllocations(8000, rows(10000, 5000), 3000);
    expect(r.totalError).toBe('充当合計が支払金額+前払残高を超えています');
    expect(r.valid).toBe(false);
  });

  it('前払プール 0 の場合は従来メッセージのまま（後方互換）', () => {
    const r = validateAllocations(12000, rows(10000, 5000), 0);
    expect(r.totalError).toBe('充当合計が支払金額を超えています');
    expect(r.valid).toBe(false);
  });

  it('前払プール省略時は従来動作と同一（既定値 0）', () => {
    const withDefault = validateAllocations(12000, rows(10000, 5000));
    const withZero = validateAllocations(12000, rows(10000, 5000), 0);
    expect(withDefault).toEqual(withZero);
  });

  it('余り(remainder)は現金ベースのみ — 前払プールは余りに含めない', () => {
    // 充当 5000 < 支払 8000 → 余り 3000（前払 4000 は関係しない）
    const r = validateAllocations(8000, rows(5000, ''), 4000);
    expect(r.valid).toBe(true);
    expect(r.remainder).toBe(3000);
  });

  it('充当合計が現金を超えた場合の余りは 0（マイナスにならない）', () => {
    const r = validateAllocations(10000, rows(10000, 2000), 5000);
    expect(r.valid).toBe(true);
    expect(r.remainder).toBe(0);
  });

  it('ちょうど 現金+前払 いっぱいの充当は許可（境界値）', () => {
    const r = validateAllocations(11000, rows(10000, 4000), 3000);
    expect(r.totalError).toBeNull();
    expect(r.valid).toBe(true);
  });
});

describe('resolveSlipTypeForCustomer — 顧客フラグから取引区分の既定', () => {
  it('売り先フラグ true → SALE', () => {
    expect(resolveSlipTypeForCustomer({ isSalesPartner: true })).toBe('SALE');
  });
  it('売り先フラグ false → PURCHASE', () => {
    expect(resolveSlipTypeForCustomer({ isSalesPartner: false })).toBe('PURCHASE');
  });
  it('フラグ未設定(undefined) → PURCHASE', () => {
    expect(resolveSlipTypeForCustomer({})).toBe('PURCHASE');
  });
  it('フラグ null（後端未対応環境） → PURCHASE', () => {
    expect(resolveSlipTypeForCustomer({ isSalesPartner: null })).toBe('PURCHASE');
  });
  it('顧客未選択(null/undefined) → PURCHASE（判定材料が無いなら仕入に倒す）', () => {
    // 売り扱いに倒すと、締めの誤差が金額の2倍になる方向へ落ちる
    expect(resolveSlipTypeForCustomer(null)).toBe('PURCHASE');
    expect(resolveSlipTypeForCustomer(undefined)).toBe('PURCHASE');
  });
});

describe('normalizeLedgerPaymentMethod — 出納帳スナップショットの正規化', () => {
  it('MONTHLY / TRANSFER はそのまま', () => {
    expect(normalizeLedgerPaymentMethod('MONTHLY')).toBe('MONTHLY');
    expect(normalizeLedgerPaymentMethod('TRANSFER')).toBe('TRANSFER');
  });
  it('CASH はそのまま', () => {
    expect(normalizeLedgerPaymentMethod('CASH')).toBe('CASH');
  });
  it('null / undefined / 空文字 は CASH（V7以前の行）', () => {
    // 後端の日次締めが COALESCE(payment_method,\'CASH\')=\'CASH\' で集計している。
    // ここを別に倒すと画面と理論残高が静かに食い違う。
    expect(normalizeLedgerPaymentMethod(null)).toBe('CASH');
    expect(normalizeLedgerPaymentMethod(undefined)).toBe('CASH');
    expect(normalizeLedgerPaymentMethod('')).toBe('CASH');
  });
  it('未知の値も CASH に倒す（後端の COALESCE と同じ扱い）', () => {
    expect(normalizeLedgerPaymentMethod('PAYPAY')).toBe('CASH');
  });
  it('isSettledInCash は現金のみ true', () => {
    expect(isSettledInCash('CASH')).toBe(true);
    expect(isSettledInCash(null)).toBe(true);
    expect(isSettledInCash('MONTHLY')).toBe(false);
    expect(isSettledInCash('TRANSFER')).toBe(false);
  });
});

describe('buildLedgerRunningTotals — 出納帳の差引残高', () => {
  const entries = [
    { id: 1, amount: 10000, paymentMethod: 'CASH', confirmedAt: '2026-08-02T09:00:00' },
    { id: 2, amount: 50000, paymentMethod: 'MONTHLY', confirmedAt: '2026-08-02T10:00:00' },
    { id: 3, amount: 3000, paymentMethod: null, confirmedAt: '2026-08-02T11:00:00' },
    { id: 4, amount: 7000, paymentMethod: 'TRANSFER', confirmedAt: '2026-08-02T12:00:00' },
    { id: 5, amount: 2000, paymentMethod: 'CASH', confirmedAt: '2026-08-02T13:00:00' },
  ];

  // 裁定 179（2026-10-30 大王問答卡）: 現金だけを足す。08-08 の「全支払方法を混ぜる」を覆した。
  it('現金行だけを足し、月結・振込の行は null（画面は「—」）', () => {
    const m = buildLedgerRunningTotals(entries);
    expect(m.get(1)!.running).toBe(-10000);
    expect(m.get(2)!.running).toBeNull();      // 月結は足さない
    expect(m.get(3)!.running).toBe(-13000);    // 支払方法なし＝現金
    expect(m.get(4)!.running).toBeNull();      // 振込は足さない
    expect(m.get(5)!.running).toBe(-15000);
  });

  it('時刻順の端の現金行 ＝ その日の現金行の合計（式の帯の「− 現金伝票」と同じ）', () => {
    const m = buildLedgerRunningTotals(entries);
    const cashSum = entries.filter((e) => isSettledInCash(e.paymentMethod)).reduce((a, e) => a + e.amount, 0);
    expect(m.get(5)!.running).toBe(-cashSum);
  });

  it('負数で出す（客に金を渡した＝会社から出た、という事実の符号）', () => {
    const m = buildLedgerRunningTotals(entries);
    expect([1, 3, 5].every((id) => m.get(id)!.running! <= 0)).toBe(true);
  });

  it('連番は非現金も含めて確認時刻の昇順で振る', () => {
    const m = buildLedgerRunningTotals(entries);
    expect([1, 2, 3, 4, 5].map((id) => m.get(id)!.seq)).toEqual([1, 2, 3, 4, 5]);
  });

  it('入力順が確認時刻順でなくても結果は同じ（並べ替えは内部で行う）', () => {
    const shuffled = [entries[4], entries[0], entries[3], entries[1], entries[2]];
    const m = buildLedgerRunningTotals(shuffled);
    expect(m.get(5)!.running).toBe(-15000);
    expect(m.get(1)!.seq).toBe(1);
  });

  it('金額欠損(null)は 0 として扱い、累計を壊さない', () => {
    const m = buildLedgerRunningTotals([
      { id: 9, amount: null, paymentMethod: 'CASH', confirmedAt: '2026-08-02T09:00:00' },
      { id: 10, amount: 500, paymentMethod: 'CASH', confirmedAt: '2026-08-02T09:30:00' },
    ]);
    expect(m.get(9)!.running).toBe(0);
    expect(m.get(10)!.running).toBe(-500);
  });

  // ⚠️ 設計時に洗い出した最大の罠。entryDate(帳簿日) と confirmedAt(記帳した瞬間) は
  // 食い違う — 6/7 の帳簿を 8/4 に記帳できる。時系列走査が 6/7 → 8/4 → 6/7 と往復したとき、
  // 「日付キーが変わったら 0 に戻す」実装だと 6/7 の累計を 2 回作って見出しと合わなくなる。
  // 日ごとの口座を持つ実装だけがこれを通る。
  it('バックデート記帳（帳簿日と記帳時刻が往復する）でも日ごとの累計が壊れない', () => {
    const m = buildLedgerRunningTotals([
      { id: 1, amount: 1000, paymentMethod: 'CASH', entryDate: '2026-06-07', confirmedAt: '2026-08-04T09:00:00' },
      { id: 2, amount: 5000, paymentMethod: 'CASH', entryDate: '2026-08-04', confirmedAt: '2026-08-04T10:00:00' },
      { id: 3, amount: 2000, paymentMethod: 'CASH', entryDate: '2026-06-07', confirmedAt: '2026-08-04T11:00:00' },
    ]);
    // 6/7 の口座は 1000 → 3000 と積む（8/4 を挟んでもリセットされない）
    expect(m.get(1)!.running).toBe(-1000);
    expect(m.get(3)!.running).toBe(-3000);
    // 8/4 の口座は独立
    expect(m.get(2)!.running).toBe(-5000);
  });

  it('日ごとにリセットする（別の日は 0 から積み直す）', () => {
    const m = buildLedgerRunningTotals([
      { id: 1, amount: 1000, paymentMethod: 'CASH', entryDate: '2026-08-01', confirmedAt: '2026-08-01T09:00:00' },
      { id: 2, amount: 2000, paymentMethod: 'CASH', entryDate: '2026-08-01', confirmedAt: '2026-08-01T10:00:00' },
      { id: 3, amount: 500, paymentMethod: 'CASH', entryDate: '2026-08-02', confirmedAt: '2026-08-02T09:00:00' },
    ]);
    expect(m.get(2)!.running).toBe(-3000);
    expect(m.get(3)!.running).toBe(-500);   // 翌日は 0 から
  });

  // 値引き行(負の単価)が許容されているので、負の金額が日の最後に来ることがある。
  // 「最大値で断言する」実装・テストはここで落ちる。
  it('負の金額（値引き・調整行）が混ざっても最終行がその日の総額になる', () => {
    const m = buildLedgerRunningTotals([
      { id: 1, amount: 10000, paymentMethod: 'CASH', entryDate: '2026-08-01', confirmedAt: '2026-08-01T09:00:00' },
      { id: 2, amount: -3000, paymentMethod: 'CASH', entryDate: '2026-08-01', confirmedAt: '2026-08-01T10:00:00' },
    ]);
    expect(m.get(2)!.running).toBe(-7000);  // 10000 出て 3000 戻った
  });

  it('空配列は空の Map', () => {
    expect(buildLedgerRunningTotals([]).size).toBe(0);
  });
});

describe('splitLedgerByCash — 日付グループの現金／非現金の割り', () => {
  const entries = [
    { id: 1, amount: 10000, paymentMethod: 'CASH' },
    { id: 2, amount: 50000, paymentMethod: 'MONTHLY' },
    { id: 3, amount: 3000, paymentMethod: null },
    { id: 4, amount: 7000, paymentMethod: 'TRANSFER' },
  ];

  it('現金と非現金をそれぞれ集計する', () => {
    const s = splitLedgerByCash(entries);
    expect(s.cashTotal).toBe(13000);
    expect(s.cashCount).toBe(2);
    expect(s.nonCashTotal).toBe(57000);
    expect(s.nonCashCount).toBe(2);
  });

  it('全部現金なら非現金は 0 件（見出しに非現金表示を出さない条件）', () => {
    const s = splitLedgerByCash([{ id: 1, amount: 100, paymentMethod: 'CASH' }]);
    expect(s.nonCashCount).toBe(0);
    expect(s.nonCashTotal).toBe(0);
  });

  it('空配列は全部 0', () => {
    expect(splitLedgerByCash([])).toEqual({
      cashTotal: 0,
      nonCashTotal: 0,
      cashCount: 0,
      nonCashCount: 0,
    });
  });
});

describe('paymentMethodSortRank — 昇順で非現金を先頭へ', () => {
  it('月結 < 振込 < 現金（既定 dir=asc の1クリックで非現金が集まる）', () => {
    expect(paymentMethodSortRank('MONTHLY')).toBeLessThan(paymentMethodSortRank('TRANSFER'));
    expect(paymentMethodSortRank('TRANSFER')).toBeLessThan(paymentMethodSortRank('CASH'));
  });
  it('null は現金と同じランク（V7以前の行が非現金として上に来ない）', () => {
    expect(paymentMethodSortRank(null)).toBe(paymentMethodSortRank('CASH'));
  });
});

describe('isDetachedPayable / selectPayableTargets — 幽霊買掛金の遮断', () => {
  it('元伝票が作廃済みなら幽霊行（残高があっても支払対象に出さない）', () => {
    expect(isDetachedPayable({ status: 'PARTIAL', slipVoided: true })).toBe(true);
  });
  it('既に CANCELLED の行は幽霊扱いしない（無効化済みで赤くしても誤ったシグナルになる）', () => {
    expect(isDetachedPayable({ status: 'CANCELLED', slipVoided: true })).toBe(false);
  });
  it('slipVoided 未定義（後端が未デプロイ）は幽霊扱いしない — 正常な未払を払えなくしない', () => {
    expect(isDetachedPayable({ status: 'UNPAID' })).toBe(false);
    expect(isDetachedPayable({ status: 'UNPAID', slipVoided: null })).toBe(false);
  });
  it('支払モーダルの候補から幽霊行を除く（PAID・CANCELLED も従来どおり除外）', () => {
    const rows = [
      { id: 1, status: 'UNPAID', slipVoided: true },
      { id: 2, status: 'PARTIAL', slipVoided: false },
      { id: 3, status: 'PAID', slipVoided: false },
      { id: 4, status: 'UNPAID' },
      { id: 5, status: 'CANCELLED', slipVoided: true },
    ];
    expect(selectPayableTargets(rows).map(r => r.id)).toEqual([2, 4]);
  });
});

describe('shouldShowPayableBanner: 空の行を出さない（売掛側と口径を揃える）', () => {
  it('未払も一部払いも幽霊も 0 なら出さない', () => {
    expect(shouldShowPayableBanner({ unpaidCount: 0, partialCount: 0, detachedCount: 0 })).toBe(false);
  });
  it('後端が summary を返さないときは出さない', () => {
    expect(shouldShowPayableBanner(null)).toBe(false);
    expect(shouldShowPayableBanner(undefined)).toBe(false);
  });
  it('未払があれば出す', () => {
    expect(shouldShowPayableBanner({ unpaidCount: 1, partialCount: 0 })).toBe(true);
  });
  it('一部払いだけでも出す', () => {
    expect(shouldShowPayableBanner({ unpaidCount: 0, partialCount: 2 })).toBe(true);
  });
  it('幽霊債権（元伝票が作廃）だけでも出す — これは知らせるべき異常', () => {
    expect(shouldShowPayableBanner({ unpaidCount: 0, partialCount: 0, detachedCount: 1 })).toBe(true);
  });
  it('旧サーバーが detachedCount を返さなくても壊れない', () => {
    expect(shouldShowPayableBanner({ unpaidCount: 0, partialCount: 0 })).toBe(false);
  });
});
