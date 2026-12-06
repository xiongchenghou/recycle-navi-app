import { describe, it, expect } from 'vitest';
import {
  formatBytes,
  zipMemberCount,
  TAX_REPORT_STATUS_LABELS,
  TAX_REPORT_STATUS_BADGES,
  TAX_REPORT_FILE_LABELS,
  TAX_REPORT_FILE_ORDER,
  previousYearMonth,
  parseTaxReportMonth,
  taxReportListUrl,
  parseYearInput,
  isCorrectionPhase,
  resolveGenerateButton,
  hasSaleMissingFromReport,
  hasSaleCorrectedAfterReport,
  generateNeedsReason,
  buildMailtoUrl,
  parseContentDispositionFileName,
  fallbackFileName,
  sampleSlipNosOf,
  slipHistoryUrl,
  toggleExpandedCode,
  warnsStaleZipOnDownload,
} from './taxReport';
import { createEpochGuard } from './epochGuard';
import type { TaxReportStatusCode, TaxReportPreflightResult } from '../types';

// ========== ステータスラベル ==========

describe('TAX_REPORT_STATUS_LABELS — 日本語ラベル', () => {
  it('全 5 ステータスに日本語ラベルが定義されている', () => {
    expect(TAX_REPORT_STATUS_LABELS.NOT_STARTED).toBe('未生成');
    expect(TAX_REPORT_STATUS_LABELS.GENERATED).toBe('生成済');
    expect(TAX_REPORT_STATUS_LABELS.SENT).toBe('送付済');
    expect(TAX_REPORT_STATUS_LABELS.CHANGED_AFTER_SENT).toBe('送付後変更あり');
    expect(TAX_REPORT_STATUS_LABELS.CORRECTION_GENERATED).toBe('修正版生成済');
  });

  it('全ステータスにバッジ色が定義されている', () => {
    const statuses: TaxReportStatusCode[] = [
      'NOT_STARTED', 'GENERATED', 'SENT', 'CHANGED_AFTER_SENT', 'CORRECTION_GENERATED',
    ];
    for (const s of statuses) {
      expect(TAX_REPORT_STATUS_BADGES[s]).toBeTruthy();
    }
    expect(TAX_REPORT_STATUS_BADGES.CHANGED_AFTER_SENT).toBe('orange');
    expect(TAX_REPORT_STATUS_BADGES.SENT).toBe('emerald');
  });

  it('ファイル種別 7 種にラベルと表示順が定義されている', () => {
    expect(Object.keys(TAX_REPORT_FILE_LABELS)).toHaveLength(7);
    expect(TAX_REPORT_FILE_ORDER).toHaveLength(7);
    expect(TAX_REPORT_FILE_ORDER[0]).toBe('ZIP'); // ZIP が主
    expect(TAX_REPORT_FILE_LABELS.SALES).toBe('売上記録');
    expect(TAX_REPORT_FILE_LABELS.PURCHASE).toBe('仕入記録');
    expect(TAX_REPORT_FILE_LABELS.EXPENSE).toBe('経費一覧');
    expect(TAX_REPORT_FILE_LABELS.PURCHASE_TAX_BASIS).toBe('仕入税額根拠');
  });
});

// ========== previousYearMonth ==========

describe('previousYearMonth — 前月の算出', () => {
  it('年央: 2026-07 → 2026-06', () => {
    expect(previousYearMonth(new Date(2026, 6, 30))).toEqual({ year: 2026, month: 6 });
  });
  it('年初: 2026-01 → 2025-12（年跨ぎ）', () => {
    expect(previousYearMonth(new Date(2026, 0, 15))).toEqual({ year: 2025, month: 12 });
  });
  it('2月 → 1月', () => {
    expect(previousYearMonth(new Date(2026, 1, 1))).toEqual({ year: 2026, month: 1 });
  });
});

describe('税理士報告の年月URL', () => {
  it.each([
    ['2000-01', { year: 2000, month: 1 }],
    ['2026-09', { year: 2026, month: 9 }],
    ['2100-12', { year: 2100, month: 12 }],
  ])('%s を業務範囲内の年月として読む', (value, expected) => {
    expect(parseTaxReportMonth(value)).toEqual(expected);
  });

  it.each([null, '', 'bad', '2026-1', '2026-00', '2026-13', '1999-12', '2101-01', '2026-09-01', ' 2026-09', '2026-09 '])(
    '不完全または範囲外の %s は既定月へ委ねる', value => {
      expect(parseTaxReportMonth(value)).toBeNull();
    },
  );

  it('確認画面の数値年月からゼロ埋めした同月の一覧URLを作る', () => {
    expect(taxReportListUrl(2026, 9)).toBe('/tax-reports?month=2026-09');
    expect(taxReportListUrl(2000, 1)).toBe('/tax-reports?month=2000-01');
    expect(taxReportListUrl(2100, 12)).toBe('/tax-reports?month=2100-12');
  });
});

// ========== createEpochGuard ==========

describe('createEpochGuard — 非同期陳腐化ガード', () => {
  it('next() でエポックが進み、古いキャプチャは isCurrent=false になる', () => {
    const g = createEpochGuard();
    const e1 = g.current();
    expect(g.isCurrent(e1)).toBe(true);
    g.next();
    expect(g.isCurrent(e1)).toBe(false);
    expect(g.isCurrent(g.current())).toBe(true);
  });

  it('next() は新しいエポック値を返す（current と一致）', () => {
    const g = createEpochGuard();
    const n = g.next();
    expect(n).toBe(g.current());
    expect(g.isCurrent(n)).toBe(true);
  });

  it('陳腐化した resolve は破棄され、現行の resolve だけが適用される', async () => {
    const g = createEpochGuard();
    let state: string | null = null;

    // 月Aのリクエスト（解決を保留）
    const epochA = g.current();
    let resolveA!: (v: string) => void;
    const taskA = new Promise<string>(r => { resolveA = r; })
      .then(v => { if (g.isCurrent(epochA)) state = v; });

    // 月切替 → エポックが進む
    g.next();

    // 月Bのリクエスト
    const epochB = g.current();
    let resolveB!: (v: string) => void;
    const taskB = new Promise<string>(r => { resolveB = r; })
      .then(v => { if (g.isCurrent(epochB)) state = v; });

    // B が先に解決 → 適用
    resolveB('B月のステータス');
    await taskB;
    expect(state).toBe('B月のステータス');

    // A が後から解決 → 破棄（陳腐化レスポンスに上書きされない）
    resolveA('A月のステータス');
    await taskA;
    expect(state).toBe('B月のステータス');
  });
});

// ========== parseYearInput ==========

describe('parseYearInput — 年入力ゲート', () => {
  it('部分入力（2 / 20 / 202）は null（リクエストを発火させない）', () => {
    expect(parseYearInput('2')).toBeNull();
    expect(parseYearInput('20')).toBeNull();
    expect(parseYearInput('202')).toBeNull();
  });

  it('4桁かつ 2000〜2100 のみ受理', () => {
    expect(parseYearInput('2000')).toBe(2000);
    expect(parseYearInput('2026')).toBe(2026);
    expect(parseYearInput('2100')).toBe(2100);
  });

  it('範囲外・桁数超過は null', () => {
    expect(parseYearInput('1999')).toBeNull();
    expect(parseYearInput('2101')).toBeNull();
    expect(parseYearInput('02026')).toBeNull();
    expect(parseYearInput('20260')).toBeNull();
  });

  it('空・非数字・混在は null、前後空白は許容', () => {
    expect(parseYearInput('')).toBeNull();
    expect(parseYearInput('abcd')).toBeNull();
    expect(parseYearInput('20a6')).toBeNull();
    expect(parseYearInput(' 2026 ')).toBe(2026);
  });
});

// ========== 版の解決（生成応答 vs ステータス応答） ==========

describe('版の解決 — 生成応答が次のステータス取得まで勝つ', () => {
  it('生成後、滞留していた旧ステータスの resolve が version を巻き戻さない', () => {
    // TaxReportPage と同じ二重ガード構成をシミュレート
    const monthEpoch = createEpochGuard();
    const statusSeq = createEpochGuard();
    let currentVersion = 0;

    const applyStatus = (epoch: number, seq: number, version: number) => {
      if (monthEpoch.isCurrent(epoch) && statusSeq.isCurrent(seq)) currentVersion = version;
    };

    // 生成前のステータス取得（第1版）— 未解決のまま滞留
    const e1 = monthEpoch.current();
    const s1 = statusSeq.next();

    // 生成成功 → 生成応答の version=2 を即時反映
    currentVersion = 2;

    // 生成直後の refreshStatus（seq が進む）— まだ未解決
    const e2 = monthEpoch.current();
    const s2 = statusSeq.next();

    // 滞留していた旧ステータス（version=1）が後から到着 → 破棄
    applyStatus(e1, s1, 1);
    expect(currentVersion).toBe(2);

    // 新しいステータス（version=2）到着 → 適用
    applyStatus(e2, s2, 2);
    expect(currentVersion).toBe(2);
  });

  it('月切替をまたいだ旧月ステータスは seq が最新でも破棄される', () => {
    const monthEpoch = createEpochGuard();
    const statusSeq = createEpochGuard();
    let currentVersion = 0;

    const applyStatus = (epoch: number, seq: number, version: number) => {
      if (monthEpoch.isCurrent(epoch) && statusSeq.isCurrent(seq)) currentVersion = version;
    };

    const e1 = monthEpoch.current();
    const s1 = statusSeq.next();
    monthEpoch.next(); // 月切替（新月のフェッチはまだ始まっていない）
    applyStatus(e1, s1, 9); // 旧月の応答 → 破棄
    expect(currentVersion).toBe(0);
  });
});

// ========== isCorrectionPhase / resolveGenerateButton ==========

const noIssues: TaxReportPreflightResult = { checks: [], canGenerate: true };
const withWarning: TaxReportPreflightResult = {
  checks: [{ code: 'W1', severity: 'WARNING', message: '未確認出荷があります', count: 2 }],
  canGenerate: true,
};
const withError: TaxReportPreflightResult = {
  checks: [
    { code: 'E1', severity: 'ERROR', message: '日次締め未実施', count: 3 },
    { code: 'W1', severity: 'WARNING', message: '未確認出荷があります', count: 1 },
  ],
  canGenerate: false,
};
const withMissingSale: TaxReportPreflightResult = {
  checks: [{ code: 'SALE_NOT_IN_REPORT', severity: 'ERROR', message: '売上欠落', count: 1 }],
  canGenerate: false,
};

it('SALE_NOT_IN_REPORT は件数がある場合だけハードゲートになる', () => {
  expect(hasSaleMissingFromReport(withMissingSale)).toBe(true);
  expect(hasSaleMissingFromReport({
    checks: [{ ...withMissingSale.checks[0], count: 0 }], canGenerate: true,
  })).toBe(false);
  expect(hasSaleMissingFromReport(null)).toBe(false);
});

describe('isCorrectionPhase — 修正版フェーズ判定', () => {
  it('NOT_STARTED / GENERATED は通常生成', () => {
    expect(isCorrectionPhase('NOT_STARTED', false)).toBe(false);
    expect(isCorrectionPhase('GENERATED', false)).toBe(false);
  });
  it('SENT / CHANGED_AFTER_SENT / CORRECTION_GENERATED は修正版', () => {
    expect(isCorrectionPhase('SENT', false)).toBe(true);
    expect(isCorrectionPhase('CHANGED_AFTER_SENT', false)).toBe(true);
    expect(isCorrectionPhase('CORRECTION_GENERATED', false)).toBe(true);
  });
  it('correctionRequired=true ならステータスに関わらず修正版', () => {
    expect(isCorrectionPhase('GENERATED', true)).toBe(true);
  });
});

describe('resolveGenerateButton — 生成ボタン状態', () => {
  const base = { correctionRequired: false, correctionReason: '', generating: false };

  it('未生成 + preflight 未実行 → 有効「5ファイル生成」', () => {
    const r = resolveGenerateButton({ ...base, status: 'NOT_STARTED', preflight: null });
    expect(r).toEqual({
      label: '5ファイル生成',
      disabled: false,
      needsReason: false,
      needsForce: false,
      disabledReason: null,
    });
  });

  it('生成済（未送付）→ 通常の再生成（5ファイル生成）', () => {
    const r = resolveGenerateButton({ ...base, status: 'GENERATED', preflight: noIssues });
    expect(r.label).toBe('5ファイル生成');
    expect(r.needsReason).toBe(false);
    expect(r.disabled).toBe(false);
  });

  it('送付済 → 「修正版を生成」、修正理由なしでは無効', () => {
    const r = resolveGenerateButton({ ...base, status: 'SENT', preflight: noIssues });
    expect(r.label).toBe('修正版を生成');
    expect(r.needsReason).toBe(true);
    expect(r.disabled).toBe(true);
    expect(r.disabledReason).toBe('修正理由を入力してください');
  });

  it('送付済 + 修正理由あり → 有効', () => {
    const r = resolveGenerateButton({
      ...base, status: 'SENT', preflight: noIssues, correctionReason: '仕入伝票 2 件追加',
    });
    expect(r.disabled).toBe(false);
    expect(r.needsReason).toBe(true);
  });

  it('修正理由が空白のみ → 無効のまま', () => {
    const r = resolveGenerateButton({
      ...base, status: 'CHANGED_AFTER_SENT', preflight: noIssues, correctionReason: '   ',
    });
    expect(r.disabled).toBe(true);
  });

  it('correctionRequired=true（GENERATED でも）→ 修正版扱い', () => {
    const r = resolveGenerateButton({
      ...base, status: 'GENERATED', correctionRequired: true, preflight: null,
    });
    expect(r.label).toBe('修正版を生成');
    expect(r.needsReason).toBe(true);
  });

  // 預検 19（裁定 261）: 送付の印が無くても、前の版の後に売鉄伝票を直していれば理由が要る
  const correctedSales: TaxReportPreflightResult = {
    canGenerate: true,
    checks: [{ code: 'SALE_CORRECTED_AFTER_REPORT', severity: 'WARNING', message: '第 1 版を作った後に直した売鉄伝票', count: 2, sampleSlipNos: [38011, 38012] }],
  };

  it('生成済（未送付）でも、前の版の後に直した売鉄伝票が在れば理由が要る。釦の名前は「修正版」にしない', () => {
    const r = resolveGenerateButton({ ...base, status: 'GENERATED', preflight: correctedSales });
    expect(r.needsReason).toBe(true);
    expect(r.disabled).toBe(true);
    expect(r.disabledReason).toBe('修正理由を入力してください');
    expect(r.label).not.toContain('修正版');
    expect(hasSaleCorrectedAfterReport(correctedSales)).toBe(true);
    expect(generateNeedsReason('GENERATED', false, correctedSales)).toBe(true);
  });

  it('その理由を書けば有効（確認事項ありの確認は従来どおり通す）', () => {
    const r = resolveGenerateButton({ ...base, status: 'GENERATED', preflight: correctedSales, correctionReason: '仕切書に合わせた' });
    expect(r).toMatchObject({ disabled: false, needsReason: true, needsForce: true, disabledReason: null });
  });

  it('直した売鉄伝票が 0 枚・預検未実行なら理由は要らない', () => {
    const zero: TaxReportPreflightResult = { canGenerate: true, checks: [{ ...correctedSales.checks[0], count: 0, sampleSlipNos: [] }] };
    expect(resolveGenerateButton({ ...base, status: 'GENERATED', preflight: zero }).needsReason).toBe(false);
    expect(hasSaleCorrectedAfterReport(zero)).toBe(false);
    expect(hasSaleCorrectedAfterReport(null)).toBe(false);
    expect(generateNeedsReason('GENERATED', false, null)).toBe(false);
    expect(generateNeedsReason('SENT', false, null)).toBe(true);
  });

  it('ERROR があっても生成は有効で、確認事項は画面上で知らせる', () => {
    const r = resolveGenerateButton({ ...base, status: 'NOT_STARTED', preflight: withError });
    expect(r.disabled).toBe(false);
    expect(r.needsForce).toBe(true);
    expect(r.label).toContain('確認事項あり');
  });

  it('WARNING のみ → 有効 + needsForce（確認ダイアログ経由）', () => {
    const r = resolveGenerateButton({ ...base, status: 'NOT_STARTED', preflight: withWarning });
    expect(r.disabled).toBe(false);
    expect(r.needsForce).toBe(true);
  });

  it('売上記録に載らない販売伝票がある場合は force でも生成できない', () => {
    const r = resolveGenerateButton({ ...base, status: 'NOT_STARTED', preflight: withMissingSale });
    expect(r.disabled).toBe(true);
    expect(r.needsForce).toBe(false);
    expect(r.disabledReason).toContain('売上記録に載らない販売伝票');
  });

  it('生成中 → 無効「生成中...」', () => {
    const r = resolveGenerateButton({ ...base, status: 'NOT_STARTED', preflight: noIssues, generating: true });
    expect(r.disabled).toBe(true);
    expect(r.label).toBe('生成中...');
  });
});

// ========== buildMailtoUrl ==========

describe('buildMailtoUrl — mailto URL 組み立て', () => {
  it('to はそのまま、subject/body はエンコード', () => {
    const url = buildMailtoUrl({
      to: 'zeirishi@example.com',
      cc: '',
      subject: '2026年6月分 月次資料',
      body: 'お世話になっております。',
    });
    expect(url.startsWith('mailto:zeirishi@example.com?')).toBe(true);
    expect(url).toContain(`subject=${encodeURIComponent('2026年6月分 月次資料')}`);
    expect(url).toContain(`body=${encodeURIComponent('お世話になっております。')}`);
    // 日本語が生のまま残っていない
    expect(url).not.toContain('月次資料');
  });

  it('改行は %0A にエンコードされる（+ にならない）', () => {
    const url = buildMailtoUrl({ to: 'a@b.jp', cc: '', subject: 'S', body: '1行目\n2行目' });
    expect(url).toContain('%0A');
    expect(url).not.toContain('+2');
    expect(url).toContain(`body=${encodeURIComponent('1行目\n2行目')}`);
  });

  it('cc ありの場合のみ cc= が含まれる', () => {
    const withCc = buildMailtoUrl({ to: 'a@b.jp', cc: 'boss@b.jp', subject: 's', body: 'b' });
    expect(withCc).toContain('cc=boss@b.jp');
    const noCc = buildMailtoUrl({ to: 'a@b.jp', cc: '', subject: 's', body: 'b' });
    expect(noCc).not.toContain('cc=');
  });

  it('スペースは %20（URLSearchParams の + ではない）', () => {
    const url = buildMailtoUrl({ to: 'a@b.jp', cc: '', subject: 'a b', body: '' });
    expect(url).toContain('subject=a%20b');
  });
});

// ========== parseContentDispositionFileName / fallbackFileName ==========

describe('parseContentDispositionFileName — ヘッダーからファイル名抽出', () => {
  it('filename*=UTF-8 形式（日本語）を優先して復号', () => {
    const header = `attachment; filename="fallback.csv"; filename*=UTF-8''${encodeURIComponent('売上記録_2026-06.csv')}`;
    expect(parseContentDispositionFileName(header)).toBe('売上記録_2026-06.csv');
  });
  it('filename="..." 形式', () => {
    expect(parseContentDispositionFileName('attachment; filename="report.zip"')).toBe('report.zip');
  });
  it('引用符なし filename= 形式', () => {
    expect(parseContentDispositionFileName('attachment; filename=plain.csv')).toBe('plain.csv');
  });
  it('ヘッダーなし → null', () => {
    expect(parseContentDispositionFileName(null)).toBeNull();
    expect(parseContentDispositionFileName('attachment')).toBeNull();
  });
});

describe('fallbackFileName — フォールバックファイル名', () => {
  it('CSV 種別は .csv、月は 0 埋め', () => {
    expect(fallbackFileName('SALES', 2026, 6)).toBe('売上記録_2026-06.csv');
  });
  it('ZIP は .zip', () => {
    expect(fallbackFileName('ZIP', 2026, 12)).toBe('ZIP一括_2026-12.zip');
  });
});

// ========== 事前チェックの対象伝票展開（sampleSlipNos） ==========

describe('sampleSlipNosOf — チェック行の伝票番号サンプル', () => {
  it('番号リストをそのまま返す', () => {
    expect(sampleSlipNosOf({ sampleSlipNos: [46149, 46150] })).toEqual([46149, 46150]);
  });
  it('旧バックエンド互換: フィールド欠落/undefined は空配列', () => {
    expect(sampleSlipNosOf({})).toEqual([]);
    expect(sampleSlipNosOf({ sampleSlipNos: undefined })).toEqual([]);
  });
});

describe('slipHistoryUrl — 取引履歴への検索リンク', () => {
  it('/history?q=<伝票番号> を生成する', () => {
    expect(slipHistoryUrl(46149)).toBe('/history?q=46149');
  });
});

describe('toggleExpandedCode — 展開行の開閉トグル', () => {
  it('未展開のコードを追加して展開する', () => {
    expect(toggleExpandedCode([], 'EMPTY_CUSTOMER')).toEqual(['EMPTY_CUSTOMER']);
    expect(toggleExpandedCode(['ZERO_AMOUNT'], 'EMPTY_CUSTOMER'))
      .toEqual(['ZERO_AMOUNT', 'EMPTY_CUSTOMER']);
  });
  it('展開済みのコードを取り除いて閉じる（他の展開は維持）', () => {
    expect(toggleExpandedCode(['ZERO_AMOUNT', 'EMPTY_CUSTOMER'], 'ZERO_AMOUNT'))
      .toEqual(['EMPTY_CUSTOMER']);
    expect(toggleExpandedCode(['EMPTY_CUSTOMER'], 'EMPTY_CUSTOMER')).toEqual([]);
  });
  it('入力配列を破壊しない', () => {
    const input = ['A'];
    toggleExpandedCode(input, 'B');
    toggleExpandedCode(input, 'A');
    expect(input).toEqual(['A']);
  });
});

// ========== formatBytes ==========

describe('formatBytes — ファイルサイズ表示', () => {
  it('境界: B / KB / MB', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(165120)).toBe('161.3 KB');
    expect(formatBytes(1024 * 1024)).toBe('1.0 MB');
  });
  it('null/undefined/負値 → null（表示しない）', () => {
    expect(formatBytes(null)).toBeNull();
    expect(formatBytes(undefined)).toBeNull();
    expect(formatBytes(-1)).toBeNull();
  });
});

describe('zipMemberCount: ZIP に入っているファイル数', () => {
  const files = (...types: string[]) => types.map((fileType) => ({ fileType }));

  it('今の版は 5 つ。ZIP 本体と確認用の 2 つは数えない', () => {
    expect(zipMemberCount(files('PURCHASE', 'SALES', 'EXPENSE', 'PURCHASE_TAX_BASIS', 'TRANSITIONAL_RELIEF', 'ZIP', 'PENDING_OUTBOUND', 'VOIDED_PURCHASE'))).toBe(5);
  });

  it('振込手数料の在る月は 6 つ（裁定 275）', () => {
    expect(zipMemberCount(files('PURCHASE', 'SALES', 'EXPENSE', 'PURCHASE_TAX_BASIS', 'TRANSITIONAL_RELIEF', 'TRANSFER_FEE', 'ZIP'))).toBe(6);
  });

  it('経過措置が無い過去の版は 4 つ', () => {
    expect(zipMemberCount(files('PURCHASE', 'SALES', 'EXPENSE', 'PURCHASE_TAX_BASIS', 'ZIP'))).toBe(4);
  });

  it('一覧が無いときは数を騙らない', () => {
    expect(zipMemberCount(undefined)).toBeNull();
    expect(zipMemberCount([])).toBeNull();
  });
});

describe('warnsStaleZipOnDownload', () => {
  it('古い版の ZIP だけ知らせる', () => {
    expect(warnsStaleZipOnDownload('ZIP', true)).toBe(true);
    expect(warnsStaleZipOnDownload('ZIP', false)).toBe(false);
    expect(warnsStaleZipOnDownload('ZIP', undefined)).toBe(false);
    expect(warnsStaleZipOnDownload('PURCHASE', true)).toBe(false);
  });
});
