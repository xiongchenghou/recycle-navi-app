/**
 * 外場の品目選び（裁定 162〔仮番〕・D 草稿 DrgZDTvwtXWauquRPVf861 案 B）の判断（純関数）。
 * 上段＝「この車のいつもの」6 釦（足りなければ全店で補う）・下段＝PC の商品管理と同じ大分類（名前・並びとも主档のまま・品の無い分類は出さない・大王 11-01）・検索欄なし。
 * 画面（FieldSheets.FieldProductSheet）は並べるだけ。
 */
import type { FieldCatalogItem, FieldPort, FieldUsualProduct, FieldUsualProductsResult } from './fieldPort';

/** PC の分類に色が無いとき順に回して使う色板（旧 12 分類の草稿の色） */
export const FIELD_CATEGORY_PALETTE: readonly string[] = [
  '#8e8e93', '#c46b2e', '#3fb8a6', '#ff9500', '#c9a227', '#a0522d',
  '#a2a2b0', '#5e5e63', '#ff3b30', '#b4a7d6', '#34c759', '#3a3a3c',
];
/** PC の分類に当たらない品目（分類なし・停止した分類）の行き先。PC の商品管理の「未分類」と同じ */
export const UNCATEGORIZED = '未分類';
export const USUAL_LIMIT = 6;

/** PC の商品管理の分類 1 つ（GET /field-agent/product-categories・並びは PC と同じ）。color は '' か #rrggbb */
export type FieldMasterCategory = { name: string; color: string };
export type FieldMajorGroup = { key: string; color: string; items: FieldCatalogItem[] };

/**
 * 外場で選べる品目: kg の品目だけ（大王 11-01「外場不出轮胎」・本／個は内場の PC で行を足す。本物の口も kg だけを渡す）、
 * ゴミ代は品目ではない（裁定 151）—— 名前にゴミを含む商品は選ばせない（後端の usual-products と同じ線引き）
 */
export function pickableCatalog(catalog: readonly FieldCatalogItem[]): FieldCatalogItem[] {
  return catalog.filter((p) => p.unit === 'kg' && !p.name.includes('ゴミ'));
}

/**
 * 大分類の枡（大王 11-01・裁定 162〔仮番〕の「12 分類を書き込み」を覆す）: 名前と並びは PC の商品管理（master）のまま。
 * PC の分類に当たらない品目は「未分類」へ（PC に「未分類」が在ればそこ・無ければ末尾に 1 枡）。品の無い分類は枡を出さない
 * （kg 以外だけの分類＝タイヤ等も消える）。分類の中は主档から来た順。
 * master が読めない（null）ときは品目の分類名を出てきた順に並べる＝営業は止めない。
 */
export function majorGroups(catalog: readonly FieldCatalogItem[], master: readonly FieldMasterCategory[] | null): FieldMajorGroup[] {
  const items = pickableCatalog(catalog);
  const order: FieldMasterCategory[] = [];
  const seen = new Set<string>();
  const add = (name: string, color: string) => { if (name && !seen.has(name)) { seen.add(name); order.push({ name, color }); } };
  if (master) for (const c of master) add(c.name.trim(), c.color);
  else for (const p of items) add(p.category?.trim() ?? '', '');
  const buckets = new Map(order.map((c) => [c.name, [] as FieldCatalogItem[]]));
  const rest: FieldCatalogItem[] = [];
  for (const p of items) {
    const b = buckets.get(p.category?.trim() ?? '');
    if (b) b.push(p); else rest.push(p);
  }
  if (rest.length > 0) {
    if (!buckets.has(UNCATEGORIZED)) { order.push({ name: UNCATEGORIZED, color: '' }); buckets.set(UNCATEGORIZED, []); }
    buckets.get(UNCATEGORIZED)!.push(...rest);
  }
  return order
    .map((c, i) => ({ key: c.name, color: /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : FIELD_CATEGORY_PALETTE[i % FIELD_CATEGORY_PALETTE.length], items: buckets.get(c.name)! }))
    .filter((g) => g.items.length > 0);
}

/** 大分類の枡の並べ方: 12 までは今の 4×3・それより多ければ 5 列（3 段まで）→ 6 列と広げて段を増やす */
export function catGrid(n: number): { cols: number; rows: number } {
  const cols = n <= 12 ? 4 : n <= 15 ? 5 : 6;
  return { cols, rows: Math.max(3, Math.ceil(n / cols)) };
}

/** 上段の 1 釦: この車の品目（5 回中 N 回）か全店の補い（全店 N 位） */
export type FieldUsualTile =
  | { item: FieldCatalogItem; source: 'vehicle'; count: number }
  | { item: FieldCatalogItem; source: 'shop'; rank: number };

/**
 * 上段の見せ方。loading＝読んでいる（枠だけ・中身は揃ってから描く）／failed＝読めない（枠と一言・下の分類は使える）。
 * vehicle＝この車の品目が 1 つでもある（青の帯）／shop＝車番なし・この車の履歴なし（灰の帯「よく出る品目」）。
 */
export type FieldUsualView =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'vehicle' | 'shop'; tiles: FieldUsualTile[] };

/**
 * 後端の答えを 6 釦へ。この車の品目を先に（後端の順）、足りなければ全店で補う（重なる物は飛ばす）。
 * catalog に無い id（停止・kg 以外・ゴミ）は出さない。全店の順位は後端の並びの何番目か。
 */
export function usualView(res: FieldUsualProductsResult | null, catalog: readonly FieldCatalogItem[]): FieldUsualView {
  return usualTiles(res, catalog, USUAL_LIMIT, USUAL_LIMIT);
}

/** 手套版の枡の数と、そのうちこの車の品目に使う上限（大王 11-10 Q1「本車優先」・D 草稿 KhBhxsTwDTxJV5ApcJZmxm） */
export const USUAL_GRID = 12;
export const USUAL_VEHICLE_MAX = 6;

/**
 * 手套版の 12 格。この車の品目を先に最大 6（「この車」の小札）、残りを全店（近 8 週の小秤・後端 v=2）で 12 まで埋める。
 * 全店が 6 しか来ない（旧い返事 /1）なら在るだけ出す。選べない品目は枡を使わない
 */
export function usualGridView(res: FieldUsualProductsResult | null, catalog: readonly FieldCatalogItem[]): FieldUsualView {
  return usualTiles(res, catalog, USUAL_GRID, USUAL_VEHICLE_MAX);
}

/**
 * 同じ車の間は枡を動かさない（Q1「車を替えた時だけ並べ直す」・裁定 111）。shown＝いま出ている枡とその車（usualKey）。
 * 同じ車で読み直した時: 出ている品目は同じ場所のまま中身（回数・順位）だけ新しくし、消えた品目の枡へ新しい品目を入れ、余りは後ろへ。
 * 初めて・車を替えた時は next をそのまま返す
 */
export function stableUsualTiles(shown: { key: string; tiles: readonly FieldUsualTile[] } | null, key: string, next: FieldUsualTile[]): FieldUsualTile[] {
  if (!shown || shown.key !== key) return next;
  const byId = new Map(next.map((t) => [t.item.id, t]));
  const kept = new Set(shown.tiles.map((t) => t.item.id).filter((id) => byId.has(id)));
  const fresh = next.filter((t) => !kept.has(t.item.id));
  const out: FieldUsualTile[] = [];
  for (const t of shown.tiles) {
    const same = byId.get(t.item.id) ?? fresh.shift();
    if (same) out.push(same);
  }
  return [...out, ...fresh];
}

function usualTiles(res: FieldUsualProductsResult | null, catalog: readonly FieldCatalogItem[], total: number, vehicleMax: number): FieldUsualView {
  if (res === null) return { kind: 'loading' };
  if (!('ok' in res) || !res.ok) return { kind: 'failed' };
  const byId = new Map(pickableCatalog(catalog).map((p) => [p.id, p]));
  const tiles: FieldUsualTile[] = [];
  const seen = new Set<string>();
  const take = (list: readonly FieldUsualProduct[], limit: number, make: (item: FieldCatalogItem, u: FieldUsualProduct, i: number) => FieldUsualTile) => {
    list.forEach((u, i) => {
      const item = byId.get(u.productId);
      if (!item || seen.has(u.productId) || tiles.length >= limit) return;
      seen.add(u.productId);
      tiles.push(make(item, u, i));
    });
  };
  take(res.vehicle, Math.min(vehicleMax, total), (item, u) => ({ item, source: 'vehicle', count: u.count }));
  const fromVehicle = tiles.length;
  take(res.shop, total, (item, _u, i) => ({ item, source: 'shop', rank: i + 1 }));
  return { kind: fromVehicle > 0 ? 'vehicle' : 'shop', tiles };
}

/** この車の品目の回数（一覧で 🚚 N回 と先頭に並べる）。全店の補いは数えない */
export function vehicleCounts(view: FieldUsualView): Map<string, number> {
  const m = new Map<string, number>();
  if (view.kind === 'vehicle' || view.kind === 'shop') for (const t of view.tiles) if (t.source === 'vehicle') m.set(t.item.id, t.count);
  return m;
}

/** 一覧の並び: この車の品目が先（回数の多い順）→ 残りは主档の順 */
export function sortForList(items: readonly FieldCatalogItem[], counts: ReadonlyMap<string, number>): FieldCatalogItem[] {
  return items
    .map((item, i) => ({ item, i, n: counts.get(item.id) ?? 0 }))
    .sort((a, b) => b.n - a.n || a.i - b.i)
    .map((x) => x.item);
}

/** 一覧の列数（草稿 B）: 4 品まで 2 列・9 品まで 3 列・12 品まで 4 列・それより多ければ 5 列 */
export function listColumns(n: number): number {
  return n <= 4 ? 2 : n <= 9 ? 3 : n <= 12 ? 4 : 5;
}

/** いまの品目が入っている大分類（大分類の枡を青枠にする）。無ければ null */
export function categoryOfItem(groups: readonly FieldMajorGroup[], productId: string | null): string | null {
  if (productId === null) return null; // その他（''）はどの大分類にも無い → 下の find で null
  return groups.find((g) => g.items.some((p) => p.id === productId))?.key ?? null;
}

/** 頭の「N 行目」: いまの行の番号（新しい行でまだ並びに無ければ末尾の次） */
export function pickerRowNo(rowKeys: readonly string[], rowKey: string | null): number {
  const i = rowKey === null ? -1 : rowKeys.indexOf(rowKey);
  return i >= 0 ? i + 1 : rowKeys.length + 1;
}

/** 上段の材料を覚えておく時間（同じ車で行を足すたびに読み直さない・新しい伝票は数分で効く） */
export const USUAL_CACHE_MS = 5 * 60_000;

/** 文言の {n} {x} を差し込む */
export function fmt(tpl: string, vars: Record<string, string | number>): string {
  return tpl.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** 後端へ聞く車番の形（1〜4 桁で全部 0 でない物だけ・「あとで」や 0 は空＝全店だけ）。覚えておく鍵にも使う */
export function usualKey(vehicleNo: string): string {
  return /^[0-9]{1,4}$/.test(vehicleNo) && !/^0+$/.test(vehicleNo) ? vehicleNo : '';
}

/** 上段の答えを待つ上限（過ぎたら「読めません」・下の 12 分類はずっと使える＝営業を止めない） */
export const USUAL_TIMEOUT_MS = 4000;

/** 上段の釦の品名の字（草稿は 30px）。長い名前・訳名は小さくして 2 行に収める（切り取らない） */
export function usualNameFontPx(label: string): number {
  const n = [...label].length;
  return n <= 4 ? 30 : n <= 6 ? 26 : n <= 9 ? 22 : 18;
}

/** 大分類の答えを待つ上限（過ぎたら品目の分類名を出てきた順に並べる＝営業を止めない） */
export const CATEGORIES_TIMEOUT_MS = 4000;

/**
 * PC の分類（名前・並び・色）を読む。口が無い・失敗・時間切れは null（majorGroups が品目の分類名で並べる）。投げない。
 * 画面は品目と一緒に揃えてから描く —— 後から並びが替わって押そうとした枡が動くのを防ぐ（裁定 111）。
 */
export async function readMasterCategories(port: Pick<FieldPort, 'productCategories'>, timeoutMs = CATEGORIES_TIMEOUT_MS): Promise<FieldMasterCategory[] | null> {
  if (!port.productCategories) return null;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await port.productCategories({ signal: ac.signal });
    return 'ok' in res && res.ok ? [...res.categories] : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
