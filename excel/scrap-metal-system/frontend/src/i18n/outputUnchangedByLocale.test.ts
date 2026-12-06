import { describe, it, expect, beforeEach } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import { LOCALES } from './index';
import { ledgerToCsv, ledgerCsvFileName, LEDGER_CSV_HEADERS } from '../utils/cashLedgerCsv';
import type { CashLedgerEntry } from '../types';

/**
 * <b>言語を切り替えても、対外へ出るものは 1 文字も変わらない</b>ことの実測。
 *
 * <p>{@link ./businessOutputIsolation.guard.test} が「CSV は i18n を import しない」
 * という<b>構造</b>で守っているのに対し、こちらは<b>実際に生成して突き合わせる</b>。
 * 構造の守衛は将来の追加に強く、この実測は「今この瞬間ほんとうに同じか」に強い。
 * 大王の受入条件（2026-09-01）が後者の言い方なので、両方置く。</p>
 */

/** 本番の形に寄せた 1 行（既存 cashLedgerCsv.test.ts の作り方に合わせる） */
function entry(patch: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-06-07',
    slipId: 100,
    slipNo: 45871,
    customerName: '福井',
    plateNo: '1111',
    amount: 67500,
    operatorName: '塚田 龍偉',
    confirmedAt: '2026-06-07T08:14:27.032451',
    daySeq: 1,
    itemSummary: 'アルミサッシ',
    paymentMethod: 'CASH',
    ...patch,
  };
}

const ROWS = [entry(), entry({ id: 2, slipNo: 45872, customerName: '西田工業', paymentMethod: 'MONTHLY' })];

beforeEach(() => {
  useLayoutStore.setState({ locale: 'zh-CN' });
});

describe('出納帳 CSV は表示言語に影響されない', () => {
  it('三言語で生成した CSV が完全に一致する', () => {
    const outputs = LOCALES.map((locale) => {
      useLayoutStore.setState({ locale });
      return ledgerToCsv(ROWS, () => 12345);
    });
    // 中文で出そうが English で出そうが、税理士へ渡るファイルは同じ
    expect(outputs[1]).toBe(outputs[0]);
    expect(outputs[2]).toBe(outputs[0]);
  });

  it('列見出しはどの言語でも日本語のまま（大王の Excel 関数が逐字依存）', () => {
    for (const locale of LOCALES) {
      useLayoutStore.setState({ locale });
      expect(LEDGER_CSV_HEADERS.join(',')).toBe(
        // ⚠️ 末尾の「調整」は扣税で足した列（2026-09-17）、「登録番号」は 2026-09-27。ここの文言も逐字で固定してある
        // 2026-10-12 に取引の 5 列（末尾）・2026-11-10 に先頭の「日付」を「年,月,日」へ（大王の指示）
        '年,月,日,当日,伝票No,摘要,車号,支払,支払状況,借方金額,貸方金額,差引残高,担当者,記帳日時,調整,登録番号,取引まとめ,取引の枚数,取引合計,印紙代,実支払額'
      );
    }
  });

  it('業務データ（顧客名・品名・車号・担当者）は翻訳されず原文のまま出る', () => {
    useLayoutStore.setState({ locale: 'en-US' });
    const csv = ledgerToCsv(ROWS, () => null);
    for (const raw of ['福井', '西田工業', 'アルミサッシ', '塚田 龍偉', '1111']) {
      expect(csv, `English 画面でも「${raw}」は原文のまま`).toContain(raw);
    }
  });

  it('金額はどの言語でも同じ数字（言語で金が動かない）', () => {
    const amounts = LOCALES.map((locale) => {
      useLayoutStore.setState({ locale });
      const csv = ledgerToCsv([entry({ amount: 67500 })], () => null);
      return csv.split('\n')[1];
    });
    expect(amounts[1]).toBe(amounts[0]);
    expect(amounts[2]).toBe(amounts[0]);
    expect(amounts[0]).toContain('67500');
  });

  it('ファイル名も言語で変わらない', () => {
    const names = LOCALES.map((locale) => {
      useLayoutStore.setState({ locale });
      return ledgerCsvFileName('2026-06-01', '2026-06-30');
    });
    expect(new Set(names).size).toBe(1);
  });
});
