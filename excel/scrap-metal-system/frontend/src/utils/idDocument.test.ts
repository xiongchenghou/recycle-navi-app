import { describe, it, expect } from 'vitest';
import {
  firstUnreviewedSide,
  intakeAgeDays,
  oldestIntakeAgeDays,
  idDocumentNeedsReview,
  resolveIdDocumentBadge,
  resolveIdDocumentEntryMenu,
  resolveIntakeAttach,
  resolveScanBannerFace,
  type IdScanPhase,
  lastSeenAgentLabel,
  scanFailureHintKey,
  resolveOcrApplyDefaults,
  describeScanJob,
  isScanJobTerminal,
  scanJobTimedOut,
  resolveScannerAvailability,
  formatIdDocumentDate,
  maskedDocNoDisplay,
  buildApplyPayload,
  printOutcome,
  printOutcomeMessageKey,
  resolveIdDocumentActions,
  idDocumentHasImages,
  resolveScanDoneNext,
  resolveScannerNoteKey,
  scanJobKeepsImage,
  scanJobPrintsCopy,
  scanModeKeepsImage,
  scanModePrintsCopy,
  SCAN_JOB_CLIENT_DEADLINE_MS,
  SCANNER_STALE_MS,
  type OcrApplyRow,
  autoAttachKey,
  shouldFireAutoAttach,
} from './idDocument';
import type { IdDocumentStatus, ScanJob, ScanJobStatus } from '../api/idDocuments';

/**
 * 本人確認の控えの判断は<b>全部ここ</b>にある（JSX に条件を書かない規則）。
 *
 * <p>この機能でいちばん怖い誤りは「本当は控えてあるのに<b>未コピー</b>と赤く出す」
 * ことではなく、その逆でもなく、<b>状態が取れていないのに未コピーと言い切る</b>こと。
 * 取得に失敗しただけの客に赤い札を出すと、現場は毎回すでに在るコピーを取り直す。
 * だから「取れなかった＝出さない」を最初の断言群で固定する。</p>
 */

const COPIED: IdDocumentStatus = {
  copied: true,
  copiedAt: '2026-08-30T10:15:00',
  copiedBy: 'テスト太郎',
  // ⚠️ 人が確認した写し。確認印が無いと（＝V77 の `ocr_reviewed_at` が空だと）
  //    緑の「済」ではなく<b>琥珀の「要確認」</b>になる —— それが正しい
  sides: [{ side: 'FRONT', hasImage: true, ocrStatus: 'DONE', ocrReviewedAt: '2026-08-30T10:20:00' }],
};

describe('resolveIdDocumentBadge — 徽章に何を出すか', () => {
  /**
   * 規則 1 の理由は<b>不変</b> —— 顧客が決まっていないのに<b>控えの状態</b>を出すと、
   * 前の客の「済 ✓」や赤い「未コピー」が新しい伝票に残る。
   *
   * <p>⚠️ 出す物は 2 度変わった: `hidden` →（2026-09-05）`offer` →（2026-09-20）`hidden`。
   * <b>変わったのは「何を出すか」だけで、「顧客マスタを見ない」は一度も変わっていない。</b>
   * だから `COPIED` を渡しても・`loading` を渡しても結果は同じ、という形で釘を打つ。</p>
   */
  it('顧客が決まっていなければ、状態が揃っていても状態は出さない', () => {
    expect(resolveIdDocumentBadge({ customerId: undefined, status: COPIED, loading: false }))
      .toEqual({ kind: 'hidden' });
    expect(resolveIdDocumentBadge({ customerId: null, status: COPIED, loading: true }))
      .toEqual({ kind: 'hidden' });
  });

  it('取得中は「確認中」— 未コピーの顔をしない', () => {
    expect(resolveIdDocumentBadge({ customerId: 7, status: null, loading: true }))
      .toEqual({ kind: 'loading' });
  });

  it('🔴 取得に失敗した（status が無く loading でもない）ときは何も出さない', () => {
    // ここが missing に倒れると、通信が切れているだけの日に全客が「未コピー」になる
    expect(resolveIdDocumentBadge({ customerId: 7, status: null, loading: false }))
      .toEqual({ kind: 'hidden' });
    expect(resolveIdDocumentBadge({ customerId: 7, status: undefined, loading: false }))
      .toEqual({ kind: 'hidden' });
  });

  it('コピー済みは日付つきで出す', () => {
    expect(resolveIdDocumentBadge({ customerId: 7, status: COPIED, loading: false }))
      .toEqual({ kind: 'copied', dateText: '2026/08/30' });
  });

  it('コピー済みだが日付が無くても落ちない（日付は空文字）', () => {
    expect(resolveIdDocumentBadge({ customerId: 7, status: { copied: true }, loading: false }))
      .toEqual({ kind: 'copied', dateText: '' });
  });

  it('🔴 控えが無くても「未取得」の小札は出さない（大王 2026-10-06 Q-20261006-04）', () => {
    expect(resolveIdDocumentBadge({ customerId: 7, status: { copied: false }, loading: false }))
      .toEqual({ kind: 'hidden' });
    // Jackson の non_null で copied ごと消えて届く形（false は消えないが、念のため）
    expect(resolveIdDocumentBadge({ customerId: 7, status: {}, loading: false }))
      .toEqual({ kind: 'hidden' });
    // 陽性対照: 控えが在れば従来どおり出る
    expect(resolveIdDocumentBadge({ customerId: 7, status: { copied: true }, loading: false }).kind).toBe('copied');
  });

  it('取得中でも、既に古い状態を持っていればそれを出し続ける（ちらつかせない）', () => {
    expect(resolveIdDocumentBadge({ customerId: 7, status: COPIED, loading: true }))
      .toEqual({ kind: 'copied', dateText: '2026/08/30' });
  });
});

describe('resolveOcrApplyDefaults — 読み取り結果のうち、既定で入れるもの', () => {
  const scanned = {
    name: '山田 花子',
    address: '架空県架空市テスト町 1-2-3',
    birthDate: '1980-01-02',
    // 証件番号も顧客マスタへ写す（大王の裁定 2026-09-03）。架空の番号
    docNo: '012345678901',
  };

  it('顧客側が空の項目だけ、既定でチェックが入る', () => {
    const rows = resolveOcrApplyDefaults(
      { name: '', address: null, birthDate: undefined, docNo: null }, scanned);
    expect(rows.map(r => r.field)).toEqual(['name', 'address', 'birthDate', 'docNo']);
    for (const row of rows) {
      expect(row.decision, row.field).toBe('fill');
      expect(row.checked, row.field).toBe(true);
    }
  });

  it('同じ値なら「same」— チェックしない（無駄な更新を飛ばさない）', () => {
    const rows = resolveOcrApplyDefaults(scanned, scanned);
    expect(rows.map(r => r.decision)).toEqual(['same', 'same', 'same', 'same']);
    expect(rows.every(r => !r.checked)).toBe(true);
  });

  it('🔴 証明書番号も他の項目と同じ規則で並ぶ（読み取り専用ではない）', () => {
    // 顧客マスタが空 → 入れる。違う番号 → conflict（黙って書き換えない）
    expect(resolveOcrApplyDefaults({ docNo: '' }, { docNo: '012345678901' })[0])
      .toEqual({ field: 'docNo', currentValue: '', scannedValue: '012345678901', decision: 'fill', checked: true });
    const conflict = resolveOcrApplyDefaults({ docNo: '999999999999' }, { docNo: '012345678901' })[0];
    expect(conflict.decision).toBe('conflict');
    expect(conflict.checked).toBe(false);
    expect(conflict.currentValue).toBe('999999999999');
  });

  it('全角・空白の違いは「同じ」とみなす', () => {
    const rows = resolveOcrApplyDefaults(
      { name: '山田　花子', address: 'Ａ－１', birthDate: '1980-01-02' },
      { name: '山田 花子', address: 'A-1', birthDate: '1980-01-02' }
    );
    expect(rows.map(r => r.decision)).toEqual(['same', 'same', 'same']);
  });

  it('🔴 値が違うときは conflict。既定ではチェックしない（黙って上書きしない）', () => {
    const rows = resolveOcrApplyDefaults(
      { name: '山田 太郎', address: '架空県架空市テスト町 9-9-9', birthDate: '1979-12-31', docNo: '999999999999' },
      scanned
    );
    expect(rows.map(r => r.decision)).toEqual(['conflict', 'conflict', 'conflict', 'conflict']);
    expect(rows.every(r => !r.checked)).toBe(true);
    // 並べて見せるために両方の値を持ち帰る
    expect(rows[0].currentValue).toBe('山田 太郎');
    expect(rows[0].scannedValue).toBe('山田 花子');
  });

  it('読み取れなかった項目は行そのものを出さない', () => {
    expect(resolveOcrApplyDefaults({ name: '' },
      { name: '   ', address: '', birthDate: undefined, docNo: '' })).toEqual([]);
    expect(resolveOcrApplyDefaults({ name: '' }, null)).toEqual([]);
    expect(resolveOcrApplyDefaults({ name: '' }, undefined)).toEqual([]);
  });

  it('生年月日は ISO のまま比べる（表示形へ直してから比べない）', () => {
    const rows = resolveOcrApplyDefaults({ birthDate: '1980-01-02' }, { birthDate: '1980-01-02' });
    expect(rows).toEqual([
      { field: 'birthDate', currentValue: '1980-01-02', scannedValue: '1980-01-02', decision: 'same', checked: false },
    ]);
  });

  it('性質: fill 以外の行にチェックが入ることは無い', () => {
    // 現在値・読み取り値の組み合わせを総当たりして、規則が一つも破れないことを見る
    const values = ['', '  ', '山田 花子', '山田　花子', '別人 次郎'];
    for (const current of values) {
      for (const scan of values) {
        for (const row of resolveOcrApplyDefaults({ name: current }, { name: scan })) {
          if (row.decision !== 'fill') {
            expect(row.checked, `${JSON.stringify([current, scan])}`).toBe(false);
          }
        }
      }
    }
  });
});

describe('buildApplyPayload — 送るのはチェックの入った行だけ', () => {
  const rows: OcrApplyRow[] = [
    { field: 'name', currentValue: '', scannedValue: '山田 花子', decision: 'fill', checked: true },
    { field: 'address', currentValue: '旧住所', scannedValue: '新住所', decision: 'conflict', checked: false },
    { field: 'birthDate', currentValue: '', scannedValue: '1980-01-02', decision: 'fill', checked: true },
    { field: 'docNo', currentValue: '', scannedValue: '012345678901', decision: 'fill', checked: true },
  ];

  it('チェックの入った項目だけを詰める', () => {
    expect(buildApplyPayload(rows)).toEqual({
      payload: { name: '山田 花子', birthDate: '1980-01-02', docNo: '012345678901' },
      dropped: [],
    });
  });

  it('人が conflict にチェックを入れたら、それは送る（既定と手動を混同しない）', () => {
    const manual = rows.map(r => (r.field === 'address' ? { ...r, checked: true } : r));
    expect(buildApplyPayload(manual).payload).toEqual({
      name: '山田 花子', address: '新住所', birthDate: '1980-01-02', docNo: '012345678901',
    });
  });

  it('1 つも選ばれていなければ空（呼び出し側は POST を飛ばさない）', () => {
    expect(buildApplyPayload(rows.map(r => ({ ...r, checked: false })))).toEqual({ payload: {}, dropped: [] });
    expect(buildApplyPayload([])).toEqual({ payload: {}, dropped: [] });
  });

  it('🔴 生年月日の形が壊れていても、氏名と住所は道連れにしない', () => {
    // 後端の birthDate は LocalDate。非 ISO をそのまま送ると Jackson が弾き、
    // **同じ本体の氏名も住所も一緒に 400 になる**（人は何が悪いか分からない）
    const bad = rows.map(r =>
      r.field === 'birthDate' ? { ...r, scannedValue: '昭和55年1月2日' } : { ...r, checked: true });
    const plan = buildApplyPayload(bad);
    expect(plan.payload).toEqual({
      name: '山田 花子', address: '新住所', docNo: '012345678901',
    });
    expect(plan.dropped).toEqual(['birthDate']);
  });

  it('カレンダー上あり得ない日付も落とす', () => {
    for (const bad of ['1980-02-30', '1980-13-01', '1980-00-10', '80-01-02', '1980/01/02', '1980-1-2']) {
      const plan = buildApplyPayload([
        { field: 'birthDate', currentValue: '', scannedValue: bad, decision: 'fill', checked: true },
      ]);
      expect(plan.dropped, bad).toEqual(['birthDate']);
      expect(plan.payload, bad).toEqual({});
    }
  });

  it('正しい ISO は通す（うるう日も）', () => {
    for (const ok of ['1980-01-02', '2000-02-29', '1999-12-31']) {
      const plan = buildApplyPayload([
        { field: 'birthDate', currentValue: '', scannedValue: ok, decision: 'fill', checked: true },
      ]);
      expect(plan.dropped, ok).toEqual([]);
      expect(plan.payload.birthDate, ok).toBe(ok);
    }
  });
});

describe('describeScanJob — 7 つの状態と、知らない状態', () => {
  const cases: Array<[ScanJobStatus, string, string, boolean]> = [
    ['REQUESTED', 'waiting', 'idDoc.job.waiting', false],
    ['CLAIMED', 'waiting', 'idDoc.job.waiting', false],
    ['SCANNING', 'scanning', 'idDoc.job.scanning', false],
    ['DONE', 'done', 'idDoc.job.done', true],
    ['FAILED', 'failed', 'idDoc.job.failed', true],
    ['CANCELLED', 'cancelled', 'idDoc.job.cancelled', true],
    ['EXPIRED', 'expired', 'idDoc.job.expired', true],
  ];

  it.each(cases)('%s → %s / %s / terminal=%s', (status, phase, messageKey, terminal) => {
    const d = describeScanJob(status);
    expect(d.phase).toBe(phase);
    expect(d.messageKey).toBe(messageKey);
    expect(d.terminal).toBe(terminal);
    expect(d.cancellable).toBe(!terminal);
  });

  it('知らない状態でも落ちず、終わったことにしない（勝手に諦めない）', () => {
    const d = describeScanJob('SOMETHING_NEW' as ScanJobStatus);
    expect(d.phase).toBe('unknown');
    expect(d.terminal).toBe(false);
    expect(d.messageKey).toBe('idDoc.status.unavailable');
  });

  it('失敗の説明は持ち帰る（後端は PII を含まない短い文だけ返す約束）', () => {
    expect(describeScanJob('FAILED', 'SCANNER_BUSY').detail).toBe('SCANNER_BUSY');
    expect(describeScanJob('DONE').detail).toBeUndefined();
  });
});

describe('isScanJobTerminal — 終わりの集合ちょうど', () => {
  it('終わっているのは 4 つだけ', () => {
    const all: ScanJobStatus[] = [
      'REQUESTED', 'CLAIMED', 'SCANNING', 'DONE', 'FAILED', 'CANCELLED', 'EXPIRED',
    ];
    expect(all.filter(isScanJobTerminal)).toEqual(['DONE', 'FAILED', 'CANCELLED', 'EXPIRED']);
  });
});

describe('scanJobTimedOut — 画面側の締切', () => {
  it('締切は 200 秒', () => {
    expect(SCAN_JOB_CLIENT_DEADLINE_MS).toBe(200_000);
  });

  it('199 秒はまだ待つ / 201 秒で諦める', () => {
    const started = 1_000_000;
    expect(scanJobTimedOut(started, started + 199_000)).toBe(false);
    expect(scanJobTimedOut(started, started + 201_000)).toBe(true);
  });

  it('締切は差し替えられる（テストと画面で同じ関数を使う）', () => {
    expect(scanJobTimedOut(0, 5_000, 4_000)).toBe(true);
    expect(scanJobTimedOut(0, 3_000, 4_000)).toBe(false);
  });
});

describe('resolveScannerAvailability — 事務所の代理が生きているか', () => {
  const now = Date.parse('2026-09-03T10:00:00Z');

  it('状態が取れていない＝ unknown（それでもスキャン釦は出す。答えは 409 が返す）', () => {
    expect(resolveScannerAvailability(null, now)).toBe('unknown');
    expect(resolveScannerAvailability(undefined, now)).toBe('unknown');
    expect(resolveScannerAvailability({}, now)).toBe('unknown');
  });

  it('online=false は offline', () => {
    expect(resolveScannerAvailability({ online: false }, now)).toBe('offline');
  });

  it('online=true で最終応答が新しければ online', () => {
    const lastSeenAt = new Date(now - 10_000).toISOString();
    expect(resolveScannerAvailability({ online: true, lastSeenAt }, now)).toBe('online');
  });

  it('online=true でも応答が 2 分より古ければ stale（注意書きを出す）', () => {
    expect(SCANNER_STALE_MS).toBe(120_000);
    const lastSeenAt = new Date(now - SCANNER_STALE_MS - 1_000).toISOString();
    expect(resolveScannerAvailability({ online: true, lastSeenAt }, now)).toBe('stale');
  });

  it('online=true で最終応答が読めなくても online のまま（読めない時刻で機能を止めない）', () => {
    expect(resolveScannerAvailability({ online: true }, now)).toBe('online');
    expect(resolveScannerAvailability({ online: true, lastSeenAt: 'ぐちゃぐちゃ' }, now)).toBe('online');
  });
});

describe('formatIdDocumentDate', () => {
  it('ISO の日時から日付だけを YYYY/MM/DD で出す', () => {
    expect(formatIdDocumentDate('2026-08-30T10:15:00')).toBe('2026/08/30');
    expect(formatIdDocumentDate('2026-08-30T10:15:00.123456Z')).toBe('2026/08/30');
    expect(formatIdDocumentDate('2026-08-30')).toBe('2026/08/30');
  });

  it('⚠️ 時区で日付をずらさない（後端は JST の壁時計を返す）', () => {
    // Date へ通して整形すると、この値は端末の時区次第で 8/29 にも 8/31 にもなる
    expect(formatIdDocumentDate('2026-08-30T23:59:59')).toBe('2026/08/30');
    expect(formatIdDocumentDate('2026-08-30T00:00:00')).toBe('2026/08/30');
  });

  it('無い・壊れているときは空文字（画面に Invalid Date を出さない）', () => {
    expect(formatIdDocumentDate(undefined)).toBe('');
    expect(formatIdDocumentDate(null)).toBe('');
    expect(formatIdDocumentDate('')).toBe('');
    expect(formatIdDocumentDate('きのう')).toBe('');
  });
});

describe('maskedDocNoDisplay — 証明書番号は画面に全桁を出さない', () => {
  it('後端が伏せて返した文字列はそのまま出す', () => {
    expect(maskedDocNoDisplay('********1234')).toBe('********1234');
  });

  it('無ければ空文字', () => {
    expect(maskedDocNoDisplay(undefined)).toBe('');
    expect(maskedDocNoDisplay(null)).toBe('');
  });

  it('🔴 万一 後端が全桁を返しても、画面へは出さない', () => {
    // 後端の契約は「伏せて返す」だが、契約が破れた日に**画面が最後の砦**になる。
    // 番号は架空（012345678901）。
    const out = maskedDocNoDisplay('012345678901');
    expect(out).not.toBe('012345678901');
    expect(out.endsWith('8901')).toBe(true);
  });

  it('性質: 出力に 12 桁の連番は決して現れない', () => {
    const twelveDigits = /\d{12}/;
    const samples = [
      '012345678901',
      'no.012345678901',
      '********1234',
      '0123 4567 8901',
      '01234567890123456',
      '',
    ];
    for (const s of samples) {
      expect(twelveDigits.test(maskedDocNoDisplay(s)), s).toBe(false);
    }
  });
});

describe('printOutcome — 紙のコピーが出たか（判定は printError で）', () => {
  const base: ScanJob = { id: 1, status: 'DONE', printCopy: true };

  it('印刷を頼んでいなければ「頼んでいない」', () => {
    expect(printOutcome(null)).toBe('not-requested');
    expect(printOutcome({ id: 1, status: 'DONE' })).toBe('not-requested');
    expect(printOutcome({ ...base, printCopy: false, printed: false })).toBe('not-requested');
  });

  it('🔴 読み取りが終わるまでは何も言わない（印刷は読み取りの後に始まる）', () => {
    for (const status of ['REQUESTED', 'CLAIMED', 'SCANNING'] as const) {
      expect(printOutcome({ ...base, status }), status).toBe('not-requested');
    }
  });

  it('🔴 中止・失敗・時間切れの依頼に「印刷中…」を出さない', () => {
    // 中止しても printCopy は true のまま終端へ行く。状態を見ないと
    // 「止めたはずの画面に印刷中が残り続ける」
    for (const status of ['CANCELLED', 'FAILED', 'EXPIRED'] as const) {
      expect(printOutcome({ ...base, status }), status).toBe('not-requested');
    }
  });

  it('待つ窓を過ぎたら「分からない」— 永久に「印刷中…」にしない', () => {
    expect(printOutcome(base, true)).toBe('unknown');
    // 結果が届いていれば窓を過ぎていても結果が勝つ
    expect(printOutcome({ ...base, printed: true }, true)).toBe('printed');
    expect(printOutcome({ ...base, printError: 'PAPER_JAM' }, true)).toBe('failed');
  });

  it('🔴 printed=false でエラーが無いのは「まだ」であって失敗ではない', () => {
    expect(printOutcome({ ...base, printed: false })).toBe('pending');
    expect(printOutcome(base)).toBe('pending');
  });

  it('printError が付いていれば失敗（画像は保存済み）', () => {
    expect(printOutcome({ ...base, printed: false, printError: 'PRINTER_OFFLINE' })).toBe('failed');
    // printed=true と矛盾していても、エラーが在るほうを信じる
    expect(printOutcome({ ...base, printed: true, printError: 'PAPER_JAM' })).toBe('failed');
  });

  it('printed=true でエラーが無ければ印刷済み', () => {
    expect(printOutcome({ ...base, printed: true })).toBe('printed');
  });
});

/* ══════════════════ 複合機の 3 通りの使い分け（V76） ══════════════════ */

describe('scanModeKeepsImage — 画像を残す便か', () => {
  it('COPY_ONLY だけが残さない', () => {
    expect(scanModeKeepsImage('SCAN_AND_COPY')).toBe(true);
    expect(scanModeKeepsImage('SCAN_ONLY')).toBe(true);
    expect(scanModeKeepsImage('COPY_ONLY')).toBe(false);
  });

  it('🔴 分からないときは「残す」に倒す（画像が在るのに無い前提の画面を出さない）', () => {
    expect(scanModeKeepsImage(undefined)).toBe(true);
    expect(scanModeKeepsImage(null)).toBe(true);
  });

  it('紙が出るのは SCAN_ONLY 以外', () => {
    expect(scanModePrintsCopy('SCAN_AND_COPY')).toBe(true);
    expect(scanModePrintsCopy('COPY_ONLY')).toBe(true);
    expect(scanModePrintsCopy('SCAN_ONLY')).toBe(false);
  });

  it('🔴 依頼から読むときも printCopy では見分けられない', () => {
    // COPY_ONLY も SCAN_AND_COPY も printCopy:true。ここが mode を見ていないと
    // 「画像は保存済み」の但し書きが紙だけの便にも出る
    const copyOnly: ScanJob = { id: 1, status: 'DONE', printCopy: true, mode: 'COPY_ONLY' };
    const both: ScanJob = { id: 2, status: 'DONE', printCopy: true, mode: 'SCAN_AND_COPY' };
    expect(copyOnly.printCopy).toBe(both.printCopy);
    expect(scanJobKeepsImage(copyOnly)).toBe(false);
    expect(scanJobKeepsImage(both)).toBe(true);
  });

  it('mode の無い応答（古い後端）は従来どおり printCopy で紙を判断する', () => {
    expect(scanJobPrintsCopy({ id: 1, status: 'DONE', printCopy: true })).toBe(true);
    expect(scanJobPrintsCopy({ id: 1, status: 'DONE', printCopy: false })).toBe(false);
    expect(scanJobKeepsImage({ id: 1, status: 'DONE', printCopy: true })).toBe(true);
    expect(scanJobPrintsCopy(null)).toBe(false);
  });

  it('mode が在ればそちらが勝つ（食い違っても mode を信じる）', () => {
    expect(scanJobPrintsCopy({ id: 1, status: 'DONE', printCopy: true, mode: 'SCAN_ONLY' }))
      .toBe(false);
  });
});

/*
 * 🔴 <b>入口は 5 つ → 4 つ（大王の裁定 2026-09-18）。</b>
 * 「ファイルを選ぶ」を畳んだ。原文「还上传什么图片就不上传图片了这个对于我们来说太鸡肋了」——
 * 証件を読むのは iPad の仕事になった（便6）ので、PC から手元の画像を選ぶのは
 * その流れの外で同じ物をもう一度作る動作でしかない。
 * ⚠️ 仕組み自体は消していない（スキャン失敗の帯からは今も呼べる）。消したのは<b>常時並ぶ入口</b>だけ。
 */
describe('resolveIdDocumentActions — 並べる入口（複合機を消した後）', () => {
  const online = resolveIdDocumentActions({ availability: 'online' });

  /**
   * 🔴 大王の裁定 2026-09-20:「不用这个功能了，不走复合机了，以后都走扫描仪、
   * 按钮放在那里没啥用，不要了」。
   *
   * <p>それまでは「機械が実在する日にしか並べない」で隠していたが、隠す条件が
   * {@code offline} だけで、<b>状態が読めない `unknown` は「使える」側</b>に落ちていた。
   * 本番でそれが起き（スクリーンショット 2026-09-20）、存在しない機械へ依頼が飛んで
   * 赤い帯が 3 本積み上がった。【実測】心跳 0 行・依頼 16 件中 失敗 9。</p>
   */
  it('🔴 複合機の 3 通りは<b>どの状態でも</b>並ばない。markOnly も無い（2026-10-06 拿掉）', () => {
    for (const availability of ['online', 'stale', 'unknown', 'offline'] as const) {
      const actions = resolveIdDocumentActions({ availability });
      expect(actions.filter((a) => a.group === 'machine'), availability).toHaveLength(0);
      // 確認待ちも画像も無い客には入口が 1 つも無い（空の出口を置かない）
      expect(actions.map((a) => a.key), availability).toEqual([]);
    }
  });

  it('依頼を出す入口が 1 つも無い（mode を持つ行が残っていない）', () => {
    expect(online.filter((a) => a.mode != null)).toHaveLength(0);
    // 「ファイルを選ぶ」も並ばない（裁定 2026-09-18）
    expect(online.find((a) => a.key === 'upload')).toBeUndefined();
  });

  it('入口が無い日は主役も無い', () => {
    expect(online.filter((a) => a.primary)).toHaveLength(0);
  });

  it('確認待ちが在る日は、それが主役（押した人を驚かせない）', () => {
    const review = resolveIdDocumentActions({ availability: 'online', needsReview: true });
    expect(review.filter((a) => a.primary)).toHaveLength(1);
    expect(review.find((a) => a.primary)?.key).toBe('review');
  });

  /* BOARD #43（大王 2026-09-26 15:4x 草稿通過）: 開単頁から証件をいつでも見られるように */
  it('画像が在る客では「証明書を見る」が主役（畳む先は無い）', () => {
    const menu = resolveIdDocumentEntryMenu({ availability: 'online', hasImages: true });
    expect(menu.primary?.key).toBe('view');
    expect(menu.overflow.map((a) => a.key)).toEqual([]);
  });

  it('確認待ちの日は「確認」が主役のまま、「見る」は ▾ に在る', () => {
    const actions = resolveIdDocumentActions({ availability: 'online', needsReview: true, hasImages: true });
    expect(actions.filter((a) => a.primary).map((a) => a.key)).toEqual(['review']);
    expect(actions.map((a) => a.key)).toEqual(['review', 'view']);
  });

  it('idDocumentHasImages: 1 面でも画像が在れば true、読めない・空は false', () => {
    expect(idDocumentHasImages({ sides: [{ hasImage: false }, { hasImage: true }] })).toBe(true);
    expect(idDocumentHasImages({ sides: [{ hasImage: false }] })).toBe(false);
    expect(idDocumentHasImages({})).toBe(false);
    expect(idDocumentHasImages(null)).toBe(false);
  });

  /* 注意書きそのものは残す —— 設定画面が代理の状態を出すのに同じ判定を使う */
  it('注意書きは 1 行だけ。読めないときは黙る', () => {
    expect(resolveScannerNoteKey('offline')).toBe('idDoc.job.offlineHint');
    expect(resolveScannerNoteKey('stale')).toBe('idDoc.job.scannerStale');
    expect(resolveScannerNoteKey('online')).toBeNull();
    expect(resolveScannerNoteKey('unknown')).toBeNull();
  });
});

describe('resolveScanDoneNext — 読み取りが終わったあと', () => {
  it('画像を残した便は読み取り結果の確認へ', () => {
    expect(resolveScanDoneNext({ id: 1, status: 'DONE', mode: 'SCAN_AND_COPY' }))
      .toEqual({ kind: 'ocr' });
    expect(resolveScanDoneNext({ id: 1, status: 'DONE', mode: 'SCAN_ONLY' }))
      .toEqual({ kind: 'ocr' });
  });

  it('🔴 紙だけの便は OCR を待ちに行かない（読み取り結果が存在しない）', () => {
    // 待ちに行くと 404 を数秒叩いたあげく「読み取れませんでした」に落ちる ——
    // 正常に終わった仕事が失敗の顔で終わる
    expect(resolveScanDoneNext({ id: 1, status: 'DONE', mode: 'COPY_ONLY' }))
      .toEqual({ kind: 'note', messageKey: 'idDoc.copyOnly.done' });
  });

  it('mode の無い応答は今までどおり読み取り結果へ', () => {
    expect(resolveScanDoneNext({ id: 1, status: 'DONE', printCopy: true }))
      .toEqual({ kind: 'ocr' });
  });
});

describe('describeScanJob — 終わり方の言い方は便で変わる', () => {
  it('紙だけの便の DONE は「コピーが出ました」', () => {
    expect(describeScanJob('DONE', null, 'COPY_ONLY').messageKey).toBe('idDoc.job.doneCopyOnly');
  });

  it('画像を残す便は今までどおり「読み取りが終わりました」', () => {
    expect(describeScanJob('DONE', null, 'SCAN_AND_COPY').messageKey).toBe('idDoc.job.done');
    expect(describeScanJob('DONE', null, 'SCAN_ONLY').messageKey).toBe('idDoc.job.done');
    expect(describeScanJob('DONE').messageKey).toBe('idDoc.job.done');
  });

  it('終わっていない状態の言い方は便によらない', () => {
    expect(describeScanJob('SCANNING', null, 'COPY_ONLY').messageKey).toBe('idDoc.job.scanning');
    expect(describeScanJob('FAILED', null, 'COPY_ONLY').messageKey).toBe('idDoc.job.failed');
  });
});

describe('printOutcome / printOutcomeMessageKey — 紙の結末（V76）', () => {
  const copyOnly: ScanJob = { id: 9, status: 'DONE', printCopy: true, mode: 'COPY_ONLY' };
  const scanOnly: ScanJob = { id: 9, status: 'DONE', printCopy: false, mode: 'SCAN_ONLY' };

  it('スキャンだけの便には紙の行を 1 つも出さない', () => {
    expect(printOutcome(scanOnly)).toBe('not-requested');
    expect(printOutcome({ ...scanOnly, printed: true })).toBe('not-requested');
  });

  it('🔴 ここでも mode が勝つ（printCopy を直接読んでいたら通らない）', () => {
    // 後端は 2 つを食い違わせないが、**この断言だけが**「printCopy を読む実装」と
    // 「mode を読む実装」を区別する。無いと、判断を printCopy へ戻す変更が
    // 全部緑のまま通る（実測: 変異が生き残った）
    expect(printOutcome({ id: 9, status: 'DONE', printCopy: true, mode: 'SCAN_ONLY', printed: true }))
      .toBe('not-requested');
    expect(printOutcome({ id: 9, status: 'DONE', printCopy: false, mode: 'COPY_ONLY', printed: true }))
      .toBe('printed');
  });

  it('紙だけの便でも結末は今までと同じ読み方（printError が失敗の印）', () => {
    expect(printOutcome({ ...copyOnly, printed: true })).toBe('printed');
    expect(printOutcome({ ...copyOnly, printed: false, printError: 'PAPER_JAM' })).toBe('failed');
  });

  it('🔴 「画像は保存済み」は紙だけの便では言わない（残した文言が逆向きの安全宣言になる）', () => {
    expect(printOutcomeMessageKey('failed', copyOnly)).toBe('idDoc.print.failedCopyOnly');
    expect(printOutcomeMessageKey('unknown', copyOnly)).toBe('idDoc.print.unknownCopyOnly');
  });

  it('画像を残した便では今までの文言のまま', () => {
    const both: ScanJob = { id: 9, status: 'DONE', printCopy: true, mode: 'SCAN_AND_COPY' };
    expect(printOutcomeMessageKey('failed', both)).toBe('idDoc.print.failed');
    expect(printOutcomeMessageKey('unknown', both)).toBe('idDoc.print.unknown');
    expect(printOutcomeMessageKey('failed', { id: 9, status: 'DONE', printCopy: true }))
      .toBe('idDoc.print.failed');
  });

  it('印刷中・印刷済みの文言は便によらない（画像の話をしていない）', () => {
    expect(printOutcomeMessageKey('printed', copyOnly)).toBe('idDoc.print.printed');
    expect(printOutcomeMessageKey('pending', copyOnly)).toBe('idDoc.print.printing');
  });
});

describe('scanFailureHintKey — 失敗コードを現場の言葉へ', () => {
  it('card_not_found は「載せてからもう一度」へ倒す', () => {
    expect(scanFailureHintKey('card_not_found: no row or column reached 2% dark pixels in 402x283'))
      .toBe('idDoc.job.failedCardNotFound');
  });

  it('region_not_honored は別の案内（機器の癖なので人には直せない）', () => {
    expect(scanFailureHintKey('region_not_honored: got 1680x2193, expected ~1181x827'))
      .toBe('idDoc.job.failedRegion');
  });

  it('この 2 つを同じ案内に混ぜない — 打つ手が違う', () => {
    expect(scanFailureHintKey('card_not_found: x')).not.toBe(scanFailureHintKey('region_not_honored: x'));
  });

  it('知らないコードは undefined（当てずっぽうで案内して空回りさせない）', () => {
    expect(scanFailureHintKey('scanner_unreachable: EHOSTUNREACH')).toBeUndefined();
    expect(scanFailureHintKey('')).toBeUndefined();
  });

  it('null / undefined でも落ちない', () => {
    expect(scanFailureHintKey(null)).toBeUndefined();
    expect(scanFailureHintKey(undefined)).toBeUndefined();
  });
});

describe('lastSeenAgentLabel — どの機械がいつ繋がっていたか', () => {
  it('機種と時刻を出す（事務所は EPSON・自宅は Brother なので名前で気づける）', () => {
    expect(lastSeenAgentLabel({ lastSeenAt: '2026-09-04T01:21:14.610443', scannerModel: 'Brother MFC-J5630CDW' }))
      .toEqual({ model: 'Brother MFC-J5630CDW', when: '09/04 01:21' });
  });

  it('スペース区切り（DB 由来）でも読める', () => {
    expect(lastSeenAgentLabel({ lastSeenAt: '2026-09-04 01:21:14', scannerModel: 'EPSON PX-M791FT' })?.when)
      .toBe('09/04 01:21');
  });

  it('機種を名乗らない代理でも時刻だけは出す（手掛かりを捨てない）', () => {
    expect(lastSeenAgentLabel({ lastSeenAt: '2026-09-04T01:21:14' })).toEqual({ model: '—', when: '09/04 01:21' });
    expect(lastSeenAgentLabel({ lastSeenAt: '2026-09-04T01:21:14', scannerModel: '  ' })?.model).toBe('—');
  });

  it('一度も繋がっていなければ何も出さない（推測で語らない）', () => {
    expect(lastSeenAgentLabel(null)).toBeNull();
    expect(lastSeenAgentLabel(undefined)).toBeNull();
    expect(lastSeenAgentLabel({ scannerModel: 'EPSON PX-M791FT' })).toBeNull();
  });

  it('壊れた時刻は黙って捨てる（画面に NaN を出さない）', () => {
    expect(lastSeenAgentLabel({ lastSeenAt: 'いつか' })).toBeNull();
    expect(lastSeenAgentLabel({ lastSeenAt: '' })).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════
   一键 + ▾（第 2 便 2-B・下半段）
   ══════════════════════════════════════════════════════════════════ */

describe('resolveIdDocumentEntryMenu — 畳むのであって削るのではない', () => {
  const AVAILABILITIES = ['online', 'stale', 'offline', 'unknown'] as const;

  /**
   * 🔴 2026-09-15 に向きが変わった。複合機の 3 通りは<b>機械が実在する日にしか並べない</b>
   * （大王の裁定）。以前は offline でも灰色で並べていたが、事務所の代理は一度も
   * 設置されていないので、本番では 3 つが永久に灰色で居座っていた。
   *
   * <p>⚠️ <b>「畳むのであって削らない」規律は生きている</b> —— 機械が在る日は 4 つとも在る。
   * 消えてよいのは「その日そもそも使えない入口」だけ。</p>
   *
   * <p>🔴 2026-09-18 に「ファイルを選ぶ」が外れて 5 → 4 になった（大王の裁定）。
   * 複合機が居ない日は <b>「コピー済にする」1 つだけ</b>になる —— 証件を読むのは
   * iPad の仕事で、その入口は伝票画面の「iPad へ渡す」。</p>
   */
  it.each(AVAILABILITIES)('%s のとき、入口は状態（確認待ち・画像）だけで決まり、機械の状態では変わらない', (availability) => {
    // 🔴 markOnly を拿掉した（2026-10-06）ので、素の客には入口が 0、確認待ち→review、画像→view
    for (const busy of [false, true]) {
      const none = resolveIdDocumentEntryMenu({ availability, busy });
      expect(none.primary, `入口 0 件のはず: ${availability}`).toBeNull();
      expect(none.overflow).toEqual([]);
      const both = resolveIdDocumentEntryMenu({ availability, busy, needsReview: true, hasImages: true });
      const keys = [both.primary?.key, ...both.overflow.map((a) => a.key)];
      expect(keys).toEqual(['review', 'view']);
    }
  });

  /**
   * 🔴 一键は「押したら何かが始まる」ことが唯一の売り。灰色で何も起きない釦が
   * 主役に座ると、機能そのものが消える。主役が居るなら押せる物。
   */
  it.each(AVAILABILITIES)('%s のとき、主役が居れば押せる', (availability) => {
    expect(resolveIdDocumentEntryMenu({ availability, needsReview: true }).primary?.disabled).toBe(false);
    expect(resolveIdDocumentEntryMenu({ availability, hasImages: true }).primary?.disabled).toBe(false);
  });

  it('送信中（busy）でも確認・見るは押せる（読むだけ・書かない）', () => {
    const busy = resolveIdDocumentEntryMenu({ availability: 'offline', busy: true, hasImages: true });
    expect(busy.primary?.key).toBe('view');
    expect(busy.primary?.disabled).toBe(false);
  });

  it('▾ は空（畳む先が無い）—— 入口が 1 つしか無いので', () => {
    expect(resolveIdDocumentEntryMenu({ availability: 'online', hasImages: true }).overflow).toHaveLength(0);
  });

  it('🔴 原稿台の一言はもう出さない（複合機が無いのだから置く台も無い）', () => {
    for (const availability of AVAILABILITIES) {
      expect(resolveIdDocumentEntryMenu({ availability }).hint, availability).toBeNull();
    }
  });

});

/* ══════════════════════════════════════════════════════════════════
   走っている便の帯
   ══════════════════════════════════════════════════════════════════ */

describe('resolveScanBannerFace — 帯に何を出すか', () => {
  const ALL: IdScanPhase[] = [
    'starting', 'running', 'printWait', 'done', 'failed', 'cancelled', 'timeout', 'offline',
  ];

  it('どの状態でも面が返る（既定へ落ちて空の帯にならない）', () => {
    for (const phase of ALL) {
      const f = resolveScanBannerFace({ phase, job: null });
      expect(f.messageKey, phase).toBeTruthy();
      expect(['running', 'success', 'warning', 'danger'], phase).toContain(f.tone);
    }
  });

  /**
   * 🔴 依頼の POST がまだ返っていない間も中止が要る。この 1 秒を落とすと、
   * 要求は飛んでいるのに止める手段が画面に無い時間ができ、
   * その間に代理が原稿台を読み始める。
   */
  it('走っている間（依頼が立つ前も含む）は中止できる', () => {
    for (const phase of ['starting', 'running'] as const) {
      expect(resolveScanBannerFace({ phase, job: null }).cancellable, phase).toBe(true);
    }
  });

  it('終わった便には中止を出さない（押しても止まる物が無い）', () => {
    for (const phase of ['done', 'failed', 'cancelled', 'timeout', 'offline', 'printWait'] as const) {
      expect(resolveScanBannerFace({ phase, job: null }).cancellable, phase).toBe(false);
    }
  });

  /**
   * 🔴 ここが消えると、機械が使えない日に写しを取る手段が 1 つも無くなる。
   */
  it('失敗・時間切れ・オフラインでは「ファイルを選ぶ」が出る', () => {
    for (const phase of ['failed', 'timeout', 'offline'] as const) {
      expect(resolveScanBannerFace({ phase, job: null }).offerUpload, phase).toBe(true);
    }
  });

  it('画像を残す便だけが「読み取った内容の確認」へ進める', () => {
    const done = { id: 1, status: 'DONE' as const };
    expect(
      resolveScanBannerFace({ phase: 'done', job: { ...done, mode: 'SCAN_AND_COPY' } }).offerReview
    ).toBe(true);
    expect(
      resolveScanBannerFace({ phase: 'done', job: { ...done, mode: 'SCAN_ONLY' } }).offerReview
    ).toBe(true);
    // 紙だけの便は画像がどこにも無い。押しても永久に空の面が開くだけ
    expect(
      resolveScanBannerFace({ phase: 'done', job: { ...done, mode: 'COPY_ONLY' } }).offerReview
    ).toBe(false);
  });

  it('紙だけの便は「読み取りが終わりました」と言わない（画像が在る気配を作らない）', () => {
    const done = { id: 1, status: 'DONE' as const };
    expect(
      resolveScanBannerFace({ phase: 'done', job: { ...done, mode: 'COPY_ONLY' } }).messageKey
    ).toBe('idDoc.copyOnly.done');
    expect(
      resolveScanBannerFace({ phase: 'done', job: { ...done, mode: 'SCAN_AND_COPY' } }).messageKey
    ).toBe('idDoc.job.done');
  });

  it('走っている最中の文言は依頼の状態から引く', () => {
    expect(
      resolveScanBannerFace({ phase: 'running', job: { id: 1, status: 'SCANNING' } }).messageKey
    ).toBe('idDoc.job.scanning');
    expect(
      resolveScanBannerFace({ phase: 'running', job: { id: 1, status: 'REQUESTED' } }).messageKey
    ).toBe('idDoc.job.waiting');
  });

  it('走っている間は帯を畳めない（走っている便が画面から消える）', () => {
    for (const phase of ['starting', 'running'] as const) {
      expect(resolveScanBannerFace({ phase, job: null }).dismissible, phase).toBe(false);
    }
  });

  it('終わった便は畳める（人が見た印を押せる）', () => {
    for (const phase of ['done', 'failed', 'cancelled', 'timeout', 'offline', 'printWait'] as const) {
      expect(resolveScanBannerFace({ phase, job: null }).dismissible, phase).toBe(true);
    }
  });
});

/* ══════════════════════════════════════════════════════════════════
   小札の「読み取り中」
   ══════════════════════════════════════════════════════════════════ */

describe('resolveIdDocumentBadge — 読み取り中（裁定 §2.5）', () => {
  it('走っている間は「読み取り中」。控えの有無より優先する', () => {
    // 撮り直しの最中に前の控えの緑「✓」を出すと、走っている便が無かったことになる
    expect(
      resolveIdDocumentBadge({
        customerId: 7,
        status: { copied: true, copiedAt: '2026-09-01T10:00:00' },
        scanning: true,
      })
    ).toEqual({ kind: 'scanning' });
    expect(resolveIdDocumentBadge({ customerId: 7, status: { copied: false }, scanning: true }))
      .toEqual({ kind: 'scanning' });
  });

  it('顧客が決まっていなくても、走っていれば「読み取り中」', () => {
    // 顧客未定の受付（車号だけ打って先に証件を読む）はこの機能の中心動線。
    // ここを hidden に倒すと、走っている便が画面のどこにも出なくなる
    expect(resolveIdDocumentBadge({ customerId: null, scanning: true })).toEqual({ kind: 'scanning' });
  });

  /**
   * 🔴 大王の裁定 2026-09-05（<b>2 度目の指摘</b>）は
   * 「<b>車号も名前も条件にするな</b>」だった ——
   * 「法人なら名刺を受け取った第一時間にスキャン＆コピーする。
   *   その時点では車牌も名前もまだ入れていない」。
   *
   * <p>⚠️ 2026-09-20 に複合機を消して、この場面で押せる入口が<b>1 つも無くなった</b>ので
   * 小札は出なくなった。<b>あの裁定を覆したのではない</b> —— 門は今も 1 つも無い。
   * 無くなったのは誘った先のほうで、顧客未定の入口は同じ識別行の右端の
   * <b>「iPad へ渡す」</b>（車号だけの受付でも押せる）。</p>
   *
   * <p>だからここで釘を打つのは「<b>何を渡しても条件で分岐しない</b>」——
   * 車号の有無で答えが変わらないこと自体が、あの裁定の本体。</p>
   */
  it('まだ何も打っていない画面でも、条件による分岐は 1 つも無い', () => {
    expect(resolveIdDocumentBadge({ customerId: null })).toEqual({ kind: 'hidden' });
  });

  it('走っていなければ従来どおり（控えが無ければ小札なし・在れば済）', () => {
    expect(resolveIdDocumentBadge({ customerId: 7, status: { copied: false }, scanning: false }))
      .toEqual({ kind: 'hidden' });
    expect(resolveIdDocumentBadge({ customerId: 7, status: { copied: true }, scanning: false }).kind).toBe('copied');
  });
});

/* ══════════════════════════════════════════════════════════════════
   顧客未定の受付と紐付け
   ══════════════════════════════════════════════════════════════════ */

describe('resolveIdDocumentBadge — 顧客未定では出さない（2026-09-20・複合機を消した後）', () => {
  /**
   * 🔴 <b>機械の在否で答えが変わらない</b>ことを釘で留める。
   * 以前は `offline` のときだけ隠しており、状態が読めない `unknown` は
   * 「使える」側へ落ちて<b>本番で 3 つ並んでしまった</b>（大王のスクリーンショット 2026-09-20）。
   * 分岐そのものを消したので、どの値でも同じ答えになる。
   */
  it('availability が何であっても同じ答え（分岐を消したことの証明）', () => {
    for (const availability of ['online', 'stale', 'offline', 'unknown'] as const) {
      expect(resolveIdDocumentBadge({ customerId: null, availability }))
        .toEqual({ kind: 'hidden' });
    }
    // 渡されない画面（顧客詳細）も同じ
    expect(resolveIdDocumentBadge({ customerId: null })).toEqual({ kind: 'hidden' });
  });

  /**
   * 🔴 規則 1 の理由は不変 —— 顧客が決まっていないのに<b>状態</b>を出すと、
   * 前の客の「済 ✓」が新しい伝票に残る。offer は控えの話ではなく誘いなので別物。
   * <b>規則を消さず、見る先を変える</b>（総窓口 `538789e3` の登録番号側と同じ形）。
   */
  it('顧客未定では控えの状態を一切見ない', () => {
    expect(
      resolveIdDocumentBadge({
        customerId: null,
        status: { copied: true, copiedAt: '2026-09-01T10:00:00' },
      })
    ).toEqual({ kind: 'hidden' });
  });

  /**
   * 🔴 <b>走っている便だけは、顧客が決まっていなくても出す。</b>
   * これは控えの話ではなく「いま動いている」という事実なので、
   * 顧客未定を理由に隠すと、iPad で読み取り中なのに PC から何も見えなくなる。
   */
  it('読み取りが走っている間は出す（隠す規則より先）', () => {
    expect(resolveIdDocumentBadge({ customerId: null, scanning: true }))
      .toEqual({ kind: 'scanning' });
  });
});

describe('resolveIdDocumentActions — 顧客未定（markOnly 拿掉後）', () => {
  it('顧客未定でも入口を足さない（markOnly が無いので「押せない釦」も残らない）', () => {
    const actions = resolveIdDocumentActions({ availability: 'online', customerKnown: false });
    expect(actions.map((a) => a.key)).toEqual([]);
  });

  it('確認待ち・画像の入口は顧客の有無で変わらない', () => {
    const actions = resolveIdDocumentActions({ availability: 'online', customerKnown: false, needsReview: true, hasImages: true });
    expect(actions.map((a) => a.key)).toEqual(['review', 'view']);
    expect(actions.every((a) => a.disabled === false)).toBe(true);
  });

  /**
   * 🔴 顧客未定の小札は<b>出さない</b>（当窓の裁定 2026-09-20・大王「你们自己协调」）。
   * 押せる入口が 1 つも残っていないので、名乗る物が無い。
   * 出口は同じ識別行の右端の「iPad へ渡す」（裁定 2026-09-17「毎単 iPad へ」）。
   */
  it('顧客未定では小札そのものを出さない', () => {
    for (const availability of ['online', 'stale', 'offline', 'unknown'] as const) {
      expect(resolveIdDocumentBadge({ customerId: null, availability }))
        .toEqual({ kind: 'hidden' });
    }
  });
});

describe('resolveIntakeAttach — 預かりを誰へ渡すか', () => {
  const base = { customerId: null, intakeId: 55, phase: 'done' as IdScanPhase };

  it('顧客が決まるまでは何もしない', () => {
    expect(resolveIntakeAttach({ entry: base })).toBe('none');
    expect(resolveIntakeAttach({ entry: base, tabCustomerId: null })).toBe('none');
  });

  it('いま登録したばかりの顧客へは黙って紐付ける（大王の裁定 2026-09-05）', () => {
    expect(
      resolveIntakeAttach({ entry: base, tabCustomerId: 7, justRegisteredCustomerId: 7 })
    ).toBe('auto');
  });

  /**
   * 🔴 分からないときは必ず確認へ倒す。「いま作った」証拠が無い経路で自動に倒すと、
   * <b>別人の法定記録が黙って出来上がる</b>（誰も気づけない側の事故）。
   */
  it('既存のお客様、あるいは証拠が無いときは確認する', () => {
    expect(resolveIntakeAttach({ entry: base, tabCustomerId: 7 })).toBe('confirm');
    expect(
      resolveIntakeAttach({ entry: base, tabCustomerId: 7, justRegisteredCustomerId: 9 })
    ).toBe('confirm');
  });

  it('顧客側で始まった便は対象外（相手は最初から決まっている）', () => {
    expect(
      resolveIntakeAttach({
        entry: { ...base, customerId: 3 },
        tabCustomerId: 7,
        justRegisteredCustomerId: 7,
      })
    ).toBe('none');
  });

  it('預かり行が出来ていない便は渡せない（紙だけの便・失敗・走行中）', () => {
    expect(resolveIntakeAttach({ entry: { ...base, intakeId: null }, tabCustomerId: 7 })).toBe('none');
    for (const phase of ['starting', 'running', 'failed', 'timeout', 'cancelled', 'offline'] as const) {
      expect(resolveIntakeAttach({ entry: { ...base, phase }, tabCustomerId: 7 }), phase).toBe('none');
    }
  });

  it('紙の結果を待っている間でも渡せる（画像はもう上がっている）', () => {
    expect(resolveIntakeAttach({ entry: { ...base, phase: 'printWait' }, tabCustomerId: 7 })).toBe('confirm');
  });
});

/* ══════════════════════════════════════════════════════════════════
   琥珀の「要確認」（介入感は消えないことで作る）
   ══════════════════════════════════════════════════════════════════ */

describe('idDocumentNeedsReview — 人がまだ見ていない読み取り', () => {
  it('読み取れて、まだ誰も見ていない面が在れば true', () => {
    expect(idDocumentNeedsReview({ copied: true, sides: [{ side: 'FRONT', ocrStatus: 'DONE' }] }))
      .toBe(true);
  });

  it('見た印が付いていれば false', () => {
    expect(
      idDocumentNeedsReview({
        copied: true,
        sides: [{ side: 'FRONT', ocrStatus: 'DONE', ocrReviewedAt: '2026-09-04T18:30:00' }],
      })
    ).toBe(false);
  });

  /**
   * 🔴 読めなかった写しに琥珀を付けると<b>降ろす手段が無い警報</b>になる ——
   * 見比べる材料がそもそも無いので、確認の面が開いても空。
   */
  it('DONE 以外は数えない（材料が無いものを警報にしない）', () => {
    for (const ocrStatus of ['PENDING', 'FAILED', 'SKIPPED'] as const) {
      expect(idDocumentNeedsReview({ copied: true, sides: [{ side: 'FRONT', ocrStatus }] }), ocrStatus)
        .toBe(false);
    }
  });

  it('材料が無い／状態が引けないときは何も言わない', () => {
    expect(idDocumentNeedsReview(null)).toBe(false);
    expect(idDocumentNeedsReview(undefined)).toBe(false);
    expect(idDocumentNeedsReview({ copied: true })).toBe(false);
  });

  it('裏面だけ未確認でも拾う（面ごとに読み取りは走る）', () => {
    expect(
      idDocumentNeedsReview({
        copied: true,
        sides: [
          { side: 'FRONT', ocrStatus: 'DONE', ocrReviewedAt: '2026-09-04T18:30:00' },
          { side: 'BACK', ocrStatus: 'DONE' },
        ],
      })
    ).toBe(true);
  });
});

describe('resolveIdDocumentBadge — 琥珀は緑より先', () => {
  /**
   * 🔴 控えが在ることより<b>人の判断待ち</b>が先。緑の「✓」を出すと、
   * 読み取り結果を誰も見ないまま「終わったこと」になる。
   */
  it('控えが在っても、未確認なら琥珀', () => {
    expect(
      resolveIdDocumentBadge({
        customerId: 7,
        status: { copied: true, copiedAt: '2026-08-30T10:15:00', sides: [{ side: 'FRONT', ocrStatus: 'DONE' }] },
      })
    ).toEqual({ kind: 'unconfirmed' });
  });

  it('走っている最中は「読み取り中」が優先（琥珀より先）', () => {
    expect(
      resolveIdDocumentBadge({
        customerId: 7,
        scanning: true,
        status: { copied: true, sides: [{ side: 'FRONT', ocrStatus: 'DONE' }] },
      })
    ).toEqual({ kind: 'scanning' });
  });
});

describe('resolveIdDocumentActions — 琥珀のときの一键は「確認する」', () => {
  it('確認が主役になり、登録の入口はその次へ下がる', () => {
    const menu = resolveIdDocumentEntryMenu({ availability: 'online', needsReview: true });
    expect(menu.primary?.key).toBe('review');
    // markOnly を拿掉した後（2026-10-06）、畳まれる先は無い（画像が在れば「見る」）
    expect(menu.overflow.map((a) => a.key)).toEqual([]);
  });

  it('主役はちょうど 1 つ（scan と review が同時に主役にならない）', () => {
    const actions = resolveIdDocumentActions({ availability: 'online', needsReview: true });
    expect(actions.filter((a) => a.primary)).toHaveLength(1);
  });

  it('複合機が居ない日でも、確認が主役のまま（押せる入口）', () => {
    const menu = resolveIdDocumentEntryMenu({ availability: 'offline', needsReview: true });
    expect(menu.primary?.key).toBe('review');
    expect(menu.primary?.disabled).toBe(false);
  });

  it('未確認が無ければ確認の入口は出ない（押しても空の面が開くだけ）', () => {
    expect(resolveIdDocumentActions({ availability: 'online' }).map((a) => a.key))
      .not.toContain('review');
  });
});

describe('firstUnreviewedSide — 確認の面を「表」に固定しない', () => {
  /**
   * 🔴 固定すると、<b>裏だけ未確認のとき警報が降りない</b> ——
   * 押しても表（確認済み）を取りに行って面が空で終わり、琥珀が永久に残る。
   */
  it('裏だけ未確認なら裏を返す', () => {
    expect(
      firstUnreviewedSide({
        sides: [
          { side: 'FRONT', ocrStatus: 'DONE', ocrReviewedAt: '2026-09-04T18:30:00' },
          { side: 'BACK', ocrStatus: 'DONE' },
        ],
      })
    ).toBe('BACK');
  });

  it('両方未確認なら表から（伝票画面の既定と揃える）', () => {
    expect(
      firstUnreviewedSide({
        sides: [{ side: 'BACK', ocrStatus: 'DONE' }, { side: 'FRONT', ocrStatus: 'DONE' }],
      })
    ).toBe('FRONT');
  });

  it('待っている面が無ければ null', () => {
    expect(firstUnreviewedSide(null)).toBeNull();
    expect(
      firstUnreviewedSide({ sides: [{ side: 'FRONT', ocrStatus: 'DONE', ocrReviewedAt: 'x' }] })
    ).toBeNull();
    expect(firstUnreviewedSide({ sides: [{ side: 'FRONT', ocrStatus: 'FAILED' }] })).toBeNull();
  });
});

describe('預かりの経過日数 — 件数だけだと慣れる', () => {
  const DAY = 86_400_000;
  const now = Date.UTC(2026, 8, 5, 12, 0, 0);

  it('日で数える（時刻では出さない）', () => {
    expect(intakeAgeDays(new Date(now - 3 * DAY).toISOString(), now)).toBe(3);
    expect(intakeAgeDays(new Date(now - 3 * DAY + 1000).toISOString(), now)).toBe(2);
  });

  /**
   * 🔴 壊れた時刻を 0 にすると「今日預かった」に化け、
   * <b>いちばん古い行が一番新しく見える</b>。
   */
  it('欄が無い・壊れているときは数えない（0 に化けさせない）', () => {
    expect(intakeAgeDays(undefined, now)).toBeNull();
    expect(intakeAgeDays('', now)).toBeNull();
    expect(intakeAgeDays('いつか', now)).toBeNull();
  });

  it('時計が進んでいる行でも負にしない', () => {
    expect(intakeAgeDays(new Date(now + DAY).toISOString(), now)).toBe(0);
  });

  it('いちばん古いものを返す（平均でも新しいほうでもない）', () => {
    expect(
      oldestIntakeAgeDays(
        [
          { createdAt: new Date(now - DAY).toISOString() },
          { createdAt: new Date(now - 30 * DAY).toISOString() },
          { createdAt: undefined },
        ],
        now
      )
    ).toBe(30);
  });

  it('数えられる行が 1 つも無ければ null（0 日と言わない）', () => {
    expect(oldestIntakeAgeDays([], now)).toBeNull();
    expect(oldestIntakeAgeDays([{ createdAt: 'いつか' }], now)).toBeNull();
  });
});

/* ══════════════════════════════════════════════════════════════════
   法人には赤を出さない（§2.2 / §5.3 の cardMissing）
   ══════════════════════════════════════════════════════════════════ */

describe('resolveIdDocumentBadge — 法人と個人で求める物が違う', () => {
  const NO_COPY = { copied: false };

  /**
   * 🔴 2026-10-06（Q-20261006-04）: 「未取得」を言う小札は個人の赤も法人の名刺の灰も出さない。
   * 区分（法人／個人／不明）で言い分けていた根拠（§2.2・法人は証件でなく名刺）は、言い分ける相手の札が
   * 無くなったので不要。ここでは<b>どの区分でも hidden</b> であること、法人の「済」「確認待ち」が
   * 従来どおりであること（下の 2 つ）を押さえる。
   */
  it('どの区分でも、控えが無ければ小札は出さない', () => {
    for (const kind of ['CORPORATE', 'INDIVIDUAL', 'SOLE_PROPRIETOR', null, '', undefined] as const) {
      expect(resolveIdDocumentBadge({ customerId: 7, status: NO_COPY, customerKind: kind }), String(kind))
        .toEqual({ kind: 'hidden' });
    }
  });

  it('法人でも控えが在れば「済」（名刺を貰った客を催促しない）', () => {
    expect(
      resolveIdDocumentBadge({
        customerId: 7,
        status: { copied: true, copiedAt: '2026-08-30T10:15:00' },
        customerKind: 'CORPORATE',
      })
    ).toEqual({ kind: 'copied', dateText: '2026/08/30' });
  });

  it('未確認の琥珀は法人より先（人の判断待ちが最優先）', () => {
    expect(
      resolveIdDocumentBadge({
        customerId: 7,
        status: { copied: false, sides: [{ side: 'FRONT', ocrStatus: 'DONE' }] },
        customerKind: 'CORPORATE',
      })
    ).toEqual({ kind: 'unconfirmed' });
  });
});


/**
 * 🔴 <b>2026-09-05 に本番で出た欠陥そのもの。</b>
 *
 * <p>代理が事務所に未導入で `availability === 'offline'` なのに、小札の下の常駐 1 行が
 * 「先に原稿台の左上へ証件を置き、ふたを閉めてから押してください。」と出続け、
 * <b>押すとファイル選択ダイアログが開いていた</b>。大王「你这设计的是什么狗东西？」。</p>
 *
 * <p>根因は 2 つ: ①常駐行の条件に<b>機械の在否が入っていなかった</b>
 * ②条件が「この顧客が写し済みでない」だけで、本番 9,258 人中 9,252 人が未写しなので
 * <b>事実上いつでも出た</b>（一日 50〜90 回使う欄の真上に丸ごと 1 行）。</p>
 */
describe('🔴 押す前に「押したら何が起きるか」を言う', () => {
  describe('小札そのものが名乗る（説明の行は置かない）', () => {
    /**
     * 🔴 機械が居ない日は一键が黙って「ファイルを選ぶ」へ降格する。
     * 小札が<b>状態</b>のままだと押した人は原稿台を探す。
     */
    /**
     * 🔴 2026-09-18 に向きが変わった。以前は「画像を選ぶ」と誘っていたが、
     * その入口ごと畳んだ（大王の裁定）ので、押しても<b>顧客未定では何も出来ない</b>。
     * 名乗る物が無いなら、名乗らずに消える。
     */
    it('複合機が繋がっていなければ小札を出さない（空手で帰す入口を残さない）', () => {
      expect(resolveIdDocumentBadge({ customerId: null, availability: 'offline' }))
        .toEqual({ kind: 'hidden' });
    });

    it('繋がっていても出さない（2026-09-20 以降は機械の在否と無関係）', () => {
      // 機械が生き返っても、操作員に見える入口は戻らない（戻すのは裁定の仕事）
      expect(resolveIdDocumentBadge({ customerId: null, availability: 'online' }))
        .toEqual({ kind: 'hidden' });
      expect(resolveIdDocumentBadge({ customerId: null, availability: 'stale' }))
        .toEqual({ kind: 'hidden' });
      expect(resolveIdDocumentBadge({ customerId: null })).toEqual({ kind: 'hidden' });
    });

    /**
     * 🔴 <b>機械の在否で文言を変えるのは「誘い」だけ。</b>
     * 走っている便のほうが優先だし、法定の控えが在るかは別の事実なので触らない
     * —— 触ると赤い催促が機械の都合で消える。
     */
    it('走っている便のほうが優先（機械が居なくても「読み取り中」）', () => {
      expect(resolveIdDocumentBadge({ customerId: null, availability: 'offline', scanning: true }))
        .toEqual({ kind: 'scanning' });
    });

    it('顧客が決まっている客の状態は機械の在否で変わらない', () => {
      const status = { copied: false, sides: [] } as never;
      expect(resolveIdDocumentBadge({ customerId: 7, status, availability: 'offline' }).kind)
        .toBe('hidden');
      expect(resolveIdDocumentBadge({ customerId: 7, status, availability: 'online' }).kind)
        .toBe('hidden');
    });
  });

  describe('menu.hint — 「原稿台へ置け」は原稿台が使える日だけ', () => {
    /**
     * 🔴 これが今日の欠陥。機械が居ない日に原稿台の話をすると、
     * <b>起きないことを指示する</b>ことになる。
     */
    it('複合機が繋がっていなければ出さない', () => {
      expect(resolveIdDocumentEntryMenu({ availability: 'offline' }).hint).toBeNull();
    });

    /* 🔴 2026-09-20: 複合機そのものを消したので、繋がっている日も原稿台の話は出さない */
    it('繋がっていても出さない（原稿台を使う入口がもう無い）', () => {
      expect(resolveIdDocumentEntryMenu({ availability: 'online' }).hint).toBeNull();
      expect(resolveIdDocumentEntryMenu({ availability: 'stale' }).hint).toBeNull();
    });

    /**
     * 陽性対照 —— 機械が居ない日でも<b>主役は必ず在る</b>（押せば何かが始まる）。
     * そしてそれは「ファイルを選ぶ」であって、原稿台の話ではない。
     */
    it('機械が居ない日で、画像も確認待ちも無ければ主役は居ない（押せない釦を作らない）', () => {
      expect(resolveIdDocumentEntryMenu({ availability: 'offline' }).primary).toBeNull();
    });
  });
});

describe('🔴 自動の紐付けは「その相手へ、その控えを」一度だけ（描画のたびに投げない）', () => {
  it('陽性対照: 顧客と控えの組から鍵が作れる', () => {
    // ⚠️ 本番の jobId は<b>数値</b>（`useIdScanStore` の `jobId: number`）。
    //    文字列だけで検査すると、実際に渡る型を一度も通さないまま緑になる
    expect(autoAttachKey({ jobId: 7, customerId: 42 })).toBe('42:7');
    expect(autoAttachKey({ jobId: 'job-1', customerId: 42 })).toBe('42:job-1');
  });

  it('相手が決まっていなければ鍵は作らない（＝撃たない）', () => {
    expect(autoAttachKey({ jobId: 'job-1', customerId: null })).toBeNull();
    expect(autoAttachKey({ jobId: 'job-1', customerId: undefined })).toBeNull();
    expect(autoAttachKey({ jobId: '', customerId: 42 })).toBeNull();
    expect(autoAttachKey(null)).toBeNull();
    expect(autoAttachKey(undefined)).toBeNull();
  });

  it('🔴 効果が何度走っても、同じ組では 1 度しか撃たない（本番で起きていた形）', () => {
    const key = autoAttachKey({ jobId: 'job-1', customerId: 42 });
    let last: string | null = null;
    let fired = 0;
    // 描画 5 回ぶん。以前はここで 5 回 POST が飛んでいた
    for (let i = 0; i < 5; i++) {
      if (shouldFireAutoAttach(key, last)) { fired++; last = key; }
    }
    expect(fired, '描画の回数だけ紐付けを投げてはいけない').toBe(1);
  });

  it('🔴 相手を選び直したら、同じ控えでも 2 人目へ撃つ（「一度きり」にしない）', () => {
    let last: string | null = null;
    const a = autoAttachKey({ jobId: 'job-1', customerId: 42 });
    const b = autoAttachKey({ jobId: 'job-1', customerId: 77 });
    let fired = 0;
    for (const k of [a, a, b, b, a]) {
      if (shouldFireAutoAttach(k, last)) { fired++; last = k; }
    }
    // 42 → 77 → 42 の 3 回。控えだけを鍵にすると 1 回になり、2 人目に付かない
    expect(fired).toBe(3);
  });

  it('鍵が無い便では撃たない', () => {
    expect(shouldFireAutoAttach(null, null)).toBe(false);
    expect(shouldFireAutoAttach(null, '42:job-1')).toBe(false);
  });
});
