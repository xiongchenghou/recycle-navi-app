/**
 * 商品分類の既定の色・絵（分類 API の色が取れないときの控え）。並び順は内場の主档の既定の並び。
 * 内場の商品選択（ProductSelector）と外場の品目選び（field/FieldSheets）が同じ表を読む —— 写しを作らない。
 */
export const CATEGORY_FALLBACK_STYLES: Record<string, { color: string; icon: string }> = {
  鉄類: { color: '#475569', icon: '⚙️' },
  銅類: { color: '#c2410c', icon: '🔶' },
  アルミ: { color: '#0369a1', icon: '💠' },
  線類: { color: '#a16207', icon: '🔌' },
  真鍮類: { color: '#047857', icon: '🟡' },
  砲金類: { color: '#0f766e', icon: '🏆' },
  ステンレス: { color: '#4338ca', icon: '✨' },
  モーター: { color: '#6d28d9', icon: '⚡' },
  バッテリー: { color: '#b91c1c', icon: '🔋' },
  パイプ管類: { color: '#be185d', icon: '🔧' },
  雑品類: { color: '#b45309', icon: '📦' },
};

/** 表に無い分類の色 */
export const CATEGORY_FALLBACK_COLOR = '#64748b';
