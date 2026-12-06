import { describe, it, expect } from 'vitest';
import { historyDateFace, historyDateOptions } from './historyDateFace';

/**
 * ⚠️ <b>時刻を `+09:00` 付きの文字列で書かないこと。</b>
 *
 * <p>`historyDateFace` は `getFullYear()/getMonth()/getDate()` で比べる ＝ <b>実行環境の
 * ゾーン</b>で「同じ日か」を決める。画面側の `toLocaleString` も同じゾーンを使うので
 * production では一致している（利用者のブラウザのゾーン＝その人の「今日」）。</p>
 *
 * <p>しかしテストで `'2026-01-01T00:00:00+09:00'` と書くと、<b>CI（UTC）では
 * 2025-12-31 15:00 になり年が変わる</b>。実際に CI だけ 3 件落ちた。
 * だからテストは<b>ローカル時刻で組み立てる</b>（`new Date(年, 月-1, 日, 時, 分)`）——
 * そうすれば走らせる機械のゾーンが何であれ、両辺が同じゾーンで揃う。</p>
 *
 * <p>同型の事故はこのリポジトリの後端でも起きている（`business-timezone-depends-on-main`）。</p>
 */
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);
const iso = (y: number, m: number, d: number, h = 0, min = 0) => at(y, m, d, h, min).toISOString();

const now = at(2026, 9, 16, 14, 0);

describe('historyDateFace — 伝票自身の日付で形を決める', () => {
  it('今日の伝票は today（絞り込みが「今週」でも変わらない）', () => {
    expect(historyDateFace(iso(2026, 9, 16, 9, 0), now)).toBe('today');
    expect(historyDateFace(iso(2026, 9, 16, 23, 59), now)).toBe('today');
    expect(historyDateFace(iso(2026, 9, 16, 0, 0), now)).toBe('today');
  });

  it('同じ年の別の日は sameYear（年は要らない）', () => {
    expect(historyDateFace(iso(2026, 9, 15, 23, 59), now)).toBe('sameYear');
    expect(historyDateFace(iso(2026, 1, 1, 0, 0), now)).toBe('sameYear');
    expect(historyDateFace(iso(2026, 12, 31, 23, 59), now)).toBe('sameYear');
  });

  it('年をまたいだら otherYear', () => {
    expect(historyDateFace(iso(2025, 12, 31, 23, 59), now)).toBe('otherYear');
    expect(historyDateFace(iso(2027, 1, 1, 0, 0), now)).toBe('otherYear');
  });

  it('日付の境目でちゃんと切り替わる', () => {
    const justAfterMidnight = at(2026, 9, 16, 0, 0);
    expect(historyDateFace(iso(2026, 9, 15, 23, 59), justAfterMidnight)).toBe('sameYear');
    expect(historyDateFace(iso(2026, 9, 16, 0, 0), justAfterMidnight)).toBe('today');
  });

  it('壊れた値は invalid（画面に Invalid Date と出させない）', () => {
    expect(historyDateFace(null, now)).toBe('invalid');
    expect(historyDateFace(undefined, now)).toBe('invalid');
    expect(historyDateFace('', now)).toBe('invalid');
    expect(historyDateFace('not a date', now)).toBe('invalid');
  });

  it('🔴 走らせる機械のゾーンに左右されない（CI は UTC、現場は JST）', () => {
    // 同じ「今日」を 3 通りの書き方で作っても答えが変わらないこと。
    // `+09:00` を直書きしていた頃は、この 3 つが CI で食い違っていた。
    const sameMoment = at(2026, 9, 16, 9, 0);
    expect(historyDateFace(sameMoment.toISOString(), now)).toBe('today');
    expect(historyDateFace(sameMoment.toString(), now)).toBe('today');
    expect(historyDateFace(String(sameMoment.getTime()), now)).toBe('invalid'); // 数値文字列は日付ではない
  });

  it('形ごとに出す項目が違う', () => {
    expect(historyDateOptions('today')).not.toHaveProperty('day');
    expect(historyDateOptions('sameYear')).not.toHaveProperty('year');
    expect(historyDateOptions('sameYear')).toHaveProperty('day');
    expect(historyDateOptions('otherYear')).toHaveProperty('year');
  });
});
