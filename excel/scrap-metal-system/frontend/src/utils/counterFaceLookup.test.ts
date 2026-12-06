import { describe, expect, it } from 'vitest';
import type { CounterFaceSearchCard, FaceLookupStage, FaceLookupView } from '../api/counterFace';
import {
  FACE_LOOKUP_IPAD_SILENT_SECONDS, FACE_LOOKUP_RETRY_WATCH_MS, faceLookupAfterChoice, faceLookupButton, faceLookupPress, faceLookupCardKey, faceLookupCards, faceLookupCars, faceLookupChosenShown,
  faceLookupAsking, faceLookupConfirmedCard, faceLookupSubtitle, faceLookupCloseNow, faceLookupLine, faceLookupLive, faceLookupPhotoCaption, faceLookupPollMs,
} from './counterFaceLookup';

const view = (stage: FaceLookupStage, more: Partial<FaceLookupView> = {}): FaceLookupView => ({ id: 'L1', stage, ...more });
const card = (customerId: number, more: Partial<CounterFaceSearchCard> = {}): CounterFaceSearchCard => ({ customerId, similarity: 92, ...more });
const ALL: FaceLookupStage[] = ['WAITING', 'ALIGNING', 'MATCHING', 'FOUND', 'NOT_FOUND', 'ERROR', 'NO_SHOT', 'DECLINED', 'STOPPED', 'CAMERA_FAILED'];

describe('顔で探す・PC に何を出すか', () => {
  it('走っているのは WAITING / ALIGNING / MATCHING だけ', () => {
    expect(ALL.filter(faceLookupLive)).toEqual(['WAITING', 'ALIGNING', 'MATCHING']);
    expect(faceLookupLive(null)).toBe(false);
  });

  it('釦を押したとき: 切ってあれば何もしない・最中なら止める（錠の後でも）・完了伝票は理由を言う・それ以外は始める', () => {
    expect(faceLookupPress('start', { enabled: false, locked: false })).toBe('none');
    expect(faceLookupPress('stop', { enabled: false, locked: false })).toBe('none');
    expect(faceLookupPress('stop', { enabled: true, locked: false })).toBe('stop');
    expect(faceLookupPress('stop', { enabled: true, locked: true })).toBe('stop');
    expect(faceLookupPress('start', { enabled: true, locked: true })).toBe('locked');
    expect(faceLookupPress('start', { enabled: true, locked: false })).toBe('start');
  });

  it('釦: 送り中と走っている間は「停止」、結果が出たら「顔で探す」へ戻る', () => {
    expect(faceLookupButton(null, false)).toBe('start');
    expect(faceLookupButton(null, true)).toBe('stop');
    expect(faceLookupButton(view('ALIGNING'), false)).toBe('stop');
    for (const s of ['FOUND', 'NOT_FOUND', 'NO_SHOT', 'DECLINED', 'ERROR', 'CAMERA_FAILED', 'STOPPED'] as const) {
      expect(faceLookupButton(view(s), false), s).toBe('start');
    }
  });

  it('聞く間隔: 走っている間は 1 秒・撮れなかったは 90 秒だけ 2 秒・結果が出たら聞かない', () => {
    expect(faceLookupPollMs(null)).toBe(1_000);
    expect(faceLookupPollMs(view('WAITING'))).toBe(1_000);
    expect(faceLookupPollMs(view('MATCHING'))).toBe(1_000);
    expect(faceLookupPollMs(view('NO_SHOT'), 0)).toBe(2_000);
    expect(faceLookupPollMs(view('NO_SHOT'), FACE_LOOKUP_RETRY_WATCH_MS - 1)).toBe(2_000);
    expect(faceLookupPollMs(view('NO_SHOT'), FACE_LOOKUP_RETRY_WATCH_MS)).toBeNull();
    for (const s of ['FOUND', 'NOT_FOUND', 'DECLINED', 'ERROR', 'CAMERA_FAILED', 'STOPPED'] as const) {
      expect(faceLookupPollMs(view(s)), s).toBeNull();
    }
  });

  it('候補は FOUND のときだけ・最大 3 人・壊れた id は捨てる', () => {
    const many = [card(1), card(0), card(2), card(3), card(4)];
    expect(faceLookupCards(view('FOUND', { candidates: many })).map(c => c.customerId)).toEqual([1, 2, 3]);
    expect(faceLookupCards(view('MATCHING', { candidates: many }))).toEqual([]);
    expect(faceLookupCards(view('FOUND', { candidates: null }))).toEqual([]);
    expect(faceLookupCards(null)).toEqual([]);
  });

  it('すぐ閉じる（＝写真を早く消す）のは、見比べる物も「もう一度」も無い結果だけ', () => {
    expect(faceLookupCloseNow(view('NOT_FOUND'))).toBe(true);
    expect(faceLookupCloseNow(view('DECLINED'))).toBe(true);
    expect(faceLookupCloseNow(view('ERROR'))).toBe(true);
    expect(faceLookupCloseNow(view('CAMERA_FAILED'))).toBe(true);
    expect(faceLookupCloseNow(view('FOUND', { candidates: [] }))).toBe(true);
    expect(faceLookupCloseNow(view('FOUND', { candidates: [card(1)] }))).toBe(false);
    expect(faceLookupCloseNow(view('NO_SHOT'))).toBe(false);
    expect(faceLookupCloseNow(view('WAITING'))).toBe(false);
    expect(faceLookupCloseNow(view('MATCHING'))).toBe(false);
    expect(faceLookupCloseNow(null)).toBe(false);
  });

  describe('「顔：…」の 1 行', () => {
    it('何も始めていなければ出さない・送り中は「送っています」', () => {
      expect(faceLookupLine(null)).toBeNull();
      expect(faceLookupLine(null, { starting: true })).toMatchObject({ code: 'sending', tone: 'info', busy: true });
    });

    it('iPad が受け取るまで: 数秒は「送っています」、それを過ぎたら「iPad が応答しません」', () => {
      expect(faceLookupLine(view('WAITING', { ipadSeen: false, ageSeconds: FACE_LOOKUP_IPAD_SILENT_SECONDS - 1 }))?.code).toBe('sending');
      expect(faceLookupLine(view('WAITING', { ipadSeen: false, ageSeconds: FACE_LOOKUP_IPAD_SILENT_SECONDS }))).toMatchObject({ code: 'ipadSilent', tone: 'warn' });
      // 受け取った後は、何秒待っても「応答しません」とは言わない（お客様が読んでいるだけ）
      expect(faceLookupLine(view('WAITING', { ipadSeen: true, ageSeconds: 100 }))).toMatchObject({ code: 'waiting', tone: 'info' });
    });

    it('枠に合わせている間は、iPad がいま出している注意を添える', () => {
      expect(faceLookupLine(view('ALIGNING', { hint: 'FAR' }))).toMatchObject({ code: 'aligning', hintKey: 'faceLookup.hint.FAR', busy: true });
      expect(faceLookupLine(view('ALIGNING', { hint: 'OK' }))?.hintKey).toBe('faceLookup.hint.OK');
      expect(faceLookupLine(view('ALIGNING'))?.hintKey).toBeUndefined();
    });

    it('照合中・結果ごとの行', () => {
      expect(faceLookupLine(view('MATCHING'))).toMatchObject({ code: 'matching', tone: 'info', busy: true });
      expect(faceLookupLine(view('NOT_FOUND'))).toMatchObject({ code: 'notFound', tone: 'warn', busy: false });
      expect(faceLookupLine(view('NO_SHOT'))).toMatchObject({ code: 'noShot', tone: 'warn' });
      expect(faceLookupLine(view('DECLINED'))).toMatchObject({ code: 'declined', tone: 'warn' });
      expect(faceLookupLine(view('CAMERA_FAILED'))).toMatchObject({ code: 'cameraFailed', tone: 'warn' });
      expect(faceLookupLine(view('ERROR'))).toMatchObject({ code: 'error', tone: 'warn' });
    });

    it('候補が並ぶときは行を出さない（窓が言う）。並べる人が居ない FOUND は「見つからない」と同じ', () => {
      expect(faceLookupLine(view('FOUND', { candidates: [card(1)] }))).toBeNull();
      expect(faceLookupLine(view('FOUND', { candidates: [card(0)] }))?.code).toBe('notFound');
    });

    it('操作員が止めたら何も出さない・探索が消えたら「途中で終わりました」', () => {
      expect(faceLookupLine(view('STOPPED'))).toBeNull();
      expect(faceLookupLine(null, { lost: true })).toMatchObject({ code: 'lost', tone: 'warn' });
    });

    it('どの行も、走っている間だけくるくる', () => {
      for (const s of ALL) {
        const line = faceLookupLine(view(s, { ipadSeen: true }));
        if (line) expect(line.busy, s).toBe(faceLookupLive(s));
      }
    });
  });

  it('以前の車: 車番のあるものだけ・最大 4 台・順は後端のまま', () => {
    const cars = [{ plateNo: '3302' }, { plateNo: ' ' }, { plateNo: '5518' }, { plateNo: '1' }, { plateNo: '2' }, { plateNo: '3' }];
    expect(faceLookupCars(cars as never).map(c => c.plateNo)).toEqual(['3302', '5518', '1', '2']);
    expect(faceLookupCars(null)).toEqual([]);
  });

  it('選んだ後の 1 行は、その客のまま・車番が空・錠なしの間だけ', () => {
    const chosen = { customerId: 7 };
    expect(faceLookupChosenShown(chosen, { customerId: 7, plateNo: '', locked: false })).toBe(true);
    expect(faceLookupChosenShown(chosen, { customerId: 7, plateNo: '3302', locked: false })).toBe(false);
    expect(faceLookupChosenShown(chosen, { customerId: 8, plateNo: '', locked: false })).toBe(false);
    expect(faceLookupChosenShown(chosen, { customerId: null, plateNo: '', locked: false })).toBe(false);
    expect(faceLookupChosenShown(chosen, { customerId: 7, plateNo: '', locked: true })).toBe(false);
    expect(faceLookupChosenShown(null, { customerId: 7, plateNo: '', locked: false })).toBe(false);
  });

  it('写真の添え字: 受付で撮った顔か、証明書の写真か', () => {
    expect(faceLookupPhotoCaption({ source: 'COUNTER' })).toBe('faceLookup.photo.counter');
    expect(faceLookupPhotoCaption({ source: 'ID_DOCUMENT' })).toBe('faceLookup.photo.idDocument');
    expect(faceLookupPhotoCaption({ source: null })).toBe('faceLookup.photo.idDocument');
  });

  it('選んだ後: 今日の車番が空なら 1 行、もう打ってあれば toast だけ', () => {
    expect(faceLookupAfterChoice('')).toBe('line');
    expect(faceLookupAfterChoice('  ')).toBe('line');
    expect(faceLookupAfterChoice(null)).toBe('line');
    expect(faceLookupAfterChoice('3302')).toBe('toast');
  });

  it('候補の鍵: 同じ会社でも担当者が違えば別', () => {
    expect(faceLookupCardKey({ customerId: 20, contactId: 5 })).toBe('20:5');
    expect(faceLookupCardKey({ customerId: 20, contactId: null })).toBe('20:');
    expect(faceLookupCardKey({ customerId: 20 })).toBe('20:');
  });
});

describe('iPad でお客様が「ご本人です」と答える（大王 2026-12-04 問答卡）', () => {
  const two = [card(7, { similarity: 98 }), card(9, { contactId: 3, similarity: 80 })];

  it('1 人に絞れて答えを待っている間は 1.5 秒ごとに聞き続ける・答えが出たら止める', () => {
    expect(faceLookupAsking(view('FOUND', { result: 'ONE', candidates: two }))).toBe(true);
    expect(faceLookupPollMs(view('FOUND', { result: 'ONE', candidates: two }))).toBe(1_500);
    expect(faceLookupPollMs(view('FOUND', { result: 'ONE', answer: 'YES', candidates: two }))).toBeNull();
    expect(faceLookupPollMs(view('FOUND', { result: 'ONE', answer: 'NO', candidates: two }))).toBeNull();
    expect(faceLookupPollMs(view('FOUND', { result: 'MANY', candidates: two }))).toBeNull();
  });

  it('「はい」と答えた方が並んでいる候補に居るときだけ自動で選ぶ（担当者まで同じ方）', () => {
    expect(faceLookupConfirmedCard(view('FOUND', { answer: 'YES', confirmedCustomerId: 7, candidates: two }))).toBe(two[0]);
    expect(faceLookupConfirmedCard(view('FOUND', { answer: 'YES', confirmedCustomerId: 9, confirmedContactId: 3, candidates: two }))).toBe(two[1]);
    expect(faceLookupConfirmedCard(view('FOUND', { answer: 'YES', confirmedCustomerId: 9, candidates: two }))).toBeNull();
    expect(faceLookupConfirmedCard(view('FOUND', { answer: 'YES', confirmedCustomerId: 99, candidates: two }))).toBeNull();
    expect(faceLookupConfirmedCard(view('FOUND', { answer: 'NO', confirmedCustomerId: 7, candidates: two }))).toBeNull();
    expect(faceLookupConfirmedCard(view('FOUND', { candidates: two }))).toBeNull();
    expect(faceLookupConfirmedCard(null)).toBeNull();
  });

  it('候補の窓の 2 行目: 聞いている間・違うと答えた・いつもの', () => {
    expect(faceLookupSubtitle(view('FOUND', { result: 'ONE', candidates: two }))).toBe('faceLookup.panel.subtitleAsking');
    expect(faceLookupSubtitle(view('FOUND', { result: 'ONE', answer: 'NO', candidates: two }))).toBe('faceLookup.panel.subtitleDenied');
    expect(faceLookupSubtitle(view('FOUND', { result: 'MANY', candidates: two }))).toBe('faceLookup.panel.subtitle');
  });
});
