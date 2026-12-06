import { describe, expect, it } from 'vitest';
import { dropEditedPlate, editedToPlate, plateBaseline, plateSendFailed, plateFromDisplaySync, plateSlotOf, plateToAdopt, plateToSend, plateChangedByOther } from './counterPlateSync';

const canon = (values: Record<string, string>, who: Record<string, 'OPERATOR' | 'CUSTOMER'>) =>
  ({ values, who, rev: 1 });

describe('plateToAdopt（相手が最後に書いた格だけを取り込む）', () => {
  it('相手が書いた格で、手元と違えば取り込む', () => {
    expect(plateToAdopt(canon({ plateRegion: '品川' }, { plateRegion: 'OPERATOR' }),
      { plateRegion: '横浜' }, 'CUSTOMER', new Set())).toEqual({ plateRegion: '品川' });
  });

  it('自分が最後に書いた格は取り込まない（自分の送信の戻りで手元を巻き戻さない）', () => {
    expect(plateToAdopt(canon({ plateRegion: '品川' }, { plateRegion: 'CUSTOMER' }),
      { plateRegion: '横浜' }, 'CUSTOMER', new Set())).toEqual({});
  });

  it('いま打っている格・送信中の格は取り込まない（相手の値で黙って上書きしない）', () => {
    const c = canon({ plateRegion: '品川', plateKana: 'あ' }, { plateRegion: 'OPERATOR', plateKana: 'OPERATOR' });
    expect(plateToAdopt(c, { plateRegion: '横浜', plateKana: 'い' }, 'CUSTOMER', new Set(['plateKana'])))
      .toEqual({ plateRegion: '品川' });
  });

  it('相手が空にした格は空で取り込む', () => {
    expect(plateToAdopt(canon({}, { plateClass: 'CUSTOMER' }), { plateClass: '300' }, 'OPERATOR', new Set()))
      .toEqual({ plateClass: '' });
  });

  it('窓をまだ使っていない受付（正本なし）では何もしない', () => {
    expect(plateToAdopt(null, { plateRegion: '横浜' }, 'OPERATOR', new Set())).toEqual({});
  });
});

describe('plateToSend（自分が今変えた格だけを送る）', () => {
  it('変わった格だけ。変わっていない格は送らない（古い値で相手の直しを上書きしない）', () => {
    expect(plateToSend({ plateRegion: '横浜', plateClass: '300', plateKana: 'あ' },
      { plateRegion: '品川', plateClass: '300', plateKana: 'あ' })).toEqual({ plateRegion: '品川' });
  });

  it('空にしたのも送る', () => {
    expect(plateToSend({ plateKana: 'あ' }, { plateKana: '' })).toEqual({ plateKana: '' });
  });

  it('何も変わらなければ空', () => {
    expect(plateToSend({ plateRegion: '品川' }, { plateRegion: '品川' })).toEqual({});
  });
});

describe('plateChangedByOther（知らせる格）', () => {
  it('前に見た正本から、相手が書いて値が変わった格', () => {
    const before = canon({ plateRegion: '横浜' }, { plateRegion: 'CUSTOMER' });
    const after = canon({ plateRegion: '品川', plateClass: '300' }, { plateRegion: 'OPERATOR', plateClass: 'CUSTOMER' });
    expect(plateChangedByOther(before, after, 'CUSTOMER')).toEqual(['plateRegion']);
  });

  it('🔴 窓が初めて使われた瞬間も、相手が書いた格は知らせる（受付を出したときの値を基準に比べる・実ブラウザで見つけた）', () => {
    const baseline = plateBaseline({ plateRegion: '' });
    const after = canon({ plateRegion: '品川' }, { plateRegion: 'OPERATOR' });
    expect(plateChangedByOther(baseline, after, 'CUSTOMER')).toEqual(['plateRegion']);
    expect(plateBaseline({ plateKana: 'あ' })).toEqual({ values: { plateKana: 'あ' }, who: {}, rev: 0 });
  });

  it('初めて見た正本では知らせない（最初から在った値に「入力しました」と言わない）', () => {
    expect(plateChangedByOther(null, canon({ plateRegion: '品川' }, { plateRegion: 'OPERATOR' }), 'CUSTOMER'))
      .toEqual([]);
  });
});

describe('plateFromDisplaySync（iPad の display から正本を読む）', () => {
  it('plateSync が在るときだけ正本を返す', () => {
    expect(plateFromDisplaySync({ plateRegion: '品川', plateSync: { rev: 2, who: { plateRegion: 'OPERATOR' } } }))
      .toEqual({ values: { plateRegion: '品川' }, who: { plateRegion: 'OPERATOR' }, rev: 2 });
    expect(plateFromDisplaySync({ plateRegion: '品川' })).toBeNull();
  });

  it('知らない鍵・知らない書き手は捨てる', () => {
    expect(plateFromDisplaySync({ plateSync: { rev: 1, who: { total: 'OPERATOR', plateKana: 'X' } } }))
      .toEqual({ values: {}, who: {}, rev: 1 });
  });
});

describe('iPad の手元（region / plateClass / kana）との変換', () => {
  it('渡された枠だけを線の名前へ（渡さなかった枠は積まない）', () => {
    expect(editedToPlate({ kana: 'あ' })).toEqual({ plateKana: 'あ' });
    expect(editedToPlate({ region: '', plateClass: '300' })).toEqual({ plateRegion: '', plateClass: '300' });
  });

  it('取り込んだ枠を客の手元から外す（全部外れたら null＝客は触っていない）', () => {
    expect(dropEditedPlate({ region: '横浜', kana: 'い' }, ['plateRegion'])).toEqual({ kana: 'い' });
    expect(dropEditedPlate({ region: '横浜' }, ['plateRegion'])).toBeNull();
    expect(dropEditedPlate(null, ['plateRegion'])).toBeNull();
  });

  it('枠の名前（行の見た目の鍵）', () => {
    expect(['plateRegion', 'plateClass', 'plateKana'].map((k) => plateSlotOf(k as never)))
      .toEqual(['region', 'plateClass', 'kana']);
  });
});

describe('plateSendFailed（届かなかった枠は「送っていない」に戻す・A の査読 #374）', () => {
  it('失敗した枠だけ送る前の値へ戻す（次に直したとき一緒に送り直す）', () => {
    expect(plateSendFailed({ plateRegion: '品川', plateClass: '330' }, { plateRegion: '横浜', plateClass: '300' },
      ['plateRegion'])).toEqual({ plateRegion: '横浜', plateClass: '330' });
  });

  it('送る前に空だった枠は空へ戻す', () => {
    expect(plateSendFailed({ plateKana: 'あ' }, {}, ['plateKana'])).toEqual({ plateKana: '' });
  });
});
