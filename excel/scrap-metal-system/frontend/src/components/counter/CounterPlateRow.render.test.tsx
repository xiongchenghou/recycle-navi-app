// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace } from './CounterFaces';

/**
 * 確認頁「お車のナンバー」の空枠には<b>その枠の名前</b>を出す。4 つ目（一連番号）の空枠が
 * 「分類番号」と名乗っていて、ナンバーが「横浜 500 あ 分類番号」と読めた（T の走査 2026-09-26）。
 */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

function face(plate: { region: string; plateClass: string; kana: string; plateNo: string }) {
  return render(
    <ProfileFace
       name="架空 太郎" address="架空県架空市1-2-3" phone="09000000000"
      plate={plate} fromIdDoc={false}
      onChangeName={() => {}} onChangeAddress={() => {}} onChangePhone={() => {}}
      onConfirm={() => {}} onBack={() => {}}
    />
  );
}

describe('お車のナンバーの空枠の名前', () => {
  it('🔴 一連番号が空なら「番号」と名乗る（分類番号と名乗らない）', () => {
    face({ region: '架空', plateClass: '500', kana: 'あ', plateNo: '' });
    expect(screen.getByTestId('counter-plate-plateNo-empty').textContent).toBe('counterTablet.plate.number');
  });

  it('陽性対照: 分類番号が空なら「分類番号」', () => {
    face({ region: '架空', plateClass: '', kana: 'あ', plateNo: '8888' });
    expect(screen.getByTestId('counter-plate-plateClass-empty').textContent).toBe('counterTablet.plate.class');
  });
});
