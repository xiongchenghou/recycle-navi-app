import { describe, it, expect } from 'vitest';
import {
  COUNTER_EMPTY_MARK,
  DETAILS_PAD_MAX,
  DETAILS_PAD_MIN,
  DETAILS_ROW_BASE_H,
  DETAILS_THEAD_H,
  SIGNATURE_ASPECT,
  SIGNATURE_MAX_W,
  SIGNATURE_MIN_W,
  counterProfileRowFace,
  fitDetailsTable,
  fitSignatureBox,
} from './counterFlow';
import {
  ID1_ASPECT,
  SCAN_FRAME_MAX_H,
  SCAN_FRAME_MIN_H,
  scanFrameMessage,
  scanFrameSize,
} from './counterScanFace';
import { resolveCounterPushDetails } from './counterStrip';

/**
 * 受付 iPad の「一屏契約」（⑦⑧⑨）と、確認頁の 3 行（②③）、
 * 「明細を送る」の門（⑥）—— いずれも 2026-09-17 の大王の指摘に対する護り。
 *
 * <p>🔴 この画面には描画テストが無い。だから判断を JSX から追い出し、
 * <b>ここで落ちるようにしておく</b>のが唯一の守り方。</p>
 */

/* ══════════════════ ⑦ 証件枠 ══════════════════ */

describe('証明書枠の大きさ（⑦）', () => {
  it('比は ID-1（85.6×54）のまま —— 空いている場所が変わっても崩れない', () => {
    for (const box of [
      { width: 768, height: 200 },   // iPad 横置き（狭い）
      { width: 768, height: 480 },   // MacBook
      { width: 1200, height: 900 },  // 大画面
      { width: 400, height: 900 },   // 縦長
    ]) {
      const f = scanFrameSize(box)!;
      expect(f, JSON.stringify(box)).not.toBeNull();
      expect(Math.abs(f.width / f.height - ID1_ASPECT), JSON.stringify(box)).toBeLessThan(0.01);
    }
  });

  it('🔴 空いている場所が広がれば枠も育つ（固定値に戻っていない）', () => {
    const small = scanFrameSize({ width: 768, height: 220 })!;
    const large = scanFrameSize({ width: 768, height: 400 })!;
    expect(large.height).toBeGreaterThan(small.height);
    expect(large.width).toBeGreaterThan(small.width);
  });

  it('箱からはみ出さない（幅でも高さでも）', () => {
    for (const box of [
      { width: 768, height: 300 },
      { width: 300, height: 900 },
      { width: 1400, height: 1000 },
    ]) {
      const f = scanFrameSize(box)!;
      // 下限に達している便だけは、はみ出しを許して箱をスクロールさせる（設計）
      if (f.height > SCAN_FRAME_MIN_H) {
        expect(f.height, JSON.stringify(box)).toBeLessThanOrEqual(Math.ceil(box.height));
        expect(f.width, JSON.stringify(box)).toBeLessThanOrEqual(Math.ceil(box.width));
      }
    }
  });

  it('上限で頭打ちになる（27 インチの画面で巨大にならない）', () => {
    const f = scanFrameSize({ width: 4000, height: 3000 })!;
    expect(f.height).toBe(SCAN_FRAME_MAX_H);
  });

  it('下限を割らない（枠の中の一行が収まらなくなる）', () => {
    const f = scanFrameSize({ width: 768, height: 40 })!;
    expect(f.height).toBe(SCAN_FRAME_MIN_H);
  });

  it('測れていないうちは null（0×0 の枠を一瞬出さない）', () => {
    expect(scanFrameSize(null)).toBeNull();
    expect(scanFrameSize({ width: 0, height: 0 })).toBeNull();
    expect(scanFrameSize({ width: Number.NaN, height: 100 })).toBeNull();
  });
});

describe('待たせている最中の一行（①）', () => {
  it('読み取り中とカメラ準備中は busy（＝濃い字＋動く合図を出す面）', () => {
    expect(scanFrameMessage({ camera: 'READY', phase: 'READING', testMode: false }))
      .toEqual({ key: 'counterTablet.scan.reading', tone: 'busy' });
    expect(scanFrameMessage({ camera: 'OPENING', phase: 'IDLE', testMode: false }))
      .toEqual({ key: 'counterTablet.scan.cameraOpening', tone: 'busy' });
  });

  it('🔴 薄い灰（muted）は 1 つも返らない（大王「太白」への答え）', () => {
    const cameras = ['OPENING', 'READY', 'UNAVAILABLE', 'DENIED'] as const;
    const phases = ['IDLE', 'READING', 'RETRY', 'WAITING_STAFF'] as const;
    const tones = new Set<string>();
    for (const camera of cameras) {
      for (const phase of phases) {
        for (const testMode of [true, false]) {
          const m = scanFrameMessage({ camera, phase, testMode });
          if (m) tones.add(m.tone);
        }
      }
    }
    expect(tones.size, '陽性対照: 少なくとも 1 つは返っている').toBeGreaterThan(0);
    expect([...tones].sort()).toEqual(['busy', 'test', 'warn']);
  });
});

/* ══════════════════ ⑧ 明細表 ══════════════════ */

describe('明細表の収まり（⑧）', () => {
  /** 伝票 1 枚の上限。`useSlipTabStore.MAX_ITEMS` / 後端 `PdfService.TOTAL_ROWS`（2026-09-17 実測） */
  const WORST_CASE_ROWS = 7;

  it('余裕があれば刻み（12）のまま —— 余白を無駄に削らない', () => {
    const fit = fitDetailsTable(600, WORST_CASE_ROWS);
    expect(fit.padY).toBe(DETAILS_PAD_MAX);
    expect(fit.fits).toBe(true);
  });

  it('🔴 狭くなれば余白だけを詰めて 7 行を収める', () => {
    // 7 行が刻み 12 のままなら 46 + 7×53 = 417px 要る。300px しか無い便
    const fit = fitDetailsTable(300, WORST_CASE_ROWS);
    expect(fit.padY).toBeLessThan(DETAILS_PAD_MAX);
    expect(fit.padY).toBeGreaterThanOrEqual(DETAILS_PAD_MIN);
    expect(fit.fits, `pad=${fit.padY} tableH=${fit.tableHeight}`).toBe(true);
  });

  it('余白の下限は割らない（罫と字がくっつく）', () => {
    const fit = fitDetailsTable(120, WORST_CASE_ROWS);
    expect(fit.padY).toBe(DETAILS_PAD_MIN);
  });

  it('🔴 どうしても入らない便は<b>黙らず px で言う</b>（字を縮めて誤魔化さない）', () => {
    const fit = fitDetailsTable(120, WORST_CASE_ROWS);
    expect(fit.fits).toBe(false);
    expect(fit.shortfallPx).toBeGreaterThan(0);
    // 表の高さ − 箱 と一致する（数が説明できる）
    expect(fit.shortfallPx).toBe(Math.ceil(fit.tableHeight - 120));
  });

  it('最悪の場合（7 行）でも計算の形が合っている', () => {
    const fit = fitDetailsTable(500, WORST_CASE_ROWS);
    expect(fit.tableHeight)
      .toBe(DETAILS_THEAD_H + WORST_CASE_ROWS * (DETAILS_ROW_BASE_H + fit.padY * 2));
  });

  it('明細がまだ無い便・測れていない便は既定へ倒れる（NaN を版面へ流さない）', () => {
    expect(fitDetailsTable(null, 3).padY).toBe(DETAILS_PAD_MAX);
    expect(fitDetailsTable(Number.NaN, 3).padY).toBe(DETAILS_PAD_MAX);
    expect(fitDetailsTable(500, 0).fits).toBe(true);
  });
});

/* ══════════════════ ⑨ 署名欄 ══════════════════ */

describe('署名欄の大きさ（⑨）', () => {
  it('🔴 比は紙の「ごサイン」枠のまま（印刷される署名が縮まない）', () => {
    for (const box of [
      { width: 768, height: 140 },
      { width: 768, height: 400 },
      { width: 1400, height: 900 },
    ]) {
      const f = fitSignatureBox(box)!;
      expect(Math.abs(f.width / f.height - SIGNATURE_ASPECT), JSON.stringify(box))
        .toBeLessThan(0.02);
    }
  });

  it('空いている場所が広がれば育つ（MacBook で小さいままにならない）', () => {
    const narrow = fitSignatureBox({ width: 768, height: 160 })!;
    const roomy = fitSignatureBox({ width: 768, height: 400 })!;
    expect(roomy.width).toBeGreaterThan(narrow.width);
  });

  it('物理の上限で頭打ち（腕ごと振る大きさにしない）', () => {
    const f = fitSignatureBox({ width: 3000, height: 2000 })!;
    expect(f.width).toBe(SIGNATURE_MAX_W);
  });

  it('🔴 下限（約 15cm）を割るくらいなら、収まらないと数で言う', () => {
    const f = fitSignatureBox({ width: 768, height: 80 })!;
    expect(f.width).toBe(SIGNATURE_MIN_W);
    expect(f.fits).toBe(false);
    expect(f.shortfallPx).toBeGreaterThan(0);
  });

  it('測れていないうちは null', () => {
    expect(fitSignatureBox(null)).toBeNull();
    expect(fitSignatureBox({ width: 0, height: 100 })).toBeNull();
  });
});

/* ══════════════════ ②③ ご確認の 1 行 ══════════════════ */

describe('ご確認の 1 行（②③）', () => {
  it('🔴 空欄は「必須」の印を出し、入口の釦を強調する（②）', () => {
    const f = counterProfileRowFace('name', '');
    expect(f.filled).toBe(false);
    expect(f.showRequired).toBe(true);
    expect(f.emphasizeAction).toBe(true);
    expect(f.display).toBe(COUNTER_EMPTY_MARK);
  });

  it('🔴 v3.2: 電話・年齢・住所（T2b）の空欄は赤い必須ではなく橙の「未入力」（とばせる・強調もしない）', () => {
    for (const kind of ['phone', 'age', 'address'] as const) {
      const f = counterProfileRowFace(kind, '');
      expect(f.showRequired).toBe(false);
      expect(f.missing).toBe(true);
      expect(f.emphasizeAction).toBe(false);
    }
    expect(counterProfileRowFace('phone', '08088889999').missing).toBe(false);
    expect(counterProfileRowFace('name', '').missing).toBe(false);
  });

  it('埋まれば印も強調も消える（青が 2 つ同時に出ない）', () => {
    const f = counterProfileRowFace('phone', '08088889999');
    expect(f.showRequired).toBe(false);
    expect(f.emphasizeAction).toBe(false);
  });

  it('🔴 電話だけ区切りが入る（③）', () => {
    expect(counterProfileRowFace('phone', '08088889999').display).toBe('080-8888-9999');
    expect(counterProfileRowFace('phone', '0464011806').display).toBe('046-401-1806');
  });

  it('氏名・住所には区切りを入れない（数字だけの名前を壊さない）', () => {
    expect(counterProfileRowFace('name', '山田 太郎').display).toBe('山田 太郎');
    expect(counterProfileRowFace('address', '東京都大田区平和島 4-5-6').display)
      .toBe('東京都大田区平和島 4-5-6');
  });

  it('空白だけの値は未記入として扱う', () => {
    expect(counterProfileRowFace('name', '   ').showRequired).toBe(true);
    expect(counterProfileRowFace('address', null).missing).toBe(true);
    expect(counterProfileRowFace('phone', undefined).missing).toBe(true);
  });
});

/* ══════════════════ ⑥ 「明細を送る」の門 ══════════════════ */

describe('「明細を送る」の門（⑥）', () => {
  const full = {
    plateNo: '1234',
    customerName: '山田 太郎',
    items: [{ productName: '鉄スクラップ', amount: '47139' }],
  };

  it('車号・名前・完全な行が揃えば押せる', () => {
    expect(resolveCounterPushDetails(full)).toEqual({ ready: true, reasonKey: null });
  });

  it('🔴 押せないときは必ず理由がある（黙って灰色にしない）', () => {
    const blocked = [
      { ...full, items: [] },
      { ...full, items: [{ productName: '鉄スクラップ', amount: '' }] },
    ];
    for (const input of blocked) {
      const gate = resolveCounterPushDetails(input);
      expect(gate.ready, JSON.stringify(input)).toBe(false);
      expect(gate.reasonKey, JSON.stringify(input)).toBeTruthy();
    }
  });

  it('🔴 車号・客名は条件にしない（大王 2026-09-27「先填客户姓名就能发送没有意义」）', () => {
    expect(resolveCounterPushDetails({ ...full, plateNo: '', customerName: '' }).ready).toBe(true);
    expect(resolveCounterPushDetails({}).reasonKey).toBe('counterStrip.pushGate.noItems');
  });

  it('🔴 空行は「完全な行」ではない（金額は空文字で来る）', () => {
    const gate = resolveCounterPushDetails({
      ...full,
      items: [
        { productName: '', amount: '' },
        { productName: '鉄スクラップ', amount: '' },
      ],
    });
    expect(gate.ready).toBe(false);
    expect(gate.reasonKey).toBe('counterStrip.pushGate.noItems');
  });

  it('🔴 調整行（重量なし・金額だけ・負数）は完全な行として通る', () => {
    // 運賃・ダスト費の控除。重量を条件に足すと、この伝票が永久に送れなくなる
    expect(resolveCounterPushDetails({
      ...full,
      items: [{ productName: '運賃', amount: '-3000' }],
    }).ready).toBe(true);
  });
});
