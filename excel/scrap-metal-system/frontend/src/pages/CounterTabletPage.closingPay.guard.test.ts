import { describe, expect, it } from 'vitest';

/**
 * 緑の帯 3 段目（現金／伝票だけ）は p17 のお礼の声と同じ counterDrinkPay で分ける（配音窓 11-11）。
 * 頁が DetailsFace へ渡し忘れると、帯だけ paymentMethod の素の値へ戻り、声と帯が食い違う。
 */
const src = Object.values(import.meta.glob('./CounterTabletPage.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string;

describe('DetailsFace へ closingPay を渡す', () => {
  it('🔴 頁の DetailsFace は全部 counterDrinkPay(displayJson) を渡す', () => {
    expect(src?.length ?? 0).toBeGreaterThan(50_000);
    const faces = src.split('<DetailsFace').slice(1).map((s) => s.slice(0, s.indexOf('/>\n')));
    expect(faces.length).toBeGreaterThanOrEqual(2);
    for (const f of faces) expect(f).toContain('closingPay={counterDrinkPay(session?.displayJson)}');
  });
});
