import { describe, expect, it } from 'vitest';
import { effectivePlateFilter, parsePlateToken, platePatchFrom, splitCandidateQuery, stripPlateTokens } from './candidatePlateQuery';

describe('parsePlateToken —— 1 語が丸ごと車牌と読めるときだけ', () => {
  it('分類番号 3 桁・続けた形・地名だけ・かなだけ', () => {
    expect(parsePlateToken('330')).toEqual({ plateClass: '330' });
    expect(parsePlateToken('湘南330す')).toEqual({ plateRegion: '湘南', plateClass: '330', plateKana: 'す' });
    expect(parsePlateToken('330す')).toEqual({ plateClass: '330', plateKana: 'す' });
    expect(parsePlateToken('湘南')).toEqual({ plateRegion: '湘南' });
    expect(parsePlateToken('た')).toEqual({ plateKana: 'た' });
  });
  it('全角・小文字の英字も分類番号として読む', () => {
    expect(parsePlateToken('３３０')).toEqual({ plateClass: '330' });
    expect(parsePlateToken('30a')).toEqual({ plateClass: '30A' });
  });
  it('4 桁・3 桁未満・読み切れない語・使わないかなは文字', () => {
    expect(parsePlateToken('6137')).toBeNull();
    expect(parsePlateToken('33')).toBeNull();
    expect(parsePlateToken('090')).toBeNull();
    expect(parsePlateToken('湘南台')).toBeNull();
    expect(parsePlateToken('もりした')).toBeNull();
    expect(parsePlateToken('お')).toBeNull();
    expect(parsePlateToken('')).toBeNull();
  });
});

describe('splitCandidateQuery —— 車牌は並べるだけ・文字は消す', () => {
  it('「330 こまつ」は 330 を車牌・こまつを文字', () => {
    expect(splitCandidateQuery('330 こまつ')).toEqual({ plate: { plateClass: '330' }, plateTokens: ['330'], textTokens: ['こまつ'] });
  });
  it('後の語が同じ項目を上書きする', () => {
    expect(splitCandidateQuery('湘南 330 横浜').plate).toEqual({ plateRegion: '横浜', plateClass: '330' });
  });
  it('地名だけの語は、候補の名前に含まれるなら文字（足立さんを探せる）', () => {
    const names = ['足立 一郎'];
    const nameContains = (t: string) => names.some((n) => n.includes(t));
    expect(splitCandidateQuery('足立', { nameContains })).toEqual({ plate: {}, plateTokens: [], textTokens: ['足立'] });
    expect(splitCandidateQuery('湘南', { nameContains }).plateTokens).toEqual(['湘南']);
    // 分類番号まで続けたら名前ではない
    expect(splitCandidateQuery('足立330', { nameContains }).plateTokens).toEqual(['足立330']);
  });
});

describe('stripPlateTokens', () => {
  it('車牌の語だけ外し、文字の語の後ろに空白を残す（続けて打てる）', () => {
    expect(stripPlateTokens('こまつ 330 ', ['330'])).toBe('こまつ ');
    expect(stripPlateTokens('330', ['330'])).toBe('');
    expect(stripPlateTokens('こまつ', [])).toBe('こまつ');
  });
});

describe('platePatchFrom —— 本単と違う項目だけ書く', () => {
  it('同じなら null・打っていない項目は触らない', () => {
    expect(platePatchFrom({ plateClass: '330' }, { plateRegion: '湘南', plateClass: '330', plateKana: '' })).toBeNull();
    expect(platePatchFrom({ plateClass: '402' }, { plateRegion: '湘南', plateClass: '330', plateKana: 'す' })).toEqual({ plateClass: '402' });
    expect(platePatchFrom({}, { plateRegion: '' })).toBeNull();
  });
});

describe('effectivePlateFilter', () => {
  it('打っている途中の項目が本単の項目に重なる', () => {
    expect(effectivePlateFilter({ plateNo: '5555', plateRegion: '湘南', plateClass: '', plateKana: '' }, { plateClass: '330' }))
      .toEqual({ plateNo: '5555', plateRegion: '湘南', plateClass: '330', plateKana: '' });
    expect(effectivePlateFilter(undefined, { plateClass: '330' })).toBeUndefined();
  });
});
