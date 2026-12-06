import { describe, it, expect } from 'vitest';
import {
  scanFrameMessage, canPressShutter, showsVideo, testScanButton,
  scanFx, scanTitleKey, SCAN_READ_OK_HOLD_MS, SCAN_MIN_SWEEP_MS, scanSweepRemainingMs,
  type ScanCameraState, type ScanPhase,
  judgeStream, cardWidthFractionInSource,
  scanShowsNoIdExit,
} from './counterScanFace';
import css from '../styles/index.css?raw';

const msg = (camera: ScanCameraState, phase: ScanPhase, testMode = false) =>
  scanFrameMessage({ camera, phase, testMode });

describe('証明書枠の中に出す 1 行', () => {
  it('既定は何も出さない —— 枠の形が「置く場所」だと言っている', () => {
    expect(msg('READY', 'IDLE')).toBeNull();
  });

  it('読み取り中は busy で「読み取り中…」（2026-09-17: muted 廃止・大王「太白」）', () => {
    expect(msg('READY', 'READING')).toEqual({ key: 'counterTablet.scan.reading', tone: 'busy' });
  });

  it('🔴 段 5-a は「失敗しました」ではなく「もう一度置いてください」', () => {
    const m = msg('READY', 'RETRY');
    expect(m?.key).toBe('counterTablet.scan.retry');
    expect(m?.tone).toBe('warn');
  });

  it('🔴 第③便: 読めなかったのが 3 回目からは「係員がご案内します」（2 回目までは置き直し）', () => {
    const r = (n: number) => scanFrameMessage({ camera: 'READY', phase: 'RETRY', testMode: false, retryCount: n })?.key;
    expect(r(1)).toBe('counterTablet.scan.retry');
    expect(r(2)).toBe('counterTablet.scan.retry');
    expect(r(3)).toBe('counterTablet.scan.retryThird');
    expect(r(4)).toBe('counterTablet.scan.retryThird');
    // RETRY の頁でなければ回数は効かない
    expect(scanFrameMessage({ camera: 'READY', phase: 'IDLE', testMode: false, retryCount: 5 })).toBeNull();
  });

  it('段 5-b は「係員がご案内します」', () => {
    expect(msg('READY', 'WAITING_STAFF')?.key).toBe('counterTablet.scan.waitingStaff');
  });

  it('カメラが使えない 2 種を言い分ける（操作員の次の一手が違う）', () => {
    expect(msg('DENIED', 'IDLE')?.key).toBe('counterTablet.scan.cameraDenied');
    expect(msg('UNAVAILABLE', 'IDLE')?.key).toBe('counterTablet.scan.cameraUnavailable');
  });

  it('準備中も busy で名乗る（黙って固まらない）', () => {
    expect(msg('OPENING', 'IDLE')).toEqual({ key: 'counterTablet.scan.cameraOpening', tone: 'busy' });
  });

  it('🔴 段が進んでいたらカメラの話はしない（客にできることが無い）', () => {
    expect(msg('OPENING', 'READING')?.key).toBe('counterTablet.scan.reading');
    expect(msg('DENIED', 'WAITING_STAFF')?.key).toBe('counterTablet.scan.waitingStaff');
  });

  it('偽物のときは名乗る（黙って偽の氏名を出すと検収が誤認する）', () => {
    expect(msg('READY', 'IDLE', true)).toEqual({ key: 'counterTablet.scan.testMode', tone: 'test' });
  });

  it('🔴 本物のときは試験中の名乗りを出さない', () => {
    expect(msg('READY', 'IDLE', false)).toBeNull();
  });
});

describe('「読み取る」を押せるか', () => {
  it('カメラが用意できていて、置くのを待っている間は押せる', () => {
    expect(canPressShutter('READY', 'IDLE')).toBe(true);
    expect(canPressShutter('READY', 'RETRY')).toBe(true);
  });

  it('読み取り中は押せない（二重に上げない）', () => {
    expect(canPressShutter('READY', 'READING')).toBe(false);
  });

  it('係員待ちでは押せない —— 次の一手は操作員が持つ', () => {
    expect(canPressShutter('READY', 'WAITING_STAFF')).toBe(false);
  });

  it('🔴 カメラが用意できていなければ、どの段でも押せない', () => {
    for (const c of ['OPENING', 'UNAVAILABLE', 'DENIED'] as ScanCameraState[]) {
      expect(canPressShutter(c, 'IDLE')).toBe(false);
    }
  });
});

describe('映像を枠に出すか', () => {
  it('用意できているときだけ出す', () => {
    expect(showsVideo('READY')).toBe(true);
  });

  it('🔴 読み取り中も映像は止めない（自分の証明書が映っているほうが伝わる）', () => {
    // 映像の可否はカメラの状態だけで決まる —— 段は関係しない
    expect(showsVideo('READY')).toBe(true);
  });

  it('使えない便では出さない', () => {
    for (const c of ['OPENING', 'UNAVAILABLE', 'DENIED'] as ScanCameraState[]) {
      expect(showsVideo(c)).toBe(false);
    }
  });
});

describe('🔴 カメラが動いていないことは、どの段より先に言う（2026-09-17 実機で踏んだ）', () => {
  // 実機で起きたこと: iOS は手勢の無い getUserMedia を断る → カメラは開かない →
  // 客が「読み取る」を押す → 何も撮れないので段は RETRY →
  // 画面は『もう一度置いてください』。置き方の問題ではないのに置き直させる形で、
  // 客は何度でも置き直し、機械が死んでいることに誰も気づけなかった。
  it('カメラが使えない便で段が RETRY でも、置き直せとは言わない', () => {
    const m = scanFrameMessage({ camera: 'UNAVAILABLE', phase: 'RETRY', testMode: false });
    expect(m?.key).toBe('counterTablet.scan.cameraUnavailable');
    expect(m?.key).not.toBe('counterTablet.scan.retry');
  });

  it('カメラを断られた便で段が RETRY でも、置き直せとは言わない', () => {
    const m = scanFrameMessage({ camera: 'DENIED', phase: 'RETRY', testMode: false });
    expect(m?.key).toBe('counterTablet.scan.cameraDenied');
  });

  // ⚠️ WAITING_STAFF は<b>カメラより先</b>のまま（既存の護りを残した）。
  //    文言が `cameraUnavailable` と一字一句同じなので、客の画面はどちらでも変わらない。
  it('段 5-b まで来ていたらカメラの話はしない（既存の護りを潰していない）', () => {
    const m = scanFrameMessage({ camera: 'UNAVAILABLE', phase: 'WAITING_STAFF', testMode: false });
    expect(m?.key).toBe('counterTablet.scan.waitingStaff');
  });

  // 陽性対照: カメラが正常なら、段の文言はこれまでどおり出る（潰していない）
  it('カメラが正常なら段の文言はそのまま', () => {
    expect(scanFrameMessage({ camera: 'READY', phase: 'RETRY', testMode: false })?.key)
      .toBe('counterTablet.scan.retry');
    expect(scanFrameMessage({ camera: 'READY', phase: 'READING', testMode: false })?.key)
      .toBe('counterTablet.scan.reading');
    expect(scanFrameMessage({ camera: 'READY', phase: 'WAITING_STAFF', testMode: false })?.key)
      .toBe('counterTablet.scan.waitingStaff');
  });
});

/* ══════════ 流そのものを見る（便6・2026-09-18） ══════════ */

describe('流の見立て', () => {
  it('CZUR の 4K 横流は問題なし', () => {
    expect(judgeStream(3840, 2160)).toBe('OK');
  });

  it('🔴 縦向きの流は見分ける —— 破線は横向きの ID-1 なので永久に噛み合わない', () => {
    expect(judgeStream(2160, 3840)).toBe('PORTRAIT');
  });

  it('🔴 1280×720 は下限 12px/mm を割る —— 小さな字が読めない便を「置く前に」判る', () => {
    expect(judgeStream(1280, 720)).toBe('LOW_RESOLUTION');
  });

  it('1920×1080 は下限を満たす', () => {
    expect(judgeStream(1920, 1080)).toBe('OK');
  });

  it('4:3 の流は横が切られないぶん証明書が大きく写る', () => {
    expect(cardWidthFractionInSource(1600, 1200)).toBeGreaterThan(cardWidthFractionInSource(1600, 900));
  });

  it('🔴 判定材料が無い間（metadata 前）は黙る —— 出ていないものを警告しない', () => {
    expect(judgeStream(0, 0)).toBe('OK');
    expect(judgeStream(Number.NaN, 2160)).toBe('OK');
  });
});

describe('縦向きの流は「置き直し」ではなく「係員」へ倒す', () => {
  const base = { camera: 'READY' as const, phase: 'IDLE' as const, testMode: false };

  it('🔴 縦流はカメラが無い便と同じ出口 —— 客が何度置き直しても直らないため', () => {
    expect(scanFrameMessage({ ...base, streamVerdict: 'PORTRAIT' })?.key)
      .toBe('counterTablet.scan.cameraUnavailable');
  });

  it('🔴 縦流では撮る釦を塞ぐ（撮っても破線と噛み合わない）', () => {
    expect(canPressShutter('READY', 'IDLE', 'PORTRAIT')).toBe(false);
  });

  it('🔴 読み取り中に縦流と判っても「読み取り中…」とは言わない（撮っても無駄な便）', () => {
    expect(scanFrameMessage({ ...base, phase: 'READING', streamVerdict: 'PORTRAIT' })?.key)
      .toBe('counterTablet.scan.cameraUnavailable');
  });

  it('解像度が低いだけなら止めない —— 下限 12px/mm は崖ではなく目安', () => {
    expect(scanFrameMessage({ ...base, streamVerdict: 'LOW_RESOLUTION' })).toBeNull();
    expect(canPressShutter('READY', 'IDLE', 'LOW_RESOLUTION')).toBe(true);
  });

  it('見立てを渡さない既存の呼び出しは今までどおり', () => {
    expect(scanFrameMessage(base)).toBeNull();
    expect(canPressShutter('READY', 'IDLE')).toBe(true);
  });
});

describe('testScanButton — 模擬スキャン釦はテスト用の受付だけ', () => {
  it('🔴 営業の受付（testMode=false）では釦を描かない', () => {
    expect(testScanButton(false, 'IDLE')).toBe('hidden');
    expect(testScanButton(false, 'RETRY')).toBe('hidden');
  });

  it('古い応答で testMode が欠けていても営業として扱う', () => {
    expect(testScanButton(undefined, 'IDLE')).toBe('hidden');
    expect(testScanButton(null, 'IDLE')).toBe('hidden');
  });

  it('テスト用の受付（testMode=true）では出す。置くのを待つ頁・置き直しの頁で押せる', () => {
    expect(testScanButton(true, 'IDLE')).toBe('enabled');
    expect(testScanButton(true, 'RETRY')).toBe('enabled');
  });

  it('読み取り中・係員待ちでは出すが押せない（二重に送らない）', () => {
    expect(testScanButton(true, 'READING')).toBe('disabled');
    expect(testScanButton(true, 'WAITING_STAFF')).toBe('disabled');
  });
});

describe('読み取り中の演出（大王 10-17「就这个，交去做」・草稿 v2）', () => {
  const fx = (camera: ScanCameraState, phase: ScanPhase, extra: { readOk?: boolean; streamVerdict?: 'OK' | 'PORTRAIT' } = {}) =>
    scanFx(scanFrameMessage({ camera, phase, testMode: false, ...extra }));

  it('読み取り中は光を走らせ、見出しは「そのままお待ちください」', () => {
    expect(fx('READY', 'READING')).toBe('SCANNING');
    expect(scanTitleKey('SCANNING')).toBe('counterTablet.scan.titleReading');
  });

  it('読めたら ✓ の段。枠の札は緑の「読み取りました」で、見出しも同じ', () => {
    const m = scanFrameMessage({ camera: 'READY', phase: 'READING', testMode: false, readOk: true });
    expect(m).toEqual({ key: 'counterTablet.scan.readDone', tone: 'ok' });
    expect(scanFx(m)).toBe('READ_OK');
    expect(scanTitleKey('READ_OK')).toBe('counterTablet.scan.readDone');
  });

  it('🔴 読めなかった・置き直し・係員待ちでは ✓ も光も出さない（見出しは元のまま）', () => {
    expect(fx('READY', 'RETRY')).toBe('NONE');
    expect(fx('READY', 'WAITING_STAFF')).toBe('NONE');
    expect(fx('READY', 'IDLE')).toBe('NONE');
    expect(scanTitleKey('NONE')).toBe('counterTablet.scan.title');
  });

  it('🔴 撮っても無駄な便（カメラが無い・縦向き）では読み取り中でも光を走らせない —— 枠の 1 行と同じ順', () => {
    expect(fx('UNAVAILABLE', 'READING')).toBe('NONE');
    expect(fx('DENIED', 'READING')).toBe('NONE');
    expect(fx('READY', 'READING', { streamVerdict: 'PORTRAIT' })).toBe('NONE');
  });

  it('読めた後はカメラの話より ✓ が先（読めた後に客にできることは無い）', () => {
    expect(fx('UNAVAILABLE', 'READING', { readOk: true })).toBe('READ_OK');
  });

  it('確認頁へ移るまでの間は草稿どおり約 1.2 秒', () => {
    expect(SCAN_READ_OK_HOLD_MS).toBe(1200);
  });
});

describe('🔴 光は最低 1 往復（大王 10-17「最少扫一个来回」）', () => {
  it('光の往復（CSS）と同じ 3400ms —— 片方だけ変えると光が途中で切れて ✓ に替わる', () => {
    expect(SCAN_MIN_SWEEP_MS).toBe(3400);
    expect(css).toMatch(new RegExp(`\\.counter-scan-beam \\{[^}]*animation: counterScanBeam ${SCAN_MIN_SWEEP_MS}ms`));
  });
  it('早く返った便は残りを待つ・遅く返った便は待たない', () => {
    expect(scanSweepRemainingMs(1000, 1000)).toBe(3400);
    expect(scanSweepRemainingMs(1000, 1300)).toBe(3100);
    expect(scanSweepRemainingMs(1000, 4400)).toBe(0);
    expect(scanSweepRemainingMs(1000, 9000)).toBe(0);
  });
  it('時計が戻った・数でない時は、最長でも 1 往復しか待たない（客を止めない）', () => {
    expect(scanSweepRemainingMs(5000, 1000)).toBe(3400);
    expect(scanSweepRemainingMs(Number.NaN, 1000)).toBe(0);
    expect(scanSweepRemainingMs(1000, 1000, 0)).toBe(0);
  });
});

describe('scanShowsNoIdExit（「証明書がない」を出す頁）', () => {
  it('置き直し・係員待ち・カメラが使えない札で出す', () => {
    expect(scanShowsNoIdExit('RETRY', 'READY')).toBe(true);
    expect(scanShowsNoIdExit('WAITING_STAFF', 'READY')).toBe(true);
    expect(scanShowsNoIdExit('IDLE', 'UNAVAILABLE')).toBe(true);
  });
  it('最初の「置いてください」・開いている途中・手で直せる不許可では出さない', () => {
    expect(scanShowsNoIdExit('IDLE', 'READY')).toBe(false);
    expect(scanShowsNoIdExit('IDLE', 'OPENING')).toBe(false);
    expect(scanShowsNoIdExit('IDLE', 'DENIED')).toBe(false);
  });
});
