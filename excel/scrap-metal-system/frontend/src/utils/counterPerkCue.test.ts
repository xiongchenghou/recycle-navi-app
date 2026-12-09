import { describe, expect, it } from 'vitest';
import { newPerkVoiceCues, perkCueCards, perkCueKey, perkCueKind, perkCueName } from './counterPerkCue';

// 後端の実際の形（CounterPerkChoiceService.customerChoice）: 品はどれも choice＝PERK・品の id は perkId・選ぶたびに at を書き直す
const item = { sessionId: 's1', choice: 'PERK', perkId: 7, nameJa: '缶コーヒー', nameEn: 'Canned coffee', at: '2026-10-25T14:00:01' };

describe('counterPerkCue — PC 右上の特典の札', () => {
  it('品・おまかせ・結構です・時間切れの見分け（名前の無い品は時間切れ扱い）', () => {
    expect(perkCueKind(item)).toBe('item');
    expect(perkCueKind({ choice: 'OMAKASE', perkId: null, nameJa: null })).toBe('omakase');
    expect(perkCueKind({ choice: 'DECLINED', perkId: null, nameJa: null })).toBe('declined');
    expect(perkCueKind({ choice: 'NONE', perkId: null, nameJa: null })).toBe('timeout');
    // 新版（大王 2026-12-09 ⑦）: 時間切れは無く、NONE は「まだ選んでいます」・選んだ物は今まで通り
    expect(perkCueKind({ choice: 'NONE', perkId: null, nameJa: null, statusOnly: true })).toBe('choosing');
    // 2 分の無操作で閉じた（N2）は「未選択」—— 新版でも旧版でも「時間切れ」「まだ選んでいます」と言わない
    expect(perkCueKind({ choice: 'UNCHOSEN', perkId: null, nameJa: null, statusOnly: true })).toBe('unchosen');
    expect(perkCueKind({ choice: 'UNCHOSEN', perkId: null, nameJa: null, statusOnly: false })).toBe('unchosen');
    expect(perkCueKind({ choice: 'DECLINED', perkId: null, nameJa: null, statusOnly: true })).toBe('declined');
    expect(perkCueKind({ ...item, statusOnly: true })).toBe('item');
    expect(perkCueKind({ choice: 'PERK', perkId: 9, nameJa: ' ' })).toBe('timeout');
  });

  it('声は品の選びだけ・一度言ったら言わない・選び直したらもう一度', () => {
    const grey = { sessionId: 's2', choice: 'OMAKASE' };
    expect(newPerkVoiceCues([item, grey], new Set())).toEqual([item]);
    expect(newPerkVoiceCues([item], new Set([perkCueKey(item)]))).toEqual([]);
    // 「変更」で別の品へ: choice は同じ PERK のまま perkId と at だけ替わる
    const changed = { ...item, perkId: 9, nameJa: 'お茶', at: '2026-10-25T14:00:20' };
    expect(newPerkVoiceCues([changed], new Set([perkCueKey(item)]))).toEqual([changed]);
    // 同じ品を選び直した（at だけ替わる）も新しい選びとしてもう一度言う
    const again = { ...item, at: '2026-10-25T14:00:40' };
    expect(newPerkVoiceCues([again], new Set([perkCueKey(item)]))).toEqual([again]);
    expect(newPerkVoiceCues(undefined, new Set())).toEqual([]);
  });

  it('× で閉じた札（その選び）は隠す・同じ受付で選び直した札はまた出す', () => {
    const other = { sessionId: 's2', choice: 'OMAKASE', at: '2026-10-25T14:01:00' };
    expect(perkCueCards([item, other], new Set([perkCueKey(item)])).map((c) => c.sessionId)).toEqual(['s2']);
    const changed = { ...item, perkId: 9, nameJa: 'お茶', at: '2026-10-25T14:00:20' };
    expect(perkCueCards([changed], new Set([perkCueKey(item)]))).toEqual([changed]);
    expect(perkCueCards(null, new Set())).toEqual([]);
  });

  it('英語の画面は英名・声の文は日本語固定', () => {
    expect(perkCueName(item, 'en-US')).toBe('Canned coffee');
    expect(perkCueName({ nameJa: 'お茶', nameEn: null }, 'en-US')).toBe('お茶');
    expect(perkCueName(item, 'ja-JP')).toBe('缶コーヒー');
  });
});
