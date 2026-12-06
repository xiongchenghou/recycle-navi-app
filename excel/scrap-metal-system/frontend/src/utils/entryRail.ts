import { TABLE_MIN_WIDTH_PX } from './slipItemColumns';
import { PANEL_PX, RAIL_PX, type NavMenuMode } from './navMenu';

/**
 * PC 開単頁の右栏（大王 2026-11-18 問答卡: D 稿 UxChLyCjfkcAqjBqm2xNsx A 版＋整頁稿 7iEpvuxrtmiNj5WNkxea5B）。
 *
 * 視口の横幅がこの値以上のときだけ、大秤・重量計・金額・操作の釦を右の 1 本（416px）にまとめる。
 * これより狭い画面（手機・平板・小さい筆記本）は今までどおり底部条のまま —— 1 か所だけで決める。
 * 生産の柜台は 1920×1009（27 寸 Windows）。
 */
export const ENTRY_RAIL_WIDTH_PX = 416;

/**
 * 右栏以外に横幅を食う物（左の菜单 56・頁の余白・右栏との間）。1600 幅で明細の枠が 1095px だった実測から（1600 − 416 − 1095）。
 */
export const ENTRY_RAIL_CHROME_PX = 89;

/**
 * 🔴 しきい値は「右栏を出しても明細表が 16px の列幅予算（TABLE_MIN_WIDTH_PX）を丸ごと持てる」幅＝1813。
 * D 稿の 1600 だと明細の枠が 1095px しか残らず、表が横へはみ出して<b>右に留めた金額の列が単価の列に被さった</b>
 * （2026-11-18 本地実測: 単価の見出しと値が見えない）。右栏のために明細を狭めない。
 */
export const ENTRY_RAIL_MIN_WIDTH = TABLE_MIN_WIDTH_PX + ENTRY_RAIL_WIDTH_PX + ENTRY_RAIL_CHROME_PX;

/**
 * 左の菜单が実際に食う幅（navMenu の mode）を足したしきい値。ENTRY_RAIL_CHROME_PX は畳んだ菜单 RAIL_PX（56）込み。
 * 🔴 菜单を「固定」（PANEL_PX 232）にすると 1920 でも明細の字が 14px まで下がるので、そのときは右栏を出さず
 * 今までの底部条へ戻す（大王 2026-11-18 問答卡「固定菜单时自动退回底部条（推荐）」）。auto の展開は浮き層なので幅を食わない。
 */
export function entryRailMinWidth(navMode: NavMenuMode): number {
  return ENTRY_RAIL_MIN_WIDTH + (navMode === 'pinned' ? PANEL_PX - RAIL_PX : 0);
}

/** 新しい配置の明細の行数（大王 11-18 卡答「7 行」・行高 62px は entry-compact.css）。ロック中の閲覧も同じ 7 行 */
export const ENTRY_RAIL_ITEM_ROWS = 7;

/**
 * 明細の行の高さ（大王 11-21「合计下面一大块白」→ D 稿 v2「甲」・D 代选）。
 * 行の高さは<b>画面の高さだけ</b>で決める —— 中身（行の数・ゴミの有無・買取／販売）では変えない（裁定 111）。
 * 下限 62px（11-18 卡答の値）・上限 84px。ゴミ行の席 74px は最初から取っておく（無いときは「ゴミ処分費 なし」）。
 */
export const ENTRY_RAIL_ROW_MIN_PX = 62;
export const ENTRY_RAIL_ROW_MAX_PX = 84;
export const ENTRY_RAIL_GOMI_SLOT_PX = 74;

export interface EntryRailRowFit {
  /** 明細 1 行の高さ */
  rowPx: number;
  /** 合計行の高さ（割り切れない端数 8px 未満をここで吸う＝合計の下に白を残さない） */
  totalPx: number;
  /** ゴミ行の席を取るか（画面に余裕があるときだけ。低い画面は今までどおり表の中で送る） */
  gomiSlot: boolean;
  /** 行が上限 84px に達した＝札を中身の高さで止め、下は頁の灰の地を見せる（白い空きにしない） */
  capped: boolean;
  /** capped のときの表の器の高さ（見出し＋ゴミの席＋8 段） */
  fillPx: number;
}

/** 測れないとき（初回・隠れたタブ）は今までの形: 62px・ゴミの席なし */
export const ENTRY_RAIL_ROW_FIT_DEFAULT: EntryRailRowFit = {
  rowPx: ENTRY_RAIL_ROW_MIN_PX, totalPx: ENTRY_RAIL_ROW_MIN_PX, gomiSlot: false, capped: false, fillPx: 0,
};

/**
 * 表の器（.entry-form__table-scroll）の高さと列見出しの高さから、行の高さを決める。
 * 段は 7 行＋合計＝8。rowH = clamp(62, 84, floor((器 − 見出し − ゴミの席) / 8))。
 * 🔴 capped は「生の値が上限<b>以上</b>」で立てる —— 「超え」で立てると、札を縮めた直後の測り直しで
 *    ちょうど 84 になって外れ、また伸びて立つ、の往復になる。
 */
export function entryRailRowFit(scrollPx: number, theadPx: number): EntryRailRowFit {
  if (!Number.isFinite(scrollPx) || !Number.isFinite(theadPx) || scrollPx <= 0) return ENTRY_RAIL_ROW_FIT_DEFAULT;
  const steps = ENTRY_RAIL_ITEM_ROWS + 1;
  // 見出しの高さは小数（45.6px 等）で来る。切り上げないと表が器より 1px 高くなり、表の中が 1px 巻ける（1920×1009 実測）
  const head = Math.ceil(Math.max(0, theadPx));
  const body = Math.floor(scrollPx) - head;
  const gomiSlot = body - ENTRY_RAIL_GOMI_SLOT_PX - steps * ENTRY_RAIL_ROW_MIN_PX >= 0;
  const avail = body - (gomiSlot ? ENTRY_RAIL_GOMI_SLOT_PX : 0);
  const raw = Math.floor(avail / steps);
  const rowPx = Math.max(ENTRY_RAIL_ROW_MIN_PX, Math.min(ENTRY_RAIL_ROW_MAX_PX, raw));
  const capped = raw >= ENTRY_RAIL_ROW_MAX_PX;
  const spare = avail - steps * rowPx;
  const totalPx = rowPx + (!capped && spare > 0 && spare < steps ? spare : 0);
  const fillPx = capped ? head + (gomiSlot ? ENTRY_RAIL_GOMI_SLOT_PX : 0) + steps * rowPx : 0;
  return { rowPx, totalPx, gomiSlot, capped, fillPx };
}

export function sameEntryRailRowFit(a: EntryRailRowFit, b: EntryRailRowFit): boolean {
  return a.rowPx === b.rowPx && a.totalPx === b.totalPx && a.gomiSlot === b.gomiSlot && a.capped === b.capped && a.fillPx === b.fillPx;
}

/**
 * ゴミ行の席に何を出すか（D 稿 v2「甲」）。
 * - 'none': 席を取らない（低い画面）／本物のゴミ行が席に入っている
 * - 'slot': 「ゴミ処分費 なし」だけ（印刷後・販売＝足せない伝票。販売でも席は残す＝買取と行の高さを揃える・裁定 111）
 * - 'slot-hint': 「ゴミ処分費 なし」＋足し方の一言（打てる買取伝票）
 */
export type EntryRailGomiSlotFace = 'none' | 'slot' | 'slot-hint';
export function entryRailGomiSlotFace(fit: Pick<EntryRailRowFit, 'gomiSlot'>, opts: { allowed: boolean; lineCount: number; locked: boolean }): EntryRailGomiSlotFace {
  if (!fit.gomiSlot) return 'none';
  if (opts.allowed && opts.lineCount > 0) return 'none';
  if (!opts.allowed || opts.locked) return 'slot';
  return 'slot-hint';
}

/**
 * 右栏の高さの段（大王 2026-11-25「允许上下滚动的只有明细部分啊」= 開単頁は整頁で巻けない・巻けるのは品目明細だけ）。
 *
 * 右栏（計量の格 ＋ 8 ＋ 結算区）は中身の高さを決めて置く（裁定 111）ので、器のほうが低いと頁ごと巻けてしまう。
 * 以前は「画面の高さ」（@media max-height: 999.98px）で 1 段だけ縮めていたが、菜单を上／下に置くと同じ 1009px の画面でも
 * 器が 65px 低くなり、1920×1009＋下の菜单で 29px 巻けた（大王の柜台・実測）。だから<b>器の高さそのもの</b>で段を決める。
 * 段は器の高さ（＝画面の高さと菜单の位置）だけで決まり、伝票の状態では変わらない。
 *
 * | 段 | 器の高さ | 計量の格 | 結算区 |
 * | tall | 818 以上 | 296 | 514 |
 * | mid | 772 以上 | 250 | 514 |
 * | low | 694 以上 | 250 | 436 |
 * | tiny | 644 以上 | 200 | 436 |
 * | scroll | それ未満 | 200 | 436（柱の中だけ巻く。釦に届かなくしない。頁は巻かない） |
 *
 * 高さの数字は entry-compact.css / rail-checkout.css と一致していること（entryRailTier.guard.test.ts が足し算で縛る）。
 */
export type EntryRailTier = 'tall' | 'mid' | 'low' | 'tiny' | 'scroll';
export const ENTRY_RAIL_GAP_PX = 8;
export const ENTRY_RAIL_TIERS: readonly { tier: Exclude<EntryRailTier, 'scroll'>; scalePx: number; checkoutPx: number }[] = [
  { tier: 'tall', scalePx: 296, checkoutPx: 514 },
  { tier: 'mid', scalePx: 250, checkoutPx: 514 },
  { tier: 'low', scalePx: 250, checkoutPx: 436 },
  { tier: 'tiny', scalePx: 200, checkoutPx: 436 },
];

/** 測れないとき（隠れたタブ・初回）は null＝前の段を保つ */
export function entryRailTier(railPx: number): EntryRailTier | null {
  if (!Number.isFinite(railPx) || railPx <= 0) return null;
  return ENTRY_RAIL_TIERS.find(x => railPx >= x.scalePx + ENTRY_RAIL_GAP_PX + x.checkoutPx)?.tier ?? 'scroll';
}
