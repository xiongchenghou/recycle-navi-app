import { describe, expect, it } from 'vitest';

/**
 * 「受付で N 項目変わった」の札の置き場（裁定 239〔仮番〕・大王 11-07 問答卡「客户卡片右上空白」）。
 * PC で顧客欄の下の浮き層（counter-pc-float-cards）に置くと、品目明細の見出しの左上を覆った（大王の実画面 1878 幅）。
 * PC は C 区（交给 OCR・更多）の上の 26px の空き行の右端。手機だけ浮き層（手機では流れ）に残す。
 */
const SRC = Object.values(import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string | undefined;

describe('受付の変化の札の置き場（裁定 239）', () => {
  it('源が読めている（母数）', () => {
    expect(SRC?.length ?? 0).toBeGreaterThan(100000);
  });

  it('浮き層の中の札は手機だけ', () => {
    const float = SRC!.indexOf('data-testid="counter-pc-float-cards"');
    expect(float).toBeGreaterThan(0);
    const card = SRC!.indexOf('<CounterChangesCard', float);
    expect(card).toBeGreaterThan(float);
    expect(SRC!.slice(card - 80, card)).toContain('{isMobile && <div className="pointer-events-auto">');
  });

  it('PC の札は C 区の上の行（entry-zone-c__kind）に入り、手機では作らない', () => {
    expect(SRC!).toMatch(/const counterChangesChip = !isMobile && visibleCounterChanges\.length > 0/);
    const hint = SRC!.indexOf('<CustomerKindSegment part="hint"');
    const close = SRC!.indexOf('</CustomerKindSegment>', hint);
    expect(hint).toBeGreaterThan(0);
    expect(SRC!.slice(hint, close)).toContain('{counterChangesChip}');
    // 区分の提示を出さない伝票でも同じ行の器に出す
    expect(SRC!.slice(close, close + 600)).toMatch(/entry-zone-c__kind[^>]*data-testid="counter-changes-row">\{counterChangesChip\}/);
  });
});
