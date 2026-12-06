import { describe, expect, it } from 'vitest';
import { counterBackDestination, counterFaceBack } from './counterBack';

/**
 * iPad 受付の「戻る」—— <b>1 層だけ戻る</b>（大王 2026-09-26 18:2x「输入车牌详细时，点击返回后，应该仅返回到一个页面，
 * 但是返回到扫描页面了…要全系统分析检查修改」）。
 * 行き先はここ 1 か所で決める。各画面に書き分けない。
 */
describe('画面の中: 子の層（電話の鍵盤・編集。ナンバーの面板は 2026-10-18 に廃止）が開いていれば、戻るはそれを閉じるだけ', () => {
  it('🔴 電話の鍵盤が開いている → 鍵盤を閉じる', () => {
    expect(counterFaceBack('phonePad')).toBe('CLOSE_LAYER');
  });
  it('編集の枠が開いている → 枠を閉じる', () => {
    expect(counterFaceBack('editor')).toBe('CLOSE_LAYER');
  });
  it('何も開いていない → 頁を 1 つ戻る', () => {
    expect(counterFaceBack(null)).toBe('PAGE');
  });
});

describe('頁と段: 1 つ前へ（読み取りの頁へ飛ばない）', () => {
  it('個人・常連: ご確認 → 読み取り（読み取りの直後の頁なので、ここだけは読み取りへ戻ってよい）', () => {
    expect(counterBackDestination({ step: 'PROFILE', page: 'confirm', kind: 'INDIVIDUAL', firstVisit: false }))
      .toEqual({ step: 'PROFILE', page: 'scan' });
  });
  it('個人・初回: ご確認 → 読み取り（切替は確認頁内）', () => {
    expect(counterBackDestination({ step: 'PROFILE', page: 'confirm', kind: 'INDIVIDUAL', firstVisit: true }))
      .toEqual({ step: 'PROFILE', page: 'scan' });
  });
  it('法人: 旧担当者頁も本人資料として扱い、戻ると読み取りへ', () => {
    expect(counterBackDestination({ step: 'PROFILE', page: 'contact', kind: 'CORPORATE', firstVisit: false }))
      .toEqual({ step: 'PROFILE', page: 'scan' });
  });
  it('法人: 署名 → 本人資料（一枚だけ戻る）', () => {
    expect(counterBackDestination({ step: 'SIGNATURE', page: 'contact', kind: 'CORPORATE', firstVisit: false }))
      .toEqual({ step: 'PROFILE', page: 'confirm' });
  });
  it('個人: 署名 → ご確認', () => {
    expect(counterBackDestination({ step: 'SIGNATURE', page: 'confirm', kind: 'INDIVIDUAL', firstVisit: false }))
      .toEqual({ step: 'PROFILE', page: 'confirm' });
  });
  it('明細 → 署名', () => {
    expect(counterBackDestination({ step: 'DETAILS', page: 'confirm', kind: 'INDIVIDUAL', firstVisit: false }))
      .toEqual({ step: 'SIGNATURE', page: 'confirm' });
  });
  it('読み取りの頁には戻る先が無い（釦を出さない）', () => {
    expect(counterBackDestination({ step: 'PROFILE', page: 'scan', kind: 'INDIVIDUAL', firstVisit: false })).toBeNull();
  });
});
