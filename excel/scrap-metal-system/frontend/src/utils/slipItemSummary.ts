import type { SlipItem } from '../types';

/**
 * 取引履歴の 1 行に出す「何を買ったか」の一行要約。
 *
 * <p>大王の要望（2026-08-09）:「取引履歴每一行数据，我需要加上商品明细，
 * 不然我都不知道这笔履历卖的是什么。excel里交易履历我都记录的很详细的」。</p>
 *
 * <p>実際 Excel 時代の `BusinessList` シートは E 列に品名を連結して持っており
 * （`excel/vba-analysis.md`）、Web の取引履歴はそのシートに相当するのに
 * <b>この列だけが落ちていた</b>。新機能ではなく<b>復旧</b>である。</p>
 *
 * <p>出納帳は同じ要求に対して既に `itemSummary`（後端で連結）で応えている
 * （`cashLedgerRow.ts` の `ledgerSummaryTail`）。あちらは摘要欄なので品名だけだが、
 * 取引履歴は一覧なので<b>重量まで出す</b> — 「アルミ缶 22.0kg」まで見えて初めて
 * 「あの日のあの取引」と結びつく。</p>
 *
 * <p>判断を JSX に置かない（CLAUDE.md「並行窓口の作法」⑦）。この画面には
 * 描画テストが 1 本も無いので、ここで vitest に守らせる。</p>
 */

/** 一覧に出す最大品目数。超えた分は「他 N 件」に畳む（`limit` を渡さないときの既定） */
export const SUMMARY_MAX_ITEMS = 3;

/**
 * 全品目を出す指定。取引履歴の一覧は<b>全部出す</b>（2026-10-10 大王「产品内容都看不到，被省略了可不行，要全显示」）。
 * 伝票は最大 7 行なので、全部並べても数行で止まる。
 */
export const SUMMARY_ALL_ITEMS = Number.POSITIVE_INFINITY;

type SnapshotQuantity = Pick<SlipItem, 'netWeight'> & { unit?: string | null; productName?: string | null };

/** SQL（UnitSql.EFFECTIVE_UNIT の BTRIM）・Java（UnitRule）と同じ trim 集合。JS の trim() は NBSP・U+2003 なども削るので使わない（A 指摘 2026-10-10） */
const UNIT_TRIM_CHARS = ' \t\n\r\f\u000b\u3000';
function trimUnit(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && UNIT_TRIM_CHARS.includes(value[start])) start++;
  while (end > start && UNIT_TRIM_CHARS.includes(value[end - 1])) end--;
  return value.slice(start, end);
}

/**
 * 明細 1 行の<b>見せる単位</b>。控えが在ればそれが正、無ければ kg。
 * **現在のマスタは引かない**（品目の単位が後から変わっても、過去の伝票は動かさない）。
 *
 * <h2>タイヤだけ例外（大王裁定 2026-09-18）</h2>
 *
 * <p>単位の控え（V40）より前の行は NULL のまま残っている。ほとんどは kg だが、
 * <b>タイヤは「本」で数える</b>（V32 の裁定）。ここで kg と言うと
 * <code>¥1,300/kg</code> と表示され、実際は<b>1 本 1,300 円</b>なので桁が違う。</p>
 *
 * <p>推測ではない。本番の退避スキーマを実測（2026-09-18）:</p>
 * <ul>
 *   <li><b>`unit='本'` で品名にタイヤを含まない行は 0</b> —— 本はタイヤ専用</li>
 *   <li>NULL のタイヤ 43 行は、<b>同じ品名</b>が本側にも居る
 *       （「タイヤ小（14-15インチ）」は 本 33 / NULL 9）＝ 付け忘れ</li>
 * </ul>
 *
 * <p>⚠️ <b>見せ方だけ</b>。DB は 1 行も書き換えない。</p>
 */
export function snapshotUnit(item: { unit?: string | null; productName?: string | null }): string {
  const recorded = trimUnit(item.unit || '');
  if (recorded !== '') return recorded;
  if ((item.productName ?? '').includes('タイヤ')) return '本';
  return 'kg';
}

export function snapshotQuantityNumber(quantity: number, unit: string): string {
  if (!Number.isFinite(quantity)) return '—';
  return unit === 'kg' ? quantity.toFixed(1) : String(quantity);
}

/** Detail presentation only: do not use or replace the slip's stored scalar totalNetWeight. */
export function snapshotQuantityTotals(items: readonly SnapshotQuantity[] | null | undefined): { unit: string; quantity: number }[] {
  const groups = new Map<string, number>();
  for (const item of items ?? []) {
    if (item.netWeight == null) continue;
    const quantity = Number(item.netWeight);
    if (!Number.isFinite(quantity)) continue;
    const unit = snapshotUnit(item);
    groups.set(unit, (groups.get(unit) ?? 0) + quantity);
  }
  return [...groups].filter(([, quantity]) => Number.isFinite(quantity)).map(([unit, quantity]) => ({ unit, quantity }));
}

/**
 * 単位付きの数量表記。
 *
 * <p><b>単位を決め打ちで kg にしない。</b> タイヤは「本」で数える（V40 で
 * `slip_items.unit` に記録時点の単位をスナップショットした）。
 * 22 本のタイヤを「22.0kg」と書くと、一覧の上で別の取引に見える。</p>
 *
 * <p>`unit` が無い行（V40 以前 / 統合前の旧表記）は kg として扱う —
 * これは推測ではなく、V40 の移行がそう決めている（NULL = 従来どおり kg 表示）。</p>
 */
function quantityLabel(item: Pick<SlipItem, 'netWeight'> & { unit?: string | null }): string {
  const unit = snapshotUnit(item);
  const n = Number(item.netWeight);
  if (!Number.isFinite(n) || n === 0) return '';
  // kg は小数第1位まで（現場の秤の精度）。本など個数系は整数で出す
  return `${snapshotQuantityNumber(n, unit)}${unit}`;
}

/**
 * 明細から一行要約を作る。
 *
 * @example
 *   [アルミ缶 22kg, 鉄くず 1.9kg] → 'アルミ缶 22.0kg、鉄くず 1.9kg'
 *   [タイヤ小 4本]                → 'タイヤ小 4本'
 *   4 品目以上                     → '最初の3件…、他 N 件'（limit = SUMMARY_ALL_ITEMS なら全件）
 *   明細ゼロ / 品名なし            → ''（呼び出し側で行ごと出さない）
 */
export function buildItemSummary(
  items: ReadonlyArray<Pick<SlipItem, 'productName' | 'netWeight'> & { unit?: string | null }> | undefined | null,
  limit: number = SUMMARY_MAX_ITEMS,
): string {
  if (!items || items.length === 0) return '';
  // 品名の無い行は「7 行の空欄」なので数に入れない（伝票は常に 7 行ぶんの器を持つ）
  const named = items.filter(it => (it.productName || '').trim() !== '');
  if (named.length === 0) return '';

  const shown = named.slice(0, limit).map(it => {
    const qty = quantityLabel(it);
    return qty ? `${it.productName} ${qty}` : it.productName;
  });

  const rest = named.length - shown.length;
  return rest > 0 ? `${shown.join('、')}、他 ${rest} 件` : shown.join('、');
}
