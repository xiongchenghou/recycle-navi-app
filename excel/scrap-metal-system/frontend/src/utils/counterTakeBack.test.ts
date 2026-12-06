import { describe, expect, it } from 'vitest';
import { jaJP as ja } from '../i18n/locales/ja-JP';
import {
  COUNTER_FORGET_PHRASE,
  COUNTER_TAKE_BACK_PHRASE,
  COUNTER_TAKE_BACK_SCREEN,
  counterScannedIdThisVisit,
  counterTakeBackCueDue,
  counterTrayIntakeId,
  storedFrontIntakeIdOf,
  type CounterTakeBackInput,
} from './counterTakeBack';

/** 「この台で証件を読んだ客」の既定形。各例はここから 1 つだけ変える */
const scanned: CounterTakeBackInput = {
  mode: 'PURCHASE',
  quick: false,
  driverDirectSign: false,
  scannedHere: true,
  readingIntakeId: 501,
  storedFrontIntakeId: null,
};

describe('counterScannedIdThisVisit — 取り忘れの合図を出す客（大王 2026-10-16 問答卡）', () => {
  it('この台で証明書を読んだ客には出す', () => {
    expect(counterScannedIdThisVisit(scanned)).toBe(true);
  });

  it('再読込で端末の記憶が消えても、後端にこの受付の読み取りが在れば出す', () => {
    expect(counterScannedIdThisVisit({ ...scanned, scannedHere: false })).toBe(true);
  });

  it('🔴 PC が旧い写しを採用しただけ（REUSED・客は台に何も置いていない）なら出さない', () => {
    expect(counterScannedIdThisVisit({ ...scanned, scannedHere: false, readingIntakeId: 777, storedFrontIntakeId: 777 })).toBe(false);
  });

  it('旧い写しの採用があっても、この台で実際に読んだなら出す（台の上に証明書が在った）', () => {
    expect(counterScannedIdThisVisit({ ...scanned, readingIntakeId: 777, storedFrontIntakeId: 777 })).toBe(true);
  });

  it('🔴 司機の直接署名（旧い写しで署名へ直行）には出さない', () => {
    expect(counterScannedIdThisVisit({ ...scanned, driverDirectSign: true })).toBe(false);
  });

  it('法人の簡易受付には出さない', () => {
    expect(counterScannedIdThisVisit({ ...scanned, quick: true })).toBe(false);
  });

  it('販売の受付には出さない（証明書を読まない）', () => {
    expect(counterScannedIdThisVisit({ ...scanned, mode: 'SALE' })).toBe(false);
  });

  it('🔴 証明書を読んでいない客（「証明書をお持ちでない方」・手入力）には出さない', () => {
    expect(counterScannedIdThisVisit({ ...scanned, scannedHere: false, readingIntakeId: null })).toBe(false);
    expect(counterScannedIdThisVisit({ ...scanned, scannedHere: false, readingIntakeId: undefined })).toBe(false);
  });
});

describe('storedFrontIntakeIdOf — PC が採用した旧い写しの預かり番号', () => {
  it('採用の証（reusedStoredDocument=true）があればその番号', () => {
    const json = JSON.stringify({ storedFrontAdoption: { reusedStoredDocument: true, newIntakeId: 777 } });
    expect(storedFrontIntakeIdOf(json)).toBe(777);
  });

  it('採用が無い・形が崩れている・JSON でないときは null', () => {
    expect(storedFrontIntakeIdOf(undefined)).toBeNull();
    expect(storedFrontIntakeIdOf('{}')).toBeNull();
    expect(storedFrontIntakeIdOf('not json')).toBeNull();
    expect(storedFrontIntakeIdOf(JSON.stringify({ storedFrontAdoption: { reusedStoredDocument: false, newIntakeId: 777 } }))).toBeNull();
    expect(storedFrontIntakeIdOf(JSON.stringify({ storedFrontAdoption: { reusedStoredDocument: true, newIntakeId: '777' } }))).toBeNull();
  });
});

describe('🔴 声と画面は同じ言葉（counterArrivalVoice と同じ約束）', () => {
  const strip = (s: string) => s.replace(/[。\s]/g, '');

  it('「証明書をお取りください」— 覆いの大見出しと声が一字一句同じ', () => {
    expect(strip(COUNTER_TAKE_BACK_PHRASE)).toBe(strip(COUNTER_TAKE_BACK_SCREEN.title.join('')));
  });

  it('「お忘れ物はありませんか」— 明細頁の見出しと声が一字一句同じ', () => {
    expect(strip(COUNTER_FORGET_PHRASE)).toBe(strip(COUNTER_TAKE_BACK_SCREEN.forgetTitle));
  });

  it('声は日本語だけ（画面の言語に追随しない・09-20 裁定）—— i18n の辞書に鍵を作らない', () => {
    // 会社設定「OCR の音声案内」の項目名（counterVoiceCues.*）は台詞ではなく画面の見出しなので除く
    const keys = Object.keys(ja).filter((k) => /takeBack|forget/i.test(k) && !k.startsWith('counterVoiceCues.'));
    expect(keys).toEqual([]);
  });
});

describe('counterTrayIntakeId — 台に置かれた預かり（再読込の後の材料・Codex 審 #869）', () => {
  it('🔴 OCR が読めなかった（FAILED）・読めたが空（DONE で氏名も住所も無い）でも預かりは数える —— 証明書は台に在った', () => {
    expect(counterTrayIntakeId({ status: 'FAILED', intakeId: 41 })).toBe(41);
    expect(counterTrayIntakeId({ status: 'DONE', intakeId: 42 })).toBe(42);
    expect(counterTrayIntakeId({ status: 'PENDING', intakeId: 43 })).toBe(43);
  });

  it('まだ置いていない（NONE）・番号の無い応答・応答なしは数えない', () => {
    expect(counterTrayIntakeId({ status: 'NONE', intakeId: 44 })).toBeNull();
    expect(counterTrayIntakeId({ status: 'DONE', intakeId: null })).toBeNull();
    expect(counterTrayIntakeId({ status: 'DONE', intakeId: 1.5 })).toBeNull();
    expect(counterTrayIntakeId(null)).toBeNull();
  });

  it('読めなかった預かりで再読込しても、判定は「出す」になる（旧い写しの採用番号とは違うので）', () => {
    expect(counterScannedIdThisVisit({ ...scanned, scannedHere: false, readingIntakeId: counterTrayIntakeId({ status: 'FAILED', intakeId: 45 }) })).toBe(true);
  });
});

describe('counterTakeBackCueDue — 声は錠が外れてから 1 受付 1 回（Codex 審 #869）', () => {
  const BASE = { sessionId: 's1', active: true, soundArmed: true, playedFor: null };

  it('合図の場面で錠が外れていれば鳴らす', () => {
    expect(counterTakeBackCueDue(BASE)).toBe(true);
  });

  it('🔴 錠が外れる前は鳴らさない（＝「鳴らした」とも記さない）。外れた時点でまだ場面に居れば鳴らす', () => {
    expect(counterTakeBackCueDue({ ...BASE, soundArmed: false })).toBe(false);
    expect(counterTakeBackCueDue({ ...BASE, soundArmed: true })).toBe(true);
  });

  it('同じ受付では 2 回目を鳴らさない・別の受付なら鳴らす・場面を外れたら鳴らさない', () => {
    expect(counterTakeBackCueDue({ ...BASE, playedFor: 's1' })).toBe(false);
    expect(counterTakeBackCueDue({ ...BASE, playedFor: 's0' })).toBe(true);
    expect(counterTakeBackCueDue({ ...BASE, active: false })).toBe(false);
    expect(counterTakeBackCueDue({ ...BASE, sessionId: null })).toBe(false);
  });
});
