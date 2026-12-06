import { describe, expect, it } from 'vitest';
import { plateCandidateOutcome, plateCandidateReading, plateCandidateTiles, shouldAskPlateCandidates } from './fieldPlateCands';

describe('車番候補（D 草稿 TgFsvkK2GsAzGiNu3hQWVG）', () => {
  const c = (region: string | null, cls: string | null, kana: string | null) => ({ number: '10', region, class: cls, kana });
  it('枡: 全部空は出さない・同じ 3 つは 1 枡・並びはそのまま・欠けた段は空', () => {
    expect(plateCandidateTiles([c('湘南', '483', 'ぬ'), c(null, null, null), c('', ' ', ''), c('湘南', '483', 'ぬ'), c('相模', null, null)])).toEqual([
      { region: '湘南', plateClass: '483', kana: 'ぬ' }, { region: '相模', plateClass: '', kana: '' },
    ]);
    expect(plateCandidateTiles([c('湘南', '483', 'ぬ'), c('湘南', '483', 'さ')])).toHaveLength(2);
    expect(plateCandidateTiles([c('湘南', '483', 'ぬ'), c('湘南', '400', 'ぬ')])).toHaveLength(2);
    expect(plateCandidateTiles([c('湘南', '483', 'ぬ'), c('相模', '483', 'ぬ')])).toHaveLength(2);
  });
  it('行き先: 1 件でも出す・0 件／全部空は車両詳細・失敗と時間切れは一言つき・後から決定が来たら捨てる・違う車番は使わない', () => {
    expect(plateCandidateOutcome('10', { ok: true, number: '10', items: [c('湘南', '483', 'ぬ')] }, false)).toEqual({ kind: 'show', tiles: [{ region: '湘南', plateClass: '483', kana: 'ぬ' }] });
    expect(plateCandidateOutcome('10', { ok: true, number: '10', items: [] }, false)).toEqual({ kind: 'plate' });
    expect(plateCandidateOutcome('10', { ok: true, number: '10', items: [c(null, null, null)] }, false)).toEqual({ kind: 'plate' });
    expect(plateCandidateOutcome('10', { ok: false }, false)).toEqual({ kind: 'plateFail' });
    expect(plateCandidateOutcome('10', { aborted: true }, false)).toEqual({ kind: 'plateFail' });
    expect(plateCandidateOutcome('10', { ok: true, number: '10', items: [c('湘南', '483', 'ぬ')] }, true)).toEqual({ kind: 'ignore' });
    expect(plateCandidateOutcome('10', { ok: true, number: '1234', items: [c('湘南', '483', 'ぬ')] }, false)).toEqual({ kind: 'plate' });
  });
  it('読み: 日本語は無し・他は地名とかなの読み', () => {
    expect(plateCandidateReading('ja', { region: '品川', plateClass: '300', kana: 'あ' })).toBe('');
    expect(plateCandidateReading('en', { region: '品川', plateClass: '300', kana: 'あ' })).toBe('Shinagawa · a');
    expect(plateCandidateReading('en', { region: '', plateClass: '300', kana: '' })).toBe('');
  });
  it('聞くのは本物の車番だけ: 空（車番はあとで）・0・0000 は聞かない', () => {
    expect(['', '0', '0000', '　'].map((n) => shouldAskPlateCandidates(n, true))).toEqual([false, false, false, false]);
    expect(['1', '10', '9999', '０１２'].map((n) => shouldAskPlateCandidates(n, true))).toEqual([true, true, true, true]);
  });
  it('切れている時は本物の車番でも聞かない', () => {
    expect(['1', '10', '9999'].map((n) => shouldAskPlateCandidates(n, false))).toEqual([false, false, false]);
  });
});

describe('変異検査で見つかった抜け（11-18）', () => {
  const c = (region: string | null, cls: string | null, kana: string | null) => ({ number: '10', region, class: cls, kana });
  it('枡: 地名・かなの前後の空白も落として同じ枡にまとめる', () => {
    expect(plateCandidateTiles([c(' 湘南 ', '483', ' ぬ'), c('湘南', '483', 'ぬ')])).toEqual([{ region: '湘南', plateClass: '483', kana: 'ぬ' }]);
  });
  it('答えの車番が全角でも同じ車番なら候補を使う', () => {
    expect(plateCandidateOutcome('10', { ok: true, number: '１０', items: [c('湘南', '483', 'ぬ')] }, false))
      .toEqual({ kind: 'show', tiles: [{ region: '湘南', plateClass: '483', kana: 'ぬ' }] });
  });
});
