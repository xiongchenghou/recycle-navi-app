import type { Product, ProductCategory, TaxMaterialClassification } from '../types';
import type { ProductPriceRelation } from '../api/priceCenter';
import { matchProduct } from './productSearch';
import { toHalfWidthNum } from './toHalfWidth';
import { parseWeightDeduction, planRelationChange } from './productRules';
import { i18nNamesPatch } from './productI18nNames';

/**
 * 商品管理の盤面（大王 2026-10-22・草稿 v3 TQ5XCdpD7oHNbQbh9FDa8E・方案 1）の判断。
 * 画面には描画テストが薄いので、条件は全部ここへ出して vitest で釘を刺す（並行窓口の作法 ⑦）。
 */

/** 分類が無い・消えた分類を指す商品の入れ物（盤面の最後に置く） */
export const UNCATEGORIZED_KEY = '__uncategorized__';

export interface BoardGroup {
  key: string;
  /** 分類マスタの行。未分類のときは null */
  category: ProductCategory | null;
  name: string;
  products: Product[];
}

/**
 * 盤面の分類の並び＝分類マスタの displayOrder 順、分類の中は商品の sortOrder 順（同じなら名前）。
 * 使用中／停止中は呼び出し側が渡した商品で決まる（ここでは絞らない）。中身が 0 件の分類も見出しは出す
 * —— 「＋」でその分類に商品を足す入口になるので。未分類は 1 件以上あるときだけ最後に出す。
 */
export function buildBoardGroups(products: Product[], categories: ProductCategory[]): BoardGroup[] {
  const cats = [...categories].filter(c => c.isActive !== false)
    .sort((a, b) => (a.displayOrder ?? 0) - (b.displayOrder ?? 0) || a.id - b.id);
  const byName = new Map(cats.map(c => [c.name, c]));
  const buckets = new Map<string, Product[]>();
  for (const p of products) {
    const key = p.category && byName.has(p.category) ? p.category : UNCATEGORIZED_KEY;
    const list = buckets.get(key) ?? [];
    list.push(p);
    buckets.set(key, list);
  }
  const sortProducts = (list: Product[]) => [...list].sort((a, b) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name, 'ja'));
  const groups: BoardGroup[] = cats.map(c => ({
    key: c.name, category: c, name: c.name, products: sortProducts(buckets.get(c.name) ?? []),
  }));
  const orphans = buckets.get(UNCATEGORIZED_KEY);
  if (orphans?.length) {
    groups.push({ key: UNCATEGORIZED_KEY, category: null, name: '', products: sortProducts(orphans) });
  }
  return groups;
}

/** ↑↓ で辿る順＝盤面の読む順（分類の順に、上から下）。CSS の段組みは DOM の順に流れるので同じ */
export function boardOrder(groups: BoardGroup[]): number[] {
  return groups.flatMap(g => g.products.map(p => p.id));
}

/** ↑↓ の行き先。端では止まる（回り込むと、気づかずに盤面の反対側の商品を直す） */
export function stepSelection(order: number[], current: number | null, delta: 1 | -1): number | null {
  if (order.length === 0) return null;
  if (current == null) return delta > 0 ? order[0] : order[order.length - 1];
  const at = order.indexOf(current);
  if (at < 0) return order[0];
  const next = Math.min(order.length - 1, Math.max(0, at + delta));
  return order[next];
}

/** 検索に当たる商品の id。空なら null＝全部ふつうに出す（当たらない商品は消さずに薄くする） */
export function searchHits(products: Product[], query: string): Set<number> | null {
  const q = query.trim();
  if (!q) return null;
  return new Set(products.filter(p => matchProduct(p.name, q)).map(p => p.id));
}

export type PriceTypo = 'digits' | 'ratio';

/**
 * 打ち間違いの疑い（裁定③）：±30% を超える、または桁が変わる値段は保存の前に黄色で確かめる。
 * 前の値段が 0 以下なら比べようが無いので聞かない（初めて値段を入れる商品で毎回止まる）。
 */
export function priceTypo(oldPrice: number, newPrice: number): PriceTypo | null {
  if (!(oldPrice > 0) || !Number.isFinite(newPrice) || newPrice === oldPrice) return null;
  const digits = (n: number) => String(Math.trunc(Math.abs(n))).length;
  if (digits(oldPrice) !== digits(newPrice)) return 'digits';
  if (Math.abs(newPrice - oldPrice) / oldPrice > 0.3) return 'ratio';
  return null;
}

/**
 * 値段欄の入力。全角は呼び出し側で半角にしてから渡す。
 * 空・負・数字でない・小数 3 桁以上は null（後端の DECIMAL(10,2) と同じ幅）。
 */
export function parsePriceInput(input: string): number | null {
  const s = input.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const v = Number(s);
  return v <= 99_999_999.99 ? v : null;
}

export type DeleteEligibility =
  | { ok: true }
  | { ok: false; reason: 'used'; slips: number }
  | { ok: false; reason: 'admin' }
  | { ok: false; reason: 'unknown' };

/**
 * 削除できるか（裁定②）：伝票で一度も使っていない商品だけ・ADMIN だけ。押せないときは理由を言う。
 * 使用件数がまだ取れていない（取れなかった）ときは押させない —— 後端も 409 で断るが、
 * 押してから断られるより、先に「確かめられない」と言うほうが迷わない。
 */
export function deleteEligibility(
  productId: number,
  usage: Map<number, number> | null,
  isAdmin: boolean,
): DeleteEligibility {
  if (!usage) return { ok: false, reason: 'unknown' };
  const slips = usage.get(productId) ?? 0;
  if (slips > 0) return { ok: false, reason: 'used', slips };
  if (!isAdmin) return { ok: false, reason: 'admin' };
  return { ok: true };
}

export type SaleFace =
  | { kind: 'set'; price: number }
  | { kind: 'last'; price: number }
  | { kind: 'unset' };

/** カード 2 行目の売値：設定値 →（無ければ）前回の売値を灰色で →（それも無ければ）未設定 */
export function saleFace(product: Pick<Product, 'name' | 'salePrice'>, lastSale: Map<string, number> | null): SaleFace {
  if (product.salePrice != null) return { kind: 'set', price: product.salePrice };
  const last = lastSale?.get(product.name);
  if (last != null) return { kind: 'last', price: last };
  return { kind: 'unset' };
}

/**
 * まとめて変えたときの新しい値段（後端 `ProductService.batchUpdatePrices` の写し）。
 * ％は HALF_UP で小数 2 桁、円はそのまま足す。0 を下回れば 0。カードの「1,280 → 1,300」に使う。
 */
export function bulkPreviewPrice(oldPrice: number, mode: 'FIXED' | 'PERCENT', amount: number): number {
  let next: number;
  if (mode === 'PERCENT') {
    next = Math.round(oldPrice * (1 + amount / 100) * 100 + Number.EPSILON) / 100;
  } else {
    next = oldPrice + amount;
  }
  return next < 0 ? 0 : next;
}

/** 新規登録の名前の重複（前後の空白と全半角カッコを揃えて比べる。後端の照合と同じ寄せ方） */
export function isDuplicateName(name: string, products: Pick<Product, 'name'>[]): boolean {
  const norm = (s: string) => s.trim().replace(/\(/g, '（').replace(/\)/g, '）').replace(/:/g, '：');
  const n = norm(name);
  if (!n) return false;
  return products.some(p => norm(p.name) === n);
}

/** 鉄の分類（マスタの名は「鉄類」）で新しく作る商品だけ、ダスト率の初期値 5%（CLAUDE.md 業務約定「铁类 = 5%」） */
export function defaultDustRateFor(categoryName: string): number {
  const n = categoryName.trim();
  return n === '鉄類' || n === '鉄' ? 5 : 0;
}

/**
 * 分類の色（マスタの濃い色 #rrggbb）から見出しの薄い地と濃い字を作る。
 * 濃い地に白字だと 12 分類が並んだとき盤面がうるさい（草稿 v3：薄い地・濃い字）。
 * 色が読めなければ灰色で返す。
 */
export function categoryTone(hex: string | null | undefined): { bg: string; fg: string; dot: string } {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? '').trim());
  if (!m) return { bg: '#eceef1', fg: '#3a4350', dot: '#8a94a3' };
  const n = parseInt(m[1], 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  const mix = (t: number, to: number) => rgb.map(c => Math.round(c + (to - c) * t));
  const toHex = (a: number[]) => `#${a.map(c => c.toString(16).padStart(2, '0')).join('')}`;
  return { bg: toHex(mix(0.86, 255)), fg: toHex(mix(0.45, 0)), dot: toHex(rgb) };
}

/** 編集欄で打ちかけの値（保存釦 10-24 草稿 v1 XrMr5U1RTPJWKVECGmZRuo） */
export interface EditDraft {
  buy: string;
  sale: string;
  /** 売りの控除 %（V177）。空＝0 */
  saleRate: string;
  dust: string;
  kg: string;
  /** 連動の編集枠を開いているか（閉じていれば基準・差額は打ちかけとみなさない） */
  relEdit: boolean;
  relBase: string;
  relDelta: string;
  names: { en: string; vi: string; zh: string };
  tax: TaxMaterialClassification;
}

export type DirtyField = 'buy' | 'sale' | 'saleRate' | 'dust' | 'kg' | 'rel' | 'names' | 'tax';

/**
 * まだ保存していない欄（画面の並び順）。保存釦の色・「未保存 N か所」・離れるときの確認がこれだけを見る。
 * 読めない入力（「abc」など）も保存前の値と違うので未保存に数える —— 黙って捨てさせない。
 * 連動している商品の買値は打たせないので数えない。
 */
export function dirtyFields(
  product: Pick<Product, 'unitPrice' | 'salePrice' | 'saleDeductionRate' | 'dustRate' | 'defaultWeightDeduction' | 'nameEn' | 'nameVi' | 'nameZh' | 'taxMaterialClassification'>,
  relation: ProductPriceRelation | undefined,
  d: EditDraft,
): DirtyField[] {
  const out: DirtyField[] = [];
  if (!relation && parsePriceInput(toHalfWidthNum(d.buy)) !== product.unitPrice) out.push('buy');
  const sale = toHalfWidthNum(d.sale).trim();
  if ((sale === '' ? null : parsePriceInput(sale) ?? Number.NaN) !== (product.salePrice ?? null)) out.push('sale');
  const saleRate = toHalfWidthNum(d.saleRate).trim();
  if ((saleRate === '' ? 0 : Number(saleRate)) !== (product.saleDeductionRate ?? 0)) out.push('saleRate');
  const dust = toHalfWidthNum(d.dust).trim();
  if ((dust === '' ? Number.NaN : Number(dust)) !== product.dustRate) out.push('dust');
  if (parseWeightDeduction(toHalfWidthNum(d.kg)) !== (product.defaultWeightDeduction ?? 0)) out.push('kg');
  if (d.relEdit && planRelationChange(relation, d.relBase, d.relDelta).kind !== 'none') out.push('rel');
  if (Object.keys(i18nNamesPatch(product, d.names)).length > 0) out.push('names');
  if (d.tax !== (product.taxMaterialClassification ?? 'UNCLASSIFIED')) out.push('tax');
  return out;
}

/**
 * 価格表の右の編集欄の「外」を押したか（大王 2026-10-31：外を押したら ✕ と同じに閉じる）。
 * 外に数えないもの: 欄の中・品名（押せば別の商品へ移る＝今までどおり）・上に重なった窓
 * （保存の対照表・確かめ）・toast（元に戻す）・リンクと上のタブ（離れる前の確認が自分で扱う）・
 * 欄が body へ出した浮き層（基準商品の候補など。`PANE_POPUP_ATTR` か role=listbox）。
 * 欄が無ければ何も外ではない。
 */
/**
 * ブラウザの戻る／進むを取り消すのに要る歩数。`to` は popstate の行き先、`from` は今いる位置
 * （どちらも React Router の `history.state.idx`）。番号が無い・同じ位置なら取り消せないので null。
 */
export function popDelta(to: unknown, from: unknown): number | null {
  if (typeof to !== 'number' || typeof from !== 'number' || to === from) return null;
  return to - from;
}

export const GRID_PANE_ATTR = 'data-grid-overlay';
export const OPEN_PRODUCT_ATTR = 'data-open-product';
export const PANE_POPUP_ATTR = 'data-pane-popup';
export function isOutsideGridPane(target: EventTarget | null, pane: Element | null): boolean {
  if (!pane || !(target instanceof Element)) return false;
  if (pane.contains(target)) return false;
  return !target.closest(`[${OPEN_PRODUCT_ATTR}],[${PANE_POPUP_ATTR}],[data-select-float],[role="listbox"],a[href],[data-leave-guard],[role="dialog"],[role="alertdialog"],[role="presentation"],[aria-modal="true"],[data-sonner-toaster]`);
}
