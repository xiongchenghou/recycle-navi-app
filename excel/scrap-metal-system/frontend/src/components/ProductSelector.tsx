// a11y: 残存する jsx-a11y 警告は意図的に許容 — 商品グリッドは独自のキーボードナビゲーション(グローバルショートカット+focusMode)を実装済のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useMemo, useEffect, useCallback, useRef, useId } from 'react';
import { DndContext, DragOverlay, MeasuringStrategy, closestCenter, defaultDropAnimationSideEffects, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  rectSortingStrategy,
  verticalListSortingStrategy,
  arrayMove,
} from '@dnd-kit/sortable';
import type { Product } from '../types';
import { recentPriceDirection } from '../utils/recentPriceDirection';
import { pickerDeductionBadge, saleReferencePrice } from '../utils/productPatch';
import { categoryApi } from '../api/categories';
import { productApi } from '../api/products';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { rankProductMatches, matchHighlightRange, matchScore, isBetterMatch } from '../utils/productSearch';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import {
  productSelectorPrefsKey, readProductSelectorPrefs, resolveHeaderStyle, templateDataOf, writeProductSelectorPrefs,
  type HeaderStyle, type ProductSelectorPrefs,
} from '../utils/productSelectorPrefs';
import { fitStateOf, movedIdSet, templateStatusOf, type DiffContext, type TemplateDiff } from '../utils/productSelectorTemplateDiff';
import { traceUsageAt, useProductSelectorTemplates } from '../hooks/useProductSelectorTemplates';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { psTemplateShortcutOf } from '../utils/productSelectorTemplateShortcuts';
import { openingPrefs, readSlotsCache, readTemplateCache } from '../utils/productSelectorTemplates';
import type { CategoryOf } from '../utils/productSelectorManualLayout';
import { appendPick, pickLogKey, readPickLog, topPicks, writePickLog } from '../utils/productPickLog';
import { appendLearn, learnKey, learnedBoost, readLearnLog, writeLearnLog } from '../utils/productQueryLearn';
import ProductSelectorAppearance, { type AppearanceControl } from './ProductSelectorAppearance';
import { useManualLayoutDrag } from '../hooks/useManualLayoutDrag';
import {
  layoutFromColumns, placeAtCategoryHead, reconcileLayout, restoreNear, runsOfColumns, withCats, type ManualLayout,
} from '../utils/productSelectorManualLayout';
import { chooseManualTile, makeFits, type FitInputs } from '../utils/productSelectorManualFit';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { useI18n } from '../i18n/useI18n';
import ProductPriceHistory from './product/ProductPriceHistory';
// 履歴の窓は長い。滚っても「✕」を上に残す（旧 ProductHistoryList が持っていた import をここへ）
import '../styles/product-history.css';
import type { ChangeLogHost } from './ProductSelectorChangeLog';
import Modal from './ui/Modal';
import { useLayer } from '../hooks/useLayer';
import { isTopLayer } from '../utils/layerStack';
import { resolveDragIntent, PRODUCT_DND_PREFIX, PINNED_DND_PREFIX } from '../utils/productSelectorDnd';
import { planLayout, nameSizeClass, namesFingerprint, type MeasuredBlock, type PlacedSegment, type BalanceMode } from '../utils/productSelectorLayout';
import { CATEGORY_FALLBACK_STYLES } from '../utils/productCategoryStyle';
import { isGomiProductName } from '../utils/offSlipCharges';
import { isBlankClick, isBlankTarget, isOnOwnScrollbar, type PressStart } from '../utils/productSelectorBlankClick';

interface Props {
  products: Product[];
  onSelect: (product: Product) => void;
  onClose: () => void;
  operatorId?: number;
  onPriceUpdate?: (productId: number, newPrice: number) => void;
  /** 品目を無効化／戻したあとに呼ぶ。親が一覧を取り直す。無ければ右クリックに「選択肢から外す」は出さない。 */
  onProductsChanged?: () => void;
  /** 販売伝票モード: 品目名→前回売値（税抜）。渡されたら買入単価を出さず、行内改価も止める
      （買価は売り場面ではミスリード — 2026-09-01 大王の裁定「卖货的价格应该分开」）。 */
  salePriceRefs?: Map<string, number> | null;
  /** ⑬ 開いた伝票の開単の軌跡の鍵（pcTraceKey）。記録は全部ここへ —— 応答までにタブを替えられても元の伝票へ。無ければ今のタブ */
  traceKey?: string;
}

// ── Category visual config (fallback + dynamic) ──
// 分類色は左の細い色標だけに使う（headerBand の注を参照）。品名・価格・既存の選択操作は変えない。
const FALLBACK_STYLES = CATEGORY_FALLBACK_STYLES;

// This will be populated dynamically from API
let dynamicStyles: Record<string, { color: string; icon: string }> = {};

function getStyle(cat: string) {
  return dynamicStyles[cat] ?? FALLBACK_STYLES[cat] ?? { color: '#64748b', icon: '📋' };
}

/**
 * 商品分類の見出しは<b>白・淡色地＋青の文字</b>、選択（フォーカス中の分類・展開中の段）だけ淡青地＋青の内枠
 * （大王 2026-10-02 問答「黒底の大分類は醜い」→ 2026-10-06 に D の対照草稿で B を選択。Codex FIXED1b3967 の方針）。
 * 左の分類色 4px は残す。区切り線は内側に描いて段の高さを変えない。
 * 灰の実心帯（2026-09-26「B」・#395 の中灰）はこの裁定で置き換わった。
 *
 * <p>⚠️ 地色・文字色は light/dark 共通の既存テーマクラス（bg-surface-card・accent-blue*・text-content-*）に任せる。
 * 白字（text-white）を載せない：淡色地では読めない。対比度は守衛テストが実際の地色で計算する。</p>
 *
 * <p>⚠️ 科目選択（小口現金）は従来のグラデのまま。この裁定は商品選択だけ。</p>
 */
function headerBand(color: string): React.CSSProperties {
  return { boxShadow: `var(--tw-ring-offset-shadow, 0 0 #0000), var(--tw-ring-shadow, 0 0 #0000), inset 4px 0 0 ${color}, inset 0 -1px 0 rgb(var(--border-color))` };
}

interface CategoryEntry {
  key: string;
  label: string;
  icon: string;
  color: string;
  items: Product[];
}

// ── ★ 付きの群（お気に入り・よく使う）は左の一本へ固定する ──
// 大王裁定 2026-09-18:「収蔵は永远に最左。多ければそこだけ上下に滑らせる。
// 右側は全部の品類が一画面に入ること」。この 2 つは**同じ品目の写し**なので、
// 右の「一画面に入るか」の計算からは外す（外さないと、星を増やすほど
// 本体の分類が小さくなるという理不尽が起きる）。
const PINNED_PREFIX = '★';
/** 「よく使う」の群（個人・直近 30 日・並べ替え不可）。お気に入りと同じ左の固定列に積む */
const FREQ_CAT_KEY = `${PINNED_PREFIX}よく使う`;
const FREQ_DND_PREFIX = 'freq-';
const PINNED_COL_W = 216; // 品名 1〜2 行 + 価格が収まる最小幅

// ── 札の大きさを「入る中でいちばん大きい」ところへ合わせる ──
// 旧実装は視口高 650–950px の線形 clamp だった（66 品目時点の手当て）。品目が増減すると
// 一画面に収まらなくなる／広い画面で下 1/3 が空く（2026-09-18 実測: 1920×1080 で高さ利用率
// 64%・1440×900 では 3 行はみ出し）。ここでは実際に描いてみて、溢れていたら 1 段小さくする。
//
// ⚠️ **列の数は数えない。** 段組みは CSS に任せる（`columns: auto <列幅>`）—— 列数を JS で
// 決めて列幅を細くすると、品名が余分に折り返して札の中身が札より高くなる（実測済み）。
// 動かすのは札の高さだけ。列は幅に応じて浏览器が増やす。
// 🔴 上の段は 27 寸（1920×1080・2560×1440）のため（大王裁定 2026-09-20 夜「按钮最大化、撑满整个屏幕」）。
//    76px 止まりだと 2560 幅では**下半分が空いたまま**だった（実測）。44px = 触目標の下限。
const TILE_STEPS = [128, 112, 96, 84, 76, 68, 60, 52, 44] as const;
// 列幅の下限。ここを切ると品名が 3 行以上に折れて、細くしたぶんより縦が伸びる。
// ⚠️ **理論値ではなく試行の余地として使う** —— 探索は描画後の実測で採否を決めるので、
// ここを厳しくしすぎると「入る組み合わせが在るのに試せない」状態になる（実測: 168 だと
// 1512×900 で 6 列止まりになり 133px 溢れたままだった）。
// 実測（1512×982・本番同型の 13 分類 64 品目）: 列幅 151px（9 列見当）だと日本語の品名が
// 余分に折り返し、塊が高くなって札が最小段から上がらない。幅を広げるほど折り返しが減り、
// 同じ面積でも札を大きくできる —— 列数を稼ぐより**1 列を広く**するほうが効く。
const COL_MIN_W = 180;
// 🔴 大きい画面では列を**広く**する（2560 幅で 180px のままだと 13 本の細い列に割れ、札は上限で止まり、
//    下半分が空いた）。目安は約 9 列: 幅 ÷ 9 を 180〜280 に収めた値を列の最小幅にする。
//    幅が広い列は品名が折り返さないので、字も大きくできる（`tileFontPx`）。
const COL_MAX_W = 280;
const TARGET_COLS = 9;
const colMinWidthFor = (boxW: number) => Math.min(COL_MAX_W, Math.max(COL_MIN_W, Math.floor(boxW / TARGET_COLS)));
// 札の基準字号（px）。列幅 165px で 14px、幅に比例して最大 1.45 倍まで。
// ⚠️ 列幅から決める（札の高さからではない）—— 高さで決めると、測ってから字が変わり見積もりが狂う。
const tileFontPx = (colW: number) => Math.round(14 * Math.min(1.45, Math.max(1, colW / 165)) * 10) / 10;

const MAX_SHRINK = TILE_STEPS.length - 1;

// ── 並べ替えの動き（2026-09-19 大王「动效也好，反应时间也好都不好…要丝滑」）──
// 🔴 **掴んでいる物は指に完全追従、周りは短く柔らかく譲る** の 2 本立て。
// 周りの譲り合いを長くすると「もたつく」、短すぎると「ぱっと消えて現れる」で場所が追えない。
// 止まり際だけ緩める曲線（減速のみ）にすると、短くても目が追いつく。
// 🔴 動効は macOS Dock の並べ替えを手本にする（大王裁定 2026-09-20「要丝滑，像 Dock 那样」）。
//   抬く: 写しが 1.05 倍に浮いて影が伸びる（`ps-drag-lift`）
//   滑る: 周りの札は速く動き出して柔らかく止まる（ease-out・240ms）
//   落ちる: 写しが**同じ大きさの**実物の場所へ滑り込む（280ms・行き過ぎない）
// ⚠️ 写しの寸法は実物と揃える —— 200px 固定の写しが 165px の札へ落ちると
//    着地の瞬間に寸法が跳ねて、それが「不専業」に見える主因だった。
const DND_SHIFT_MS = 240;
const DND_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
const DND_DROP_EASING = 'cubic-bezier(0.2, 0.8, 0.2, 1)';
// 離したときに写しが元の場所へ戻る時間。0（＝瞬間移動）だと「今どこへ入ったのか」が判らない。
const DND_DROP_MS = 280;

interface GridShape {
  /** まだ測っている途中（この間は描くが見せない —— 最低高なしの姿は詰まって見える） */
  measuring: boolean;
  /** 札の最低高。`measuring` の間は 0（内容そのままの高さを測るため） */
  tile: number;
  /** 列の幅(px) */
  colW: number;
  /** 札の基準字号(px)。列幅から決まる（`tileFontPx`） */
  fontPx: number;
  /** 各列に入る段（分類のひと続き）。長さ＝実際に使う列数 */
  columns: PlacedSegment[][];
  /** 最後の段まで来た印。分類帯を薄くして更に数十 px 稼ぐ */
  compact: boolean;
}

const GRID_GAP = 6;      // 札どうしの隙間
// 塊どうしの隙間。⚠️ 詰まった段では実際 6px になるが、計算は広いほう（10px）で置く ——
// 見積もりが実際より**大きい**ぶんには収まる側へ倒れるので安全。
const GRID_BLOCK_GAP = 10;
// 見積もりと実際の差を吸収する余白。
// ⚠️ **大きくしすぎない。** 12px にしたとき、それだけで札が 60px → 52px へ落ちた
// （容量が減って 60px の段が入らなくなる）。安全側へ倒すのは正しいが、余白 1px は
// そのまま札の大きさを削る。以前あった 10px のずれは「列の最後の塊にも下余白が付いていた」
// のが原因で、`last:mb-0` で根を断ったので、ここは丸め誤差だけを見込めばよい。
const LAYOUT_SAFETY = 4;
const GRID_COL_GAP = 12; // ⚠️ CSS の `.ps-columns { column-gap: .75rem }` と同値であること
// 一屏に収めるために許す**いちばん細い列**。これより細くすると品名の折り返しが増えて
// かえって高くなる（実測: 98px で 4 品目・74px で 17 品目が切れた）。140px は
// 大王の画面（右側 1221×677）で「7 列で収まらなければ 8 列まで」を許す値。
const COL_ABS_MIN = 140;


/**
 * 右側を **一画面へ収めつつ札をできるだけ大きく**する寸法を決める。
 *
 * 🔴 **1 回測って、あとは計算だけ。**（2026-09-19 に作り直し）
 * 以前は「描いて → 溢れを見て → 1 段小さくして描き直す」を繰り返していて、
 * 列数と札寸法が互いを動かすので **3 回とも振動した**（1 列まで潰れる／数える対象を
 * 間違える／端数が見えない）。
 *
 * いまの形:
 *   ① 列の幅は画面幅から**一意に**決まる（以降動かさない）
 *   ② その幅で札を**最低高なしで 1 回だけ描いて測る** —— 折り返し込みの実寸（natural）
 *   ③ 以降は純計算。`utils/productSelectorLayout.ts` がどの段でも
 *      `Σ max(段, natural) + 枠` で塊の高さを出し、順に詰めて必要な列数を数える
 *
 * 測り直しが要るのは**幅が変わったとき**と**品目が変わったとき**だけ。
 * 分類を並べ替えても測り直さない（高さは変わらず、詰め方だけが変わる）。
 */
// 列の高さの揃え方（大王裁定 2026-09-20「按面积平均分」）。
// `big`＝大きい分類（6 件以上）だけ割って各列を平らにする。`free` は 2 件の小分類まで 1+1 に
// 割ってしまい見苦しく（草図 C）、`blocks` は割らないぶん列の高さが 200px も揃わなかった（実測）。
const LAYOUT_BALANCE: BalanceMode = 'big';

/**
 * 🔴 **測った結果は画面をまたいで覚えておく。**（2026-09-21）
 *
 * 商品選択は<b>品目 1 つにつき 1 回</b>開く —— 1 日に何百回。毎回測り直すと、そのたびに
 * 中身が伏せられたまま待たされる（実測 1920×945: 中央値 111ms・最悪 185ms）。
 * 同じ幅・同じ品目なら測定値は同じなので、開くたびに測る理由が無い。
 *
 * 鍵は「列の幅 + 分類ごとの品目数 + 品名の指紋」。**品名が変われば鍵も変わる**ので、
 * 主档で改名しても古い値は使われない。価格は高さに効かないので鍵に入れない。
 * ⚠️ 字体が載る前の測定は入れない（`fontsReady` の後でしか書き込まない）。
 */
const MEASURE_CACHE_MAX = 24;
const measureCache = new Map<string, Record<string, MeasuredBlock>>();

/**
 * 🔴 **品目 1 つずつの高さも覚える。**（2026-09-21）
 *
 * 札の「内容だけの高さ」は<b>列の幅と品名だけ</b>で決まる —— いま何件表示しているかには依らない。
 * 上の `measureCache` は「分類ごとの品目数」も鍵に含むので、**検索で 1 文字打つたびに不命中**になり、
 * そのたび中身が伏せられて<b>ちらつく</b>（検索は絞り込むほど打鍵が続くので、毎打鍵で起きる）。
 * 品目単位で覚えておけば、絞り込んだ結果は<b>覚えている値の部分集合</b>なので測り直しが要らない。
 * 分類の枠（見出し帯 + 内側の余白）は分類名の折り返しで変わるので分類ごとに覚える。
 */
const TILE_CACHE_MAX = 2000;
const tileNaturalCache = new Map<string, number>();
const blockChromeCache = new Map<string, number>();
function trimCache<K, V>(m: Map<K, V>, max: number) {
  while (m.size > max) {
    const oldest = m.keys().next().value;
    if (oldest === undefined) break;
    m.delete(oldest);
  }
}
function rememberMeasure(key: string, blocks: Record<string, MeasuredBlock>) {
  measureCache.delete(key);
  measureCache.set(key, blocks);
  while (measureCache.size > MEASURE_CACHE_MAX) {
    const oldest = measureCache.keys().next().value;
    if (oldest === undefined) break;
    measureCache.delete(oldest);
  }
}

/** 手の配置の指紋（どの配置で溢れたかを覚える鍵） */
const manualSigOf = (l: ManualLayout): string => l.cols.map((c) => c.join(',')).join('|');

function useGridShape(
  ref: React.RefObject<HTMLDivElement | null>,
  blocks: Array<{ key: string; count: number; sig: string; items: ReadonlyArray<{ id: number; name: string }> }>,
  /** 手で並べた配置の列数。渡すと列数はこれに固定され、幅の探索はしない（読める太さが残るときだけ） */
  forcedCols?: number
): GridShape & { forcedOk: boolean; capacity: number; cols: number; width: number } {
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [measured, setMeasured] = useState<{ key: string; blocks: Record<string, MeasuredBlock> } | null>(null);
  // 🔴 **幅の候補を、広いほうから 1 つずつ実際に測って試す。**（2026-09-20、本番で溢れさせた末の形）
  //
  // 以前は「幅を先に決めて 1 回だけ測る」だった。入らないと分かったとき幅を詰めるのだが、
  // **詰めた幅で測り直さない**ので、品名が余計に折り返したぶんが見積もりから漏れる。
  // それで本番は 180px で測って 125px で描き、**縦に 32px 溢れて 4 品目の下半分が消えた**
  // （右側に捲軸は無いので、切れたら届かない）。
  //
  // かといって「詰める→測る→また詰める」を素直に回すと、細くするほど折り返しが増えて
  // また列が要る、で 14 列 × 93px まで走った（収まるが読めない）。
  //
  // 答えは**探索**。列数 n を増やしながら、その n の幅で**毎回ちゃんと測り直して**
  // 「収まるか」を見る。収まった最初の n が、収まる中でいちばん広い幅になる。
  // 探している間は `measuring` のまま伏せておくので、画面はちらつかない。
  const [triedCols, setTriedCols] = useState<number | null>(null);
  // 🔴 **字体が揃う前に測らない。**（2026-09-20 実測: 初回表示で代替字体のまま測ると
  // 品名の折り返しが実際より多く出て「収まらない」と誤判し、列を 1 本余計に細くしたまま
  // 固まった —— 右端に 1 列ぶんの空白が残る。）測るのは字体が載ってから。
  const [fontsReady, setFontsReady] = useState<boolean>(
    () => typeof document === 'undefined' || !document.fonts || document.fonts.status === 'loaded'
  );
  useEffect(() => {
    if (fontsReady || typeof document === 'undefined' || !document.fonts) return;
    let alive = true;
    document.fonts.ready.then(() => { if (alive) setFontsReady(true); });
    return () => { alive = false; };
  }, [fontsReady]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight;
      setBox((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [ref]);

  // 読みやすさを優先した既定の列数（この幅で収まるならいちばん良い）
  const baseCols = box.w ? Math.max(1, Math.floor((box.w + GRID_COL_GAP) / (colMinWidthFor(box.w) + GRID_COL_GAP))) : 1;
  const widthFor = (n: number) => Math.floor((box.w - GRID_COL_GAP * (n - 1)) / n);
  // 🔴 手で並べた配置は、この画面で**読める太さが残るときだけ**使う（別の端末で作った 9 列の配置を
  //    1300px の画面へ持ってくると 130px の列になる。そのときは配置を使わず自動へ倒す）
  const forcedOk = !!forcedCols && forcedCols > 0 && box.w > 0 && widthFor(forcedCols) >= COL_ABS_MIN;
  // いま試している列数。探索は必ず baseCols から始めて増える方向へだけ進む。
  const tryCols = forcedOk ? (forcedCols as number) : Math.max(baseCols, triedCols ?? baseCols);
  // ⚠️ 下限をそのまま使わず**幅を使い切る**ように割り直す。余りを捨てると、
  //    その分だけ品名が余計に折り返して札を大きくできなくなる。
  const colW = box.w ? Math.max(COL_ABS_MIN, widthFor(tryCols)) : COL_MIN_W;
  // もう 1 列増やしても、まだ読める太さが残っているか
  const canNarrow = forcedOk ? false : box.w ? widthFor(tryCols + 1) >= COL_ABS_MIN : false;

  // 測り直しの前提は「列の幅」と「品目の顔ぶれ」だけ。並び順は入れない。
  const measureKey = `${colW}|${blocks.map((b) => `${b.key}:${b.count}:${b.sig}`).join(',')}`;
  // 覚えている値が在ればそれを使う（測定そのものを飛ばす ＝ 伏せ時間 0）。
  // ① この画面で測った物 ② 同じ顔ぶれで測った物 ③ **品目単位の値から組み立てる**（検索中はこれ）
  const assembled = useMemo(() => {
    const out: Record<string, MeasuredBlock> = {};
    for (const b of blocks) {
      const chrome = blockChromeCache.get(`${colW}|${b.key}`);
      if (chrome === undefined) return null;
      const naturals: number[] = [];
      for (const it of b.items) {
        const h = tileNaturalCache.get(`${colW}|${it.id}|${it.name}`);
        if (h === undefined) return null; // 1 つでも欠けたら組み立てない（測り直す）
        naturals.push(h);
      }
      out[b.key] = { key: b.key, chrome, naturals };
    }
    return out;
    // ⚠️ blocks は毎描画で作り直されるので依存に入れない。measureKey が
    //    「分類ごとの品目数 + 品名と id の指紋」を畳み込んでいるので、これで一意に決まる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [measureKey, colW]);
  const fresh = measured?.key === measureKey ? measured.blocks : (measureCache.get(measureKey) ?? assembled);

  useEffect(() => {
    const el = ref.current;
    if (!el || !el.clientWidth || !box.w) return;
    if (fresh) return; // 測り済み（この画面で測ったか、覚えていた値）
    if (!fontsReady) return; // 字体が載ってから（上の説明）
    const grid = el.querySelector('.ps-columns');
    if (!grid) return;
    // 🔴 **幅がまだ反映されていないフレームで測らない。**（2026-09-19 実測）
    // 列幅を変えた直後の 1 フレームは、塊がまだ前の（狭い）幅で組まれている。
    // そこで測ると分類帯が折り返した高さ（実測 48.8px ＝ 実際 17px の約 3 倍）を
    // 「枠の高さ」として覚えてしまい、**入るはずの段が入らないと判定される**
    // （札 52px は 842px と見積もられて否決。実際は 810px で収まる）。
    // ⚠️ 比べるのは**列の器**の幅（塊は margin のぶん数 px 狭い）。
    //    塊の幅と比べると永久に一致せず、測定に入れないまま固まる（2026-09-19 に踏んだ）。
    const firstCol = grid.firstElementChild as HTMLElement | null;
    if (!firstCol) return;
    // ⚠️ 絶対値で厳しく比べない。器は margin / 捲軸ぶん数 px 狭いことがあり、
    //    2px 許容だと永久に一致せず**測定に入れないまま固まる**（2026-09-19 に踏んだ）。
    //    見たいのは「前の狭い幅のままでは無いか」なので、1 割ずれていなければ良い。
    const colNow = firstCol.getBoundingClientRect().width;
    if (colNow <= 0 || Math.abs(colNow - colW) > colW * 0.1) return; // 次の描画で測り直す
    const nameById = new Map<number, string>();
    for (const b of blocks) for (const it of b.items) nameById.set(it.id, it.name);
    const seen: Record<string, MeasuredBlock> = {};
    for (const node of Array.from(grid.querySelectorAll<HTMLElement>('[data-cat-key]'))) {
      const key = node.dataset.catKey;
      if (!key) continue;
      const tiles = Array.from(node.querySelectorAll<HTMLElement>('.ps-tile'));
      const naturals = tiles.map((t) => t.getBoundingClientRect().height);
      const tilesSum = naturals.reduce((a, b) => a + b, 0) + GRID_GAP * Math.max(0, naturals.length - 1);
      const chrome = node.getBoundingClientRect().height - tilesSum;
      // 測定は「まだ割れていない状態」（plan === null）で走るので、普通は 1 分類 1 塊。
      // だが将来その前提が崩れたとき、上書きだと**最後の段しか残らず品目を取りこぼす**ので足し合わせる。
      seen[key] = seen[key]
        ? { key, chrome: seen[key].chrome, naturals: [...seen[key].naturals, ...naturals] }
        : { key, chrome, naturals };
      blockChromeCache.set(`${colW}|${key}`, chrome);
      tiles.forEach((t, i) => {
        const id = Number(t.dataset.productId);
        const name = nameById.get(id);
        if (id && name !== undefined) tileNaturalCache.set(`${colW}|${id}|${name}`, naturals[i]);
      });
    }
    trimCache(tileNaturalCache, TILE_CACHE_MAX);
    trimCache(blockChromeCache, TILE_CACHE_MAX);
    if (Object.keys(seen).length === 0) return; // まだ描かれていない
    rememberMeasure(measureKey, seen);
    setMeasured({ key: measureKey, blocks: seen });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, measureKey, fresh, colW, box.w, box.h, fontsReady]);

  const plan = fresh && box.h
    ? planLayout(
        blocks.map((b) => fresh[b.key]).filter(Boolean),
        TILE_STEPS, tryCols, Math.max(120, box.h - LAYOUT_SAFETY), GRID_GAP, GRID_BLOCK_GAP, LAYOUT_BALANCE
      )
    : null;

  // この幅では収まらなかった —— **1 列増やして、その幅で測り直す**。
  // 収まるまで繰り返し、収まった最初の幅を採る（＝収まる中でいちばん広い）。
  // 伏せたまま探すので、途中の姿は画面に出ない。
  useEffect(() => {
    if (!plan || !plan.overflowing || !canNarrow) return;
    setTriedCols(tryCols + 1);
  }, [plan, canNarrow, tryCols]);

  // 画面の大きさや品目の顔ぶれが変われば、探索はやり直し（広いほうから始める）。
  const blocksSig = blocks.map((b) => `${b.key}:${b.count}:${b.sig}`).join(',');
  useEffect(() => {
    setTriedCols(null);
  }, [box.w, box.h, blocksSig]);

  // 🔴 **寸法が測れない環境では「測定中」にしない。**
  // jsdom には版面が無く矩形が全部 0 なので、測定条件が永久に満たされず
  // `visibility:hidden` のまま固まる ＝ 描画テストから中身が丸ごと消える
  // （2026-09-19 実測: 既存 8 例が「アクセス可能な要素が無い」で落ちた）。
  // まだ幅を探している最中も「測定中」として伏せる。
  // これが無いと、収まらない候補が一瞬そのまま画面に出て**ちらつく**。
  const searching = !!plan && plan.overflowing && canNarrow;
  const measuring = (plan === null || searching) && box.w > 0 && box.h > 0;

  return {
    measuring,
    // ⚠️ 測定中だけ 0（＝最低高なしで内容の実寸を測るため）。
    //    測れない環境まで 0 にしてはいけない —— 札は `tile >= 52` で
    //    「上下 2 段 / 1 行」を切り替えるので、0 だと単位の位置が変わる
    //    （実測: 描画テスト 1 例が「¥ の隣に /本 が無い」で落ちた）。
    tile: plan ? plan.tile : measuring ? 0 : TILE_STEPS[0],
    colW,
    fontPx: tileFontPx(colW),
    // 測る間・測れない環境では 1 列に全部（割らない）
    columns: plan
      ? plan.columns
      : [blocks.map((b) => ({ key: b.key, from: 0, to: b.count, part: 0, parts: 1 }))],
    compact: plan ? plan.tile <= TILE_STEPS[MAX_SHRINK] : false,
    forcedOk,
    capacity: Math.max(120, box.h - LAYOUT_SAFETY),
    cols: tryCols,
    // 格子の幅（0＝測れていない・jsdom）。⑨ 「入らない」を測る前に言わないために外へ出す
    width: box.w,
  };
}

// ── LocalStorage key for custom category order ──
const ORDER_STORAGE_KEY = 'ps-category-order';

function loadCategoryOrder(): string[] {
  try {
    const raw = localStorage.getItem(ORDER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

// ── LocalStorage for per-category product order ──
const PRODUCT_ORDER_KEY = 'ps-product-order';

/**
 * ★列（お気に入り）の並び。
 * 🔴 **既定は後端が返す「使用頻度順」で、本人の好みが一切入らなかった**
 * （大王 2026-09-20「收藏里的商品…我可以按我最喜欢的排序任意排序才对」）。
 * ★列は毎日いちばん最初に目が行く列なので、ここの順序こそ本人が決められるべき。
 */
const FAVORITE_ORDER_KEY = 'ps-favorite-order';

function loadFavoriteOrder(): number[] {
  try {
    const raw = localStorage.getItem(FAVORITE_ORDER_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is number => typeof x === 'number') : [];
  } catch {
    return [];
  }
}

function loadProductOrders(): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(PRODUCT_ORDER_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveProductOrders(orders: Record<string, number[]>) {
  localStorage.setItem(PRODUCT_ORDER_KEY, JSON.stringify(orders));
}

interface TileCommon {
  product: Product;
  itemIdx: number;
  catIdx: number;
  focused: boolean;
  editMode: boolean;
  tileHeight: number;
  /** 札の基準字号(px)。中の字は em で追従する */
  fontPx: number;
  handleSelect: (p: Product) => void;
  /** 検索中の入力。品名のうち当たった所に印を付ける */
  searchQuery?: string;
  dirBadge: (product: Product) => React.ReactNode;
  setFocusCatIdx: (v: number) => void;
  setFocusItemIdx: (v: number) => void;
  setFocusMode: (v: 'search' | 'grid') => void;
  favoritedIds: Set<number>;
  onToggleFavorite: (productId: number) => void;
  operatorId?: number;
  draftPrices: Record<number, string>;
  onDraftPriceChange: (productId: number, v: string) => void;
  onCommitPrice: (productId: number) => void;
  onShowHistory: (productId: number, e: React.MouseEvent) => void;
  onContextMenu: (product: Product, x: number, y: number) => void;
  salePriceRefs: Map<string, number> | null;
  /** ⑤ 当てた模板から動かした札（琥珀の枠）。枠の色だけ変える＝札の大きさは変わらない（裁定 111） */
  movedIds?: ReadonlySet<number>;
}

/** 価格の見せ方は 3 通り: 販売＝前回売値 / 編集＝入力欄 / 通常＝ただの文字（押せない） */
function PriceFace({
  product,
  editMode,
  draftPrice,
  onDraftPriceChange,
  onCommitPrice,
  salePriceRefs,
  compact,
}: {
  product: Product;
  editMode: boolean;
  draftPrice: string | undefined;
  onDraftPriceChange: (productId: number, v: string) => void;
  onCommitPrice: (productId: number) => void;
  salePriceRefs: Map<string, number> | null;
  compact: boolean;
}) {
  const { t, locale } = useI18n();
  const unit = product.unit || 'kg';

  if (salePriceRefs) {
    const ref = saleReferencePrice(product, salePriceRefs);
    return (
      <span className="shrink-0 tabular-nums whitespace-nowrap text-content-secondary">
        {ref != null ? (
          <>
            {t(ref.source === 'MASTER' ? 'slip.sale.masterPrice' : 'slip.sale.previousPrice', { amount: ref.price.toLocaleString(locale) })}
            <span className="text-[0.72em] font-normal">/{unit}</span>
          </>
        ) : (
          <span className="text-[0.79em] font-normal text-content-tertiary">{t('slip.sale.priceMissing')}</span>
        )}
      </span>
    );
  }

  if (editMode) {
    return (
      <span className="flex shrink-0 items-center gap-1 text-[0.86em] text-content-secondary">
        ¥
        <input
          type="text"
          inputMode="numeric"
          data-price-input={product.id}
          aria-label={`${product.name} ${t('ui.productHistory.price')}`}
          value={draftPrice ?? String(product.unitPrice)}
          onChange={(e) => onDraftPriceChange(product.id, e.target.value.replace(/[^\d.-]/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onCommitPrice(product.id);
              (e.target as HTMLInputElement).blur();
            }
            e.stopPropagation();
          }}
          onBlur={() => onCommitPrice(product.id)}
          className="w-[4.6em] rounded border border-blue-400 bg-surface-alt px-1.5 py-0.5 text-right text-[1em]
           font-semibold tabular-nums text-content focus:outline-none focus:ring-2 focus:ring-blue-200"
        />
        {!compact && <span className="text-[0.72em]">/{unit}</span>}
      </span>
    );
  }

  // 通常時。ここが <button> だったころ、行幅の 34% を占める「一番押せそうな部品」が
  // 改価入口になっていた（大王「明明我不是想改价格，然后就改价格了」2026-09-18）。
  return (
    <span className="shrink-0 tabular-nums whitespace-nowrap text-content-secondary">
      ¥{product.unitPrice.toLocaleString()}
      <span className="text-[0.85em] font-normal text-content-tertiary">/{unit}</span>
    </span>
  );
}

/** 商品の札。選ぶモードでは丸ごと 1 個のボタン、編集モードでは道具の並んだ行。 */
/** 入力がそのまま当たった範囲に印を付ける（かな・ローマ字経由の一致は印なし＝札の枠だけで示す） */
function highlightName(name: string, query?: string): React.ReactNode {
  const range = query ? matchHighlightRange(name, query) : null;
  if (!range) return name;
  return (
    <>
      {name.slice(0, range[0])}
      <mark data-testid="ps-hit" className="rounded-sm bg-amber-300/60 px-0 text-inherit">{name.slice(range[0], range[1])}</mark>
      {name.slice(range[1])}
    </>
  );
}

function ProductTile(props: TileCommon & { isDragDisabled: boolean; layout: 'desktop' | 'mobile'; dndIdPrefix?: string }) {
  const {
    product, itemIdx, catIdx, focused, editMode, tileHeight, fontPx, handleSelect, searchQuery, dirBadge,
    setFocusCatIdx, setFocusItemIdx, setFocusMode, favoritedIds, onToggleFavorite, operatorId,
    draftPrices, onDraftPriceChange, onCommitPrice, onShowHistory, onContextMenu,
    salePriceRefs, isDragDisabled, layout, dndIdPrefix = PRODUCT_DND_PREFIX, movedIds,
  } = props;
  // ★列・よく使うの列は同じ品目の写しなので印を付けない（動かしたのは右側の札）
  const moved = layout === 'desktop' && dndIdPrefix === PRODUCT_DND_PREFIX && !!movedIds?.has(product.id);
  const { t } = useI18n();
  // ⚠️ **★列と右側の分類には同じ品目が並ぶ**（お気に入りは実体のコピーではなく同じ品目）。
  // 入れ子の DndContext を解いて 1 つにまとめた以上、id が衝突すると掴む対象が定まらない。
  // ★列だけ前置詞を変えて別の id 空間にする（あちらは並べ替え自体を無効にしている）。
  const { setNodeRef, isDragging, attributes, listeners, transform, transition } = useSortable({
    id: `${dndIdPrefix}${product.id}`,
    disabled: isDragDisabled,
    // 周りの札が「場所を空ける」動き。既定（200ms ease）より少し速く、止まり際を柔らかく。
    // ⚠️ 掴んでいる札自身には効かない（dnd-kit が dragging 中は transition を外す）ので、
    //    指の追従が鈍ることはない。
    transition: { duration: DND_SHIFT_MS, easing: DND_EASING },
  });

  // 🔴 掴んでいる札**そのもの**は動かさない。指に付いて動くのは `DragOverlay` の写し。
  // ここは「空いた場所」を見せる側なので、薄くして枠を点線にする ——
  // 実物が飛び回ると、周りの札が場所を空ける動きと二重に見えて目が滑る。
  const dragStyle: React.CSSProperties | undefined = isDragging
    ? { opacity: 0.25, transition }
    : transform
      ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, transition }
      : undefined;

  const isFav = favoritedIds.has(product.id);
  const stacked = layout === 'mobile' || tileHeight >= 52; // 低い札は 1 行（品名 + 価格）
  // ⚠️ 品名に truncate を付けないこと（2026-08-14 復旧）。品名の区別は<b>末尾の括弧</b>に
  // 入っている（「ブレーカー（付物あり）」¥250 と「（付物なし）」¥350 は単価が違う）。
  // 切り落とすと表示が完全に同一で単価だけ違う札が並び、選び間違いが客に払う金の間違いになる。
  const name = (
    <span className={`min-w-0 font-bold leading-tight text-content [overflow-wrap:anywhere] ${nameSizeClass(product.name)}`}>
      {highlightName(product.name, searchQuery)}
    </span>
  );
  // 販売（salePriceRefs あり）は売りの控除 %、買取はダスト率
  const dustBadge = pickerDeductionBadge(product, !!salePriceRefs);
  const dust = dustBadge && (
    <span className="shrink-0 rounded border border-line-strong px-1 text-[0.72em] leading-normal text-content-tertiary">
      {dustBadge}
    </span>
  );
  const price = (
    <PriceFace
      product={product}
      editMode={editMode}
      draftPrice={draftPrices[product.id]}
      onDraftPriceChange={onDraftPriceChange}
      onCommitPrice={onCommitPrice}
      salePriceRefs={salePriceRefs}
      compact={!stacked}
    />
  );

  if (editMode) {
    // ⚠️ 1 行に ★・品名・価格欄・履歴・つまみを並べると、列幅 208px では品名が
    // <b>1 文字ずつの縦書き</b>に潰れる（2026-09-18 実測: 「タイヤ小（12-13インチ）」）。
    // 縮んでよい子を作らず、上下 2 段に分ける —— 上段は品名だけ、下段が道具。
    return (
      <div
        ref={setNodeRef}
        style={dragStyle}
        data-product-id={product.id}
        className={`flex flex-col gap-1 rounded-lg border border-dashed border-amber-500/70
         bg-surface-card px-2 py-1.5 text-[14px] ${isDragging ? 'opacity-50 shadow-lg' : ''}`}
      >
        <div className="flex items-start gap-1.5">
          {operatorId && (
            <button
              type="button"
              aria-pressed={isFav}
              onClick={() => onToggleFavorite(product.id)}
              title={isFav ? t('ui.productSelector.favoriteRemove') : t('ui.productSelector.favoriteAdd')}
              className={`-my-0.5 shrink-0 rounded px-1 text-[18px] leading-tight transition-colors ${
                isFav ? 'text-amber-400' : 'text-content-tertiary hover:text-amber-400'
              }`}
            >
              {isFav ? '★' : '☆'}
            </button>
          )}
          {name}
        </div>
        <div className="flex items-center gap-1.5">
          {price}
          <button
            type="button"
            aria-label={`${product.name} · ${t('ui.productHistory.title')}`}
            title={t('ui.productSelector.priceHistory')}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => onShowHistory(product.id, e)}
            className="shrink-0 rounded border border-line px-2 py-1 text-[11px] text-content-secondary
             transition-colors hover:bg-surface-hover"
          >
            {t('ui.productHistory.shortTitle')}
          </button>
          {!isDragDisabled && (
            <span
              className="ml-auto shrink-0 cursor-grab px-1 text-content-tertiary active:cursor-grabbing"
              {...attributes}
              {...listeners}
            >
              <svg className="h-3 w-2.5" viewBox="0 0 10 16" fill="currentColor">
                <circle cx="3" cy="3" r="1.2" /><circle cx="7" cy="3" r="1.2" />
                <circle cx="3" cy="8" r="1.2" /><circle cx="7" cy="8" r="1.2" />
                <circle cx="3" cy="13" r="1.2" /><circle cx="7" cy="13" r="1.2" />
              </svg>
            </span>
          )}
        </div>
      </div>
    );
  }

  return (
    <button
      ref={setNodeRef}
      type="button"
      data-fid={`${catIdx}-${itemIdx}`}
      data-product-id={product.id}
      style={{ ...dragStyle, minHeight: layout === 'desktop' ? tileHeight : undefined, fontSize: layout === 'desktop' ? fontPx : undefined }}
      // 🔴 **つまみ（六点）は選ぶモードでは出さない。** 札そのものを掴んで動かす。
      // つまみを出すと札の中に固定の占有域ができ、「一画面に収める」ために
      // 札を 1 段小さくする羽目になる —— 見える手掛かりは cursor と、動かしたときの反応に任せる。
      // ⚠️ attributes は**繋がない**（キーボード用の role/tabIndex/space 起動が入り、
      //    この画面が既に持っている方向キー選択・Enter 確定と噛み合わなくなる）。
      {...listeners}
      onClick={() => handleSelect(product)}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(product, e.clientX, e.clientY);
      }}
      onPointerEnter={() => {
        setFocusCatIdx(catIdx);
        setFocusItemIdx(itemIdx);
        setFocusMode('grid');
      }}
      data-moved={moved ? '1' : undefined}
      className={`ps-tile flex w-full flex-col justify-center gap-0.5 rounded-lg border px-3 text-left
       transition-colors ${stacked ? '' : 'flex-row items-center justify-between gap-2'}
       ${layout === 'mobile' ? 'min-h-[64px] py-2' : ''}
       ${isDragging ? 'border-dashed border-blue-300 bg-blue-500/5' : ''}
       ${
         focused && !isDragging
           ? 'border-blue-400 bg-blue-500/10 ring-2 ring-blue-300'
           : isDragging
             ? ''
             : moved
               ? 'border-amber-500 bg-surface-alt ring-1 ring-inset ring-amber-500 hover:bg-surface-hover active:bg-blue-500/15'
               : 'border-line bg-surface-alt hover:border-blue-300 hover:bg-surface-hover active:bg-blue-500/15'
       }`}
    >
      <span className={`flex min-w-0 items-center gap-1 ${stacked ? 'w-full' : 'flex-1'}`}>
        {operatorId && isFav && <span className="shrink-0 text-[0.86em] text-amber-400">★</span>}
        {name}
        {dirBadge(product)}
      </span>
      <span
        className={`flex items-center gap-1.5 text-[0.8em] font-semibold ${stacked ? 'w-full' : 'shrink-0'}`}
      >
        {dust}
        {price}
      </span>
    </button>
  );
}

// ── Sortable category block (desktop) with nested product sorting ──
function SortableCategoryBlock({
  cat,
  catIdx,
  isDragDisabled,
  tile,
  compact = false,
  dndIdPrefix = PRODUCT_DND_PREFIX,
  segment,
  skin,
  continued = false,
  manualDrag = false,
  dimmedIds,
  itemIndexOf,
  headerHover,
  runKey,
  pendingId,
  ...tileProps
}: {
  /** 品目を掴んでこの見出しの上に居る（0.3 秒で armed＝離すと分類変更） */
  headerHover?: { cat: string; runKey: string | null; armed: boolean } | null;
  /** この塊（分類のひと続き）の識別子。同じ分類が複数の列に割れているとき、見出しの上に居るのがどれかを区別する */
  runKey?: string;
  /** 分類変更の確認中の品目（「未確定」として新しい分類の先頭に置く。主档はまだ変わっていない） */
  pendingId?: number | null;
  /** 手で並べた配置のとき、品目が分類の中で何番目か（鍵盤の移動と data-fid が分類の並びで効き続けるように） */
  itemIndexOf?: (productId: number) => number;
  /** 手で並べた配置で、同じ分類の 2 つめ以降のひと続き（見出しに「（続き）」） */
  continued?: boolean;
  /** 手で並べた配置の見出し（掴むと大分類ごと動かす）。dnd-kit ではなく自前の拖拽が受ける */
  manualDrag?: boolean;
  /** 掴んでいる品目（空いた場所として薄く点線で見せる） */
  dimmedIds?: ReadonlySet<number>;
  cat: CategoryEntry;
  /** 見出しの地と文字の色（外観・模板で人ごとに選べる）。省略＝分類色の淡い地 */
  skin?: HeaderStyle;
  catIdx: number;
  isDragDisabled: boolean;
  compact?: boolean;
  /** ★列は右側と同じ品目を並べるので、別の id 空間にするための前置詞 */
  dndIdPrefix?: string;
  /**
   * この塊が描く範囲。大きい分類は複数の段に割れる（2026-09-20）。
   * 省略＝丸ごと（★列と手機はいつも丸ごと）。
   */
  segment?: PlacedSegment;
  tile: Omit<TileCommon, 'product' | 'itemIdx' | 'catIdx' | 'focused'>;
  focusMode: 'search' | 'grid';
  focusCatIdx: number;
  focusItemIdx: number;
}) {
  const { focusMode, focusCatIdx, focusItemIdx } = tileProps;
  const { t } = useI18n();
  const from = segment ? segment.from : 0;
  const items = segment ? cat.items.slice(segment.from, segment.to) : cat.items;
  const categoryFocused = focusMode === 'grid' && catIdx === focusCatIdx
    && focusItemIdx >= from && focusItemIdx < from + items.length;
  const isHover = !!headerHover && headerHover.cat === cat.key && (headerHover.runKey == null || runKey == null || headerHover.runKey === runKey);
  const isTail = !!segment && segment.part > 0;
  // 🔴 **分類の並べ替えは塊ごと。** 割れた続きの段は掴めない ——
  // 半分だけ動かせると「分類を動かした」の意味が壊れる（大王裁定の前提）。
  const blockDragDisabled = isDragDisabled || isTail;
  const { setNodeRef, isDragging, attributes, listeners, transform, transition } = useSortable({
    id: cat.key,
    disabled: blockDragDisabled,
    transition: { duration: DND_SHIFT_MS, easing: DND_EASING },
  });

  return (
    <div
      ref={setNodeRef}
      data-cat-key={cat.key}
      style={
        isDragging
          ? { opacity: 0.25, transition }
          : transform
            ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)`, transition }
            : undefined
      }
      // ⚠️ `last:mb-0` —— 列の**最後の塊にも下余白が付いていた**ぶん、列が 10px 高くなり、
      //    見積もりとずれて最後の列だけはみ出していた（2026-09-20 実測: ちょうど 10px）。
      //    列の一番下に余白が要る理由も無い。
      className={`break-inside-avoid last:mb-0 ${compact ? 'mb-[6px]' : 'mb-[10px]'}`}
    >
      <div className="overflow-hidden rounded-xl border border-line bg-surface-card shadow-sm">
        {/* 分類見出しは淡色地＋細い区切り。フォーカス中の分類だけ青で示す（headerBand の注を参照） */}
        <div
          className={`flex select-none items-center gap-1.5 px-3 ${compact ? 'py-1' : 'py-2'}
 ${categoryFocused ? 'accent-blue-bg ring-1 ring-inset ring-blue-400' : 'bg-surface-card'}
 ${isHover ? (headerHover?.armed ? 'ps-hd-armed' : 'ps-hd-hv') : ''}
 ${!blockDragDisabled || manualDrag ? 'cursor-grab active:cursor-grabbing' : ''}`}
          style={{
            ...headerBand(cat.color),
            // フォーカス中の分類は従来どおり淡青の地（上の className）。それ以外は選んだ色
            ...(skin && !categoryFocused ? { backgroundColor: skin.bg, color: skin.fg } : {}),
          }}
          data-ps-cat-header=""
          {...(!blockDragDisabled ? { ...attributes, ...listeners } : {})}
          {...(manualDrag ? { 'data-run-header': cat.key, ...(runKey ? { 'data-run-key': runKey } : {}) } : {})}
        >
          {(!blockDragDisabled || manualDrag) && (
            <svg className="mr-0.5 h-3 w-3 shrink-0 text-content-tertiary" viewBox="0 0 16 16" fill="currentColor">
              <circle cx="4" cy="3" r="1.5" /><circle cx="4" cy="8" r="1.5" /><circle cx="4" cy="13" r="1.5" />
              <circle cx="10" cy="3" r="1.5" /><circle cx="10" cy="8" r="1.5" /><circle cx="10" cy="13" r="1.5" />
            </svg>
          )}
          <span className={`text-[15px] font-bold tracking-wide ${skin && !categoryFocused ? '' : 'accent-blue'}`}>{cat.label}</span>
          {/* ⚠️ 割れた続きの段は**ひと目で判るようにする** —— 同じ見出しが 2 つ並ぶと
              「同じ分類が二重に出ている」と読まれる。掴めないのもここで示す（手柄が無い）。 */}
          {continued && (
            <span className="rounded bg-surface-alt px-1 text-[10px] font-bold leading-normal text-content tabular-nums">
              {t('ui.productSelector.continued')}
            </span>
          )}
          {segment && segment.parts > 1 && (
            <span className="rounded bg-surface-alt px-1 text-[10px] font-bold leading-normal text-content tabular-nums">
              {segment.part + 1}/{segment.parts}
            </span>
          )}
          {isHover && headerHover?.armed && (
            <span data-testid="ps-armed-label" className="ml-auto shrink-0 rounded-md bg-blue-600 px-1.5 text-[11px] font-bold leading-[18px] text-white">
              {t('ui.productSelector.recat.armed')}
            </span>
          )}
          <span className={`${isHover && headerHover?.armed ? 'hidden' : 'ml-auto'} text-[11px] font-medium tabular-nums ${skin && !categoryFocused ? '' : 'text-content'}`}>
            {segment && segment.parts > 1 ? items.length : cat.items.length}
          </span>
        </div>

        {/* 🔴 **入れ子の DndContext を置かない**（2026-09-18・大王「可以跨类型拖拽商品」）。
            分類ごとに DndContext を持つと、その中でしか掴めない＝**分類をまたげない**。
            外側の 1 つに束ねると、落とし先が別の分類の品目でも拾える。 */}
          <SortableContext
            items={items.map((p) => `${dndIdPrefix}${p.id}`)}
            strategy={verticalListSortingStrategy}
          >
            <div className={`flex flex-col ${compact ? 'gap-1 p-1' : 'gap-1.5 p-1.5'}`}>
              {items.map((product, i) => {
                const itemIdx = itemIndexOf ? itemIndexOf(product.id) : from + i;
                // 掴んでいる品目は「空いた場所」を点線で見せる（実物はゴースト側が持つ）
                if (pendingId === product.id) {
                  return (
                    <div
                      key={product.id}
                      data-product-id={product.id}
                      data-ps-pending="1"
                      className="flex items-center justify-between gap-2 rounded-lg border-2 border-dashed border-amber-500 bg-amber-500/10 px-2.5 text-sm font-bold text-content"
                      style={{ minHeight: tile.tileHeight }}
                    >
                      <span className="min-w-0 [overflow-wrap:anywhere]">{product.name}</span>
                      <span className="shrink-0 rounded border border-amber-600 px-1 text-[11px] font-bold leading-4 text-amber-700 dark:text-amber-400">
                        {t('ui.productSelector.recat.unconfirmed')}
                      </span>
                    </div>
                  );
                }
                if (dimmedIds?.has(product.id)) {
                  return (
                    <div
                      key={product.id}
                      data-product-id={product.id}
                      data-ps-placeholder="1"
                      className="rounded-lg border-2 border-dashed accent-blue-border accent-blue-bg"
                      style={{ minHeight: tile.tileHeight }}
                    />
                  );
                }
                return (
                <ProductTile
                  key={product.id}
                  {...tile}
                  product={product}
                  itemIdx={itemIdx}
                  catIdx={catIdx}
                  focused={focusMode === 'grid' && catIdx === focusCatIdx && itemIdx === focusItemIdx}
                  isDragDisabled={isDragDisabled}
                  layout="desktop"
                  dndIdPrefix={dndIdPrefix}
                />
                );
              })}
            </div>
          </SortableContext>
      </div>
    </div>
  );
}

// ── Main component ──
export default function ProductSelector({ products, onSelect, onClose, operatorId, onPriceUpdate, onProductsChanged, salePriceRefs = null, traceKey }: Props) {
  const traceKeyRef = useRef(traceKey);
  traceKeyRef.current = traceKey;
  const { t } = useI18n();
  // ⑬ 使い方の記録（選ばずに閉じた・掴んだ回数）。値は載せない
  const openedAtRef = useRef(performance.now());
  const dragsRef = useRef(0);
  const closeBy = useCallback((by: 'esc' | 'blank' | 'button' | 'backdrop') => {
    traceUsageAt(traceKeyRef.current, 'PS_CLOSE', { by, openMs: Math.round(performance.now() - openedAtRef.current), drags: dragsRef.current });
    onClose();
  }, [onClose]);
  const [searchQuery, setSearchQuery] = useState('');
  const [focusCatIdx, setFocusCatIdx] = useState(0);
  const [focusItemIdx, setFocusItemIdx] = useState(0);
  const [focusMode, setFocusMode] = useState<'search' | 'grid'>('search');
  const [categoryOrder, setCategoryOrder] = useState<string[]>(loadCategoryOrder);
  const [activeDragId, setActiveDragId] = useState<string | null>(null);
  const [dragOverCatKey, setDragOverCatKey] = useState<string | null>(null);
  const [productOrders, setProductOrders] = useState<Record<string, number[]>>(loadProductOrders);
  const [favoriteOrder, setFavoriteOrder] = useState<number[]>(loadFavoriteOrder);

  // ── 「選ぶ」と「直す」を分ける（2026-09-18 大王裁定） ──
  // 選ぶモードでは価格は押せる部品ではない。直すときだけ編集モードへ入る。
  const [editMode, setEditMode] = useState(false);
  const [pendingFocusPriceId, setPendingFocusPriceId] = useState<number | null>(null);
  const [contextTarget, setContextTarget] = useState<{ product: Product; x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  // Mobile accordion
  const [expandedMobile, setExpandedMobile] = useState<string | null>(null);

  // ── Inline price editing ──
  const [draftPrices, setDraftPrices] = useState<Record<number, string>>({});
  const [historyPopup, setHistoryPopup] = useState<{ productId: number } | null>(null);
  const historyOpenRef = useRef(false);
  const historyLayerToken = useId();
  const historyDialogRef = useRef<HTMLDivElement>(null);
  useLayer(historyLayerToken, historyPopup !== null);
  // 右クリック「選択肢から外す…」の確認。物理削除ではなく無効化（過去の伝票・価格履歴は残る）。
  const [removeTarget, setRemoveTarget] = useState<Product | null>(null);
  const [removing, setRemoving] = useState(false);
  const removingRef = useRef(false);
  const removeLayerToken = useId();
  useLayer(removeLayerToken, removeTarget !== null);
  const savingPriceRef = useRef<Set<number>>(new Set());
  const authOperatorName = useAuthStore((s) => s.operatorName);

  // Local product prices (optimistic updates within this session)
  const [localPriceOverrides, setLocalPriceOverrides] = useState<Record<number, number>>({});

  const handleDraftPriceChange = useCallback((productId: number, v: string) => {
    setDraftPrices((prev) => ({ ...prev, [productId]: v }));
  }, []);

  const handleCommitPrice = useCallback(
    async (productId: number) => {
      // 読み取り専用の履歴を開くだけで blur 保存が走ってはいけない
      if (historyOpenRef.current || savingPriceRef.current.has(productId)) return;
      const draft = draftPrices[productId];
      if (draft === undefined) return;
      const source = products.find((p) => p.id === productId);
      const original = localPriceOverrides[productId] ?? source?.unitPrice ?? 0;
      const newPrice = parseFloat(draft);
      if (isNaN(newPrice) || newPrice < 0 || newPrice === original) {
        setDraftPrices((prev) => {
          const next = { ...prev };
          delete next[productId];
          return next;
        });
        return;
      }

      savingPriceRef.current.add(productId);
      setLocalPriceOverrides((prev) => ({ ...prev, [productId]: newPrice }));
      setDraftPrices((prev) => {
        const next = { ...prev };
        delete next[productId];
        return next;
      });

      try {
        await productApi.update(productId, { unitPrice: newPrice, changeSource: 'SELECTOR' }, authOperatorName || undefined);
        toast.success(
          t('ui.productSelector.priceChanged', {
            oldPrice: original.toLocaleString(),
            newPrice: newPrice.toLocaleString(),
          })
        );
        onPriceUpdate?.(productId, newPrice);
      } catch (err) {
        setLocalPriceOverrides((prev) => {
          const next = { ...prev };
          delete next[productId];
          return next;
        });
        toast.error(getApiErrorMessage(err, t('ui.productSelector.priceUpdateFailed')));
      } finally {
        savingPriceRef.current.delete(productId);
      }
    },
    [authOperatorName, draftPrices, localPriceOverrides, onPriceUpdate, products, t]
  );

  const handleShowHistory = useCallback((productId: number, e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    historyOpenRef.current = true;
    setHistoryPopup({ productId });
  }, []);

  const closeHistory = useCallback(() => {
    historyOpenRef.current = false;
    setHistoryPopup(null);
  }, []);

  useEffect(() => {
    if (!historyPopup) return;
    const escapeHistory = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || event.keyCode === 229 || !isTopLayer(historyLayerToken)) return;
      const focusedDialog = document.activeElement?.closest('[role="dialog"]');
      if (focusedDialog && !historyDialogRef.current?.contains(focusedDialog)) return;
      // Capture even if a removed retry button left focus on BODY. Prevent the
      // same key from reaching the re-enabled picker after this dialog closes.
      event.preventDefault();
      event.stopPropagation();
      closeHistory();
    };
    document.addEventListener('keydown', escapeHistory, true);
    return () => document.removeEventListener('keydown', escapeHistory, true);
  }, [historyPopup, historyLayerToken, closeHistory]);

  // Load dynamic category styles from API
  // ⚠️ 色と絵柄だけでなく「正規の分類はどれか」もここで決まる（下の過濾）。
  // 取れるまで・取れなかったとき・**空だったとき**は null のまま＝過濾しない。
  // 分類が引けないだけで品目が 1 つも出ない画面になるほうが、遥かに悪い。
  const [knownCategories, setKnownCategories] = useState<Set<string> | null>(null);
  const [categoryIds, setCategoryIds] = useState<Record<string, number>>({});
  // 分類をまたいで動かしたときの楽観更新（API が失敗したら元へ戻す）
  const [localCategoryOverrides, setLocalCategoryOverrides] = useState<Record<number, string>>({});
  useEffect(() => {
    categoryApi
      .getAll()
      .then((res) => {
        const styles: Record<string, { color: string; icon: string }> = {};
        const names = new Set<string>();
        const ids: Record<string, number> = {};
        for (const cat of res.data) {
          styles[cat.name] = { color: cat.color, icon: cat.icon };
          names.add(cat.name);
          if (typeof cat.id === 'number') ids[cat.name] = cat.id;
        }
        dynamicStyles = styles;
        setCategoryIds(ids);
        // 🔴 **空は「分類が 1 つも無い」であって「全部が主档外」ではない。**
        // 空をそのまま渡すと全品目が消えた画面になる（分類を 1 つも登録していない
        // 環境・API が 200 で空を返した場合）。過濾しない側へ倒す。
        setKnownCategories(names.size > 0 ? names : null);
      })
      .catch(() => {
        /* fallback to hardcoded */
      });
  }, []);

  const searchRef = useRef<HTMLInputElement>(null);
  /** 空いている所を押したか（押し始めの位置と、そこが空きだったか） */
  const blankPressRef = useRef<PressStart | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // DnD sensors — 5px 動かして初めて掴む。**押しただけなら click が出る**ので
  // 「押す＝選ぶ / 押して動かす＝並べ替え」が同じ札の上で両立する。
  // 分類と品目を 1 つの DndContext で扱うようになったので閾値も 1 つ（品目側の 5px に合わせる）。
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // ── Favorites from shared store ──
  const favoritedIds = useFavoriteStore((s) => s.favoriteIds);
  const favoriteUseCount = useFavoriteStore((s) => s.useCount);
  const storeFavToggle = useFavoriteStore((s) => s.toggle);
  const storeRecordUse = useFavoriteStore((s) => s.recordUse);
  const storeLoad = useFavoriteStore((s) => s.load);
  const storeLoaded = useFavoriteStore((s) => s.loaded);

  // ── 外観・模板（人ごと・本機）と「よく使う」の記録 ──
  const loginCode = useAuthStore((s) => s.loginCode);
  const prefsKey = useMemo(() => productSelectorPrefsKey(loginCode, operatorId), [loginCode, operatorId]);
  // 開くときは本機の写しで模板の印を付け直し、錠の模板なら並びを元へ戻す（裁定 201「錠の上で動かしても閉じたら元どおり」・判断は openingPrefs）
  const [prefs, setPrefsState] = useState<ProductSelectorPrefs>(
    () => openingPrefs(readProductSelectorPrefs(prefsKey), readSlotsCache(prefsKey), readTemplateCache()),
  );
  const setPrefs = useCallback(
    (update: (p: ProductSelectorPrefs) => ProductSelectorPrefs) =>
      setPrefsState((cur) => {
        const next = update(cur);
        writeProductSelectorPrefs(prefsKey, next);
        return next;
      }),
    [prefsKey]
  );
  const dark = useLayoutStore((s) => s.resolvedTheme) === 'dark';
  const [pickLog, setPickLog] = useState(() => readPickLog(pickLogKey(prefsKey), Date.now()));
  // 「この人はこの入力でこれを選ぶ」学習（開単の品名欄と同じ記録を共用する）
  const [learnLog, setLearnLog] = useState(() => readLearnLog(learnKey(prefsKey), Date.now()));

  // Ensure store is loaded when ProductSelector opens
  useEffect(() => {
    if (operatorId && !storeLoaded) storeLoad(operatorId);
  }, [operatorId, storeLoaded, storeLoad]);

  const handleToggleFavorite = useCallback(
    (productId: number) => {
      if (!operatorId) return;
      storeFavToggle(operatorId, productId);
    },
    [operatorId, storeFavToggle]
  );

  // ── Lock body scroll ──
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  // ── Products with local price overrides ──
  // 🔴 **主档に無い分類の品目はこの画面へ出さない**（大王裁定 2026-09-18）。
  // 伝票にマスタ外の品名を書いて印刷すると、後端が `auto_created` で品目を作り
  // 「未分類」へ置く。放っておくと何百件にもなり、**一画面に収まらなくなる**
  // ——「一画面に収める」はこの画面の硬い要件なので、増え続ける側を入口で止める。
  // 検索にも出さない（過濾はここ＝一番上流。下流の分類分けも検索も同じ配列を見る）。
  // 後台で正規の分類へ移せば、次に開いたときから自動で出る。
  const productsWithPrices = useMemo(() => {
    const noOverrides =
      Object.keys(localPriceOverrides).length === 0 && Object.keys(localCategoryOverrides).length === 0;
    // 「ゴミ」の品目は出さない（裁定 151〔仮番〕・D 草稿 v3 ③: ゴミは「＋ ゴミ」の行だけ・主档は消さない）
    const goods = products.some((p) => isGomiProductName(p.name)) ? products.filter((p) => !isGomiProductName(p.name)) : products;
    const priced = noOverrides
      ? goods
      : goods.map((p) => {
          const price = localPriceOverrides[p.id];
          const cat = localCategoryOverrides[p.id];
          if (price === undefined && cat === undefined) return p;
          return {
            ...p,
            ...(price !== undefined ? { unitPrice: price } : {}),
            ...(cat !== undefined ? { category: cat } : {}),
          };
        });
    if (!knownCategories) return priced; // 主档が引けていない間は隠さない
    return priced.filter((p) => knownCategories.has(p.category));
  }, [products, localPriceOverrides, localCategoryOverrides, knownCategories]);

  // ── Build category order ──
  const rawCategories = useMemo(() => {
    const seen: string[] = [];
    for (const p of productsWithPrices) {
      if (!seen.includes(p.category)) seen.push(p.category);
    }
    return seen;
  }, [productsWithPrices]);

  const starredProducts = useMemo(() => {
    if (!favoritedIds.size) return [];
    const all = Array.from(favoritedIds)
      .map((id) => productsWithPrices.find((p) => p.id === id))
      .filter((p): p is Product => !!p);
    if (favoriteOrder.length === 0) return all;
    const rank = new Map(favoriteOrder.map((id, i) => [id, i] as const));
    // ⚠️ 並びに載っていない物（新しく星を付けた物）は**末尾**へ。
    //    先頭へ挿すと、せっかく並べた順が星を付けるたびにずれる。
    return [...all].sort(
      (a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    );
  }, [productsWithPrices, favoritedIds, favoriteOrder]);

  // 「よく使う」＝この人が直近 30 日に弾窓で選んだ回数の上位 12（主档に無い・停止した品目は出さない）
  const freqProducts = useMemo(
    () => topPicks(pickLog, Date.now())
      .map((x) => productsWithPrices.find((p) => p.id === x.productId))
      .filter((p): p is Product => !!p),
    [pickLog, productsWithPrices]
  );

  // ── Category list with filtered items + custom order ──
  const categoryList = useMemo<CategoryEntry[]>(() => {
    const q = searchQuery.trim();
    // 検索は入力欄の品名検索と同じ関数・同じ順位（かな・ローマ字・略称・★優先）。
    // ⚠️ `.includes` に戻さない —— 入力欄では当たる「どうるい」「doru」が弾窓だけ 0 件になる。
    const fav = { ids: favoritedIds, useCount: favoriteUseCount };
    const learned = q ? learnedBoost(learnLog, q, Date.now()) : undefined;
    const narrow = (all: Product[]) => (q ? rankProductMatches(all, q, fav, { learned }) : all);
    const list: CategoryEntry[] = [];

    // お気に入り (user-starred) — always first
    if (prefs.showFav && operatorId && starredProducts.length > 0) {
      const items = narrow(starredProducts);
      if (items.length) {
        // ★ と同族の琥珀 — お気に入りの意味色（旧ピンク #e11d48 は 2026-08-08 裁定で廃止）。
        // 白字帯に乗せるため amber-600 まで沈める（amber-500 は白字コントラスト不足）
        list.push({
          key: '★お気に入り',
          label: t('ui.productSelector.group.favorites'),
          icon: '⭐',
          color: '#d97706',
          items,
        });
      }
    }

    // よく使う（個人・直近 30 日）— 既定は出さない（外観・模板で開く）。お気に入りの次、並べ替え不可
    if (prefs.showFreq && freqProducts.length > 0) {
      const items = narrow(freqProducts);
      if (items.length) {
        list.push({ key: FREQ_CAT_KEY, label: t('ui.productSelector.group.frequentPicks'), icon: '🕘', color: '#0071e3', items });
      }
    }

    // ★常用（頻度で自動）は**出さない** —— 大王裁定 2026-09-20「热门产品那个去掉，挺腻死了」。
    // ★列はお気に入りだけ。会社設定 showFrequentCategory は他画面が使うので型は残す。

    // Regular categories
    for (const cat of rawCategories) {
      const s = getStyle(cat);
      const all = productsWithPrices.filter((p) => p.category === cat);
      const items = narrow(all);
      if (items.length) {
        list.push({ key: cat, label: cat, icon: s.icon, color: s.color, items });
      }
    }

    // Apply saved custom category order
    if (categoryOrder.length > 0) {
      list.sort((a, b) => {
        const aIdx = categoryOrder.indexOf(a.key);
        const bIdx = categoryOrder.indexOf(b.key);
        if (aIdx === -1 && bIdx === -1) return 0;
        if (aIdx === -1) return 1;
        if (bIdx === -1) return -1;
        return aIdx - bIdx;
      });
    }

    // Apply per-category product order
    for (const entry of list) {
      const order = productOrders[entry.key];
      if (order && order.length > 0) {
        entry.items.sort((a, b) => {
          const aIdx = order.indexOf(a.id);
          const bIdx = order.indexOf(b.id);
          if (aIdx === -1 && bIdx === -1) return 0;
          if (aIdx === -1) return 1;
          if (bIdx === -1) return -1;
          return aIdx - bIdx;
        });
      }
    }

    return list;
  }, [
    productsWithPrices,
    rawCategories,
    starredProducts,
    freqProducts,
    prefs.showFav,
    prefs.showFreq,
    operatorId,
    searchQuery,
    learnLog,
    favoritedIds,
    favoriteUseCount,
    categoryOrder,
    productOrders,
    t,
  ]);

  // 検索中の「Enter で選ばれる 1 件」。表示順ではなく**得点が一番高い物**（同点は上にある方）。
  // ★お気に入りは categoryList の先頭に載るので、同点なら★が勝つ（入力欄の候補と同じ並び）。
  const searchBest = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return null;
    // 学習込みの順位で選ぶ（行内の候補と同じ: 档 → 本人の選択 → 得点）
    const learned = learnedBoost(learnLog, q, Date.now());
    let best: { ci: number; ii: number; score: number; learn: number } | null = null;
    categoryList.forEach((cat, ci) => {
      cat.items.forEach((p, ii) => {
        const cand = { ci, ii, score: matchScore(p.name, q), learn: learned.get(p.id) ?? 0 };
        if (!best || isBetterMatch(cand, best)) best = cand;
      });
    });
    return best as { ci: number; ii: number; score: number; learn: number } | null;
  }, [categoryList, searchQuery, learnLog]);
  // 検索欄にいる間も「Enter の的」が見えるよう、描画だけ格子側の焦点に見立てる（キー処理は実際の状態を使う）
  const viewFocus = searchBest && focusMode === 'search'
    ? { mode: 'grid' as const, cat: searchBest.ci, item: searchBest.ii }
    : { mode: focusMode, cat: focusCatIdx, item: focusItemIdx };

  /** 見出しの色。選んだ色（人ごと）＞分類色の淡い地 */
  const skinOf = useCallback(
    (cat: CategoryEntry) => resolveHeaderStyle(cat.color, prefs.headerColors[cat.key], dark),
    [prefs.headerColors, dark]
  );

  // ★ の群（お気に入り・よく使う）は左の一本へ。右は本体の分類だけ。
  // 一画面に入るかの計算は**右側だけ**で行う（★ は同じ品目の写しなので、
  // 星を増やすほど本体が小さくなるのは理不尽）。catIdx は categoryList 上の
  // 通し番号を使い続ける — 鍵盤の移動と data-fid がそのまま効く。
  const pinnedEntries = useMemo(
    () => categoryList.map((cat, catIdx) => ({ cat, catIdx })).filter(({ cat }) => cat.key.startsWith(PINNED_PREFIX)),
    [categoryList]
  );
  const gridEntries = useMemo(
    () => categoryList.map((cat, catIdx) => ({ cat, catIdx })).filter(({ cat }) => !cat.key.startsWith(PINNED_PREFIX)),
    [categoryList]
  );
  // 測り直しの前提は「列幅」と「品目の顔ぶれ」だけ（並び順は入れない —— 高さは変わらないので）
  const gridBlocksForLayout = useMemo(
    () =>
      gridEntries.map(({ cat }) => ({
        key: cat.key,
        count: cat.items.length,
        // id も混ぜる: 同名の別品目が入れ替わっても鍵が変わるようにする（組み立ての前提）
        sig: namesFingerprint(cat.items.map((p) => `${p.id}:${p.name}`)),
        items: cat.items.map((p) => ({ id: p.id, name: p.name })),
      })),
    [gridEntries]
  );
  // ── 手で並べた配置（人ごと・大王 2026-10-09 D 草稿 v5）──
  // 検索中は自動（絞り込んだ結果を配置に載せない）。配置が無い／この画面で使えない／入らないときも自動。
  const searching = searchQuery.trim() !== '';
  const productById = useMemo(() => {
    const m = new Map<number, Product>();
    gridEntries.forEach(({ cat }) => cat.items.forEach((p) => m.set(p.id, p)));
    return m;
  }, [gridEntries]);
  const catKeyById = useMemo(() => {
    const m = new Map<number, string>();
    gridEntries.forEach(({ cat }) => cat.items.forEach((p) => m.set(p.id, cat.key)));
    return m;
  }, [gridEntries]);
  const catOf = useCallback((id: number) => catKeyById.get(id), [catKeyById]);
  const gridIds = useMemo(() => Array.from(productById.keys()), [productById]);
  const manualLayout = useMemo(
    () => (prefs.layout && !searching && gridIds.length > 0 ? reconcileLayout(prefs.layout, gridIds, catOf) : null),
    [prefs.layout, searching, gridIds, catOf]
  );
  // ⑨ 🔴 手の配置が最小の段でも溢れたら、自動配置は**手の配置の列数を強いない**（強いたままだと自動も溢れて
  //    一画面が崩れ、底の帯の「今回だけ自動で並べています」が嘘になる）。どの配置・幅・高さで溢れたかを覚え、
  //    どれかが変われば手の配置をもう一度試す。
  const [overflowAt, setOverflowAt] = useState<{ sig: string; w: number; cap: number } | null>(null);
  const {
    tile: autoTile,
    fontPx: tileFontSize,
    colW: gridColW,
    compact: autoCompact,
    columns: gridColumns,
    measuring: gridMeasuring,
    forcedOk: manualForcedOk,
    capacity: gridCapacity,
    cols: gridTryCols,
    width: gridWidth,
  } = useGridShape(contentRef, gridBlocksForLayout, manualLayout && overflowAt?.sig !== manualSigOf(manualLayout) ? manualLayout.cols.length : undefined);
  const fitInputs = useMemo<FitInputs>(
    () => ({
      catOf,
      naturalOf: (id) => {
        const pr = productById.get(id);
        return pr ? tileNaturalCache.get(`${gridColW}|${id}|${pr.name}`) : undefined;
      },
      chromeOf: (c) => blockChromeCache.get(`${gridColW}|${c}`),
      tileGap: GRID_GAP,
      blockGap: GRID_BLOCK_GAP,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [catOf, productById, gridColW, gridMeasuring]
  );
  const manualPlan = useMemo(
    () => (manualLayout && manualForcedOk && !gridMeasuring ? chooseManualTile(manualLayout, TILE_STEPS, gridCapacity, fitInputs) : null),
    [manualLayout, manualForcedOk, gridMeasuring, gridCapacity, fitInputs]
  );
  // 入らない（最小の段でも溢れる）配置は使わない＝一画面が硬い要件。測れていないときも自動のまま
  const manualActive = !!manualPlan && !manualPlan.unmeasured && !manualPlan.overflowing;
  const manualSig = manualLayout ? manualSigOf(manualLayout) : '';
  useEffect(() => {
    if (overflowAt && (overflowAt.sig !== manualSig || overflowAt.w !== gridWidth || overflowAt.cap !== gridCapacity)) setOverflowAt(null);
    else if (!overflowAt && manualSig && manualPlan && !manualPlan.unmeasured && manualPlan.overflowing) setOverflowAt({ sig: manualSig, w: gridWidth, cap: gridCapacity });
  }, [overflowAt, manualSig, manualPlan, gridWidth, gridCapacity]);

  // ── 模板（裁定 201 第 2 期 第 2 便）: ⑤ 未保存の変更・⑨ 入らない・② 版・⑪ 庫。判断は utils/productSelectorTemplateDiff ──
  const tpl = useProductSelectorTemplates({ prefsKey, legacy: prefs.templates, traceKey });
  const appearanceRef = useRef<AppearanceControl | null>(null);
  const fit = fitStateOf({
    hasLayout: !!manualLayout, searching, measuring: gridMeasuring, width: gridWidth,
    forcedOk: manualForcedOk, plan: manualPlan,
  });
  const autoForDiff = useMemo<ManualLayout | null>(() => {
    // 自動の並びは測れたときだけ比べ相手にする（測る前の「1 列に全部」と比べると嘘の差になる）
    if (gridMeasuring || gridWidth <= 0) return null;
    const itemsOf = (key: string) => gridEntries.find((e) => e.cat.key === key)?.cat.items ?? [];
    return layoutFromColumns(gridColumns, itemsOf);
  }, [gridMeasuring, gridWidth, gridColumns, gridEntries]);
  const colorById = useMemo(() => {
    const m = new Map<number, string>();
    gridEntries.forEach(({ cat }) => cat.items.forEach((p) => m.set(p.id, cat.color)));
    return m;
  }, [gridEntries]);
  const tileColorOf = useCallback((id: number) => colorById.get(id), [colorById]);
  const diffCtx = useMemo<DiffContext>(() => ({ ids: gridIds, catOf, auto: autoForDiff }), [gridIds, catOf, autoForDiff]);
  const tplStatus = useMemo(() => templateStatusOf(prefs, tpl.views, fit, diffCtx), [prefs, tpl.views, fit, diffCtx]);
  const movedTiles = useMemo(() => (tplStatus.kind === 'dirty' ? movedIdSet(tplStatus.diffs) : null), [tplStatus]);
  const [diffOpen, setDiffOpen] = useState(false);
  useEffect(() => { if (tplStatus.kind !== 'dirty') setDiffOpen(false); }, [tplStatus.kind]);
  /** ⑤ 元に戻す＝当てた模板の中身へ（模板は変わらない・印はそのまま） */
  const revertToTemplate = useCallback(() => {
    if (tplStatus.kind !== 'dirty' || !tplStatus.t.data) return;
    const data = tplStatus.t.data;
    traceUsageAt(traceKeyRef.current, 'PS_TPL_REVERT', { diffs: tplStatus.diffs.length });
    setPrefs((p) => ({ ...p, ...templateDataOf(data) }));
  }, [tplStatus, setPrefs]);
  const tplName = (st: { slot: number; t: { name: string } }) =>
    st.t.name.trim() || t('ui.productSelector.appearance.templateDefault', { n: st.slot + 1 });
  const catLabelOf = (key: string) => gridEntries.find((e) => e.cat.key === key)?.cat.label ?? key;
  const diffText = (d: TemplateDiff): string => {
    switch (d.kind) {
      case 'move': {
        const item = productById.get(d.id)?.name ?? `#${d.id}`;
        return d.from
          ? t('ui.productSelector.tpl.diff.move', { item, fc: d.from[0], fi: d.from[1], tc: d.to[0], ti: d.to[1] })
          : t('ui.productSelector.tpl.diff.moveNew', { item, tc: d.to[0], ti: d.to[1] });
      }
      case 'cols': return t('ui.productSelector.tpl.diff.cols');
      case 'layout': return t('ui.productSelector.tpl.diff.layout');
      case 'color': return t('ui.productSelector.tpl.diff.color', {
        cat: catLabelOf(d.cat),
        from: t(`ui.productSelector.appearance.swatch.${d.from}`),
        to: t(`ui.productSelector.appearance.swatch.${d.to}`),
      });
      case 'fav': return t(d.to ? 'ui.productSelector.tpl.diff.favOn' : 'ui.productSelector.tpl.diff.favOff');
      case 'freq': return t(d.to ? 'ui.productSelector.tpl.diff.freqOn' : 'ui.productSelector.tpl.diff.freqOff');
      case 'side': return t(d.to === 'L' ? 'ui.productSelector.tpl.diff.sideL' : 'ui.productSelector.tpl.diff.sideR');
    }
  };
  const tplKeysRef = useRef({ revertToTemplate, active: prefs.activeTemplate, dirty: tplStatus.kind === 'dirty' });
  tplKeysRef.current = { revertToTemplate, active: prefs.activeTemplate, dirty: tplStatus.kind === 'dirty' };
  useEffect(() => {
    // 快捷键（裁定 234・既定キーなし）: 元に戻す・違いを見る は底の帯の物なのでここで受ける
    const onShortcut = (e: Event) => {
      const cmd = psTemplateShortcutOf((e as CustomEvent<string>).detail, tplKeysRef.current.active);
      if (!cmd || !tplKeysRef.current.dirty) return;
      if (cmd.kind === 'revert') tplKeysRef.current.revertToTemplate();
      else if (cmd.kind === 'diff') setDiffOpen((v) => !v);
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, []);

  // ── 分類変更（品目を別の大分類の見出しへ・D v6）の状態 ──
  // 確認中は主档も配置もまだ変わっていない。〔移す〕で初めて主档を変え、8 秒だけ〔元に戻す〕が出る。
  const [pendingMove, setPendingMove] = useState<null | {
    id: number; from: string; to: string; layout: ManualLayout; base: ManualLayout;
    neighbors: { prev: number | null; next: number | null }; busy: boolean;
  }>(null);
  const [moveMsg, setMoveMsg] = useState<null | {
    kind: 'ok' | 'no' | 'er'; text: string; left: number;
    undo?: { id: number; from: string; to: string; neighbors: { prev: number | null; next: number | null } };
  }>(null);
  const showMoveMsg = useCallback((m: { kind: 'ok' | 'no' | 'er'; text: string; undo?: NonNullable<typeof moveMsg>['undo'] }, secs: number) => {
    setMoveMsg({ ...m, left: secs });
  }, []);
  useEffect(() => {
    if (!moveMsg) return;
    const timer = window.setTimeout(() => setMoveMsg((cur) => (cur && cur === moveMsg ? (cur.left <= 1 ? null : { ...cur, left: cur.left - 1 }) : cur)), 1000);
    return () => window.clearTimeout(timer);
  }, [moveMsg]);

  const dragEnabled = !searching && !editMode && !gridMeasuring && gridEntries.length > 0 && !pendingMove;
  const currentBase = (): ManualLayout => {
    if (manualActive && manualLayout) return manualLayout;
    const itemsOf = (key: string) => gridEntries.find((e) => e.cat.key === key)?.cat.items ?? [];
    const base = layoutFromColumns(gridColumns, itemsOf);
    // 自動の列数（使える列の数）まで空の列を足す — 配置にしたとき列の幅が変わらない（測り直しが要らない）
    while (base.cols.length < gridTryCols) base.cols.push([]);
    return base;
  };
  const dragFits = () => makeFits(manualActive && manualPlan ? manualPlan.tile : autoTile, gridCapacity, fitInputs);
  const manualDrag = useManualLayoutDrag({
    enabled: dragEnabled,
    containerRef: contentRef,
    getBase: currentBase,
    catOf,
    getFits: dragFits,
    getTile: () => (manualActive && manualPlan ? manualPlan.tile : autoTile),
    onCommit: (layout: ManualLayout) => setPrefs((p) => ({ ...p, layout: withCats(layout, catOf) })),
    onDragEnd: (kind, end) => { dragsRef.current += 1; traceUsageAt(traceKeyRef.current, 'PS_DRAG', { kind, end }); },
    onRecategorize: ({ id, toCat }) => {
      const from = catOf(id);
      const entry = gridEntries.find((e) => e.cat.key === toCat);
      if (!from || !entry) return;
      const base = currentBase();
      const col = base.cols.find((c) => c.includes(id)) ?? [];
      const i = col.indexOf(id);
      const placed = placeAtCategoryHead(base, id, toCat, catOf, dragFits());
      if (!placed) {
        showMoveMsg({ kind: 'er', text: t('ui.productSelector.recat.noRoom', { cat: entry.cat.label }) }, 6);
        return;
      }
      setPendingMove({ id, from, to: toCat, layout: placed, base, neighbors: { prev: col[i - 1] ?? null, next: col[i + 1] ?? null }, busy: false });
    },
    onHint: () => showMoveMsg({ kind: 'no', text: t('ui.productSelector.recat.tooShort') }, 6),
    hoverTag: (cat) => t('ui.productSelector.recat.ghostTag', { cat: gridEntries.find((e) => e.cat.key === cat)?.cat.label ?? cat }),
  });
  const dragView = manualDrag.view;

  const cancelPendingMove = useCallback(() => {
    setPendingMove(null);
    showMoveMsg({ kind: 'no', text: t('ui.productSelector.recat.cancelled') }, 5);
  }, [showMoveMsg, t]);

  /** 分類変更を主档へ反映する（確認の〔移す〕と〔元に戻す〕で共用）。失敗したら投げる */
  const writeCategory = useCallback(async (id: number, toKey: string) => {
    await productApi.batchMoveCategory([id], toKey, categoryIds[toKey] ?? null);
    setLocalCategoryOverrides((prev) => ({ ...prev, [id]: toKey }));
  }, [categoryIds]);

  const confirmPendingMove = useCallback(async () => {
    const pm = pendingMove;
    if (!pm || pm.busy) return;
    const product = productById.get(pm.id);
    setPendingMove({ ...pm, busy: true });
    try {
      await writeCategory(pm.id, pm.to);
    } catch (e) {
      setPendingMove(null);
      showMoveMsg({ kind: 'er', text: getApiErrorMessage(e, t('ui.productSelector.moveCategoryFailed')) }, 8);
      return;
    }
    // 確定: 配置は「未確定」を置いた場所のまま保存し、元の分類の控えは新しい分類で取り直す
    const after: CategoryOf = (x) => (x === pm.id ? pm.to : catOf(x));
    setPrefs((p) => ({ ...p, layout: withCats(pm.layout, after) }));
    setPendingMove(null);
    // 移った品目を 1.4 秒だけ青い輪で知らせる（描き直しのあとに付ける）
    window.setTimeout(() => {
      const el = contentRef.current?.querySelector<HTMLElement>(`[data-product-id="${pm.id}"]`);
      if (el) { el.classList.add('ps-flash'); window.setTimeout(() => el.classList.remove('ps-flash'), 1500); }
    }, 60);
    showMoveMsg({
      kind: 'ok',
      text: t('ui.productSelector.recat.done', { name: product?.name ?? '', cat: gridEntries.find((e) => e.cat.key === pm.to)?.cat.label ?? pm.to }),
      undo: { id: pm.id, from: pm.from, to: pm.to, neighbors: pm.neighbors },
    }, 8);
  }, [pendingMove, productById, writeCategory, setPrefs, catOf, gridEntries, showMoveMsg, t]);

  // ⑥ 変更履歴から「元の分類へ」「選択肢へ戻す」（いまの姿と記録が合う行だけ釦が出る・utils/productSelectorChangeLog.ts）
  const changeLogHost = useMemo<ChangeLogHost>(() => {
    const byId = new Map(products.map((p) => [p.id, p] as const));
    return {
      // /products は有効な品目だけ返す＝ここに居ない品目は「外されている」
      categoryOf: (id) => { const p = byId.get(id); return p ? (localCategoryOverrides[id] ?? p.category ?? '') : undefined; },
      knownCategories,
      // 記録は押した時点の伝票の軌跡へ（応答までにタブを替えても混ざらない・⑬）
      undoRecat: async (id, to) => {
        const key = traceKeyRef.current;
        try { await writeCategory(id, to); } catch (e) { traceUsageAt(key, 'PS_UNDO', { what: 'recat', ok: false, fromLog: true }); throw e; }
        traceUsageAt(key, 'PS_UNDO', { what: 'recat', ok: true, fromLog: true });
        onProductsChanged?.();
      },
      undoRemove: async (id) => {
        const key = traceKeyRef.current;
        try { await productApi.activate(id); } catch (e) { traceUsageAt(key, 'PS_UNDO', { what: 'remove', ok: false, fromLog: true }); throw e; }
        traceUsageAt(key, 'PS_UNDO', { what: 'remove', ok: true, fromLog: true });
        onProductsChanged?.();
      },
    };
  }, [products, localCategoryOverrides, knownCategories, writeCategory, onProductsChanged]);

  const undoMove = useCallback(async () => {
    const u = moveMsg?.undo;
    if (!u) return;
    const product = productById.get(u.id);
    const key = traceKeyRef.current; // 押した時の伝票
    try {
      await writeCategory(u.id, u.from);
    } catch (e) {
      traceUsageAt(key, 'PS_UNDO', { what: 'recat', ok: false });
      showMoveMsg({ kind: 'er', text: getApiErrorMessage(e, t('ui.productSelector.moveCategoryFailed')) }, 8);
      return;
    }
    traceUsageAt(key, 'PS_UNDO', { what: 'recat', ok: true });
    const after: CategoryOf = (x) => (x === u.id ? u.from : catOf(x));
    const cur = currentBase();
    const back = restoreNear(cur, u.id, u.neighbors, dragFits());
    setPrefs((p) => ({ ...p, layout: withCats(back ?? cur, after) }));
    showMoveMsg({
      kind: 'no',
      text: t('ui.productSelector.recat.undone', { name: product?.name ?? '', cat: gridEntries.find((e) => e.cat.key === u.from)?.cat.label ?? u.from }),
    }, 6);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveMsg, productById, writeCategory, setPrefs, catOf, gridEntries, showMoveMsg, t]);

  // 確認中は、その品目を新しい分類として描く（主档はまだ元のまま）
  const viewCatOf: CategoryOf = useCallback(
    (id) => (pendingMove && id === pendingMove.id ? pendingMove.to : catOf(id)),
    [pendingMove, catOf]
  );
  // 拖拽中は掴んだ時点の段で固定（寸法が動くと落とし先が揺れる）。落ち着いたら入る中でいちばん大きい段
  const manualTile = dragView ? dragView.tile : pendingMove ? (manualActive && manualPlan ? manualPlan.tile : autoTile) : manualActive && manualPlan ? manualPlan.tile : null;
  const viewLayout: ManualLayout | null = pendingMove ? pendingMove.layout : dragView ? dragView.layout : manualActive ? manualLayout : null;
  const tileHeight = manualTile ?? autoTile;
  const gridCompact = manualTile !== null ? manualTile <= TILE_STEPS[MAX_SHRINK] : autoCompact;

  // ── Reset focus on filter change ──
  useEffect(() => {
    setFocusCatIdx(0);
    setFocusItemIdx(0);
  }, [categoryList.length]);

  // ── Select handler ──
  const handleSelect = useCallback(
    (product: Product) => {
      // 編集中に品目が決まらないのは「形」で守る —— 編集中の札は onClick を持たず、
      // 鍵盤側は handler 冒頭で editMode を見て抜ける。ここに 3 本目の if を置くと、
      // 外しても何も落ちない飾りになる（変異で実測: 削っても 16 例すべて緑のまま）。
      if (operatorId && product.id) {
        storeRecordUse(operatorId, product.id);
      }
      // 「よく使う」の数え方: 選んで明細へ入れた回数（人ごと・直近 30 日）。検索で選んでも数える
      if (product.id) {
        setPickLog((cur) => {
          const next = appendPick(cur, product.id, Date.now());
          writePickLog(pickLogKey(prefsKey), next);
          return next;
        });
      }
      // 学習: 検索欄に打った語 → 選んだ商品（語が空なら記録しない）
      if (product.id && searchQuery.trim()) {
        setLearnLog((cur) => {
          const next = appendLearn(cur, searchQuery, product, Date.now());
          writeLearnLog(learnKey(prefsKey), next);
          return next;
        });
      }
      onSelect(product);
    },
    [operatorId, onSelect, storeRecordUse, prefsKey, searchQuery]
  );

  // ── 右クリック（触屏は長押し）の近道 ──
  const openContextMenu = useCallback((product: Product, x: number, y: number) => {
    setContextTarget({ product, x, y });
  }, []);

  // 開いたら焦点を運ぶ — 鍵盤だけの人が近道を使えるように（Esc で戻る先は札）
  useEffect(() => {
    if (contextTarget) contextMenuRef.current?.focus();
  }, [contextTarget]);
  const closeContextMenu = useCallback(() => setContextTarget(null), []);

  const closeRemoveDialog = useCallback(() => {
    if (removingRef.current) return;
    setRemoveTarget(null);
  }, []);
  const confirmRemoveOption = useCallback(async () => {
    const target = removeTarget;
    if (!target || removingRef.current) return;
    const key = traceKeyRef.current; // 外した伝票（取り消しの通知は閉じた後・別のタブでも押せる）
    removingRef.current = true;
    setRemoving(true);
    try {
      await productApi.deactivate(target.id);
      onProductsChanged?.();
      toast(t('ui.productSelector.remove.done', { name: target.name }), {
        duration: 8000,
        action: {
          label: t('ui.productSelector.remove.undo'),
          onClick: () => {
            productApi.activate(target.id)
              .then(() => { traceUsageAt(key, 'PS_UNDO', { what: 'remove', ok: true }); onProductsChanged?.(); })
              .catch((error: unknown) => { traceUsageAt(key, 'PS_UNDO', { what: 'remove', ok: false }); toast.error(getApiErrorMessage(error)); });
          },
        },
      });
    } catch (error) {
      toast.error(`${t('ui.productSelector.remove.failed')}${t('common.colon')}${getApiErrorMessage(error)}`);
    } finally {
      removingRef.current = false;
      setRemoving(false);
      setRemoveTarget(null);
    }
  }, [removeTarget, onProductsChanged, t]);

  const startEditingPrice = useCallback((productId: number) => {
    setContextTarget(null);
    setEditMode(true);
    setPendingFocusPriceId(productId);
  }, []);

  // 編集モードへ移ってから、その品目の入力欄へ焦点を運ぶ
  useEffect(() => {
    if (pendingFocusPriceId == null) return;
    const el = document.querySelector<HTMLInputElement>(`input[data-price-input="${pendingFocusPriceId}"]`);
    el?.focus();
    el?.select();
    setPendingFocusPriceId(null);
  }, [pendingFocusPriceId, editMode]);

  const exitEditMode = useCallback(() => {
    setEditMode(false);
    setDraftPrices({});
  }, []);

  // 編集モードを抜けるとき、触っていた入力欄の値は blur 経由で保存される。
  const toggleEditMode = useCallback(() => {
    if (editMode) exitEditMode();
    else setEditMode(true);
  }, [editMode, exitEditMode]);

  // ── Product reorder handler ──
  const handleProductReorder = useCallback(
    (catKey: string, oldIndex: number, newIndex: number) => {
      const cat = categoryList.find((c) => c.key === catKey);
      if (!cat) return;
      const reordered = arrayMove(cat.items, oldIndex, newIndex);
      const newOrders = { ...productOrders, [catKey]: reordered.map((p) => p.id) };
      setProductOrders(newOrders);
      saveProductOrders(newOrders);
    },
    [categoryList, productOrders]
  );

  // ── DnD: 並べ替えは**普段から**できる（2026-09-18 大王の指摘で戻した） ──
  // 🔴 一度これを「編集モードでだけ」に閉じ込めたが、それは行き過ぎだった。
  // 大王が嫌がったのは「**価格**に触れてしまうこと」で、並べ替えではない。
  // 並べ替えは毎日使う道具（よく使う品目を上へ寄せる）なのに、2 手先に隠したせいで
  // 「機能が無くなった」と受け取られた —— 隠す深さは**取り違えたときの代償**で決める。
  // 誤爆しないのはモードではなく**始動距離**が守っている:
  //   品目 5px / 分類 8px 動かして初めて掴む（PointerSensor の activationConstraint）。
  //   指が動かなければ click が普通に出るので「押す＝選ぶ」は壊れない。
  // 検索中だけは並びが一時的なものなので、そのときだけ止める。
  const isDragDisabled = searchQuery.length > 0;

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveDragId(null);
      const { active, over } = event;
      if (!over) return;

      // 🔴 **判断はここに書かない**（`utils/productSelectorDnd.ts`）。
      // dnd-kit の並べ替えは jsdom では動かない（版面が無く矩形が全部 0）ので、
      // ここに条件を埋めると**描画テストからも届かない＝誰も守れない**判断になる。
      const intent = resolveDragIntent(
        String(active.id),
        String(over.id),
        categoryList,
        starredProducts.map((p) => p.id)
      );

      switch (intent.kind) {
        case 'reorder-product':
          handleProductReorder(intent.catKey, intent.fromIndex, intent.toIndex);
          return;
        case 'reorder-favorite': {
          const ids = starredProducts.map((p) => p.id);
          const next = arrayMove(ids, intent.fromIndex, intent.toIndex);
          setFavoriteOrder(next);
          localStorage.setItem(FAVORITE_ORDER_KEY, JSON.stringify(next));
          return;
        }
        case 'reorder-category': {
          const keys = categoryList.map((c) => c.key);
          const newOrder = arrayMove(keys, intent.fromIndex, intent.toIndex);
          setCategoryOrder(newOrder);
          localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(newOrder));
          setFocusCatIdx(0);
          setFocusItemIdx(0);
          return;
        }
        default:
          return;
      }
    },
    [categoryList, handleProductReorder, starredProducts]
  );

  const activeDragCat = activeDragId ? categoryList.find((c) => c.key === activeDragId) : null;
  // 掴んでいるのが品目のとき、指に付いて動く写しの中身
  // 🔴 **★列（`pin-`）も同じ写しを出す。**（2026-09-20 大王「收藏的拖拽效果跟其它列的不一样」）
  // 前便で写しを作ったとき右側の前置詞しか見ておらず、★列を掴むと写しが空になり、
  // 実物が transform で飛ぶだけの**直す前の姿**に戻っていた。同じ操作の見た目が
  // 列によって違うと、使う人には「壊れている」としか映らない。
  const draggingFromFavorites = !!activeDragId?.startsWith(PINNED_DND_PREFIX);
  const activeDragProduct = (() => {
    if (!activeDragId) return null;
    const prefix = draggingFromFavorites ? PINNED_DND_PREFIX : PRODUCT_DND_PREFIX;
    if (!activeDragId.startsWith(prefix)) return null;
    const id = Number(activeDragId.slice(prefix.length));
    return productsWithPrices.find((p) => p.id === id) ?? null;
  })();
  // その品目がいま**どの分類の上に居るか**。元と違えば「移る先」として写しに出す ——
  // 分類をまたぐ操作は結果が主档を書き換えるので、離す前に行き先が見えていないと怖い。
  const dragFromCat = activeDragProduct
    ? categoryList.find((c) => c.items.some((p) => p.id === activeDragProduct.id))
    : null;
  const dropTargetCat =
    // ⚠️ ★列の並べ替えでは**出さない** —— あちらは分類を変えないので、
    //    「→ 銅類」と出したら嘘になる（落としても何も起きない）。
    !draggingFromFavorites && dragOverCatKey && dragFromCat && dragOverCatKey !== dragFromCat.key
      ? categoryList.find((c) => c.key === dragOverCatKey) ?? null
      : null;

  // ── Keyboard navigation ──
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // The nested history dialog owns keyboard input until it closes.
      if (historyPopup || removeTarget) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        // Escape は一段ずつ戻す: メニュー → 編集モード → 弾窓
        if (pendingMove) cancelPendingMove(); // 分類変更の確認中の Esc は確認だけを閉じる（弾窓は閉じない）
        else if (contextTarget) closeContextMenu();
        else if (diffOpen) setDiffOpen(false); // ⑤ 「何が変わった？」を開いていれば、それだけを閉じる
        else if (editMode) exitEditMode();
        else closeBy('esc');
        return;
      }

      // Search mode: ArrowDown enters grid
      if (document.activeElement === searchRef.current) {
        // 日本語 IME の変換中の Enter／↓ は候補の確定・選択に使われる。ここで商品を選んではいけない
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'ArrowDown' && categoryList.length > 0) {
          e.preventDefault();
          searchRef.current?.blur();
          setFocusMode('grid');
          setFocusCatIdx(searchBest?.ci ?? 0);
          setFocusItemIdx(searchBest?.ii ?? 0);
        } else if (e.key === 'Enter' && searchBest) {
          // 打った直後の Enter＝一番上の当たりを選ぶ（入力欄の候補と同じ順位の 1 件目）
          const hit = categoryList[searchBest.ci]?.items[searchBest.ii];
          if (hit) {
            e.preventDefault();
            handleSelect(hit);
          }
        }
        return;
      }


      if (editMode) return; // 編集中の矢印・文字は入力欄のもの

      // Grid mode
      if (focusMode === 'grid' && categoryList.length > 0) {
        const cat = categoryList[focusCatIdx];
        if (!cat) return;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (focusItemIdx < cat.items.length - 1) {
            setFocusItemIdx((i) => i + 1);
          } else if (focusCatIdx < categoryList.length - 1) {
            setFocusCatIdx((c) => c + 1);
            setFocusItemIdx(0);
          }
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (focusItemIdx > 0) {
            setFocusItemIdx((i) => i - 1);
          } else if (focusCatIdx > 0) {
            const prevCat = categoryList[focusCatIdx - 1];
            setFocusCatIdx((c) => c - 1);
            setFocusItemIdx(prevCat.items.length - 1);
          } else {
            setFocusMode('search');
            searchRef.current?.focus();
          }
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (focusCatIdx < categoryList.length - 1) {
            setFocusCatIdx((c) => c + 1);
            setFocusItemIdx(0);
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (focusCatIdx > 0) {
            setFocusCatIdx((c) => c - 1);
            setFocusItemIdx(0);
          }
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (cat.items[focusItemIdx]) handleSelect(cat.items[focusItemIdx]);
        } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          searchRef.current?.focus();
          setFocusMode('search');
        }
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [
    categoryList, searchBest, focusCatIdx, focusItemIdx, focusMode, closeBy, handleSelect, historyPopup, removeTarget,
    editMode, exitEditMode, contextTarget, closeContextMenu, pendingMove, cancelPendingMove, diffOpen,
  ]);

  // ── Scroll focused item into view ──
  useEffect(() => {
    if (focusMode !== 'grid' || !contentRef.current) return;
    const el = contentRef.current.querySelector(`[data-fid="${focusCatIdx}-${focusItemIdx}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [focusCatIdx, focusItemIdx, focusMode]);

  // ── Price direction badge ──（紅↑藍↓は例外清単1号。サイズは一段縮小 — V1 裁定）
  // 出すのは 7 日以内の改定だけ（大王 2026-09-26。判断は recentPriceDirection）
  const dirBadge = (product: Product) => {
    const dir = recentPriceDirection(product.priceDirection, product.priceChangedAt, new Date());
    if (dir === 'up') return <span className="shrink-0 text-[0.65em] font-bold text-red-500">▲</span>;
    if (dir === 'down') return <span className="shrink-0 text-[0.65em] font-bold text-blue-500">▼</span>;
    return null;
  };

  const tileProps: Omit<TileCommon, 'product' | 'itemIdx' | 'catIdx' | 'focused'> = {
    editMode,
    tileHeight,
    fontPx: tileFontSize,
    handleSelect,
    searchQuery,
    dirBadge,
    setFocusCatIdx,
    setFocusItemIdx,
    setFocusMode,
    favoritedIds,
    onToggleFavorite: handleToggleFavorite,
    operatorId,
    draftPrices,
    onDraftPriceChange: handleDraftPriceChange,
    onCommitPrice: handleCommitPrice,
    onShowHistory: handleShowHistory,
    onContextMenu: openContextMenu,
    salePriceRefs,
    movedIds: movedTiles ?? undefined,
  };


  return (
    <div role="presentation" className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" onClick={() => closeBy('backdrop')}>
      <div
        role="presentation"
        data-owns-touch-screen=""
        className="ps-modal absolute inset-x-1 inset-y-1 md:inset-x-4 md:inset-y-3 flex flex-col bg-surface rounded-2xl shadow-2xl overflow-hidden"
        onPointerDown={(e) => {
          const t = e.target;
          // 滚動条の上を押したのは空きではない（Windows は滚動条が常に出ている）
          const r = t instanceof HTMLElement ? t.getBoundingClientRect() : null;
          const onBar = !!r && isOnOwnScrollbar(t as HTMLElement, e.clientX - r.left, e.clientY - r.top);
          blankPressRef.current = { x: e.clientX, y: e.clientY, blank: !onBar && isBlankTarget(t, e.currentTarget) };
        }}
        onClick={(e) => {
          e.stopPropagation();
          const blank = isBlankClick(blankPressRef.current, { x: e.clientX, y: e.clientY }, isBlankTarget(e.target, e.currentTarget));
          blankPressRef.current = null;
          if (contextTarget) closeContextMenu();
          // 空いている所を押した＝Esc を 1 回（大王 2026-11-10）。段は Esc と同じ: 分類変更の確認 → 編集モード → 窓
          else if (blank && !historyPopup && !removeTarget) {
            if (pendingMove) cancelPendingMove();
            else if (editMode) exitEditMode();
            else closeBy('blank');
          }
        }}
      >
        {/* ═══ Header ═══ */}
        <header
          className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-3 md:px-5
           ${editMode ? 'border-amber-400/60 bg-amber-50 dark:bg-amber-500/10' : 'border-line bg-surface-card'}`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <h2 className="text-base font-bold tracking-wide text-content md:text-lg">
              {t('ui.productSelector.title')}
            </h2>
            {editMode && (
              <span className="text-[13px] font-semibold text-amber-700 dark:text-amber-300">
                {t('ui.productSelector.editMode.banner')}
              </span>
            )}
          </div>
          <div className="flex flex-1 items-center justify-end gap-2.5 md:flex-none">
            {!editMode && (
              <>
                <div className="relative flex-1 md:flex-none">
                  <svg
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
                    />
                  </svg>
                  <input
                    ref={searchRef}
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setFocusMode('search');
                    }}
                    className="w-full rounded-lg border border-line bg-surface-alt py-2 pl-9 pr-8 text-sm
 text-content transition-all focus:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-100 md:w-52"
                    placeholder={t('ui.productSelector.searchPlaceholder')}
                    autoFocus
                  />
                  {searchQuery && (
                    <button
                      onClick={() => {
                        setSearchQuery('');
                        searchRef.current?.focus();
                      }}
                      className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center
 rounded-full bg-surface-alt text-xs text-content-secondary transition-colors hover:bg-surface-hover"
                    >
                      ×
                    </button>
                  )}
                </div>
              </>
            )}
            <ProductSelectorAppearance
              prefs={prefs}
              setPrefs={setPrefs}
              categories={gridEntries.map(({ cat }) => ({ key: cat.key, label: cat.label, color: cat.color }))}
              dark={dark}
              prefsKey={prefsKey}
              layoutShown={!prefs.layout || manualActive}
              tpl={tpl}
              fit={fit}
              status={tplStatus}
              compareCtx={diffCtx}
              colorOf={tileColorOf}
              controlRef={appearanceRef}
              changeLog={changeLogHost}
            />
            <button
              type="button"
              data-testid="ps-edit-toggle"
              onClick={toggleEditMode}
              className={`flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${
                editMode
                  ? 'bg-blue-600 font-bold text-white hover:bg-blue-700'
                  : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'
              }`}
              title={editMode ? t('ui.productSelector.editMode.hint') : t('ui.productSelector.editMode.enter')}
            >
              {editMode ? t('ui.productSelector.editMode.exit') : `✎ ${t('ui.productSelector.editMode.enter')}`}
            </button>
            <button
              onClick={() => closeBy('button')}
              className="flex h-10 w-10 items-center justify-center rounded-lg bg-surface-alt
 text-content-secondary transition-colors hover:bg-surface-hover"
              title={t('ui.productSelector.closeWithEsc')}
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </header>

        {pendingMove && (
          <div
            role="alertdialog"
            aria-label={t('ui.productSelector.recat.barTag')}
            data-testid="ps-recat-bar"
            className="absolute inset-x-0 top-0 z-[60] flex h-14 flex-nowrap items-center gap-3 border-b-2 border-blue-500 bg-surface-card px-4 shadow-lg"
          >
            <span className="shrink-0 rounded-md bg-blue-600 px-2 py-0.5 text-xs font-bold text-white">{t('ui.productSelector.recat.barTag')}</span>
            <div className="min-w-0 flex-1">
              <div className="overflow-hidden text-ellipsis whitespace-nowrap text-base font-bold leading-tight text-content">
                {t('ui.productSelector.recat.barQuestion', {
                  name: productById.get(pendingMove.id)?.name ?? '',
                  from: gridEntries.find((e) => e.cat.key === pendingMove.from)?.cat.label ?? pendingMove.from,
                  to: gridEntries.find((e) => e.cat.key === pendingMove.to)?.cat.label ?? pendingMove.to,
                })}
              </div>
              <div className="overflow-hidden text-ellipsis whitespace-nowrap text-xs leading-tight text-content-secondary">{t('ui.productSelector.recat.barSub')}</div>
            </div>
            <button
              type="button"
              data-testid="ps-recat-cancel"
              disabled={pendingMove.busy}
              onClick={cancelPendingMove}
              className="h-10 shrink-0 rounded-lg border border-line bg-surface-card px-4 text-sm font-bold text-content hover:bg-surface-hover disabled:opacity-50"
            >
              {t('ui.productSelector.recat.barCancel')} <small className="ml-1 font-medium text-content-secondary">Esc</small>
            </button>
            <button
              type="button"
              data-testid="ps-recat-move"
              autoFocus
              disabled={pendingMove.busy}
              onClick={() => void confirmPendingMove()}
              className="h-10 min-w-24 shrink-0 rounded-lg border border-blue-600 bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {pendingMove.busy ? t('ui.productSelector.recat.barMoving') : t('ui.productSelector.recat.barMove')}
            </button>
          </div>
        )}

        {/* ═══ Desktop ═══
            左: ★ の群（お気に入り・よく使う）を固定。ここだけ縦に滑る。
            右: 本体の分類。**一画面に収める**（大王 2026-09-18 の硬い要件）。 */}
        <div className="hidden min-h-0 flex-1 gap-3 p-3 lg:flex">
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            // 掴む直前に落とし先を測り直す（分類を跨ぐと塊の高さが変わるため）。
            // ⚠️ `Always` にしてはいけない —— **掴んでいない間も測り続ける**ので、
            //    開くたびに DndContext の初期化が 50ms 前後に膨らむ（実測 2026-09-21・64 札）。
            //    商品選択は品目 1 つにつき 1 回開くので、その 50ms が 1 日に何百回積もる。
            measuring={{ droppable: { strategy: MeasuringStrategy.BeforeDragging } }}
            onDragStart={({ active }) => setActiveDragId(active.id as string)}
            onDragOver={({ over }) => {
              const id = over ? String(over.id) : null;
              if (!id) return setDragOverCatKey(null);
              // 落とし先が品目なら、その品目が居る分類として扱う（見出しの上でも同じ）
              const cat = id.startsWith(PRODUCT_DND_PREFIX)
                ? categoryList.find((c) => c.items.some((p) => `${PRODUCT_DND_PREFIX}${p.id}` === id))
                : categoryList.find((c) => c.key === id);
              setDragOverCatKey(cat?.key ?? null);
            }}
            onDragEnd={(e) => { setDragOverCatKey(null); handleDragEnd(e); }}
            onDragCancel={() => { setActiveDragId(null); setDragOverCatKey(null); }}
          >
            {pinnedEntries.length > 0 && (
              <div
                className="ps-pinned min-h-0 shrink-0 overflow-y-auto pr-1"
                style={{ width: PINNED_COL_W }}
              >
                {pinnedEntries.map(({ cat, catIdx }) => (
                  <SortableCategoryBlock
                    key={cat.key}
                    cat={cat}
                    catIdx={catIdx}
                    isDragDisabled={isDragDisabled || cat.key === FREQ_CAT_KEY}
                    dndIdPrefix={cat.key === FREQ_CAT_KEY ? FREQ_DND_PREFIX : PINNED_DND_PREFIX}
                    skin={skinOf(cat)}
                    tile={tileProps}
                    focusMode={viewFocus.mode}
                    focusCatIdx={viewFocus.cat}
                    focusItemIdx={viewFocus.item}
                  />
                ))}
              </div>
            )}
            <div ref={contentRef} className={`ps-content min-h-0 min-w-0 flex-1 overflow-hidden ${pendingMove ? 'pointer-events-none' : ''}`}>
            <SortableContext items={gridEntries.map((e) => e.cat.key)} strategy={rectSortingStrategy}>
              {/* ⚠️ **列数だけを指定する。** `column-width` を一緒に渡すと浏览器は
                  「幅から入る列数」と「指定した列数」の**小さいほう**を採るので、
                  こちらが決めた列数が静かに減る（実測: 6 と書いて 5 になっていた）。
                  幅は (面積 − gap) ÷ 列数 で自動に割れる。 */}
              {/* 🔴 **列は自分で分ける**（CSS の段組みに任せない）。
                   段組みは塊を割れないので「9 列」と言っても 7 列しか組まないことがあり、
                   それでも幅は 9 で割られる＝右 2 列分が捨てられる（大王「还有好多空间没有利用」）。
                   どの塊がどの列に入るかは `utils/productSelectorLayout.ts` が
                   実測した高さから決める。ここは並べるだけ。
                   ⚠️ 測っている間は隠す —— 最低高なしの姿は詰まって見えるので、一瞬でも出さない。 */}
              <div
                className={`ps-columns ${dragEnabled ? 'select-none' : ''}`}
                data-rejected={dragView?.rejected ? 'true' : undefined}
                style={{
                  gridTemplateColumns: `repeat(${Math.max(1, viewLayout ? viewLayout.cols.length : gridColumns.length)}, ${gridColW}px)`,
                  visibility: gridMeasuring ? 'hidden' : undefined,
                  // 触屏でも長押しで掴める（掴んだあとに画面が動かない）。この画面は元から一画面で捲らない
                  touchAction: dragEnabled ? 'none' : undefined,
                }}
              >
                {viewLayout
                  ? (() => {
                      // 同じ分類の何つめのひと続きか。自動配置の段（`分類#part`）と同じ鍵にして、
                      // 拖拽を始めた瞬間に 56 枚の札を作り直さない（dev 計測で 370ms の引っ掛かり）
                      const seenRuns = new Map<string, number>();
                      return runsOfColumns(viewLayout, viewCatOf).map((runs, colIdx) => (
                      <div key={colIdx} className="flex min-w-0 flex-col">
                        {runs.map((run) => {
                          const part = seenRuns.get(run.cat) ?? 0;
                          seenRuns.set(run.cat, part + 1);
                          const entry = gridEntries.find((e) => e.cat.key === run.cat);
                          if (!entry) return null;
                          const items = run.ids.map((id) => productById.get(id)).filter((p): p is Product => !!p);
                          return (
                            <SortableCategoryBlock
                              key={`${run.cat}#${part}`}
                              cat={{ ...entry.cat, items }}
                              catIdx={entry.catIdx}
                              skin={skinOf(entry.cat)}
                              continued={run.continued}
                              manualDrag={dragEnabled}
                              dimmedIds={dragView?.dimmed}
                              headerHover={dragView?.hover ?? null}
                              runKey={`${run.cat}#${part}`}
                              pendingId={pendingMove?.id ?? null}
                              itemIndexOf={(id) => entry.cat.items.findIndex((p) => p.id === id)}
                              isDragDisabled
                              compact={gridCompact}
                              tile={tileProps}
                              focusMode={viewFocus.mode}
                              focusCatIdx={viewFocus.cat}
                              focusItemIdx={viewFocus.item}
                            />
                          );
                        })}
                      </div>
                      ));
                    })()
                  : gridColumns.map((segments, colIdx) => (
                      <div key={colIdx} className="flex min-w-0 flex-col">
                        {segments.map((seg) => {
                          const entry = gridEntries.find((e) => e.cat.key === seg.key);
                          if (!entry) return null;
                          return (
                            <SortableCategoryBlock
                              key={`${seg.key}#${seg.part}`}
                              cat={entry.cat}
                              catIdx={entry.catIdx}
                              segment={seg}
                              skin={skinOf(entry.cat)}
                              manualDrag={dragEnabled}
                              isDragDisabled
                              compact={gridCompact}
                              tile={tileProps}
                              focusMode={viewFocus.mode}
                              focusCatIdx={viewFocus.cat}
                              focusItemIdx={viewFocus.item}
                            />
                          );
                        })}
                      </div>
                    ))}
              </div>
              {dragView?.marker && (
                <div
                  aria-hidden
                  data-testid="ps-block-marker"
                  className={`pointer-events-none fixed z-[75] h-[3px] rounded border-t-[3px] border-dashed ${dragView.rejected ? 'border-red-500' : 'border-blue-500'}`}
                  style={{ left: dragView.marker.left, width: dragView.marker.width, top: dragView.marker.top }}
                />
              )}
              {gridEntries.length === 0 && pinnedEntries.length === 0 && (
                <div className="flex h-full flex-col items-center justify-center text-content-secondary">
                  <svg className="mb-3 h-12 w-12 text-content-tertiary" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  <p className="text-sm">{t('ui.productSelector.empty')}</p>
                </div>
              )}
            </SortableContext>
            </div>

            {/* Drag overlay — compact preview follows cursor */}
            {/* 🔴 指に付いて動くのは**この写し**。実物はその場に薄く残して「空いた場所」を見せる。
                ⚠️ `dropAnimation` を null にしない —— 瞬間移動だと「今どこへ入ったのか」が判らず、
                大王の言う「動効が良くない」の主因になる（2026-09-19 の指摘）。 */}
            <DragOverlay
              dropAnimation={{
                duration: DND_DROP_MS,
                easing: DND_DROP_EASING,
                // 着地の間、実物の薄い姿を保つ（写しが消えた瞬間に実物が急に濃くならない）
                sideEffects: defaultDropAnimationSideEffects({ styles: { active: { opacity: '0.3' } } }),
              }}
            >
              {activeDragProduct && (
                <div
                  className="ps-drag-lift pointer-events-none flex h-full w-full flex-col justify-center gap-0.5
                   rounded-lg border border-line bg-surface-card px-2.5 py-1.5 text-left"
                >
                  <span className="flex min-w-0 items-center gap-1 text-[14px] font-bold leading-tight text-content">
                    {favoritedIds.has(activeDragProduct.id) && <span className="text-amber-400">★</span>}
                    <span className="[overflow-wrap:anywhere]">{activeDragProduct.name}</span>
                  </span>
                  <span className="text-[12px] tabular-nums text-content-secondary">
                    ¥{activeDragProduct.unitPrice.toLocaleString()}
                    <span className="text-[10px]">/{activeDragProduct.unit || 'kg'}</span>
                  </span>
                  {dropTargetCat && (
                    <span
                      className="mt-1 self-start rounded border accent-blue-border accent-blue-bg px-1.5 py-0.5 text-[11px] font-bold accent-blue"
                      style={headerBand(dropTargetCat.color)}
                    >
                      → {dropTargetCat.label}
                    </span>
                  )}
                </div>
              )}
              {activeDragCat && (
                <div className="ps-drag-lift w-full overflow-hidden rounded-xl border border-line bg-surface-card">
                  <div className="flex items-center gap-1.5 bg-surface-card px-3 py-2.5" style={headerBand(activeDragCat.color)}>
                    <span className="text-[15px] font-bold tracking-wide accent-blue">{activeDragCat.label}</span>
                  </div>
                  <div className="px-3 py-2 text-xs text-content-secondary">
                    {t('ui.productSelector.dragItemCount', { count: activeDragCat.items.length })}
                  </div>
                </div>
              )}
            </DragOverlay>
          </DndContext>

        </div>

        {/* ═══ Mobile / Tablet: 分類アコーディオン + 同じ札（大きさは指に合わせる） ═══ */}
        {/* ⚠️ 手機は底部ナビ（fixed・z-50・高さ 65px）が弾窓の上に重なる。内側に逃げを作らないと
            最後の 1 行は下まで捲っても永久に隠れたまま（2026-09-18 実測: 390×844 で 65px）。
            `md:pb-0` ではなく `max-md:` を使う —— PC 側に宣言を 1 行も出さないため（既知の落とし穴）。 */}
        <div className="ps-mobile min-h-0 flex-1 overflow-y-auto max-md:pb-20 lg:hidden">
          {categoryList.map((cat) => {
            const expanded = expandedMobile === cat.key;
            return (
              <div key={cat.key} className="border-b border-line">
                <button
                  onClick={() => setExpandedMobile(expanded ? null : cat.key)}
                  className={`flex w-full items-center justify-between px-4 py-3 transition-colors ${expanded ? 'accent-blue-bg ring-1 ring-inset ring-blue-400' : 'bg-surface-card'}`}
                  style={headerBand(cat.color)}
                >
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-semibold accent-blue">{cat.label}</span>
                    <span className="text-xs text-content">({cat.items.length})</span>
                  </span>
                  <span
                    className={`text-xs accent-blue transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                  >
                    ▼
                  </span>
                </button>
                {expanded && (
                  <div
                    className={`bg-surface-card p-2 ${
                      editMode ? 'flex flex-col gap-1.5' : 'grid gap-2 [grid-template-columns:repeat(auto-fill,minmax(150px,1fr))]'
                    }`}
                  >
                    {cat.items.map((product, mItemIdx) => (
                      <ProductTile
                        key={product.id}
                        {...tileProps}
                        product={product}
                        itemIdx={mItemIdx}
                        catIdx={-1}
                        focused={false}
                        isDragDisabled
                        layout="mobile"
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {categoryList.length === 0 && (
            <div className="flex h-32 items-center justify-center text-sm text-content-secondary">
              {t('ui.productSelector.empty')}
            </div>
          )}
        </div>

        {/* ═══ Footer ═══ */}
        {/* 🔴 底の帯は高さ固定（37px・中身が替わっても格子の高さを変えない＝ chooseManualTile が段を落とさない・裁定 111） */}
        <footer
          data-testid="ps-footer"
          data-tpl={tplStatus.kind}
          className="hidden h-[37px] shrink-0 items-center justify-between gap-3 border-t border-line bg-surface-card px-5 lg:flex"
        >
          {tplStatus.kind === 'dirty' ? (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px]" data-testid="ps-tpl-bar">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
              <span className="min-w-0 truncate font-semibold text-amber-800 dark:text-amber-300" data-testid="ps-tpl-bar-text" title={tplName(tplStatus)}>
                {t('ui.productSelector.tpl.bar.dirty', { name: tplName(tplStatus), n: tplStatus.diffs.length })}
              </span>
              <button type="button" data-testid="ps-tpl-bar-diff" aria-expanded={diffOpen} onClick={() => setDiffOpen((v) => !v)}
                className={`h-[26px] shrink-0 rounded-md border px-2 font-semibold ${diffOpen ? 'border-blue-500 bg-blue-600 text-white' : 'border-line text-content hover:bg-surface-hover'}`}>
                {t('ui.productSelector.tpl.bar.diffBtn')}
              </button>
              <button type="button" data-testid="ps-tpl-bar-revert" onClick={revertToTemplate}
                className="h-[26px] shrink-0 rounded-md border border-line px-2 font-semibold text-content hover:bg-surface-hover">
                {t('ui.productSelector.tpl.bar.revert')}
              </button>
              <button type="button" data-testid="ps-tpl-bar-save" onClick={() => appearanceRef.current?.openSave(tplStatus.slot)}
                className="h-[26px] shrink-0 rounded-md bg-blue-600 px-2 font-bold text-white hover:bg-blue-700">
                {tplStatus.t.locked ? t('ui.productSelector.tpl.bar.saveNew') : t('ui.productSelector.tpl.bar.saveVer')}
              </button>
            </div>
          ) : tplStatus.kind === 'noFit' ? (
            <div className="flex min-w-0 flex-1 items-center gap-2 text-[11px]" data-testid="ps-tpl-nofit">
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-sm bg-amber-500" />
              <span className="min-w-0 truncate font-semibold text-amber-800 dark:text-amber-300"
                title={tplStatus.savedW ? t('ui.productSelector.tpl.bar.noFit', { name: tplName(tplStatus), w: tplStatus.savedW }) : t('ui.productSelector.tpl.bar.noFitNoW', { name: tplName(tplStatus) })}>
                {tplStatus.savedW
                  ? t('ui.productSelector.tpl.bar.noFit', { name: tplName(tplStatus), w: tplStatus.savedW })
                  : t('ui.productSelector.tpl.bar.noFitNoW', { name: tplName(tplStatus) })}
              </span>
            </div>
          ) : (
          <div className="flex items-center gap-4 text-[11px] text-content-secondary">
            <span className="flex items-center gap-1">
              <kbd className="ps-kbd">↑↓</kbd>
              {t('ui.productSelector.hint.item')}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="ps-kbd">←→</kbd>
              {t('ui.productSelector.hint.category')}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="ps-kbd">Enter</kbd>
              {t('ui.productSelector.hint.enter')}
            </span>
            <span className="flex items-center gap-1">
              <kbd className="ps-kbd">Esc</kbd>
              {t('ui.common.close')}
            </span>
            {!editMode && (
              <span className="flex items-center gap-1">
                <kbd className="ps-kbd">R-Click</kbd>
                {t('ui.productSelector.hint.rightClick')}
              </span>
            )}
            {editMode && (
              <span className="flex items-center gap-1">
                {t('ui.productSelector.hint.reorder')}
              </span>
            )}
          </div>
          )}
          <span className="shrink-0 text-[11px] tabular-nums text-content-secondary">
            {/* 過濾後を数える —— 選べない品目まで数えると、現場が
                「4 商品と書いてあるのに 2 つしか無い」と受け取る */}
            {t('ui.productSelector.totalProducts', { count: productsWithPrices.length })}
          </span>
        </footer>

        {/* ⑤ 何が変わった？ —— 底の帯の上に浮かせる（格子・帯を動かさない） */}
        {diffOpen && tplStatus.kind === 'dirty' && (
          <div
            role="dialog"
            data-testid="ps-tpl-diff"
            aria-label={t('ui.productSelector.tpl.diff.title', { name: tplName(tplStatus), n: tplStatus.diffs.length })}
            className="absolute bottom-[45px] left-5 z-[56] hidden max-h-[50vh] w-[28rem] max-w-[calc(100%-2.5rem)] flex-col rounded-xl border border-line bg-surface-card p-3 text-sm shadow-2xl lg:flex"
          >
            <div className="flex h-8 shrink-0 items-center gap-2">
              <h4 className="min-w-0 flex-1 truncate text-xs font-bold text-content">{t('ui.productSelector.tpl.diff.title', { name: tplName(tplStatus), n: tplStatus.diffs.length })}</h4>
              <button type="button" data-testid="ps-tpl-diff-close" onClick={() => setDiffOpen(false)} className="h-7 shrink-0 rounded-md border border-line px-2 text-xs font-semibold text-content hover:bg-surface-hover">
                {t('ui.productSelector.tpl.diff.close')}
              </button>
            </div>
            <ol className="mt-1 min-h-0 flex-1 space-y-0.5 overflow-y-auto text-xs text-content">
              {tplStatus.diffs.map((d, i) => (
                <li key={i} className="flex gap-2 rounded px-1 py-0.5" data-testid={`ps-tpl-diff-${i}`}>
                  <span className="w-5 shrink-0 text-right tabular-nums text-content-secondary">{i + 1}</span>
                  <span className={`min-w-0 flex-1 [overflow-wrap:anywhere] ${d.kind === 'move' ? 'font-semibold' : ''}`}>{diffText(d)}</span>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* 分類を移した結果（移しました・取り消す）。🔴 最高指示 111／D 草稿 1q5KQBbEtZegrNymWk3U9p ⑤:
            道具帯へ差し込むと「外観」釦が押されて動くので、窓の下端中央に浮かべる（地は反転色）。
            格子の面積は縮めない（一画面の契約）。8 秒で消え、× でも閉じる。
            広い画面では底の帯（⑤ 未保存の変更の釦）を隠さないよう帯の上に浮かせる（裁定 201 第 2 期・草稿 #tech） */}
        {moveMsg && (
          <div
            role="status"
            data-testid="ps-move-msg"
            data-no-jump="float"
            className={`pointer-events-auto absolute bottom-1 left-1/2 z-[55] lg:bottom-[41px] flex h-10 max-w-[min(36rem,calc(100%-1rem))] -translate-x-1/2 items-center gap-2 rounded-xl bg-gray-900 pl-4 pr-1 font-semibold text-white text-sm shadow-2xl dark:bg-gray-100 dark:text-gray-900 ${
              moveMsg.kind === 'er' ? 'ring-2 ring-red-500' : ''
            }`}
          >
            <span className="min-w-0 truncate" title={moveMsg.text}>{moveMsg.text}</span>
            {moveMsg.undo && (
              <button
                type="button"
                data-testid="ps-move-undo"
                onClick={() => void undoMove()}
                className="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 font-bold text-sky-300 hover:bg-white/10 dark:text-blue-700 dark:hover:bg-black/10"
              >
                {t('ui.productSelector.recat.undo')}
                <small className="font-medium tabular-nums opacity-70">{moveMsg.left}</small>
              </button>
            )}
            <button
              type="button"
              data-testid="ps-move-close"
              aria-label={t('ui.common.close')}
              onClick={() => setMoveMsg(null)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-lg leading-none opacity-80 hover:bg-white/10 dark:hover:bg-black/10"
            >
              ×
            </button>
          </div>
        )}

        {/* 右クリックの近道 — モードを切り替えずに 1 品だけ直す導線 */}
        {contextTarget && (
          <div
            ref={contextMenuRef}
            role="menu"
            tabIndex={-1}
            aria-label={t('ui.productSelector.menu.title', { name: contextTarget.product.name })}
            className="fixed z-[60] min-w-[190px] rounded-xl border border-line bg-surface-card p-1.5 shadow-2xl"
            style={{
              left: Math.min(contextTarget.x, (typeof window !== 'undefined' ? window.innerWidth : 0) - 210),
              top: Math.min(contextTarget.y, (typeof window !== 'undefined' ? window.innerHeight : 0) - 160),
            }}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-line px-2.5 pb-1 pt-1.5 text-[11px] font-bold text-content-secondary">
              {contextTarget.product.name}
            </div>
            {!salePriceRefs && (
              <button
                type="button"
                role="menuitem"
                onClick={() => startEditingPrice(contextTarget.product.id)}
                className="block w-full rounded-lg px-2.5 py-2 text-left text-sm text-content hover:bg-surface-hover"
              >
                {t('ui.productSelector.menu.editPrice')}
              </button>
            )}
            {operatorId && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  handleToggleFavorite(contextTarget.product.id);
                  closeContextMenu();
                }}
                className="block w-full rounded-lg px-2.5 py-2 text-left text-sm text-content hover:bg-surface-hover"
              >
                {favoritedIds.has(contextTarget.product.id)
                  ? t('ui.productSelector.favoriteRemove')
                  : t('ui.productSelector.favoriteAdd')}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                closeContextMenu();
                handleShowHistory(contextTarget.product.id, e);
              }}
              className="block w-full rounded-lg px-2.5 py-2 text-left text-sm text-content hover:bg-surface-hover"
            >
              {t('ui.productSelector.priceHistory')}
            </button>
            {onProductsChanged && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextTarget.product;
                  closeContextMenu();
                  setRemoveTarget(target);
                }}
                className="mt-1 block w-full rounded-lg border-t border-line px-2.5 py-2 text-left text-sm font-semibold text-amber-700 hover:bg-amber-50 dark:text-amber-300 dark:hover:bg-amber-500/10"
              >
                {t('ui.productSelector.menu.removeOption')}
              </button>
            )}
          </div>
        )}
      </div>

      {/* 「選択肢から外す」の確認。ここでは外さず、押したあとの結果は toast の「元に戻す」で取り消せる。 */}
      {removeTarget && (
        <div role="presentation" onClick={event => event.stopPropagation()}>
          <Modal
            title={t('ui.productSelector.remove.title', { name: removeTarget.name })}
            onClose={closeRemoveDialog}
            closeLabel={t('ui.common.close')}
          >
            <div className="space-y-3 p-4 md:p-6">
              <p className="text-sm text-content">{t('ui.productSelector.remove.body')}</p>
              <p className="text-xs text-content-secondary">{t('ui.productSelector.remove.restoreHint')}</p>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  autoFocus
                  onClick={closeRemoveDialog}
                  disabled={removing}
                  className="rounded-md border border-line bg-surface-card px-4 py-2 text-sm font-semibold text-content hover:bg-surface-hover disabled:opacity-60"
                >
                  {t('ui.productSelector.remove.cancel')}
                </button>
                <button
                  type="button"
                  onClick={() => void confirmRemoveOption()}
                  disabled={removing}
                  className="rounded-md border-[1.5px] border-amber-700 bg-surface-card px-4 py-2 text-sm font-semibold text-amber-700 hover:bg-amber-50 disabled:opacity-60 dark:border-amber-300 dark:text-amber-300 dark:hover:bg-amber-500/10"
                >
                  {t('ui.productSelector.remove.confirm')}
                </button>
              </div>
            </div>
          </Modal>
        </div>
      )}

      {/* Nested read-only history keeps the picker and its input context open. */}
      {historyPopup && (
        <div ref={historyDialogRef} className="product-history-dialog" role="presentation" onClick={event => event.stopPropagation()}>
          <Modal title={t('ui.productHistory.title')} onClose={closeHistory} closeLabel={t('ui.common.close')}>
            {/* 商品管理の右欄と同じ調価履歴（D 稿 DdU9utkG ⑤・裁定 299）。版面と改价の口は変えない */}
            {(() => {
              const target = products.find(product => product.id === historyPopup.productId);
              return <div className="p-4 md:p-6 space-y-4">
                <p className="text-base font-semibold text-content [overflow-wrap:anywhere]">{target?.name || '—'}</p>
                <ProductPriceHistory key={historyPopup.productId} productId={historyPopup.productId}
                  currentBuy={target?.unitPrice ?? null} currentSale={target?.salePrice ?? null} reloadKey={target?.updatedAt ?? ''} />
              </div>;
            })()}
          </Modal>
        </div>
      )}
    </div>
  );
}
