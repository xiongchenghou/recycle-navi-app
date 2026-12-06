/**
 * 商品選択の「外観・模板」— 人ごとの設定（大王 2026-10-09 D 草稿 v5 承認）。
 *
 * <p>保存先は<b>既存の作法</b>に合わせる: 操作員ごとの閲覧設定は `localStorage` に人のキーで持つ
 * （手本: utils/dailyDepositListPref.ts）。新しい後端の表は作らない。同じ端末を複数人が使うので
 * キーは必ず人ごと（ログインID → 無ければ操作員 id → 最後に anon）。読めない・壊れた値は黙って既定へ倒す。</p>
 *
 * <p>模板（1/2/3）が持つもの: 見出しの色・★お気に入り列／よく使う列の表示・★列の左右。
 * 持たない物: 品目と価格・お気に入りの中身。品目の位置（`layout`）は手で並べた人だけが持つ（無ければ自動の面積平均分）。</p>
 */

/** 12 色。`def`＝分類色の淡い地（既定）。色は明色・暗色それぞれ文字との対比 4.5 以上（試験で固定） */
export const HEADER_SWATCH_IDS = [
  'def', 'gray', 'blue', 'green', 'yellow', 'orange', 'red', 'purple', 'teal', 'nblue', 'ngreen', 'graph',
] as const;
export type HeaderSwatchId = (typeof HEADER_SWATCH_IDS)[number];

interface SwatchDef { id: HeaderSwatchId; label: string; lightBg: string; lightFg: string; darkBg: string; darkFg: string }

/** `def` は分類色から計算するので色は持たない（resolveHeaderStyle 参照） */
export const HEADER_SWATCHES: readonly SwatchDef[] = [
  { id: 'def', label: '分類色', lightBg: '', lightFg: '#1d1d1f', darkBg: '', darkFg: '#f5f5f7' },
  { id: 'gray', label: '灰', lightBg: '#e5e5ea', lightFg: '#1d1d1f', darkBg: '#3a3a3c', darkFg: '#f5f5f7' },
  { id: 'blue', label: '青', lightBg: '#d6e9ff', lightFg: '#1d1d1f', darkBg: '#183b63', darkFg: '#f5f5f7' },
  { id: 'green', label: '緑', lightBg: '#d6f0dd', lightFg: '#1d1d1f', darkBg: '#17402a', darkFg: '#f5f5f7' },
  { id: 'yellow', label: '黄', lightBg: '#fff0c2', lightFg: '#1d1d1f', darkBg: '#4a3d12', darkFg: '#f5f5f7' },
  { id: 'orange', label: '橙', lightBg: '#ffe0c4', lightFg: '#1d1d1f', darkBg: '#4d3014', darkFg: '#f5f5f7' },
  { id: 'red', label: '赤', lightBg: '#ffd8d4', lightFg: '#1d1d1f', darkBg: '#531f1b', darkFg: '#f5f5f7' },
  { id: 'purple', label: '紫', lightBg: '#e8dcf7', lightFg: '#1d1d1f', darkBg: '#3b2a52', darkFg: '#f5f5f7' },
  { id: 'teal', label: '青緑', lightBg: '#c9eef0', lightFg: '#1d1d1f', darkBg: '#124347', darkFg: '#f5f5f7' },
  { id: 'nblue', label: '濃い青', lightBg: '#0058b0', lightFg: '#ffffff', darkBg: '#0a64c0', darkFg: '#ffffff' },
  { id: 'ngreen', label: '濃い緑', lightBg: '#1d7a37', lightFg: '#ffffff', darkBg: '#1d7a37', darkFg: '#ffffff' },
  { id: 'graph', label: '石墨', lightBg: '#48484a', lightFg: '#ffffff', darkBg: '#636366', darkFg: '#ffffff' },
];

/** 16 進色 `#rrggbb` を、背景 `bg`（r,g,b）へ alpha で重ねた色にする */
function mixOver(hex: string, alpha: number, bg: readonly [number, number, number]): string {
  const h = hex.replace('#', '');
  const c = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  const out = c.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha)));
  return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export interface HeaderStyle { bg: string; fg: string }

/** 見出しの地と文字の色。選ばれていない／分類色が不明なら分類色の淡い地（既定） */
export function resolveHeaderStyle(categoryColor: string, swatch: HeaderSwatchId | undefined, dark: boolean): HeaderStyle {
  const s = HEADER_SWATCHES.find((x) => x.id === swatch && x.id !== 'def');
  if (s) return dark ? { bg: s.darkBg, fg: s.darkFg } : { bg: s.lightBg, fg: s.lightFg };
  const ok = /^#[0-9a-fA-F]{6}$/.test(categoryColor) ? categoryColor : '#64748b';
  return dark
    ? { bg: mixOver(ok, 0.3, [28, 28, 30]), fg: '#f5f5f7' }
    : { bg: mixOver(ok, 0.16, [255, 255, 255]), fg: '#1d1d1f' };
}

import type { ManualLayout } from './productSelectorManualLayout';

export const TEMPLATE_COUNT = 3;
export const TEMPLATE_NAME_MAX = 12;

export interface TemplateData {
  headerColors: Record<string, HeaderSwatchId>;
  showFav: boolean;
  showFreq: boolean;
  favSide: 'L' | 'R';
  /** 品目の位置（手で並べた人だけ）。null＝自動 */
  layout: ManualLayout | null;
}
export interface PrefTemplate extends TemplateData { name: string }

export interface ProductSelectorPrefs extends TemplateData {
  /** 3 つの枠。空は null */
  templates: (PrefTemplate | null)[];
  /** いま選んでいる模板（0 始まり）。枠を触っていなければ null */
  activeTemplate: number | null;
  /**
   * いま当てているサーバーの模板の id（裁定 201 第 2 期）。開くとき枠の位置をこれで引き直す（openingPrefs）。
   * 旧い `templates` は取り込み元として残るだけで、サーバーの模板を当てても埋まらない —— 印をそちらに頼ると開き直すたびに消える
   */
  activeTemplateId: number | null;
}

export const DEFAULT_PREFS: ProductSelectorPrefs = {
  headerColors: {},
  showFav: false,
  showFreq: false,
  favSide: 'L',
  layout: null,
  templates: [null, null, null],
  activeTemplate: null,
  activeTemplateId: null,
};

const isSwatch = (v: unknown): v is HeaderSwatchId => typeof v === 'string' && (HEADER_SWATCH_IDS as readonly string[]).includes(v) && v !== 'def';

function parseColors(raw: unknown): Record<string, HeaderSwatchId> {
  const out: Record<string, HeaderSwatchId> = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) if (isSwatch(v)) out[k] = v;
  }
  return out;
}

/** 配置は「整数 id の列の列」だけ受ける。壊れていれば無かったことにする（＝自動へ） */
export function parseLayout(raw: unknown): ManualLayout | null {
  if (!raw || typeof raw !== 'object') return null;
  const cols = (raw as { cols?: unknown }).cols;
  if (!Array.isArray(cols) || cols.length === 0 || cols.length > 24) return null;
  const out: number[][] = [];
  const seen = new Set<number>();
  for (const c of cols) {
    if (!Array.isArray(c)) return null;
    const col: number[] = [];
    for (const id of c) {
      if (!Number.isInteger(id) || seen.has(id as number)) return null; // 型違い・二重登場は配置ごと捨てる
      seen.add(id as number);
      col.push(id as number);
    }
    out.push(col);
  }
  const layout: ManualLayout = { cols: out };
  const catsRaw = (raw as { cats?: unknown }).cats;
  if (catsRaw && typeof catsRaw === 'object' && !Array.isArray(catsRaw)) {
    const cats: Record<number, string> = {};
    for (const [k, v] of Object.entries(catsRaw as Record<string, unknown>)) {
      if (/^\d+$/.test(k) && typeof v === 'string' && v.length > 0 && v.length < 80) cats[Number(k)] = v;
    }
    layout.cats = cats; // 壊れた項目だけ落とす（配置そのものは捨てない）
  }
  return layout;
}

/** 模板の中身（名前を除く）。サーバーの snapshot もこれで読む（壊れた欄は既定へ） */
export function parseTemplateData(raw: unknown): TemplateData | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    headerColors: parseColors(r.headerColors),
    showFav: r.showFav === true,
    showFreq: r.showFreq === true,
    favSide: r.favSide === 'R' ? 'R' : 'L',
    layout: parseLayout(r.layout),
  };
}

function parseTemplate(raw: unknown): PrefTemplate | null {
  const data = parseTemplateData(raw);
  if (!data) return null;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, TEMPLATE_NAME_MAX) : '';
  return { name, ...data };
}

/** 壊れた値・欠けた値は黙って既定へ（このダイアログを開けなくなる設定にはしない） */
export function parseProductSelectorPrefs(raw: string | null): ProductSelectorPrefs {
  if (!raw) return structuredClone(DEFAULT_PREFS);
  try {
    const v = JSON.parse(raw) as Record<string, unknown> | null;
    if (!v || typeof v !== 'object') return structuredClone(DEFAULT_PREFS);
    const list = Array.isArray(v.templates) ? v.templates : [];
    const templates = Array.from({ length: TEMPLATE_COUNT }, (_, i) => parseTemplate(list[i]));
    const active = typeof v.activeTemplate === 'number' && Number.isInteger(v.activeTemplate)
      && v.activeTemplate >= 0 && v.activeTemplate < TEMPLATE_COUNT && templates[v.activeTemplate] ? v.activeTemplate : null;
    return {
      headerColors: parseColors(v.headerColors),
      showFav: v.showFav === true,
      showFreq: v.showFreq === true,
      favSide: v.favSide === 'R' ? 'R' : 'L',
      layout: parseLayout(v.layout),
      templates,
      activeTemplate: active,
      activeTemplateId: typeof v.activeTemplateId === 'number' && Number.isInteger(v.activeTemplateId) && v.activeTemplateId > 0 ? v.activeTemplateId : null,
    };
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}

export function serializeProductSelectorPrefs(p: ProductSelectorPrefs): string {
  return JSON.stringify(p);
}

const KEY_PREFIX = 'jinwa:product-selector:prefs:';
/** 人ごとのキー。ログインID ＞ 操作員 id ＞ anon */
export function productSelectorPrefsKey(loginCode: string | null | undefined, operatorId: number | null | undefined): string {
  const code = (loginCode ?? '').trim();
  if (code) return `${KEY_PREFIX}${code}`;
  return `${KEY_PREFIX}${operatorId != null ? `id${operatorId}` : 'anon'}`;
}

export function readProductSelectorPrefs(key: string): ProductSelectorPrefs {
  try {
    return parseProductSelectorPrefs(localStorage.getItem(key));
  } catch {
    return structuredClone(DEFAULT_PREFS);
  }
}
export function writeProductSelectorPrefs(key: string, p: ProductSelectorPrefs): void {
  try {
    localStorage.setItem(key, serializeProductSelectorPrefs(p));
  } catch {
    /* 書けない環境。憶えるのを諦めるだけ */
  }
}

// ── 模板の操作（すべて純関数。呼び出し側は結果を state と保存へ） ──

/** いまの見た目から模板の中身だけを写す（深い写し。名前・枠・active は持たない） */
export const templateDataOf = (p: TemplateData): TemplateData => ({
  headerColors: { ...p.headerColors }, showFav: p.showFav, showFreq: p.showFreq, favSide: p.favSide,
  layout: p.layout ? { cols: p.layout.cols.map((c) => c.slice()), ...(p.layout.cats ? { cats: { ...p.layout.cats } } : {}) } : null,
});

/** いまの見た目を枠 `i` へ保存する。名前は既存を引き継ぐ（空＝画面側が「テンプレート n」と出す） */
export function saveTemplate(p: ProductSelectorPrefs, i: number): ProductSelectorPrefs {
  if (i < 0 || i >= TEMPLATE_COUNT) return p;
  const templates = p.templates.slice();
  templates[i] = { name: templates[i]?.name ?? '', ...templateDataOf(p) };
  return { ...p, templates, activeTemplate: i };
}

/** 枠 `i` の見た目をいまへ適用する。空の枠は何もしない */
export function applyTemplate(p: ProductSelectorPrefs, i: number): ProductSelectorPrefs {
  const t = p.templates[i];
  if (!t) return p;
  return { ...p, ...templateDataOf(t), activeTemplate: i };
}

export function clearTemplate(p: ProductSelectorPrefs, i: number): ProductSelectorPrefs {
  if (i < 0 || i >= TEMPLATE_COUNT || !p.templates[i]) return p;
  const templates = p.templates.slice();
  templates[i] = null;
  return { ...p, templates, activeTemplate: p.activeTemplate === i ? null : p.activeTemplate };
}

/** 枠の名前を変える（空・空白だけの名前は空＝既定の呼び名へ戻す。長さは上限で切る） */
export function renameTemplate(p: ProductSelectorPrefs, i: number, name: string): ProductSelectorPrefs {
  const t = p.templates[i];
  if (!t) return p;
  const templates = p.templates.slice();
  templates[i] = { ...t, name: name.trim().slice(0, TEMPLATE_NAME_MAX) };
  return { ...p, templates };
}
