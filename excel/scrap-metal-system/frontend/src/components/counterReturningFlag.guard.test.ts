import { describe, expect, it } from 'vitest';
import source from './SlipForm.tsx?raw';

/**
 * 「初回のお客様か」を送る鍵が<b>送り手 2 か所の両方</b>に在ることを釘付けにする（便5・裁定 F-2）。
 *
 * <h2>なぜこの形の守衛が要るか</h2>
 *
 * <p>後端の `updateDisplay` は <b>列ごと上書き</b>する。PC は 2 か所から display を送る
 * （受付を立てるとき・明細を送るとき）ので、<b>片方に足し忘れると
 * 明細を送った瞬間にその鍵が消える</b>。画面は何も言わず、
 * 常連のお客様に毎回「登録形式」を訊くようになる —— ナンバー（71-1）と
 * 会社情報で<b>すでに 2 回起きている</b>形。</p>
 *
 * <p>⚠️ この守衛は字面しか見ない。値の意味が変わる書き換え（`true` と `false` を逆にする等）
 * には気づけないので、`counterFlow` の純関数テストと対で置いてある。</p>
 */
describe('便5: returning は送り手 2 か所の両方に在る', () => {
  it('陽性対照: 走査対象を実際に読めている', () => {
    expect(source.length).toBeGreaterThan(1000);
    expect(source).toContain('partyKind');
  });

  it('🔴 returning が 2 か所に在る（片方だけだと明細送信で消える）', () => {
    const hits = source.match(/returning:/g) ?? [];
    expect(hits.length, 'display の送り手は 2 か所（受付を立てるとき・明細を送るとき）').toBe(2);
  });

  it('両方とも顧客が決まっているかを見ている（定数を書いていない）', () => {
    const lines = source.split('\n').filter((l) => l.includes('returning:'));
    expect(lines).toHaveLength(2);
    for (const l of lines) {
      expect(l, `定数ではなく顧客の有無を見ること: ${l.trim()}`).toMatch(/customerId/);
    }
  });

  it('partyKind と同じ数だけ在る（片方の送り手ごと落とす書き換えを検知）', () => {
    const party = (source.match(/partyKind: isCorporateCounter/g) ?? []).length;
    const ret = (source.match(/returning:/g) ?? []).length;
    expect(ret).toBe(party);
  });
});
