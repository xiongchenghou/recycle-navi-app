import { describe, expect, it } from 'vitest';
import { FIELD_GLOVE, fieldGloveRows, fieldViewport, fieldViewportLabel } from './fieldViewport';

describe('fieldViewport（D 草稿 v5.1 の DT3 規則）', () => {
  it.each([
    // [幅, 高さ, compact, short, narrow, tight, 行数]
    [1569, 821, false, false, false, false, 6], // 明細の見出しの帯を車の行へ移した分 1 行増える（外場改動清单 第 2 条）
    [1333, 680, true, false, false, false, 6], // compact でも行は 66（枠 58・第 2 条）
    [1143, 566, true, true, false, true, 4],
    [1000, 480, true, true, false, true, 3],
    [999, 480, true, true, true, true, 3],
    [941, 1449, false, false, true, true, 14],
    [1180, 820, false, false, false, true, 6],
  ])('%i×%i', (w, h, compact, short, narrow, tight, rows) => {
    const v = fieldViewport(w, h);
    expect({ compact: v.compact, short: v.short, narrow: v.narrow, tight: v.tight, rows: v.rows }).toEqual({ compact, short, narrow, tight, rows });
  });

  it('境目：高さ 600 は short でない・599 は short（層の釦を見出しへ上げる段・#1017 Codex P1）', () => {
    expect(fieldViewport(1000, 600).short).toBe(false);
    expect(fieldViewport(1000, 599).short).toBe(true);
  });

  it('境目：高さ 700 は compact でない・699 は compact', () => {
    expect(fieldViewport(1400, 700).compact).toBe(false);
    expect(fieldViewport(1400, 699).compact).toBe(true);
  });

  it('行数は 2〜14 に収める', () => {
    expect(fieldViewport(1000, 300).rows).toBe(2);
    expect(fieldViewport(1000, 4000).rows).toBe(14);
  });

  it('寸法が取れないときは既定値で落ちない', () => {
    expect(fieldViewport(Number.NaN, 0).width).toBe(1280);
    // 幅 0・負（隠れた窓で測った値）も既定へ —— 0 のまま通すと narrow・tight が立つ（変異 V6）
    expect(fieldViewport(0, 800)).toMatchObject({ width: 1280, narrow: false, tight: false });
    expect(fieldViewport(-5, 800).width).toBe(1280);
  });

  it('実寸の表示', () => {
    expect(fieldViewportLabel(fieldViewport(1333, 680))).toBe('1333×680 cmp 6行');
    expect(fieldViewportLabel(fieldViewport(1569, 821))).toBe('1569×821 6行');
    expect(fieldViewportLabel(fieldViewport(1000, 480))).toBe('1000×480 cmp·sht·tight 3行');
  });
});

describe('手套版の行数（D 草稿 KhBhxsTwDTxJV5ApcJZmxm・主釦 120px の実測 2026-11-10）', () => {
  it('寸法（v2・278）: 格 116・間 10・上 216（帯 100＋車の段 104＋12）・下 125（底帯 596〜719＋2）', () => {
    expect(FIELD_GLOVE).toEqual({ row: 116, gap: 10, top: 216, bottom: 125, pad: 0 });
  });
  it('🔴 DT3（1200×719）は 3 行（明細 216〜594 に 126×3＝378 が収まる）', () => {
    expect(fieldGloveRows(719)).toBe(3);
  });
  it('境目: 4 行目が入るのは 835 から・3 行目が入るのは 709 から・低くても 2 行は出す', () => {
    expect([834, 835].map((h) => fieldGloveRows(h))).toEqual([3, 4]);
    expect([708, 709].map((h) => fieldGloveRows(h))).toEqual([2, 3]);
    expect(fieldGloveRows(400)).toBe(2);
  });
  it('行を 112 に退いても DT3 は 3 行（行が増えて ▼ の一歩とずれない）', () => {
    expect(fieldGloveRows(719, 112)).toBe(3);
  });
  it('今の画面の行数（fieldViewport）は変えない', () => {
    expect(fieldViewport(1200, 719).rows).toBe(5);
  });
});
