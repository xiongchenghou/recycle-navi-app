import { describe, it, expect } from 'vitest';

/**
 * <b>言語設定が業務出力へ漏れないことの守衛</b>。
 *
 * <p>大王の要件（2026-09-01）はひとことで言うと —
 * 「画面の言語は変えてよい。<b>業務データ・現金計算・税理士 CSV・伝票印刷・
 * 客が受け取る伝票は、どの言語を選んでも一切変わってはいけない</b>」。</p>
 *
 * <p>文言を1つずつ突き合わせる守衛は、機能が増えるたびに漏れる。ここでは
 * <b>依存の向き</b>で守る —— 対外出力と計算のモジュールが i18n を
 * <b>import していない</b>ことを検査する。参照できなければ、漏らしようが無い。</p>
 *
 * <p>⚠️ <code>ledgerTerminology.guard.test.ts</code> の教えに従い、
 * <b>本体の前に「材料が空でない」「検出器が実際に働く」を確かめる</b>。
 * glob が空を返しているのにテストが緑になる罠は、この repo で実際に踏まれている。</p>
 */

const SOURCES = import.meta.glob('../**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** i18n を引き込んでいる import 行を検出する */
const I18N_IMPORT = /^\s*import\s[^;]*from\s+['"][^'"]*\/i18n(\/[^'"]*)?['"]/m;

/**
 * 言語設定に触れてはいけないモジュール。
 *
 * <p>足すのは自由。<b>外すときは理由を書くこと</b> —— ここから外すというのは
 * 「この出力は画面の言語で変わってよい」と宣言するのと同じ意味になる。</p>
 */
const MUST_NOT_TRANSLATE: ReadonlyArray<{ file: string; why: string }> = [
  { file: 'utils/cashLedgerCsv.ts', why: '出納帳 CSV。大王の Excel 関数が列見出しに逐字依存' },
  { file: 'utils/cashLedgerStatsCsv.ts', why: '統計 CSV' },
  { file: 'utils/cashLedgerStats.ts', why: 'WEEKDAY_LABELS を CSV へ供給している' },
  { file: 'utils/taxReport.ts', why: '税理士へ渡す CSV' },
  { file: 'utils/taxReportBackfill.ts', why: '税理士報告の補完' },
  { file: 'utils/salesRecords.ts', why: '売鉄記録 CSV' },
  { file: 'utils/saleLedgerReconPrint.ts', why: '売鉄記録の照合リスト（紙）' },
  { file: 'utils/honninTotalsPrint.ts', why: '取引の合計表（紙）' },
  { file: 'utils/receivables.ts', why: '売掛金 CSV' },
  { file: 'utils/printPdf.ts', why: '伝票印刷。客が受け取る紙' },
  { file: 'utils/batchPrint.ts', why: '連続印刷' },
  { file: 'utils/calculation.ts', why: 'VBA 対齐の金額計算。言語で数字が動いてはいけない' },
  { file: 'utils/denominations.ts', why: '金種。実測金額の計算根拠' },
  { file: 'utils/cashBalance.ts', why: '理論残高・差額の計算' },
  { file: 'utils/cashLedgerColumns.ts', why: '帳簿の列定義（大王の帳簿の呼び名）' },
];

function read(file: string): string {
  const hit = Object.entries(SOURCES).find(([path]) => path.endsWith(`/${file}`));
  return hit ? hit[1] : '';
}

describe('守衛そのものが働いているか（本体の前に確かめる）', () => {
  it('ソースの材料が空でない', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(100);
  });

  it('対象ファイルがすべて実在し、中身が空でない', () => {
    for (const { file } of MUST_NOT_TRANSLATE) {
      expect(read(file).length, `${file} が読めていない`).toBeGreaterThan(50);
    }
  });

  it('検出器が i18n の import を実際に見つけられる（変異テスト）', () => {
    expect(I18N_IMPORT.test("import { useI18n } from '../../i18n/useI18n';")).toBe(true);
    expect(I18N_IMPORT.test("import { LOCALES } from '../i18n';")).toBe(true);
    expect(I18N_IMPORT.test("import { zhCN } from './locales/zh-CN';")).toBe(false);
    expect(I18N_IMPORT.test("import { toast } from 'sonner';")).toBe(false);
  });
});

describe('対外出力・計算は言語設定を参照しない', () => {
  it.each(MUST_NOT_TRANSLATE)('$file は i18n を import しない（$why）', ({ file }) => {
    expect(I18N_IMPORT.test(read(file))).toBe(false);
  });

  it('CSV が使う曜日名は日本語のまま（画面用のキーとは別物）', () => {
    const src = read('utils/cashLedgerStats.ts');
    expect(src).toContain("const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土']");
  });

  it('統計 CSV の呼び出し点は画面用ラベルではなく CSV 側の固定文言を渡す', () => {
    // 2026-09-01 に実際に起きかけた漏れ: import は無くても、翻訳済みの文字列を
    // **引数で**渡せば CSV は言語依存になる。呼び出し点を検査して塞ぐ。
    const panel = read('components/cash/LedgerStatsPanel.tsx');
    expect(panel).toContain('deltaLabel: CSV_DELTA_LABELS[range.mode]');
  });

  it('言語ファイルに CSV の列見出しを持ち込んでいない', () => {
    // 「記帳日時」は cashLedgerCsv.ts だけが持つ CSV 専用の見出し
    for (const loc of ['ja-JP', 'zh-CN', 'en-US']) {
      expect(read(`i18n/locales/${loc}.ts`)).not.toContain('記帳日時');
    }
  });
});
