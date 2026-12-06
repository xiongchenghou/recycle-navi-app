import { useLayoutStore } from '../stores/useLayoutStore';
import type { ThemeMode } from '../stores/useLayoutStore';

/**
 * 図表の色の一元台帳(配色憲法③の唯一の例外 — 図表では色そのものがデータ)。
 * Dashboard(FALLBACK_COLORS)と Reports(CHART_COLORS)が同じ8色を別々に
 * 定義していたのを 1 本に集約。増減はここだけで行う。
 */
export const CHART_COLORS = [
  '#3b82f6', '#10b981', '#f59e0b', '#ef4444',
  '#8b5cf6', '#ec4899', '#06b6d4', '#84cc16',
];

/**
 * recharts は Tailwind クラスを受けないため、グリッド/軸はテーマ別の実値を渡す。
 * 旧実装の #f0f0f0 / #9ca3af 直書きはダークで「白いグリッドが浮く」原因だった。
 * 呼び側は useLayoutStore(s => s.resolvedTheme) を購読してテーマ切替で再描画させること。
 * ⚠️ s.theme は希望（'system' を含む）なので、色として使うと端末が暗色でも明色に倒れる。
 */
export const chartAxisColors = (theme: ThemeMode) =>
  theme === 'dark'
    ? { grid: '#374151', axis: '#6b7280' }  // gray-700 / gray-500
    : { grid: '#e5e7eb', axis: '#9ca3af' }; // gray-200 / gray-400

/** テーマ切替で図表を再描画させる購読付きヘルパー */
export function useChartAxisColors() {
  // ⚠️ resolvedTheme を見る。theme は 'system' を取り得るので、色として使うと壊れる
  const resolvedTheme = useLayoutStore((s) => s.resolvedTheme);
  return chartAxisColors(resolvedTheme);
}
