// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { buildPaymentMix, type LedgerShareRow } from './cashLedgerStats';
import { buildLedgerStatsCsv, type LedgerStatsCsvInput } from './cashLedgerStatsCsv';
import { LedgerShareList } from '../components/cash/LedgerShareList';
import { useLayoutStore } from '../stores/useLayoutStore';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';
import type { TranslationKey } from '../i18n/types';

/**
 * 🔴 <b>支払方法の構成が「画面は訳す・CSV は訳さない」の両方を同時に満たすことの守衛</b>。
 *
 * <p>2026-09-20、本番の<b>中文</b>の `/ledger` で支払方法の構成が
 * 「現金 / 月結 / 振込」と<b>日本語のまま</b>出ていた（大王の裁定
 * 「一屏只用一种语言，中英日绝对不混」に反する）。原因は
 * {@link buildPaymentMix} が CSV 専用の `PAYMENT_METHOD_LABELS`
 * （`utils/payables.ts`・`businessOutputIsolation.guard` が<b>訳すことを禁じている</b>側）を
 * そのまま画面ラベルへ渡していたこと。</p>
 *
 * <p><b>呼び出し点ではなく形を直した</b>: `LedgerShareRow` に画面専用の `labelKey` を足し、
 * `label`（CSV が読む日本語）と分けた。1 本の列で両方を賄う限り、
 * 画面を直せば CSV が壊れ、CSV を守れば画面が日本語のままになる —— どちらかが必ず間違う。</p>
 *
 * <p>だからこの守衛は<b>両側を同時に</b>見る。片方だけ見る守衛は、
 * もう片方を壊す「直し方」を通してしまう。</p>
 */

afterEach(() => {
  cleanup();
  useLayoutStore.setState({ locale: 'zh-CN' });
});

const entry = (amount: number, paymentMethod: 'CASH' | 'MONTHLY' | 'TRANSFER') =>
  ({ amount, paymentMethod }) as Parameters<typeof buildPaymentMix>[0][number];

const SAMPLE = [
  entry(7000, 'CASH'),
  entry(2000, 'MONTHLY'),
  entry(1000, 'TRANSFER'),
];

/* ============ ① 画面側: 訳せる行は翻訳キーを持つ ============ */
describe('支払方法の構成は画面用の翻訳キーを持つ', () => {
  it('材料の確認: 3 行返っていて、どれも金額が入っている（空振りしていない）', () => {
    const mix = buildPaymentMix(SAMPLE);
    expect(mix).toHaveLength(3);
    expect(mix.every((r) => r.total > 0)).toBe(true);
  });

  it('🔴 3 行とも labelKey を持ち、それは三言語すべてに実在するキーである', () => {
    const mix = buildPaymentMix(SAMPLE);
    const missing = mix.filter((r) => !r.labelKey).map((r) => r.key);
    expect(missing, `labelKey の無い行: ${missing.join(', ')}`).toEqual([]);

    for (const row of mix) {
      const key = row.labelKey as TranslationKey;
      for (const [name, table] of [['ja-JP', jaJP], ['zh-CN', zhCN], ['en-US', enUS]] as const) {
        expect(table[key], `${name} に ${key} が無い`).toBeTypeOf('string');
        expect(table[key], `${name}:${key} が空`).not.toBe('');
      }
    }
  });

  it('その検出器は実際に赤くなる（変異 — labelKey を落とした行を同じ判定へ通す）', () => {
    const mutated: LedgerShareRow[] = buildPaymentMix(SAMPLE).map((r, i) =>
      i === 1 ? { ...r, labelKey: undefined } : r,
    );
    expect(mutated.filter((r) => !r.labelKey).map((r) => r.key)).toEqual(['MONTHLY']);
  });
});

/* ============ ② 画面の描画: 言語で変わる ============ */
describe('LedgerShareList の描画は画面の言語に従う', () => {
  it.each([
    ['zh-CN', ['现金', '月结', '银行转账'], '現金'],
    ['en-US', ['Cash', 'Monthly', 'Transfer'], '現金'],
    ['ja-JP', ['現金', '月結', '振込'], '现金'],
  ] as const)('%s では %s が出て、他言語の語は出ない', (locale, expected, forbidden) => {
    useLayoutStore.setState({ locale });
    render(<LedgerShareList rows={buildPaymentMix(SAMPLE)} />);
    for (const word of expected) expect(screen.getByText(word)).toBeTruthy();
    expect(screen.queryByText(forbidden)).toBeNull();
  });

  it('🔴 labelKey を持たない行（顧客名・品目名＝業務データ）は訳さずそのまま出す', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    const rows: LedgerShareRow[] = [
      { key: 'c1', label: '（株）ゼロ・インターナショナル', count: 3, total: 5000, sharePercent: 100 },
    ];
    render(<LedgerShareList rows={rows} />);
    // 訳したら別の会社の名前になる。中文画面でも日本語のまま出るのが正しい
    expect(screen.getByText('（株）ゼロ・インターナショナル')).toBeTruthy();
  });
});

/* ============ ③ CSV 側: 言語で変わらない ============ */
describe('統計 CSV の支払方法は、画面の言語を変えても日本語のまま', () => {
  const csvInput = (): LedgerStatsCsvInput => ({
    periodLabel: '2026年5月',
    deltaLabel: '先月比',
    totals: { count: 3, cashOut: 7000, nonCashOut: 3000, grossOut: 10000, refill: 0, weightKg: null, avgUnitPrice: null },
    deltas: null,
    paymentMix: buildPaymentMix(SAMPLE),
    customerShare: { rows: [], others: null, totalCustomers: 0, topShare: 0 },
    customerMix: { firstEverCount: 0, firstEverTotal: 0, firstInRangeCount: 0, firstInRangeTotal: 0, repeatCount: 0, repeatTotal: 0, unknownCount: 0 },
    weekdayBuckets: [],
    dailyPoints: [],
    productSummary: null,
  });

  it('材料の確認: CSV に支払方法の節が実際に出ている', () => {
    expect(buildLedgerStatsCsv(csvInput())).toContain('支払方法の構成');
  });

  it('🔴 どの言語で開いていても CSV の行は「現金 / 月結 / 振込」', () => {
    for (const locale of ['zh-CN', 'en-US', 'ja-JP'] as const) {
      useLayoutStore.setState({ locale });
      const csv = buildLedgerStatsCsv(csvInput());
      for (const word of ['現金', '月結', '振込']) {
        expect(csv, `${locale} の CSV に ${word} が無い`).toContain(word);
      }
      // 大王の Excel 関数が見出しへ逐字依存している。中文が混ざったら壊れる
      for (const word of ['现金', '月结', '银行转账', 'Cash', 'Monthly']) {
        expect(csv.includes(word), `${locale} の CSV へ ${word} が漏れている`).toBe(false);
      }
    }
  });
});
