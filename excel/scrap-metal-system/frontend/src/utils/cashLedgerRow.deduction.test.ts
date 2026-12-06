import { describe, it, expect } from 'vitest';
import { ledgerDeductionMark, ledgerDeductionCsvCell } from './cashLedgerRow';
import { LEDGER_CSV_HEADERS } from './cashLedgerCsv';

/**
 * 出納帳の差し引き（扣税・裁定 49-3）。
 *
 * <p>帳簿で守るのは 2 つ: <b>貸方金額は触らない</b>（既に引いた後で現金箱と突き合う）、
 * <b>列も行も増やさない</b>（画面）。足すのは小札だけ。</p>
 */
describe('出納帳の差し引きの小札', () => {
  it('引いた行にだけ出る', () => {
    expect(ledgerDeductionMark({ deductionAmount: 2635, transitionalRate: 80 }))
      .toMatchObject({ label: '情報未提供' });
  });

  it('🔴 引かなかった行には出さない（帳簿の金額を 1 円も動かしていない）', () => {
    expect(ledgerDeductionMark({ deductionAmount: 0, transitionalRate: null })).toBeNull();
    expect(ledgerDeductionMark({})).toBeNull();
  });

  it('小札に触れると、額と割合と「金額は調整後」が読める', () => {
    const m = ledgerDeductionMark({ deductionAmount: 2635, transitionalRate: 80 })!;
    expect(m.title).toContain('2,635');
    expect(m.title).toContain('80%');
    expect(m.title).toContain('調整後');
  });

  it('割合が分からない古い行でも、額の説明は出す', () => {
    const m = ledgerDeductionMark({ deductionAmount: 2635 })!;
    expect(m.title).toContain('2,635');
    expect(m.title).not.toContain('経過措置');
  });
});

describe('出納帳 CSV の調整欄', () => {
  it('引いた行は「情報未提供・経過措置 NN%」', () => {
    expect(ledgerDeductionCsvCell({ deductionAmount: 2635, transitionalRate: 80 }))
      .toBe('情報未提供・経過措置 80%');
  });

  it('引かなかった行は空', () => {
    expect(ledgerDeductionCsvCell({ deductionAmount: 0, transitionalRate: 80 })).toBe('');
  });

  it('🔴 列は末尾へ足す（既存の並びを 1 つもずらさない）', () => {
    // 大王が Excel 側で作った関数・並べ替えは既存の列位置に依存しうる
    // 2026-11-10 に先頭の「日付」1 列を「年・月・日」3 列へ置き換えた（大王「年，月，日，各占一列，便利统计」）。
    // 大王の指示で<b>先頭だけ</b>変えた唯一の例外 —— それ以外の列の並びは従来のまま 2 つ後ろへずれただけ
    expect(LEDGER_CSV_HEADERS.slice(0, 14)).toEqual([
      '年', '月', '日', '当日', '伝票No', '摘要', '車号', '支払', '支払状況',
      '借方金額', '貸方金額', '差引残高', '担当者', '記帳日時',
    ]);
    expect(LEDGER_CSV_HEADERS[14]).toBe('調整');
    // 2026-09-27 に「登録番号」を末尾へ（大王「法人客户一定要带上登録番号」）。調整の位置は動いていない
    expect(LEDGER_CSV_HEADERS[15]).toBe('登録番号');
    // 2026-10-12 に取引の 5 列を末尾へ（大王「一次交易分好几单…csv却看不出来」）。既存列の位置は動いていない
    expect(LEDGER_CSV_HEADERS.slice(16)).toEqual(['取引まとめ', '取引の枚数', '取引合計', '印紙代', '実支払額']);
    expect(LEDGER_CSV_HEADERS).toHaveLength(21);
  });
});
