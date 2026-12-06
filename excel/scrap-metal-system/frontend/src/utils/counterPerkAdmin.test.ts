import { describe, expect, it } from 'vitest';
import type { CounterPerk } from '../api/counterPerks';
import {
  applyPerkOrder, fitWithin, nameAfterAssist, parseSpecialMinYen, perkFormProblem, perkOrderAfterDrop, perkPickTimeoutOptions, perksOnTray, perksOverflow,
  PERK_PICK_TIMEOUT_CHOICES,
  photoAssistView, sortPerks, splitDataUrl,
} from './counterPerkAdmin';

const p = (id: number, sortOrder: number, enabled = true): CounterPerk => ({
  id, categoryId: 1, nameJa: `品${id}`, enabled, sortOrder, hasPhoto: false,
});

describe('parseSpecialMinYen — 「○○円以上で特典を出す」の入力（V185）', () => {
  it('カンマ・円記号・全角数字を受ける', () => {
    expect(parseSpecialMinYen('100,000')).toBe(100_000);
    expect(parseSpecialMinYen('100000')).toBe(100_000);
    expect(parseSpecialMinYen('¥100,000円')).toBe(100_000);
    expect(parseSpecialMinYen('１００，０００')).toBe(100_000);
    expect(parseSpecialMinYen(' 5,000 ')).toBe(5_000);
    expect(parseSpecialMinYen('100,000,000')).toBe(100_000_000);
  });

  it('範囲外・小数・空・字は null（後端の 5,000〜1 億と同じ）', () => {
    expect(parseSpecialMinYen('4,999')).toBeNull();
    expect(parseSpecialMinYen('100,000,001')).toBeNull();
    expect(parseSpecialMinYen('10000.5')).toBeNull();
    expect(parseSpecialMinYen('-100000')).toBeNull();
    expect(parseSpecialMinYen('')).toBeNull();
    expect(parseSpecialMinYen('十万')).toBeNull();
  });
});

describe('counterPerkAdmin — 管理頁「特典」', () => {
  const perks = [p(1, 3), p(2, 1), p(3, 2, false), p(4, 4), p(5, 5), p(6, 6), p(7, 7), p(8, 8)];

  it('盆に出るのは開いている品の並び順の先頭 6 件・入りきらない件数', () => {
    expect(sortPerks(perks).map((x) => x.id)).toEqual([2, 3, 1, 4, 5, 6, 7, 8]);
    expect([...perksOnTray(perks, 6)]).toEqual([2, 1, 4, 5, 6, 7]);
    expect(perksOverflow(perks, 6)).toBe(1);
    expect(perksOverflow(perks.slice(0, 3), 6)).toBe(0);
  });

  it('落とした位置へ並べ替える・動かなければ保存しない', () => {
    expect(perkOrderAfterDrop(perks, 8, 2)).toEqual([8, 2, 3, 1, 4, 5, 6, 7]);
    expect(perkOrderAfterDrop(perks, 2, 1)).toEqual([3, 1, 2, 4, 5, 6, 7, 8]);
    expect(perkOrderAfterDrop(perks, 2, 2)).toBeNull();
    expect(perkOrderAfterDrop(perks, 2, null)).toBeNull();
    expect(perkOrderAfterDrop(perks, 99, 2)).toBeNull();
    const after = applyPerkOrder(perks, [8, 2, 3, 1, 4, 5, 6, 7]);
    expect(sortPerks(after).map((x) => x.id)).toEqual([8, 2, 3, 1, 4, 5, 6, 7]);
  });

  it('日本語名と分類は必須', () => {
    expect(perkFormProblem({ nameJa: ' ', categoryId: 1 })).toBe('nameJa');
    expect(perkFormProblem({ nameJa: 'お茶', categoryId: null })).toBe('category');
    expect(perkFormProblem({ nameJa: 'お茶', categoryId: 1 })).toBeNull();
  });

  it('写真 AI: 鍵なし・失敗は元の写真のまま・名前は空のときだけ埋める', () => {
    expect(photoAssistView({ status: 'NO_KEY' })).toEqual({ enhanced: null, note: 'noKey' });
    expect(photoAssistView({ status: 'FAILED' })).toEqual({ enhanced: null, note: 'failed' });
    expect(photoAssistView({ status: 'OK', enhanced: 'data:image/jpeg;base64,AA' }).enhanced).toBe('data:image/jpeg;base64,AA');
    expect(photoAssistView({ status: 'OK', enhanced: null, suggestedName: 'お茶' })).toEqual({ enhanced: null, note: null });
    expect(nameAfterAssist('', ' お茶 ')).toBe('お茶');
    expect(nameAfterAssist('缶コーヒー', 'お茶')).toBe('缶コーヒー');
    expect(nameAfterAssist('', null)).toBe('');
  });

  it('data URL を分ける・写真は長い辺 1024px へ縮める（拡大しない）', () => {
    expect(splitDataUrl('data:image/jpeg;base64,QUJD')).toEqual({ contentType: 'image/jpeg', base64: 'QUJD' });
    expect(splitDataUrl('nope')).toBeNull();
    expect(fitWithin(4032, 3024)).toEqual({ width: 1024, height: 768 });
    expect(fitWithin(800, 1200)).toEqual({ width: 683, height: 1024 });
    expect(fitWithin(640, 480)).toEqual({ width: 640, height: 480 });
  });
});

describe('盆で待つ秒数の下拉（V226）', () => {
  it('後端の並びを使う・無ければ既定の 10/15/20/30/45/60', () => {
    expect(perkPickTimeoutOptions([10, 20], 10)).toEqual([10, 20]);
    expect(perkPickTimeoutOptions(undefined, 10)).toEqual([10, 15, 20, 30, 45, 60]);
    expect(perkPickTimeoutOptions([], 15)).toEqual([...PERK_PICK_TIMEOUT_CHOICES]);
  });
  it('🔴 今の値が並びに無ければ差し込んで見せる（黙って別の値に見せない）', () => {
    expect(perkPickTimeoutOptions([10, 15, 20], 12)).toEqual([10, 12, 15, 20]);
  });
});
