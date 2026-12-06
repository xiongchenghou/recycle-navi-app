/**
 * 内場の開単行の重量の見せ方（表示だけ。保存値・金額の計算は触らない）。
 * 大王 2026-10-21 問答卡「内场也显示 2 位」：ダスト引は 2 桁で丸めて持つ（56.53）のに行は toFixed(1) で 56.5 と見せ、
 * 外場（56.53）・金額（1073.97 で計算）と食い違って見えた。外場の formatKg と同じ「小数 1〜2 桁」、桁区切りは今まで通り付けない。
 */
export function formatRowKg(value: string | number): string {
  const n = typeof value === 'number' ? value : parseFloat(value);
  if (!Number.isFinite(n)) return '';
  return n.toLocaleString('en-US', { useGrouping: false, minimumFractionDigits: 1, maximumFractionDigits: 2 });
}
