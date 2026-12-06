import { describe, expect, it } from 'vitest';
import type { CounterFaceSearchCard } from '../api/counterFace';
import {
  FACE_LOOKUP_ALIGN_CHOICES, FACE_LOOKUP_ALIGN_DEFAULT, cardNames, faceCameraChoice, faceLookupAlignChoice, faceSearchSwitch, idLine, plateText, shortDay, similarityTone,
} from './counterFaceSearchView';

const card = (over: Partial<CounterFaceSearchCard> = {}): CounterFaceSearchCard => ({ customerId: 11, contactId: null, name: '合成 太郎', nameKana: 'ごうせい たろう', similarity: 93.4, ...over });

describe('車', () => {
  it('車の文字と日付', () => {
    expect(plateText({ plateRegion: '練馬', plateClass: '', plateKana: 'さ' })).toBe('練馬 さ');
    expect(shortDay('2026-11-03')).toBe('11/03');
    expect(shortDay(null)).toBe('');
  });
});

describe('札', () => {
  it('似ている度合いの色は 90 で分ける', () => {
    expect(similarityTone(90)).toBe('high');
    expect(similarityTone(89.9)).toBe('mid');
  });
  it('証件は種類＋下 4 桁。番号が無ければ種類だけ・種類が無ければ何も出さない', () => {
    expect(idLine({ idType: '運転免許証', idLast4: '1234' })).toBe('運転免許証 ****1234');
    expect(idLine({ idType: 'マイナンバーカード', idLast4: null })).toBe('マイナンバーカード');
    expect(idLine({ idType: null, idLast4: '1234' })).toBe('');
  });
  it('法人の担当者は担当者の名前を大きく・会社を小さく', () => {
    expect(cardNames(card({ contactId: 5, name: '合成商事', contactName: '合成 花子', contactKana: 'はなこ' }))).toEqual({ main: '合成 花子', kana: 'はなこ', company: '合成商事' });
    expect(cardNames(card())).toEqual({ main: '合成 太郎', kana: 'ごうせい たろう', company: null });
  });
});

describe('faceSearchSwitch', () => {
  it('閉じるのはいつでも', () => {
    expect(faceSearchSwitch({ searchEnabled: true, searchNoticePostedAt: null })).toEqual({ switchable: true, reason: null });
  });
  it('告示の記録が無ければ開けない・在れば開けられる', () => {
    expect(faceSearchSwitch({ searchEnabled: false, searchNoticePostedAt: null })).toEqual({ switchable: false, reason: 'needNotice' });
    expect(faceSearchSwitch({ searchEnabled: false, searchNoticePostedAt: '2026-11-18T09:00:00' })).toEqual({ switchable: true, reason: null });
  });
});

describe('顔を枠に合わせる時間', () => {
  it('選べる値は後端が受ける 10〜60 の中・既定 20 を含む', () => {
    expect(Math.min(...FACE_LOOKUP_ALIGN_CHOICES)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...FACE_LOOKUP_ALIGN_CHOICES)).toBeLessThanOrEqual(60);
    expect(FACE_LOOKUP_ALIGN_CHOICES).toContain(FACE_LOOKUP_ALIGN_DEFAULT);
  });
  it('設定の値を選べる値へ寄せる。無い・壊れた値は既定', () => {
    expect(faceLookupAlignChoice(20)).toBe(20);
    expect(faceLookupAlignChoice(45)).toBe(45);
    expect(faceLookupAlignChoice(28)).toBe(30);
    expect(faceLookupAlignChoice(null)).toBe(20);
    expect(faceLookupAlignChoice(undefined)).toBe(20);
    expect(faceLookupAlignChoice(Number.NaN)).toBe(20);
  });
});

describe('iPad のカメラ位置（大王 2026-11-24）', () => {
  it('4 つのどれか。読めない・知らない値は「自動」に見せる', () => {
    expect(faceCameraChoice('LEFT')).toBe('LEFT');
    expect(faceCameraChoice('TOP')).toBe('TOP');
    expect(faceCameraChoice(null)).toBe('AUTO');
    expect(faceCameraChoice(undefined)).toBe('AUTO');
    expect(faceCameraChoice('left')).toBe('AUTO');
  });
});
