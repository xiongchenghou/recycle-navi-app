import { describe, expect, it } from 'vitest';
import type { CounterFaceLookupStage } from '../api/counterAgent';
import {
  FACE_SCAN_DONE_MS, FACE_SCAN_HELLO_MS, FACE_SCAN_THANKS_MS, faceScanOutcomeScreen, faceGreetingView, type FaceScanOutcome, FACE_SCAN_LOCK_MS, FACE_SCAN_MATCH_MS, FACE_SCAN_NOTE_MS, FACE_SCAN_RETRY_MS,
  faceScanBase64, faceScanChecks, faceScanCopy, faceScanHint, faceScanMood, faceScanPercent, faceScanPhase, faceScanSecondsLeft,
  faceScanStep, faceScanStreak, faceScanTarget, type FaceScanScreen,
  faceCameraEdge, faceScanBeginDetail, faceScanEncode, faceScanLayout, faceScanVisible,
} from './counterFaceScan';
import { jaJP } from '../i18n/locales/ja-JP';
import { enUS } from '../i18n/locales/en-US';
import { zhCN } from '../i18n/locales/zh-CN';

const ALL: CounterFaceLookupStage[] = ['WAITING', 'ALIGNING', 'MATCHING', 'FOUND', 'NOT_FOUND', 'ERROR', 'NO_SHOT', 'DECLINED', 'STOPPED', 'CAMERA_FAILED'];
const SCREENS: FaceScanScreen[] = ['intro', 'scan', 'lock', 'match', 'done', 'retry', 'declined', 'camera', 'failed'];

/** 段を固定したまま、時間だけ進めて出た頁を順に集める（閉じたら null で終わる） */
function play(start: FaceScanScreen | null, stage: CounterFaceLookupStage | null, limit = 12, outcome?: FaceScanOutcome): Array<{ screen: FaceScanScreen | null; heldMs: number }> {
  const out: Array<{ screen: FaceScanScreen | null; heldMs: number }> = [];
  let shown = start;
  let held = 0;
  for (let i = 0; i < limit; i++) {
    const step = faceScanStep(shown, held, stage, outcome);
    if (step.screen !== shown) {
      out.push({ screen: shown, heldMs: held });
      shown = step.screen;
      held = 0;
      if (shown == null) break;
      continue;
    }
    if (step.waitMs == null) break;
    held += step.waitMs;
  }
  out.push({ screen: shown, heldMs: held });
  return out;
}

describe('顔で探す・iPad にどの頁を出すか', () => {
  it('何も出していない iPad が開くのは、続いている探索だけ（ご案内・読み取り・照らし合わせ）', () => {
    const opened = ALL.filter(s => faceScanTarget(s, null) != null);
    expect(opened).toEqual(['WAITING', 'ALIGNING', 'MATCHING']);
    expect(faceScanTarget(null, null)).toBeNull();
    expect(faceScanTarget(undefined, null)).toBeNull();
  });

  it('終わった探索の頁を、再読込した iPad が出し直さない', () => {
    for (const s of ['FOUND', 'NOT_FOUND', 'ERROR', 'NO_SHOT', 'DECLINED', 'STOPPED', 'CAMERA_FAILED'] as const) {
      expect(faceScanStep(null, 0, s), s).toEqual({ screen: null, waitMs: null });
    }
  });

  it('段ごとの頁', () => {
    expect(faceScanTarget('WAITING', null)).toBe('intro');
    expect(faceScanTarget('ALIGNING', 'intro')).toBe('scan');
    expect(faceScanTarget('ALIGNING', 'retry')).toBe('scan');
    expect(faceScanTarget('MATCHING', 'scan')).toBe('match');
    expect(faceScanTarget('NO_SHOT', 'scan')).toBe('retry');
    expect(faceScanTarget('DECLINED', 'intro')).toBe('declined');
    expect(faceScanTarget('CAMERA_FAILED', 'intro')).toBe('camera');
    expect(faceScanTarget('CAMERA_FAILED', 'retry')).toBe('camera');
  });

  it('「はじめる」を押さないまま時間切れ（NO_SHOT）は、「うまく撮れませんでした」と言わずに閉じる', () => {
    expect(faceScanTarget('NO_SHOT', 'intro')).toBeNull();
    expect(faceScanStep('intro', 60_000, 'NO_SHOT').screen).toBeNull();
  });

  it('🔴 見つかった（結果を知らない後端）・探索が消えた、どちらも同じ頁を同じ間で出す。見つからないは同じ間で none（大王 2026-12-04）', () => {
    const found = play('scan', 'FOUND');
    const notFound = play('scan', 'NOT_FOUND');
    const gone = play('lock', null); // PC が「見つからない」をすぐ閉じた
    const want = [
      { screen: 'scan', heldMs: 0 }, { screen: 'lock', heldMs: FACE_SCAN_LOCK_MS }, { screen: 'match', heldMs: FACE_SCAN_MATCH_MS },
      { screen: 'done', heldMs: FACE_SCAN_DONE_MS }, { screen: null, heldMs: 0 },
    ];
    expect(found).toEqual(want);
    expect(notFound).toEqual(want.map(x => (x.screen === 'done' ? { ...x, screen: 'none' } : x)));
    expect(gone).toEqual(want.slice(1));
  });

  it('照らし合わせが長引く間は、その頁のまま待つ（時計では進めない）', () => {
    expect(faceScanStep('match', 60_000, 'MATCHING')).toEqual({ screen: 'match', waitMs: null });
    // 結果が出たら、最低の間を過ぎていればすぐ次へ
    expect(faceScanStep('match', 60_000, 'FOUND')).toEqual({ screen: 'done', waitMs: 0 });
    expect(faceScanStep('match', 1_000, 'FOUND')).toEqual({ screen: 'match', waitMs: FACE_SCAN_MATCH_MS - 1_000 });
  });

  it('「撮れました」は撮れたときだけ: 読み取り中にエンジンが落ちたら「読み取りを中止しました」', () => {
    expect(faceScanStep('scan', 3_000, 'ERROR')).toEqual({ screen: 'failed', waitMs: 0 });
    // 撮れた後の失敗は、客には同じ「ありがとうございました」
    expect(play('lock', 'ERROR').map(p => p.screen)).toEqual(['lock', 'match', 'done', null]);
  });

  it('操作員が途中で止めた・探索が消えた: 撮る前の頁はすぐ閉じる', () => {
    for (const shown of ['intro', 'scan', 'retry'] as const) {
      expect(faceScanStep(shown, 500, null), shown).toEqual({ screen: null, waitMs: 0 });
      expect(faceScanStep(shown, 500, 'STOPPED'), shown).toEqual({ screen: null, waitMs: 0 });
    }
  });

  it('終わりの頁は、PC が探索を閉じても時間まで出して、それから閉じる', () => {
    for (const shown of ['declined', 'camera', 'failed'] as const) {
      expect(faceScanStep(shown, 1_000, null), shown).toEqual({ screen: shown, waitMs: FACE_SCAN_NOTE_MS - 1_000 });
      expect(faceScanStep(shown, FACE_SCAN_NOTE_MS, null), shown).toEqual({ screen: null, waitMs: 0 });
    }
    expect(faceScanStep('done', 1_000, null)).toEqual({ screen: 'done', waitMs: FACE_SCAN_DONE_MS - 1_000 });
    expect(faceScanStep('done', FACE_SCAN_DONE_MS, 'FOUND')).toEqual({ screen: null, waitMs: 0 });
  });

  it('終わりの頁の最中に操作員が次の探索を始めたら、すぐご案内へ', () => {
    for (const shown of ['done', 'declined', 'camera', 'failed', 'retry'] as const) {
      expect(faceScanStep(shown, 100, 'WAITING'), shown).toEqual({ screen: 'intro', waitMs: 0 });
    }
  });

  it('「うまく撮れませんでした」は「もう一度」を押せる 90 秒だけ。押したら読み取りへ戻る', () => {
    expect(faceScanStep('retry', 10_000, 'NO_SHOT')).toEqual({ screen: 'retry', waitMs: FACE_SCAN_RETRY_MS - 10_000 });
    expect(faceScanStep('retry', FACE_SCAN_RETRY_MS, 'NO_SHOT')).toEqual({ screen: null, waitMs: 0 });
    expect(faceScanStep('retry', 10_000, 'ALIGNING')).toEqual({ screen: 'scan', waitMs: 0 });
  });

  it('ご案内・読み取りは、段が変わるまでそのまま', () => {
    expect(faceScanStep('intro', 99_000, 'WAITING')).toEqual({ screen: 'intro', waitMs: null });
    expect(faceScanStep('scan', 99_000, 'ALIGNING')).toEqual({ screen: 'scan', waitMs: null });
  });

  it('どの頁・どの段でも、同じ頁を返すときは「待つ」か「時間で見直す」で、0 ms の空回りをしない', () => {
    for (const shown of [null, ...SCREENS]) {
      for (const stage of [null, ...ALL]) {
        for (const held of [0, 1_000, 100_000]) {
          const step = faceScanStep(shown, held, stage);
          if (step.screen === shown) expect(step.waitMs === null || step.waitMs > 0, `${shown}/${stage}/${held}`).toBe(true);
        }
      }
    }
  });

  it('上の札: ご案内 → お顔の確認 → 完了', () => {
    expect(SCREENS.map(faceScanPhase)).toEqual([0, 1, 1, 1, 2, 1, 2, 2, 2]);
  });
});

describe('顔で探す・読み取りの頁の中身', () => {
  it('直してほしい所が有れば琥珀、合っている・まだ見ていないは青', () => {
    for (const v of ['NONE', 'TWO', 'FAR', 'SIDE', 'DARK', 'MASK'] as const) {
      expect(faceScanHint(v)).toBe(v);
      expect(faceScanMood(v)).toBe('adjust');
    }
    expect(faceScanHint('OK')).toBeNull();
    expect(faceScanMood('OK')).toBe('hold');
    expect(faceScanMood(null)).toBe('hold');
    expect(faceScanHint('WHATEVER' as never)).toBeNull();
  });

  it('文は直してほしい所ごと。合っていれば「そのまま」', () => {
    expect(faceScanCopy('OK')).toEqual({ head: 'counterTablet.faceScan.scan.head', big: 'counterTablet.faceScan.scan.big', sub: 'counterTablet.faceScan.scan.sub' });
    expect(faceScanCopy(null).head).toBe('counterTablet.faceScan.scan.head');
    expect(faceScanCopy('FAR')).toEqual({ head: 'counterTablet.faceScan.hint.FAR.head', big: 'counterTablet.faceScan.hint.FAR.big', sub: 'counterTablet.faceScan.hint.FAR.sub' });
    expect(faceScanCopy('MASK').head).toBe('counterTablet.faceScan.hint.MASK.head');
  });

  it('左の 5 行: 返ってきた true/false はそのまま。見ていない行は、直してほしい所が有れば灰・無ければ点滅', () => {
    expect(faceScanChecks(null)).toEqual({ one: 'pend', distance: 'pend', front: 'pend', light: 'pend', whole: 'pend' });
    expect(faceScanChecks({ verdict: 'OK', one: true, distance: true, front: true, light: true, whole: null }))
      .toEqual({ one: 'ok', distance: 'ok', front: 'ok', light: 'ok', whole: 'pend' });
    expect(faceScanChecks({ verdict: 'FAR', one: true, distance: false, front: null, light: null, whole: null }))
      .toEqual({ one: 'ok', distance: 'bad', front: 'idle', light: 'idle', whole: 'idle' });
    expect(faceScanChecks({ verdict: 'NONE' })).toEqual({ one: 'idle', distance: 'idle', front: 'idle', light: 'idle', whole: 'idle' });
  });

  it('進み具合: 合格が続いた枚数。直してほしい所が出たら 0 に戻り、見てもらえなかった 1 枚は数えない', () => {
    expect(faceScanStreak(0, 'OK')).toBe(1);
    expect(faceScanStreak(1, 'OK')).toBe(2);
    expect(faceScanStreak(1, 'SIDE')).toBe(0);
    expect(faceScanStreak(1, null)).toBe(1);
    expect([0, 1, 2, 5].map(faceScanPercent)).toEqual([0, 50, 100, 100]);
  });

  it('残り秒は切り上げ・0 で止まる・秒数が壊れていたら 20 秒', () => {
    expect(faceScanSecondsLeft(20, 0)).toBe(20);
    expect(faceScanSecondsLeft(20, 100)).toBe(20);
    expect(faceScanSecondsLeft(20, 19_001)).toBe(1);
    expect(faceScanSecondsLeft(20, 20_000)).toBe(0);
    expect(faceScanSecondsLeft(20, 99_000)).toBe(0);
    expect(faceScanSecondsLeft(null, 0)).toBe(20);
    expect(faceScanSecondsLeft(0, 0)).toBe(20);
  });

  it('送る 1 枚: JPEG の dataURL からだけ base64 を取り出す', () => {
    expect(faceScanBase64('data:image/jpeg;base64,AAAA/9k=')).toBe('AAAA/9k=');
    expect(faceScanBase64('data:image/png;base64,AAAA')).toBeNull();
    expect(faceScanBase64('data:,')).toBeNull();
    expect(faceScanBase64(null)).toBeNull();
  });
});

describe('顔で探す・取景の輪をカメラの側へ（大王 2026-11-24 草稿 Bxwm1jAH）', () => {
  it('自動: iPad の向き（window.orientation）からカメラの側を判じる', () => {
    // 縦持ちで上にあるカメラは、左へ回すと（90）左・右へ回すと（-90）右へ来る
    expect(faceCameraEdge({ orientation: 90 })).toBe('LEFT');
    expect(faceCameraEdge({ orientation: -90 })).toBe('RIGHT');
    expect(faceCameraEdge({ orientation: 0 })).toBeNull();
    expect(faceCameraEdge({ orientation: 180 })).toBeNull();
  });
  it('自動: window.orientation が無ければ screen.orientation.angle（270＝-90）', () => {
    expect(faceCameraEdge({ screenAngle: 90 })).toBe('LEFT');
    expect(faceCameraEdge({ screenAngle: 270 })).toBe('RIGHT');
    expect(faceCameraEdge({ screenAngle: 0 })).toBeNull();
    expect(faceCameraEdge({})).toBeNull();
    expect(faceCameraEdge({ orientation: Number.NaN, screenAngle: 270 })).toBe('RIGHT');
  });
  it('設定が先・判じられなければ真ん中（今までの頁）', () => {
    expect(faceScanLayout('AUTO', { orientation: 90 })).toBe('left');
    expect(faceScanLayout('AUTO', { orientation: -90 })).toBe('right');
    expect(faceScanLayout('AUTO', { orientation: 0 })).toBe('center');
    expect(faceScanLayout('AUTO', {})).toBe('center');
    expect(faceScanLayout('LEFT', { orientation: -90 })).toBe('left');
    expect(faceScanLayout('RIGHT', {})).toBe('right');
    expect(faceScanLayout('TOP', { orientation: 90 })).toBe('center');
    expect(faceScanLayout(null, { orientation: 90 })).toBe('left');
    expect(faceScanLayout('SIDEWAYS', { orientation: 90 })).toBe('left');
  });
  it('見出し: 横のカメラなら「左/右のカメラを見てください」（合っている間と、横向きを直してほしいとき）', () => {
    expect(faceScanCopy(null, 'left').head).toBe('counterTablet.faceScan.scan.lookLeft');
    expect(faceScanCopy('OK', 'right').head).toBe('counterTablet.faceScan.scan.lookRight');
    expect(faceScanCopy('SIDE', 'left').head).toBe('counterTablet.faceScan.scan.lookLeft');
    expect(faceScanCopy('FAR', 'left').head).toBe('counterTablet.faceScan.hint.FAR.head');
    expect(faceScanCopy('SIDE', 'left').big).toBe('counterTablet.faceScan.hint.SIDE.big');
    expect(faceScanCopy(null, 'center').head).toBe('counterTablet.faceScan.scan.head');
    expect(faceScanCopy('SIDE').head).toBe('counterTablet.faceScan.hint.SIDE.head');
  });
  it('「はじめる」に添える合図は輪の位置と角度だけ（後端のログ用・英数と . - だけ）', () => {
    expect(faceScanBeginDetail('left', { orientation: 90 })).toBe('left.o90');
    expect(faceScanBeginDetail('right', { screenAngle: 270 })).toBe('right.a270');
    expect(faceScanBeginDetail('center', {})).toBe('center.none');
    expect(faceScanBeginDetail('right', { orientation: -90 })).toMatch(/^[A-Za-z0-9_.-]+$/);
  });
});

describe('自動で始める・送る 1 枚（大王 2026-11-25）', () => {
  it('自動で開けている間は案内の代わりに読み取りの頁。失敗した探索だけ案内へ・次の探索はまた自動', () => {
    expect(faceScanVisible('intro', 'A', null)).toBe('scan');
    expect(faceScanVisible('intro', 'A', 'A')).toBe('intro');
    expect(faceScanVisible('intro', 'B', 'A')).toBe('scan');
    expect(faceScanVisible('intro', null, null)).toBe('intro');
    expect(faceScanVisible('retry', 'A', null)).toBe('retry');
    expect(faceScanVisible(null, 'A', null)).toBeNull();
  });

  it('上限 600KB に収まるまで質を下げる。収まらなければ送らない', () => {
    const url = (bytes: number) => 'data:image/jpeg;base64,' + 'A'.repeat(bytes / 3 * 4);
    const tried: number[] = [];
    const out = faceScanEncode(q => { tried.push(q); return url(q > 0.5 ? 600_003 : 600_000); });
    expect(tried).toEqual([0.8, 0.6, 0.4]);
    expect(out).toBe(url(600_000));
    expect(faceScanEncode(() => url(600_000))).toBe(url(600_000));
    expect(faceScanEncode(() => url(600_003))).toBeNull();
    expect(faceScanEncode(() => 'data:,')).toBeNull();
  });
});

describe('照らし合わせの後・iPad にお客様の結果を出す（大王 2026-12-04 問答卡・D 稿 W82Jmhxp）', () => {
  const ONE: FaceScanOutcome = { result: 'ONE', greeted: true, answer: null };

  it('1 人に絞れて名前が来たときだけ「おかえりなさいませ」。照らし合わせ 2.5 秒は削らない', () => {
    expect(play('match', 'FOUND', 12, ONE).map(x => x.screen)).toEqual(['match', 'hello', null]);
    expect(play('match', 'FOUND', 12, ONE)[0].heldMs).toBe(FACE_SCAN_MATCH_MS);
    expect(play('match', 'FOUND', 12, ONE)[1].heldMs).toBe(FACE_SCAN_HELLO_MS);
  });

  it('似ている方が何人か＝名前なしの many・見つからない＝none（どちらも 7 秒）', () => {
    expect(play('match', 'FOUND', 12, { result: 'MANY' }).map(x => x.screen)).toEqual(['match', 'many', null]);
    expect(play('match', 'NOT_FOUND', 12, { result: 'NONE' }).map(x => x.screen)).toEqual(['match', 'none', null]);
    expect(play('match', 'NOT_FOUND', 12, { result: 'NONE' })[1].heldMs).toBe(FACE_SCAN_DONE_MS);
  });

  it('名前が来ていない ONE（PC が先に閉じた）・結果の無い後端・失敗は今までの「ありがとうございました」', () => {
    expect(faceScanOutcomeScreen('FOUND', { result: 'ONE', greeted: false })).toBe('done');
    expect(faceScanOutcomeScreen('FOUND', null)).toBe('done');
    expect(faceScanOutcomeScreen('ERROR', ONE)).toBe('done');
    expect(faceScanOutcomeScreen(null, ONE)).toBe('done');
  });

  it('照らし合わせの頁の間に答えが入っていたら（別の端末で答えた・再読込）、答えの頁へ直接', () => {
    expect(faceScanOutcomeScreen('FOUND', { ...ONE, answer: 'YES' })).toBe('thanks');
    expect(faceScanOutcomeScreen('FOUND', { ...ONE, answer: 'NO' })).toBe('noted');
  });

  it('「はい」→ 確認できました 5 秒・「いいえ」→ かしこまりました 6 秒', () => {
    expect(faceScanStep('hello', 3_000, 'FOUND', { ...ONE, answer: 'YES' }).screen).toBe('thanks');
    expect(faceScanStep('hello', 3_000, 'FOUND', { ...ONE, answer: 'NO' }).screen).toBe('noted');
    // PC が「はい」で選んで閉じても、確認できました は最後まで出す
    expect(play('thanks', 'FOUND', 12, { result: 'ONE', greeted: true, answer: 'YES' })[0].heldMs).toBe(FACE_SCAN_THANKS_MS);
    expect(play('noted', 'FOUND', 12, { result: 'ONE', greeted: false, answer: 'NO' })[0].heldMs).toBe(FACE_SCAN_NOTE_MS);
    expect(play('thanks', null, 12, { answer: 'YES' })[0].heldMs).toBe(FACE_SCAN_THANKS_MS);
  });

  it('答える前に PC が別の方を選んだ・止めた（名前が引っ込んだ・探索が消えた）ら、名前の頁はすぐ閉じる', () => {
    expect(faceScanStep('hello', 1_000, 'FOUND', { result: 'ONE', greeted: false })).toEqual({ screen: null, waitMs: 0 });
    expect(faceScanStep('hello', 1_000, null, ONE).screen).toBeNull();
  });

  it('次のお客様の探索が始まったら、結果の頁から次の案内へ移る', () => {
    for (const s of ['hello', 'many', 'none', 'thanks', 'noted'] as FaceScanScreen[]) {
      expect(faceScanStep(s, 500, 'WAITING', ONE).screen).toBe('intro');
    }
  });

  it('再読込した iPad は、終わった探索の結果を出し直さない', () => {
    expect(faceScanTarget('FOUND', null)).toBeNull();
    expect(faceScanStep(null, 0, 'FOUND', ONE).screen).toBeNull();
  });

  it('結果の頁は上の札の「完了」', () => {
    for (const s of ['hello', 'many', 'none', 'thanks', 'noted'] as FaceScanScreen[]) expect(faceScanPhase(s)).toBe(2);
  });
});

describe('「おかえりなさいませ」の頁に出す形', () => {
  it('日付・回数・車番の下 2 桁', () => {
    expect(faceGreetingView({ name: '山田', lastVisit: '2026-11-30', plateTail: '34' }))
      .toEqual({ name: '山田', lastVisit: '2026/11/30', plateTail: '34' });
  });
  it('欠けた・おかしな値は出さない（名前の無い方は「ご登録のお客様」へ）', () => {
    expect(faceGreetingView({ name: '  ', lastVisit: 'x', plateTail: '3' }))
      .toEqual({ name: null, lastVisit: null, plateTail: null });
    expect(faceGreetingView(null)).toEqual({ name: null, lastVisit: null, plateTail: null });
  });
  it('🔴 来店回数は頁に出す形に入れない（後端が送ってきても捨てる・大王 2026-12-04）', () => {
    expect(Object.keys(faceGreetingView({ name: '山田', visits: 23 } as never))).toEqual(['name', 'lastVisit', 'plateTail']);
  });
});

describe('見つからない時の見出し', () => {
  it('🔴 顔を登録していない常連も来るので「はじめて」と言わない（大王 2026-12-07）', () => {
    const titles = [jaJP, enUS, zhCN].map(m => m['counterTablet.faceScan.none.title']);
    expect(titles).toEqual(['ようこそ', 'Welcome', '欢迎光临']);
    for (const t of titles) expect(t).not.toMatch(/はじめて|初めて|first|首次|初次/i);
  });
});
