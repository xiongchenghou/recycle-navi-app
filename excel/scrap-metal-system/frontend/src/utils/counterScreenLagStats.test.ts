import { describe, expect, it } from 'vitest';
import { createLagStats } from './counterScreenLagStats';

describe('createLagStats', () => {
  it('何も無ければ null（送らない）', () => {
    expect(createLagStats(600).take()).toBeNull();
  });

  it('最小からの揺れで late300 / late600 を数え、取り出すと空になる', () => {
    const st = createLagStats(600);
    // 時計のずれ +200ms が全件に乗っている想定
    for (const v of [200, 250, 300, 420, 520, 650, 900]) st.add(v, false, false);
    st.add(1300, true, false);
    const m = st.take()!;
    expect(m).toMatchObject({ n: 8, min: 200, max: 1300, p50: 420, p90: 1300, jitter90: 1100, late300: 4, late600: 2, hidden: 1, legacy: false, bufferMs: 600 });
    expect(st.take()).toBeNull();
  });

  it('失敗・作り直し・旧い聞き方も 1 分ぶんに載る', () => {
    const st = createLagStats(600);
    st.error(); st.error(); st.reset();
    st.add(100, false, true);
    expect(st.take()).toMatchObject({ n: 1, errors: 2, resets: 1, legacy: true, late300: 0 });
  });

  it('件数が無く失敗だけでも送る（読めなかった分を隠さない）', () => {
    const st = createLagStats(600);
    st.error();
    expect(st.take()).toMatchObject({ n: 0, errors: 1, p90: 0 });
  });

  it('数でない値は捨てる', () => {
    const st = createLagStats(600);
    st.add(Number.NaN, false, false);
    expect(st.take()).toBeNull();
  });
});
