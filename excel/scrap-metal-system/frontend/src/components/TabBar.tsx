// a11y: 残存する jsx-a11y 警告は意図的に許容 — dnd-kit ドラッグ&ドロップ領域のため、div クリックの機械的変換は挙動を壊すリスクがある。
import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { SlipTabState } from '../types';
import TabContextMenu from './TabContextMenu';
import FieldForceDeleteDialog from './FieldForceDeleteDialog';
import { useAuthStore } from '../stores/useAuthStore';
import {
  getVisualState, getLockedStateFace, isLockedVisualState, isSaleTab, type TabVisualState,
} from '../utils/slipTabState';
import { useI18n } from '../i18n/useI18n';
import {
  wheelToHorizontalScroll, hasMoreTabsToTheRight, hasMoreTabsToTheLeft, pageScrollTarget,
  tabScrollbarGeometry, thumbDragToScrollLeft,
} from '../utils/tabTrackScroll';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useOrderLayoutStore } from '../stores/useOrderLayoutStore';
import { canChangeOrderLayout } from '../utils/orderLayout';
import { useEntrySkinStore } from '../stores/useEntrySkinStore';
import { useScaleMeterColorStore } from '../stores/useScaleMeterColorStore';
import { finishedTabIds } from '../utils/finishedTabs';
import SlipTypeBadge from './SlipTypeBadge';
import FieldTabBadge, { FieldHandoverChip, FieldTabChip } from './FieldTabBadge';
import { isPcOriginField } from '../utils/fieldHandover';
import OrderListDrawer from './OrderListDrawer';
import { splitGroupOf } from '../utils/slipSplit';
import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import { orderTabCopy } from '../utils/orderTabCopy';
import { saleAccountingFace } from '../utils/saleAccountingFace';
import SaleAccountingBadge from './SaleAccountingBadge';
import PendingConfirmChip from './PendingConfirmChip';
import OrderShortcutCaps from './OrderShortcutCaps';
import SlipViewPrefsMenu from './SlipViewPrefsMenu';
import OrderShortcutSettingsDialog from './OrderShortcutSettingsDialog';
import { useOrderShortcuts } from '../hooks/useOrderShortcuts';
import { ORDER_SHORTCUT_EVENT, newTabButtonTitle } from '../utils/orderShortcuts';
import { useOrderShortcutStore } from '../stores/useOrderShortcutStore';
import { PUBLIC_TREND_PATH } from '../navConfig';
import { toast } from 'sonner';
import { pendingBadgeKey } from '../utils/pendingConfirm';
import { currentVisit, hhmm } from '../utils/secondWeigh';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { clearTabBlock, requestClearTab } from '../utils/clearTabSignal';
import { truckWaiting } from '../utils/scaleTruckEntry';
import { buildTabDupMap, plateDetailParts, tabIdentityTitle, tabNameFallback } from '../utils/tabIdentity';
import {
  TAB_MAX_W, TAB_MIN_W, centerScrollTarget, offscreenSide, planBlankFold, splitBlankTabs, tabCapacity, type OffscreenSide,
} from '../utils/tabBarLayout';
import { isForcedPrintTab } from '../utils/forcePrint';
import { tabPrintBadge, usePrintCueStore, type TabPrintBadge } from '../stores/usePrintCueStore';
import '../styles/print-cue.css';
import { ORDER_STATUS_POP, type OrderStatusAlert } from '../utils/counterTerminals';
import SlipAfterChangeDialog from './SlipAfterChangeDialog';
import type { AfterChangeMode } from '../utils/slipAfterChange';
import { counterTabBadgeView, type TabBadgeView } from '../utils/counterTabBadge';

type Translate = ReturnType<typeof useI18n>['t'];

/**
 * タブ軌道の高さ。**一行固定**（大王の裁定 2026-09-16）。
 *
 * <p>以前は取っ手で 48〜200px に広げられ、広げると折返して多段になった。
 * 多段は「+ が縦スクロールで見えなくなる」「+ がタブの間に浮く」という穴を連れてきたうえ、
 * 実際の使い方は常に一行だったので、取っ手ごと外した。
 * 溢れたタブは横に送って辿る（右端に貼り付く + と、右の「全部の注文」一覧が出口）。</p>
 */
const TAB_TRACK_H = 56;

/**
 * タブ 1 枚の最小幅 `TAB_MIN_W`（utils/tabBarLayout）。好みの幅から**ここまでは縮んで**一行に収め、
 * それでも入らないときだけ横に送る（Chrome と同じ順）。
 *
 * <p>数字は 1366px 幅の画面で実測して決めた（軌道 1032px − + の 54px = 978px）:
 * 260px → 3 枚で溢れる / 200px → 4 枚（5 枚目は 195px が要るので入らない）/
 * <b>190px → 5 枚</b> / 160px → 6 枚だが顧客名が 1〜2 文字になる。
 * 190px は「買取」札 + 車号 + 顧客名 3 文字 + × が残る下限。大王裁定 2026-09-16。</p>
 */

/** 標籤どうしの間隔（`gap-x-1`）。最小幅で何枚並ぶかを数えるときに使う */
const TAB_GAP_PX = 4;
/** 「＋N 空白」が軌道で取る幅（胶囊 ≈100px ＋間隔）。畳む枚数を決めるときだけ使う */
const BLANK_PILL_RESERVE_PX = 112;

const sameIdSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every(id => b.has(id));

// ── Visual State System ──
// 判定そのものは utils/slipTabState に置く（フォーム側と共用し、純関数として試験するため）。
// ここに残すのは配色とラベル — 見た目の都合だけ。

/**
 * State → accent color (bottom bar + status label)。
 *
 * <p><b>全系統唯一の状態色マッピング（配色憲法⑤ docs/DESIGN-color-system.md:19-21）。</b>
 * 同名の状態を出す画面はここから引くこと — SlipForm の状態スタンプもこれを使う。
 * 新しい状態を足すときは「まずこの正本を直してから消費側へ」。</p>
 */
export const STATE_COLORS: Record<TabVisualState, { light: string; dark: string }> = {
  empty:     { light: 'transparent', dark: 'transparent' },
  partial:   { light: '#7c3aed', dark: '#a78bfa' }, // violet
  // slate — 下書き保存ボタン(bg-slate-500)と同系色。この UI で「まだ伝票ではない」を表す色
  drafted:   { light: '#475569', dark: '#94a3b8' },
  ready:     { light: '#0891b2', dark: '#22d3ee' },  // cyan
  saved:     { light: '#2563eb', dark: '#60a5fa' },  // blue
  modified:  { light: '#ea580c', dark: '#fb923c' },  // orange
  printed:   { light: '#4f46e5', dark: '#818cf8' },  // indigo
  confirmed: { light: '#16a34a', dark: '#4ade80' },  // green
  saleUnconfirmed: { light: '#4f46e5', dark: '#818cf8' }, // indigo
  saleConfirmed:   { light: '#16a34a', dark: '#4ade80' }, // green
  // 作廃 — 破壊/負を表す赤（配色憲法②の語義に一致）。以前は状態そのものが無く、
  // 作廃伝票がタブでもフォームでも「入力中」に見えていた
  void:      { light: '#dc2626', dark: '#fca5a5' },  // red
};

/**
 * 完了したタブは「後ろへ下がる」（大王の裁定 2026-08-08）。
 *
 * <p>かつて記帳済と新規の視覚差は <b>下辺 2.5px のバーと点滅するピルだけ</b>で、
 * 面としての差は 0 だった。そのため印刷・記帳の済んだ伝票を「まだ入力できる画面」と
 * 誤認して触りに行き、押しても動かないことで初めて気づく — という事故が続いた。</p>
 *
 * <p><b>色は足さず、引く。</b> 済んだタブの文字と地を沈めると、
 * 相対的に「使えるタブ」が前に出る。探しているのは常に使えるタブの方なので、
 * 視線がそちらへ吸われるのが正しい誘導になる（強調して認識させるのは逆方向）。</p>
 */
function isDoneState(state: TabVisualState): boolean {
  return isLockedVisualState(state);
}

/** Keep the shared state hue, but give its small label enough contrast on this
 * worksheet. The original accent still owns dots, stripes and form stamps. */
export function tabStatusTextColor(accentColor: string, isDark: boolean): string {
  if (accentColor === 'transparent') return accentColor;
  const mix = isDark ? 0.18 : 0.22;
  const target = isDark ? 255 : 0;
  const channels = [1, 3, 5].map(start => {
    const value = parseInt(accentColor.slice(start, start + 2), 16);
    return Math.round(value * (1 - mix) + target * mix).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

function getVisualStyles(state: TabVisualState, isActive: boolean, isDark: boolean) {
  const colorPair = STATE_COLORS[state];
  const accentColor = isDark ? colorPair.dark : colorPair.light;
  const done = isDoneState(state);
  const labelColor = tabStatusTextColor(accentColor, isDark);

  // 色を持つのは「未保存」（＝保存しに行け）と「作廃」（＝破壊済み）だけ。
  // 録入中／可保存／保存済／記帳済は**動作を求めない**ので中性（2026-09-17 信号清点）。
  // 状態色そのもの（STATE_COLORS）は正本のまま — 下線・スタンプ・他画面は今までどおり引ける。
  const emphasized = state === 'modified' || state === 'void';
  const labelStyle = !emphasized
    ? undefined as Record<string, string> | undefined
    : done
      ? { color: labelColor }
      : { color: labelColor, backgroundColor: isDark ? `${accentColor}18` : `${accentColor}12` };
  const quietLabel = emphasized || state === 'empty' ? '' : done ? 'border border-line text-content-tertiary' : 'bg-surface-alt text-content-secondary';

  if (isActive) {
    return {
      // アクティブでも、済んだタブは文字を一段落とす（影も外して「平ら」にする）
      tab: done
        ? 'bg-surface-content text-content-secondary'
        : 'bg-surface-content text-content shadow-sm',
      tabStyle: undefined as Record<string, string> | undefined,
      accentColor,
      labelBg: quietLabel || (done ? 'border border-line' : ''),
      labelStyle,
    };
  }
  return {
    tab: done
      ? 'text-content-tertiary hover:bg-surface-hover'
      : 'text-content hover:bg-surface-hover',
    // 非アクティブで済んだタブは地をさらに沈める（0.85 → 0.45）
    tabStyle: { backgroundColor: `rgb(var(--card-alt) / ${done ? 0.45 : 0.85})` },
    accentColor,
    labelBg: quietLabel || (done ? 'border border-line' : ''),
    labelStyle,
  };
}

/**
 * <p>React の外なので {@link useI18n} を呼べない。呼び出し側（描画側）から t を渡す。
 * ロック状態の呼び名は `slipTabState` の正本（`getLockedStateFace`）が持ち続ける —
 * 「呼び名の正本は 1 か所」を崩さないため、ここでは訳し直さない。</p>
 */
function getVisualLabel(state: TabVisualState, t: Translate): string {
  const lockedFace = getLockedStateFace(state);
  if (lockedFace) return lockedFace.tabLabel;
  switch (state) {
    case 'partial':   return t('ui.tab.state.partial');
    // 「保存済」(伝票番号あり)と紛らわしくないよう、番号の無い保存は「下書き」と呼ぶ
    case 'drafted':   return t('ui.common.draft');
    case 'ready':     return t('ui.tab.state.ready');
    case 'saved':     return t('ui.tab.state.saved');
    case 'modified':  return t('ui.tab.state.modified');
    default: return '';
  }
}

function getDocumentLabel(tab: SlipTabState, t: Translate): string {
  return saleAccountingFace(tab)?.printedLabel ?? getVisualLabel(getVisualState(tab), t);
}

// ── Tab Component ──

interface TabBarProps {
  tabs: SlipTabState[];
  tabOrder: string[];
  activeTabId: string;
  onSelectTab: (tabId: string) => void;
  onAddTab: () => void;
  onCloseTab: (tabId: string) => void;
  onCloseOthers: (tabId: string) => void;
  onCloseAll: () => void;
  onReorder: (newOrder: string[]) => void;
  onCopyTab: (tabId: string) => void;
  /** 右クリック「整張を複製」（無ければ項目を出さない） */
  onCopyFullTab?: (tabId: string) => void;
  onCopyActiveTab?: () => void;
  onRefreshTab: (tabId: string) => void;
  onOpenDrafts?: () => void;
  /** 済んだ伝票（印刷済・記入済・作廃）のタブだけを閉じる（Q-20260927-05）。済んだタブがある間だけ釦を出す */
  onCloseFinished?: () => void;
  /** 済んでから一定時間後に自動で閉じるか（この PC の設定）。「すべての伝票」の下で切り替える */
  autoCloseFinished?: boolean;
  onToggleAutoCloseFinished?: (on: boolean) => void;
  /** 道具の胶囊に置く「本日の出納帳」「現金補充」（Q-20260927-04）。API を呼ぶので頁側で組んで渡す */
  ledgerChip?: ReactNode;
  /** OCR・外場の格。☰ の一覧のいちばん上に出す（大王 2026-11-07 問答卡・220 の「☰ の左」を覆す）。頁の表には出さない */
  rowNotice?: ReactNode;
  /** OCR・外場に知らせがあるとき ☰ の角に点を灯す（黄＝問題・青＝営業前）。点は釦の上に重ねるだけで何も動かさない（裁定 111） */
  menuAlert?: OrderStatusAlert | 'yard';
  /** ☰ の一覧の格の下に置く区（来場カメラの来車・裁定 256〔仮番〕）。中身が null なら何も出ない */
  menuSection?: ReactNode;
  /** 入力の記録（クリアで消えた入力）を開く。⚠️ モバイル行とデスクトップ行の**両方**に出すこと —
   *  伝票フォーム側の道具置き場は `hidden md:flex` で小さい画面には無い */
  onOpenHistory?: () => void;
}

const MENU_ALERT_KEY = {
  warn: 'ui.tab.toolsMenuAlertWarn', pre: 'ui.tab.toolsMenuAlertPre', yard: 'ui.tab.toolsMenuAlertYard',
} as const;

interface SortableTabProps {
  /** 切り離した伝票のまとまりでの番号（元のタブが 1）。普通のタブは null */
  splitNo: number | null;
  tab: SlipTabState;
  isActive: boolean;
  dupInfo: { index: number } | null;
  /**
   * 🔴 この伝票が<b>いま iPad（証件カメラ・OCR）を握っている</b>（大王 2026-09-20）。
   *
   * <p>大王の原話:「我可能我光看标签我就不知道是哪个标签现在之内利用这个摄像头、
   * 利用这个客户 OCR 系统」。受付は PC 1 台につき同時に 1 件しか走らないので、
   * <b>一行のタブバー全体で最大 1 枚</b>にしか立たない。</p>
   */
  holdsCounterDevice: boolean;
  /** 🟢 この伝票の客の署名が届き、まだ受け取っていない（大王 2026-09-26） */
  counterSigned: boolean;
  /** 🔵 客が明細を確認した・印刷待ち／🟢 販売で印刷済みの後に確認（大王 2026-10-13 方案 B） */
  printCue: TabPrintBadge | null;
  /** 🔴 iPad の客の様子の角標（赤＝要去帮・橙＝停太久・緑＝客已确认）。OCR iPad 流程改版 第②便 */
  counterBadge: TabBadgeView | null;
  onSelect: () => void;
  onClose: (e: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent) => void;
  /** 外場のタブの「…」（右クリックと同じメニュー） */
  onMore: (e: React.MouseEvent) => void;
}

function SortableTab({ tab, isActive, splitNo, dupInfo, holdsCounterDevice, counterSigned, printCue, counterBadge, onSelect, onClose, onContextMenu, onMore }: SortableTabProps) {
  const { t } = useI18n();
  const {
    attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging,
  } = useSortable({ id: tab.id });

  const isDark = useLayoutStore(s => s.resolvedTheme === 'dark');
  const vs = getVisualState(tab);
  // 外場が持つ来場の札（外場から来た来場）。PC から回した伝票は PC のもの —— 外場の札・赤・「…」を出さず、「買取」札の席の「⇢外場」札だけ
  const fieldOwned = !!tab.fieldWork && !isPcOriginField(tab);
  const handedOver = isPcOriginField(tab) && tab.fieldWork!.discardedAt === undefined;
  const showPulse = vs === 'ready' || vs === 'modified';
  const statusStyle = getVisualStyles(vs, isActive, isDark);
  const accountingFace = saleAccountingFace(tab);
  const documentStyle = accountingFace?.printedLabel ? getVisualStyles('printed', isActive, isDark) : statusStyle;
  // 選ばれていない「入力中」は状態語を出さない（幅を名前へ譲る。選択中だけが状態語を持つ）。
  // 未保存（橙）・済み・作廃など動作や終わりを伝える語は、選択の有無にかかわらず残す。
  const fullLabel = getDocumentLabel(tab, t);
  // 「⏸ 第2回待ち」（V179）は状態札の場所を借りる —— 選ばれていない標签でも出す（客を待っている印）
  const waitLabel = tab.pendingWait ? t('secondWeigh.tabChip', { n: tab.pendingWait.round, time: hhmm(tab.pendingWait.at) }) : '';
  // 待ちの客が戻って続けて入れている間は「▶ 第 N 回 来店 HH:MM」（大王 2026-12-05 草稿 v1: 戻ったのに「待ち」のままにしない）
  const visitLabel = !waitLabel && tab.visitAt && !tab.savedSlipId && !tab.draftMoved
    ? t('secondWeigh.tabChipHere', { n: currentVisit(tab), time: hhmm(tab.visitAt) }) : '';
  // 大秤の「皮重待ち 5,620」（裁定 215 ⑧）も同じ場所を借りる。2 回目を待っている単へ戻る目印
  const scaleWait = !waitLabel ? truckWaiting(tab.items, tab.slipType === 'SALE') : null;
  const scaleWaitLabel = scaleWait ? t(scaleWait.field === 'gross' ? 'scale.tabWait.gross' : 'scale.tabWait.tare', { value: scaleWait.text }) : '';
  const label = waitLabel || scaleWaitLabel || visitLabel || (!isActive && vs === 'partial' ? '' : fullLabel);
  // 強制印刷した伝票の印 ①（標签 2 行目の橙「署名なし」・大王 2026-10-14 草稿 D 採用）
  const forcedPrint = isForcedPrintTab(tab);
  const plateDetail = tab.customerName ? { region: '', rest: '' } : plateDetailParts(tab);
  const tabTitle = [tab.plateNo, tab.customerName || tabNameFallback(tab), fullLabel, forcedPrint ? t('slip.forcePrint.badge') : null, accountingFace?.label, t(isSaleTab(tab) ? 'slipType.sale' : 'slipType.purchase'), handedOver ? t('fieldHandover.tabBadge') : null].filter(Boolean).join(' · ');

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : isActive ? 10 : 1,
    opacity: isDragging ? 0.8 : 1,
    ...statusStyle.tabStyle,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      data-tab-state={vs}
      data-tab-done={isDoneState(vs) || undefined}
      // 選択色は取引区分で決まる（買取＝青／販売＝橙、entry-shell.css）。判定は CSS 側。
      // ⚠️ `data-slip-type` は札（SlipTypeBadge）と区分スイッチが使っている名前。根に同名を
      //    付けると `[data-slip-type=…]` で札を探す既存コードが根を先に拾う（試験が実際に赤くなった）
      data-tab-id={tab.id}
      data-tab-slip-type={tab.slipType}
      data-field-tab={fieldOwned ? '' : undefined}
      data-field-discarded={fieldOwned && tab.fieldWork?.discardedAt !== undefined ? '' : undefined}
      data-tab-waiting={tab.pendingWait ? '' : undefined}
      className={`
        chrome-tab entry-tab group relative flex items-center w-full h-11
        rounded-t-lg cursor-pointer select-none
        transition-all duration-150
        ${statusStyle.tab}
        ${isActive ? 'chrome-tab-active' : ''}
        ${tab.hasError ? 'accent-red-bg accent-red' : ''}
        ${isDragging ? 'shadow-lg scale-[1.02]' : ''}
      `}
    >
      {/* Bottom status color bar — Chrome style */}
      {statusStyle.accentColor !== 'transparent' && (
        <div
          className="entry-tab__state-line absolute bottom-0 left-2 right-2 h-[2.5px] rounded-t-sm"
          style={{ backgroundColor: statusStyle.accentColor }}
        />
      )}

      {/* 選択と閉じるを同級のボタンに分ける。Enter/Space で選べ、× は選択やドラッグを始めない。 */}
      <button
        ref={setActivatorNodeRef}
        type="button"
        {...attributes}
        {...listeners}
        onClick={onSelect}
        onContextMenu={onContextMenu}
        aria-pressed={isActive}
        aria-label={tabTitle}
        title={tabTitle}
        className="entry-tab__select flex h-full flex-1 min-w-0 items-center gap-2 pl-3 pr-1 text-left rounded-t-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400"
      >
        {/* Tab title */}
        <span className={`entry-tab__title text-[15px] truncate flex-1 min-w-0 flex items-center gap-2 ${isActive ? 'font-semibold' : 'font-medium'}`}>
          {splitNo != null && (
            <span data-testid="tab-split-no" title={t('slip.split.tabNo', { n: splitNo })} aria-label={t('slip.split.tabNo', { n: splitNo })}
              className="shrink-0 inline-flex items-center justify-center w-[18px] h-[18px] rounded-full bg-[#0071e3] text-white text-[12px] font-bold">{splitNo}</span>
          )}
          {fieldOwned && <FieldTabChip callNumber={tab.fieldWork?.callNumber} />}
          {/* 外場の標签は収購しか来ない。「外場」札が先頭を取るので「買取」札は省き、名前へ幅を譲る（D 草稿: 名前は約 50px 残す） */}
          {/* 「外場へ回す」の後: 「買取」札の席を蓝框「⇢外場」札へ替える（回すのは仕入だけ・名前は動かさない＝裁定 111・D 草稿 Q9BCWm 案 1） */}
          {handedOver
            ? <FieldHandoverChip />
            : !(fieldOwned && !isSaleTab(tab)) && <SlipTypeBadge slipType={tab.slipType} compact />}
          {/* 🔴 iPad を握っている 1 枚（大王 2026-09-20）。幅は 16px + gap —— タブバーは
              常に一行（裁定 2026-09-16）なので、字を持つ札ではなく印にしてある。
              色は「交給 iPad」の釦と同じ青系（同じ道具を指す印は同じ色）。 */}
          {/* 角標は iPad の印の右上へ 8px で重ねる（印の外寸 16px のまま＝幅は変わらない・裁定 111）。
              客が確認した後や iPad が切れた後は iPad を握っていなくても、角標の付いた 1 枚にだけ印が出る */}
          {(holdsCounterDevice || counterBadge) && (
            <span
              className="entry-tab__counter-device relative shrink-0 inline-flex items-center accent-blue"
              title={counterBadge ? t(counterBadge.titleKey, counterBadge.titleParams) : t('counterStrip.holdsDevice')}
              aria-label={counterBadge ? t(counterBadge.titleKey, counterBadge.titleParams) : t('counterStrip.holdsDevice')}
              data-counter-badge={counterBadge?.tone}
            >
              <svg aria-hidden="true" className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
                <path d="M6 2.5A1.5 1.5 0 014.5 4v12A1.5 1.5 0 006 17.5h8a1.5 1.5 0 001.5-1.5V4A1.5 1.5 0 0014 2.5H6zM6 4h8v12H6V4zm4 10.25a.75.75 0 100 1.5.75.75 0 000-1.5z" />
                <path d="M4.5 4A1.5 1.5 0 016 2.5h8A1.5 1.5 0 0115.5 4v12a1.5 1.5 0 01-1.5 1.5H6A1.5 1.5 0 014.5 16V4z" fillOpacity="0" />
              </svg>
              {counterBadge && (
                <span
                  key={`${counterBadge.tone}:${counterBadge.titleKey}`}
                  aria-hidden="true"
                  data-testid="tab-counter-badge"
                  className={`entry-tab__counter-badge entry-tab__counter-badge--${counterBadge.tone}`}
                >
                  {counterBadge.tone === 'green' && '✓'}
                </span>
              )}
            </span>
          )}
          {counterSigned && (
            <span
              className="entry-tab__counter-signed shrink-0 inline-flex items-center gap-0.5 text-[12px] font-bold text-emerald-700 dark:text-emerald-400"
              data-testid="tab-counter-signed"
            >
              <span aria-hidden="true">✓</span>{t('ipadJump.tab.signed')}
            </span>
          )}
          {vs === 'empty' ? (
            <span className="font-normal">{t('ui.tab.newSlip')}</span>
          ) : (
            <>
              {dupInfo && (
                <span
                  data-testid="tab-dup-index"
                  className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded border border-line text-xs font-bold text-content leading-none"
                >
                  {dupInfo.index}
                </span>
              )}
              {/* 取引の向き（F8-B1）。状態色（modified の橙）とは軸が別なので、
                  底部のステータスバーではなくタイトル内で示す。 */}
              {tab.plateNo && (
                // 车号は札にせず太字の数字だけ（订单标签・纯色方案 2026-10-06）。色は標籤の字色に従う（CSS）
                <span className="entry-tab__plate inline-flex items-center text-sm font-mono font-bold leading-tight shrink-0">
                  {tab.plateNo}
                </span>
              )}
              {tab.customerName && (
                <span className="entry-tab__customer truncate">{tab.customerName}</span>
              )}
              {/* 名前が無い間は、名前の位置に車牌の詳細（大王 2026-10-24: 同じ「12」が 2 台いても見分ける）。
                  狭いときは地名から省く — 折り返した地名は 2 行目へ落ちて見えなくなる（entry-shell.css） */}
              {plateDetail.region || plateDetail.rest ? (
                <span className="entry-tab__plate-detail" data-testid="tab-plate-detail">
                  {plateDetail.rest && <span className="entry-tab__plate-detail-rest">{plateDetail.rest}</span>}
                  {plateDetail.region && <span className="entry-tab__plate-detail-region">{plateDetail.region}</span>}
                </span>
              ) : null}
              {!tab.plateNo && !tab.customerName && (
                <span className="opacity-50">{t('ui.tab.placeholderTyping')}</span>
              )}
            </>
          )}
        </span>

        {/* Status label — pill with adaptive accent color。
            記帳済の点滅(tab-confirmed-blink)は廃止した: 「完了＝もう触らなくていい」の合図なのに
            点滅は注意を引き寄せる＝意味が逆。加えてグロー色が light/dark 共通の dark 値で、
            明色テーマでは浮いていた。 */}
        {(label || accountingFace || fieldOwned || forcedPrint || printCue) && <span className="inline-flex items-center gap-2">
          {fieldOwned && <FieldTabBadge field={tab.fieldWork!} slipStatus={tab.slipStatus} />}
          {forcedPrint && (
            <span data-testid="tab-force-print" className="shrink-0 rounded border border-[#c2410c] bg-white px-1.5 py-0.5 text-[12px] font-bold text-[#c2410c] dark:bg-orange-950 dark:text-orange-200">
              {t('slip.forcePrint.badge')}
            </span>
          )}
          {label && (
            <span
              className={`entry-tab__status shrink-0 inline-flex items-center gap-1.5 text-[13px] font-semibold px-2 py-0.5 rounded ml-0.5 ${waitLabel || scaleWaitLabel ? 'entry-tab__wait' : documentStyle.labelBg}`}
              style={waitLabel || scaleWaitLabel ? undefined : documentStyle.labelStyle}
              data-testid={waitLabel ? 'tab-second-weigh' : scaleWaitLabel ? 'tab-scale-wait' : visitLabel ? 'tab-visit-here' : undefined}
            >
              {showPulse && !waitLabel && !scaleWaitLabel && (
              <span
                aria-hidden="true"
                className="block w-1.5 h-1.5 rounded-full animate-pulse motion-reduce:animate-none"
                style={{ backgroundColor: statusStyle.accentColor }}
              />
              )}
              {label}
            </span>
          )}
          <SaleAccountingBadge face={accountingFace} />
          {/* 印刷待ち（青・出た瞬間に 3 回跳ねる）／確認済（緑）。裁定どおり<b>2 段目</b>の状態札（「入力中」）の隣 ——
              1 段目の車号の前に置くと車号・客名を右へ押し、狭い非選択タブで名前が消えた（D 目視 2026-10-14） */}
          {printCue && (
            <span className="entry-tab__print-cue" data-badge={printCue} data-testid="tab-print-cue">
              {t(printCue === 'waiting' ? 'slip.printCue.tabWaiting'
                : printCue === 'backgroundPrinted' ? 'slip.printCue.tabBackgroundPrinted'
                  : printCue === 'backgroundFailed' ? 'slip.printCue.tabBackgroundFailed'
                    : printCue === 'backgroundAttention' ? 'slip.printCue.tabBackgroundAttention' : 'slip.printCue.tabConfirmed')}
            </span>
          )}
        </span>}
      </button>

      {/* 処理が終わっていない確認の小標（Q-20261008-10）。押すとこの標签へ移り、「あとで」にした確認を開き直す。
          ボタンの中にボタンは置けないので、標签の外に並べる。 */}
      {tab.pendingConfirm && (
        <button
          type="button"
          data-testid="tab-pending-badge"
          data-kind={tab.pendingConfirm}
          onClick={() => { onSelect(); useSlipTabStore.getState().requestConfirmReopen(tab.id); }}
          title={t(pendingBadgeKey(tab.pendingConfirm))}
          className="entry-tab__pending shrink-0 mr-1 whitespace-nowrap rounded-full border border-[#b25000] bg-white px-2 py-0.5 text-xs font-bold text-[#b25000] focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          {t(pendingBadgeKey(tab.pendingConfirm))}
        </button>
      )}

      {fieldOwned && (
        <button
          type="button"
          onClick={onMore}
          data-testid="field-tab-more"
          className="entry-tab__more shrink-0 w-8 h-8 rounded flex items-center justify-center text-content-secondary hover:bg-surface-hover hover:text-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
          title={t('fieldForce.more')}
          aria-label={t('fieldForce.more')}
          aria-haspopup="menu"
        >
          <svg aria-hidden="true" className="w-4 h-4" viewBox="0 0 16 16" fill="currentColor"><circle cx="3" cy="8" r="1.4" /><circle cx="8" cy="8" r="1.4" /><circle cx="13" cy="8" r="1.4" /></svg>
        </button>
      )}

      {/* × は常時表示。未保存の状態点と、閉じる操作を同じ形にしない。 */}
      <button
        type="button"
        onClick={onClose}
        className="entry-tab__close shrink-0 w-8 h-8 mr-1 rounded flex items-center justify-center text-content-secondary hover:bg-surface-hover hover:text-content transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400"
        title={t('ui.tab.closeThisTab')}
        aria-label={`${t('ui.tab.closeThisTab')} · ${tabTitle}`}
      >
        <svg aria-hidden="true" className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 8.707l3.646 3.647.708-.707L8.707 8l3.647-3.646-.707-.708L8 7.293 4.354 3.646l-.707.708L7.293 8l-3.646 3.646.707.708L8 8.707z" />
        </svg>
      </button>
    </div>
  );
}

/** 強制削除の対象: 外場のタブで、まだ「外場で削除」になっていないもの */
const forceDeletable = (tab: SlipTabState | undefined) => !!tab?.fieldWork && !isPcOriginField(tab) && tab.fieldWork.discardedAt === undefined;

const REFILL_OPEN = ".cash-refill-chip__face[aria-expanded='true']";

export default function TabBar({
  tabs,
  tabOrder,
  activeTabId,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onCloseOthers,
  onCloseAll,
  onReorder,
  onCopyTab,
  onCopyFullTab,
  onRefreshTab,
  onOpenDrafts,
  onOpenHistory,
  onCloseFinished,
  autoCloseFinished,
  onToggleAutoCloseFinished,
  ledgerChip,
  rowNotice,
  menuSection,
  menuAlert = null,
}: TabBarProps) {
  const { t, locale } = useI18n();
  const copy = orderTabCopy(locale);

  /**
   * 🔴 いま iPad を握っている伝票タブ（大王 2026-09-20）。
   *
   * <p>店（{@link useCounterDeviceStore}）は PC につき 1 本の輪詢しか持たないので、
   * タブが何枚開いていても問い合わせは増えない。<b>この値が手元のどのタブとも
   * 一致しないとき（別の PC から起こされた受付）は、どのタブにも印を付けない</b> ——
   * 自分のものでない受付をこちらの伝票が名乗ることになる。</p>
   */
  const deviceHolderTabId = useCounterDeviceStore((s) => s.state?.live?.pcTabKey ?? null);
  const tabBadgeWire = useCounterDeviceStore((s) => s.state?.tabBadge);
  const counterBadge = useMemo(() => counterTabBadgeView(tabBadgeWire), [tabBadgeWire]);
  /** 署名が届いて未受取のタブ（改行区切り。配列を返すと毎回別物になり描き直しが止まらない） */
  const printCueByTab = usePrintCueStore((s) => s.byTab);
  const backgroundPrintByTab = usePrintCueStore((s) => s.background);
  const signedTabIds = useCounterDeviceStore(
    (s) => (s.state?.arrivals ?? []).map((a) => a.pcTabKey ?? '').join('\n'));
  const orderedTabs = tabOrder
    .map(id => tabs.find(t => t.id === id))
    .filter((t): t is SlipTabState => t !== undefined);
  const finishedCount = finishedTabIds(orderedTabs).length;

  // 空白の「新規伝票」: 入るなら普通に並べ、最小幅でも溢れるときだけ最右から「＋N 空白」へ畳む
  //（大王 2026-10-24 屏 B。選択中・iPad を握る標籤・署名が届いた標籤は畳まない）
  const pinnedIds = new Set<string>(signedTabIds.split('\n').filter(Boolean));
  if (deviceHolderTabId) pinnedIds.add(deviceHolderTabId);
  if (counterBadge) pinnedIds.add(counterBadge.tabId);
  const blankInputs = orderedTabs.map(tab => ({ tab, id: tab.id, isBlank: getVisualState(tab) === 'empty' }));
  const [foldedIds, setFoldedIds] = useState<ReadonlySet<string>>(() => new Set());
  const { shown: shownTabs, merged: blankTabs } = splitBlankTabs(blankInputs, activeTabId, pinnedIds, foldedIds);
  const shownIds = shownTabs.map(x => x.id);
  const shownKey = shownIds.join('|');
  const holderTab = deviceHolderTabId ? orderedTabs.find(tab => tab.id === deviceHolderTabId) : undefined;

  const [listOpen, setListOpen] = useState(false);
  const [blankOpen, setBlankOpen] = useState(false);
  /** 一覧の置き場（胶囊の真下・右端揃え。画面の外へはみ出させない） */
  const [blankListPos, setBlankListPos] = useState<{ top: number; left: number } | null>(null);
  const blankListRef = useRef<HTMLDivElement>(null);
  const blankPillRef = useRef<HTMLButtonElement>(null);
  /** 一覧を畳むときは焦点を胶囊へ返す（Esc・選択・全部閉じる、どれでも body へ落とさない） */
  const toggleBlank = () => {
    if (blankOpen) { setBlankOpen(false); return; }
    const rect = blankPillRef.current?.getBoundingClientRect();
    if (rect) {
      const listW = 288; // w-72
      setBlankListPos({ top: rect.bottom + 4, left: Math.max(8, Math.min(rect.right - listW, window.innerWidth - listW - 8)) });
    }
    setBlankOpen(true);
  };
  const closeBlank = useCallback(() => {
    setBlankOpen(false);
    blankPillRef.current?.focus({ preventScroll: true });
  }, []);
  /** iPad を握る標籤が軌道の外のどちら側か（外のときだけ端に「iPad：車号」の印を出す） */
  const [holderOff, setHolderOff] = useState<OffscreenSide>(null);
  const holderIdRef = useRef<string | null>(null);
  holderIdRef.current = deviceHolderTabId;
  const allOrdersRef = useRef<HTMLButtonElement>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; tabId: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  /**
   * 畳むかどうかを決めるのは<b>標籤を開いた／閉じた瞬間だけ</b>（並べ替え・切替・打鍵・窓の伸縮では決め直さない）。
   * 決め直すたびに空白が出入りすると、見ている標籤が横へずれる（最高指示 111）。
   */
  const tabSetKey = [...tabOrder].sort().join('|');
  const foldInputRef = useRef({ blankInputs, activeTabId, pinnedIds });
  foldInputRef.current = { blankInputs, activeTabId, pinnedIds };
  useLayoutEffect(() => {
    const track = scrollRef.current;
    const width = track?.clientWidth ?? 0;
    // 幅 0 ＝手機・未配置。数えられないので畳まない（一覧と「すべての伝票」が出口）
    let next: ReadonlySet<string> = new Set();
    if (track && width > 0) {
      const plus = parseFloat(getComputedStyle(track).getPropertyValue('--new-tab-slot')) || 0;
      const { blankInputs: inputs, activeTabId: active, pinnedIds: pinned } = foldInputRef.current;
      next = planBlankFold(inputs, active, pinned,
        tabCapacity(width, plus, TAB_GAP_PX), tabCapacity(width, plus + BLANK_PILL_RESERVE_PX, TAB_GAP_PX));
    }
    setFoldedIds(prev => (sameIdSet(prev, next) ? prev : next));
  }, [tabSetKey]);
  // 畳んだ空白を選んだら、その標籤はもう畳まない（離れた瞬間にまた消えると居場所が跳ぶ）
  useEffect(() => {
    setFoldedIds(prev => {
      if (!prev.has(activeTabId)) return prev;
      const next = new Set(prev);
      next.delete(activeTabId);
      return next;
    });
  }, [activeTabId]);
  const railRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const thumbDragRef = useRef<{ startX: number; startScrollLeft: number } | null>(null);

  /**
   * 「右にまだタブがある」を軌道の印として書く。
   *
   * <p>ネイティブのスクロールバーを隠した（Windows では場所を取って列が跳ねる）ので、
   * まだ続きがあることを伝えるのはこの印だけ。state は経由しない —
   * 1 ノッチごとに再描画する値ではないから。</p>
   *
   * <p>⚠️ <b>寸法の監視はこの下の effect が持つ ResizeObserver 1 本に相乗りする。</b>
   * 自前でもう 1 本立てると同じ要素を二重に観測することになり、
   * 「unmount で観測をやめる」を見ている既存の試験が実際に赤くなる（2026-09-16 実測）。</p>
   */
  const syncMoreRight = useCallback(() => {
    const track = scrollRef.current;
    if (!track) return;
    const next = hasMoreTabsToTheRight(track) ? 'true' : 'false';
    const prev = hasMoreTabsToTheLeft(track) ? 'true' : 'false';
    // 変わったときだけ書く — 毎ティック書くと「読む(layout)→書く(無効化)」を往復する
    if (track.dataset.moreRight !== next) track.dataset.moreRight = next;
    if (track.dataset.moreLeft !== prev) track.dataset.moreLeft = prev;

    // iPad を握る標籤が画面の外か（state は側が変わったときだけ動く）
    const holderId = holderIdRef.current;
    const holderEl = holderId
      ? Array.from(track.querySelectorAll<HTMLElement>('[data-tab-id]')).find(el => el.dataset.tabId === holderId)
      : undefined;
    if (!holderEl) setHolderOff(null);
    else {
      const reserved = parseFloat(getComputedStyle(track).getPropertyValue('--new-tab-slot')) || 0;
      setHolderOff(offscreenSide(track.getBoundingClientRect(), holderEl.getBoundingClientRect(), reserved));
    }

    // 掴んで送るためのつまみ。state を通さない（1 ピクセルごとに再描画しない）
    const rail = railRef.current, thumb = thumbRef.current;
    if (!rail || !thumb) return;
    // ⚠️ 隠すのは `visibility` で。`hidden` 属性（display:none）にすると
    //    rail の clientWidth が 0 になり、幅 0 → 「溢れていない」→ ずっと隠れたまま、
    //    という自分で自分を閉じ込める形になる（2026-09-16 実測で踏んだ）。
    const geometry = tabScrollbarGeometry(track, rail.clientWidth);
    rail.style.visibility = geometry.visible ? 'visible' : 'hidden';
    if (!geometry.visible) return;
    thumb.style.width = `${geometry.thumbWidth}px`;
    thumb.style.transform = `translateX(${geometry.thumbLeft}px)`;
  }, []);

  /**
   * 一頁ぶん送る（両端の ‹ › 、溢れているときだけ出る）。
   * 押し続けると繰り返す — 長い列を戻るのに連打させない。
   */
  const pageRepeatRef = useRef<number | null>(null);
  const scrollPage = useCallback((direction: -1 | 1) => {
    const track = scrollRef.current;
    if (!track) return;
    const reserved = parseFloat(getComputedStyle(track).getPropertyValue('--new-tab-slot')) || 0;
    const target = pageScrollTarget(track, direction, reserved);
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof track.scrollTo === 'function' && !reduceMotion) track.scrollTo({ left: target, behavior: 'smooth' });
    else track.scrollLeft = target;
  }, []);
  const startPageRepeat = (direction: -1 | 1) => (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    scrollPage(direction);
    stopPageRepeat();
    pageRepeatRef.current = window.setInterval(() => scrollPage(direction), 320);
  };
  const stopPageRepeat = () => {
    if (pageRepeatRef.current !== null) { window.clearInterval(pageRepeatRef.current); pageRepeatRef.current = null; }
  };
  useEffect(() => stopPageRepeat, []);

  /**
   * つまみを掴んで送る。
   *
   * <p>ネイティブのスクロールバーを隠した代償として、鼠だけの人が「掴んで送る」手段を
   * 失っていた（2026-09-16 に大王が実踏）。ここがその代わり。
   * `setPointerCapture` で、軌道の外へ出ても離すまで追い続ける。</p>
   */
  const onThumbPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const track = scrollRef.current;
    if (!track) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    thumbDragRef.current = { startX: event.clientX, startScrollLeft: track.scrollLeft };
    // 掴んでいる間は鼠が軌道の外へ出ても消さない（hover が切れても掴みは続いている）
    if (railRef.current) railRef.current.dataset.dragging = 'true';
  };
  const onThumbPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = thumbDragRef.current, track = scrollRef.current, rail = railRef.current;
    if (!drag || !track || !rail) return;
    track.scrollLeft = thumbDragToScrollLeft(drag.startScrollLeft, event.clientX - drag.startX, track, rail.clientWidth);
  };
  const endThumbDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    thumbDragRef.current = null;
    if (railRef.current) railRef.current.dataset.dragging = 'false';
    event.currentTarget.releasePointerCapture?.(event.pointerId);
  };

  // 一行固定なので、この軌道の上では縦ホイールを横送りに読み替える。
  // 判定は utils/tabTrackScroll（端での譲り方を含めて純関数で試験する）。
  useEffect(() => {
    const track = scrollRef.current;
    if (!track) return;
    const onWheel = (event: WheelEvent) => {
      const next = wheelToHorizontalScroll(event, track);
      if (next === null) return;
      event.preventDefault();
      track.scrollLeft = next;
    };
    syncMoreRight();
    track.addEventListener('wheel', onWheel, { passive: false });
    track.addEventListener('scroll', syncMoreRight, { passive: true });
    return () => {
      track.removeEventListener('wheel', onWheel);
      track.removeEventListener('scroll', syncMoreRight);
    };
  }, [syncMoreRight, tabOrder]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } })
  );

  const lastRevealedActive = useRef<string | null>(null);
  useEffect(() => {
    const track = scrollRef.current;
    if (!track) return;
    const revealActive = (animate: boolean) => {
      const activeEl = track.querySelector<HTMLElement>('[data-tab-active="true"]');
      if (!activeEl || (!animate && !track.getClientRects().length)) return;
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      // 選択中は中央へ寄せ、端で切れない（大王 Q-20261006-06「右端に押されて名前が切れる」の解消）。
      // 位置はスクロール内容の左端からの距離で測る（offsetLeft は offsetParent 次第で当てにならない）。
      const trackRect = track.getBoundingClientRect();
      const elRect = activeEl.getBoundingClientRect();
      const reserved = parseFloat(getComputedStyle(track).getPropertyValue('--new-tab-slot')) || 0;
      // 寸法が変わっただけ（選択は同じ）なら、選択中が丸ごと見えている限り動かさない —— 手で送った位置を
      // 勝手に戻さない（A 審 P3）。切れているときだけ寄せ直す
      // （幅 0 は「まだ測れていない／隠れていた」なので寄せる側に倒す）
      if (!animate && elRect.width > 0 && trackRect.width > 0
          && elRect.left >= trackRect.left && elRect.right <= trackRect.right - reserved) return;
      const left = centerScrollTarget(track, elRect.left - trackRect.left + track.scrollLeft, elRect.width, reserved);
      if (typeof track.scrollTo === 'function') track.scrollTo({ left, behavior: animate && !reduceMotion ? 'smooth' : 'auto' });
      else track.scrollLeft = left;
    };
    // 並びが変わっただけ（外場タブが裏に届いた等）なら、送っておいた位置を動かさない
    revealActive(lastRevealedActive.current !== activeTabId);
    lastRevealedActive.current = activeTabId;
    let frame = 0;
    const resize = () => {
      syncMoreRight();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => revealActive(false));
    };
    // A mobile selection happens while the track is display:none. Observe its return and sidebar/height changes.
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize);
    observer?.observe(track);
    window.addEventListener('resize', resize);
    return () => { observer?.disconnect(); window.removeEventListener('resize', resize); cancelAnimationFrame(frame); };
  }, [activeTabId, tabOrder, shownKey, syncMoreRight]);

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const oldIndex = tabOrder.indexOf(String(active.id));
    const newIndex = tabOrder.indexOf(String(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    const newOrder = [...tabOrder];
    newOrder.splice(oldIndex, 1);
    newOrder.splice(newIndex, 0, String(active.id));
    onReorder(newOrder);
  };

  const isAdmin = useAuthStore((s) => s.role === 'ADMIN');
  const [forceDeleteTabId, setForceDeleteTabId] = useState<string | null>(null);
  const handleMore = (e: React.MouseEvent, tabId: string) => {
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setContextMenu({ x: r.left, y: r.bottom + 4, tabId });
  };
  const handleContextMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, tabId });
  };

  const handleCloseTab = (tabId: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    onCloseTab(tabId);
  };


  // 並び・iPad 持ち主が変わったら「外にいるか」を測り直す
  useEffect(() => { syncMoreRight(); }, [syncMoreRight, deviceHolderTabId, shownKey, activeTabId]);

  // 「＋N 空白」の一覧: 外を押す／Esc で閉じる。空白が無くなったら畳む
  const blankRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!blankOpen) return;
    if (blankTabs.length === 0) { setBlankOpen(false); return; }
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (blankRef.current?.contains(target) || blankListRef.current?.contains(target)) return;
      setBlankOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') closeBlank(); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [blankOpen, blankTabs.length, closeBlank]);

  /**
   * 道具の胶囊（大王 2026-10-24 屏 A）。中身は TabBar が 1 回だけ描き、<b>置き場の DOM だけ</b>を選択中の伝票の
   * 交易条（`[data-slot="order-tools"]`）へ差し替える —— 伝票ごとに描くと出納帳の札が伝票の数だけ API を呼ぶうえ、
   * 切り替えのたびに作り直されて開いていた面板が閉じる。置き場が無い（手機・試験）ときは標籤の行の右に並ぶ。
   */
  const [toolsEl] = useState<HTMLDivElement | null>(() => (typeof document === 'undefined' ? null : document.createElement('div')));
  const toolsInlineRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!toolsEl) return;
    toolsEl.className = 'order-tools-capsule';
    const formRoot = () => document.querySelector<HTMLElement>(`[data-order-tab-id="${activeTabId}"]`);
    const dock = () => {
      const slot = formRoot()?.querySelector<HTMLElement>('[data-slot="order-tools"]') ?? null;
      const target = slot ?? toolsInlineRef.current;
      toolsEl.dataset.docked = slot ? 'true' : 'false';
      if (target && toolsEl.parentNode !== target) target.appendChild(toolsEl);
      return slot !== null;
    };
    if (dock()) return;
    // 伝票の画面がまだ描かれていない（読み込み中）なら、置き場が出た瞬間に移す
    const root = formRoot();
    if (!root || typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => { if (dock()) observer.disconnect(); });
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  });
  useEffect(() => () => { toolsEl?.remove(); }, [toolsEl]);
  /* 交易条の右は「☰」1 つだけ（大王 2026-10-25「做一个收缩按钮，像手机导航三横杠一样，可快速展开，点击选择功能」）。
     中身は閉じても描いたまま（出納帳の札が API を呼び直さない）。外側の押下・Esc・項目を選んだら閉じる */
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useEffect(() => {
    if (!menuOpen || !toolsEl) return;
    // OCR・外場の格の浮き層（説明・コード・端末の釦）は body へ描かれる。その中を押しても ☰ は閉じない（閉じると格が隠れ、浮き層の錨が消える）
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (toolsEl.contains(target) || (target instanceof Element && target.closest(`.${ORDER_STATUS_POP}`))) return;
      setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menuOpen, toolsEl]);
  /* 現金補充は F4 でも開く。面板は body へ出して画面の真ん中に浮かべる（大王 2026-11-23 問答卡「屏幕居中浮框」）ので、
     ☰ の一覧が閉じていても数字の行き先はある（A 審 #1095 の「隠れた入力へ焦点」は起きない）。
     ☰ の中から開いたときは ☰ を閉じる —— 一覧が浮き面板の横に残って注文を覆わない */
  const [refillOpen, setRefillOpen] = useState(false);
  useEffect(() => {
    if (!toolsEl) return;
    const sync = () => setRefillOpen(!!toolsEl.querySelector(REFILL_OPEN));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(toolsEl, { attributes: true, attributeFilter: ['aria-expanded'], childList: true, subtree: true });
    return () => observer.disconnect();
  }, [toolsEl]);
  useEffect(() => { if (refillOpen) setMenuOpen(false); }, [refillOpen]);
  const panelOpen = menuOpen;

  // 同じ客（名前が無ければ同じ車号＋車牌の詳細）が 2 枚以上あれば番号を振る
  const dupMap = buildTabDupMap(orderedTabs);

  const activeTab = orderedTabs.find(tab => tab.id === activeTabId);

  /* ☰ の 6 項目のショートカット（本人の設定・大王 2026-10-26）。既定は 現金補充 F4・すべての伝票 Ctrl+Shift+O だけ。
     キーの判定と優先は useOrderShortcuts（窓の捕獲段で本頁の固定キーより先）。ここは「押されたら何をするか」だけ */
  const [shortcutSettingsOpen, setShortcutSettingsOpen] = useState(false);
  // 「＋」の hover に本人のキーを出す（録っていなければ名前だけ）
  const shortcutBindings = useOrderShortcutStore((s) => s.bindings);
  const newTabTitle = newTabButtonTitle(shortcutBindings, t);
  const [afterChange, setAfterChange] = useState<{ slipId: number; tabId: string; mode: AfterChangeMode } | null>(null);
  const openAfterChange = (mode: AfterChangeMode) => {
    const slipId = activeTab?.savedSlipId;
    if (!slipId) { toast(t('afterChange.needSaved'), { id: 'order-shortcut-after-change', duration: 2000 }); return; }
    setContextMenu(null);
    setAfterChange({ slipId, tabId: activeTabId, mode });
  };
  useOrderShortcuts({
    closeFinished: () => {
      if (onCloseFinished && finishedCount > 0) onCloseFinished();
      else toast(t('shortcutSettings.nothingToClose'), { id: 'order-shortcut-nothing', duration: 2000 });
    },
    // 出納帳は ☰ の中の札。☰ を開いて札へ焦点を当てると金額と内訳が出る。出納帳そのものが開いていれば閉じる
    // （☰ だけ開いているときは閉じずに出納帳を開く —— ☰ の開閉と出納帳の開閉は別の状態）
    dailyLedger: () => {
      const chip = () => toolsEl?.querySelector<HTMLElement>('[data-testid="daily-ledger-chip"]') ?? null;
      if (menuOpen && chip()?.getAttribute('aria-expanded') === 'true') {
        chip()?.blur();
        setMenuOpen(false);
        return;
      }
      setMenuOpen(true);
      setTimeout(() => chip()?.focus({ preventScroll: true }), 0);
    },
    cashRefill: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'cashRefill' })); },
    allOrders: () => {
      allOrdersRef.current?.focus({ preventScroll: true });
      setListOpen(true);
    },
    drafts: () => { closeMenu(); onOpenDrafts?.(); },
    inputHistory: () => { closeMenu(); onOpenHistory?.(); },
    // 「＋ ゴミ」は開いている伝票の物 —— SlipForm が受ける
    gomi: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'gomi' })); },
    // 来場カメラの預填の快捷键（裁定 256〔仮番〕）。表に出ている伝票の SlipForm が受ける
    yardAdopt: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardAdopt' })); },
    yardNext: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardNext' })); },
    yardDismiss: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardDismiss' })); },
    yardPick1: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardPick1' })); },
    yardPick2: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardPick2' })); },
    yardPick3: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardPick3' })); },
    // 「看车牌」の小窓（大王 2026-11-25）。表に出ている伝票の SlipForm が受ける
    plateLook: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'plateLook' })); },
    faceLookup: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'faceLookup' })); },
    faceSearchOpen: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'faceSearchOpen' })); },
    faceSearchClose: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'faceSearchClose' })); },
    // 事後の訂正（裁定 266）: 保存した伝票だけ。窓を閉じたらタブを引き直す（支払方法・区分が新しくなる）
    afterPayment: () => openAfterChange('payment'),
    afterType: () => openAfterChange('type'),
    // 商品選択の模板（裁定 201・234）。開いている商品選択の ProductSelectorAppearance が受ける（閉じていれば誰も受けない）
    psTpl1: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTpl1' })); },
    psTpl2: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTpl2' })); },
    psTpl3: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTpl3' })); },
    psTplSave: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplSave' })); },
    psTplLock: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplLock' })); },
    psTplRevert: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplRevert' })); },
    psTplDiff: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplDiff' })); },
    psTplLibrary: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplLibrary' })); },
    psTplLog: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplLog' })); },
    // 受付のお客様が削除された知らせの出口（大王 2026-11-18 卡答 C）。知らせが出ている表の SlipForm が受ける
    counterGoneRestart: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'counterGoneRestart' })); },
    // 取り消さずに iPad を選び直したお客様へ（2026-12-21）。切替の釦が出ている表の SlipForm が受ける
    counterSwapCustomer: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'counterSwapCustomer' })); },
    // 明細の撤回（2026-11-25）。表に出ているタブの送る釦が受ける
    withdrawDetails: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'withdrawDetails' })); },
    voidTransaction: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'voidTransaction' })); },
    // 仮スキャン（デモ）。表に出ているタブの「更多」の釦が受ける（デモ環境・受付中だけ）
    demoTestScan: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'demoTestScan' })); },
    scaleWake: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleWake' })); },
    // 更新内容の小窓（大王 2026-11-19）。菜单栏の会社ロゴの席（NavNewBuildSlot）が受ける
    updateNotes: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'updateNotes' })); },
    retentionHint: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'retentionHint' })); },
    // 客に見せる相場の頁。メニューの項目と同じく新しいタブで開き、開単はそのまま
    openTrend: () => { window.open(PUBLIC_TREND_PATH, '_blank', 'noopener'); },
    // 法人のドライバーを顔で選ぶ（大王 2026-11-24）。表に出ている伝票の CorporateDriverPicker が受ける
    driverWallOpen: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'driverWallOpen' })); },
    // 秤の読み取りも開いている伝票の物 —— ScaleEntryLayer が受ける
    scaleGross: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleGross' })); },
    scaleTare: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleTare' })); },
    scaleSmall: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleSmall' })); },
    // iPad へ跳ぶのは IpadArrivalCards の仕事（F8 と同じ行き先）
    ipadJump: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'ipadJump' })); },
    // タブの右クリック菜単の 7 項（裁定 234〔仮番〕）。いま開いているタブに対して、右クリックで押したのと同じ処理を呼ぶ
    themeToggle: () => { useLayoutStore.getState().toggleTheme(); },
    // 配置が替わると重量計・金額欄が付け替わるので、入力中の格の値を先に確定させる（blur で commit）
    // 手機・狭い画面では替えない（☰ の釦と同じ判断・utils/orderLayout）。押しても黙らず理由を 1 回だけ言う
    layoutToggle: () => {
      if (!canChangeOrderLayout(window.innerWidth)) { toast(t('slip.layout.lockedHint'), { id: 'order-shortcut-layout-locked', duration: 3000 }); return; }
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      useOrderLayoutStore.getState().toggle();
    },
    // 見た目は色と線だけ（DOM は替わらない）ので、焦点も入力も動かさない
    skinCycle: () => { useEntrySkinStore.getState().cycle(); },
    // 大秤の色（このパソコンだけ・6 色を順に）。焦点も入力も動かさない
    scaleMeterColor: () => { useScaleMeterColorStore.getState().cycle(); },
    // 大秤の色の自選（色板）。開くかどうか（新しい配置か）は ☰ の中身 SlipViewPrefsMenu が決めて受ける
    scaleMeterPick: () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'scaleMeterPick' })); },
    // 新しい伝票のタブ（「＋」と同じ処理を呼ぶ）
    tabNew: () => { setContextMenu(null); onAddTab(); },
    tabClose: () => { setContextMenu(null); handleCloseTab(activeTabId); },
    tabCloseOthers: () => { setContextMenu(null); onCloseOthers(activeTabId); },
    tabCloseAll: () => { setContextMenu(null); onCloseAll(); },
    tabSameCustomer: () => { setContextMenu(null); onCopyTab(activeTabId); },
    tabCopyFull: () => { setContextMenu(null); onCopyFullTab?.(activeTabId); },
    tabRefresh: () => { setContextMenu(null); onRefreshTab(activeTabId); },
    tabClear: () => {
      setContextMenu(null);
      const block = clearTabBlock(useSlipTabStore.getState().tabs.find(x => x.id === activeTabId));
      if (block) toast(t(block === 'saving' ? 'nav.tab.clearSaving' : 'nav.tab.clearLocked'), { id: 'order-shortcut-clear', duration: 2000 });
      else requestClearTab(activeTabId);
    },
  });

  return (
    <>
      {/* Current order owns the mobile strip; every open order is reachable in the drawer. */}
      <div className="entry-tabbar entry-tabbar--mobile md:hidden flex items-center gap-2 px-2 py-1.5">
        <button type="button" className="order-current" data-order-type={activeTab?.slipType === 'SALE' ? 'SALE' : 'PURCHASE'} onClick={() => setListOpen(true)}
          aria-label={`${copy.all} · ${orderedTabs.length}`} aria-haspopup="dialog" aria-expanded={listOpen}>
          <SlipTypeBadge slipType={activeTab?.slipType} compact />
          <span className="order-current__identity">
            <span className="order-current__name">{(activeTab && tabIdentityTitle(activeTab)) || t('ui.tab.newSlip')}</span>
            <span className="order-current__meta">
              <span>{activeTab ? getDocumentLabel(activeTab, t) || t('ui.tab.newSlip') : ''}</span>
              <SaleAccountingBadge face={activeTab ? saleAccountingFace(activeTab) : null} />
              <span>{copy.all} {orderedTabs.length} ▾</span>
            </span>
          </span>
        </button>
        <button type="button" data-tour="tab-add" onClick={onAddTab} className="order-current__new" aria-label={t('ui.tab.newSlip')} title={newTabTitle}>+</button>
      </div>

      {/* Desktop full tab bar */}
      <div className="entry-tabbar relative px-2 pt-1.5 hidden md:flex items-end gap-2" style={{ backgroundColor: 'rgb(var(--border-strong))', '--entry-tab-height': `${TAB_TRACK_H}px` } as CSSProperties}>
      <div className="entry-tabbar__track relative flex flex-1 min-w-0 items-end">
        <div
          ref={scrollRef}
          // タブは**常に一行**（大王の裁定 2026-09-16「多行模式は無い、一行だけ」）。
          // 溢れた分は横へ送って辿る。折返しは shrink より先に効くので、
          // 5 枚目から勝手に 2 段化して縦を食う — それを避けるためにも nowrap で固定する。
          className="entry-tabbar__tabs flex w-full flex-nowrap items-end gap-x-1 min-w-0 pb-0 overflow-x-auto overflow-y-hidden tab-scroll-hide"
          style={{ minHeight: TAB_TRACK_H, alignItems: 'flex-end' }}
        >
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
            <SortableContext items={shownIds} strategy={horizontalListSortingStrategy}>
              {shownTabs.map(({ tab }, idx) => {
                const isActive = tab.id === activeTabId;
                const nextTab = shownTabs[idx + 1]?.tab;
                const nextIsActive = nextTab?.id === activeTabId;
                const showDivider = !isActive && !nextIsActive && idx < shownTabs.length - 1;

                return (
                  <div
                    key={tab.id}
                    data-tab-active={isActive ? 'true' : undefined}
                    className="relative flex items-end"
                    // 選択中も含めて全部同じ幅（大王 2026-10-24「乙 等宽」）。溢れる前に**揃って縮む**（Chrome と同じ）—
                    // TAB_MIN_W までは詰めて一行に収め、それでも入らなくなって初めて横に送る（大王 2026-09-16「先压窄再溢出」）。
                    // 選択中は色と太字だけで示す（幅を変えると、押すたびに間の標籤が横へずれる）。
                    style={{ flex: `0 1 ${TAB_MAX_W}px`, maxWidth: TAB_MAX_W, minWidth: TAB_MIN_W }}
                  >
                    <SortableTab
                      tab={tab}
                      isActive={isActive}
                      splitNo={splitGroupOf(orderedTabs, tab.id)?.members.find(m => m.tabId === tab.id)?.no ?? null}
                      dupInfo={dupMap.get(tab.id) ?? null}
                      holdsCounterDevice={tab.id === deviceHolderTabId}
                      counterBadge={counterBadge?.tabId === tab.id ? counterBadge : null}
                      counterSigned={signedTabIds.split('\n').includes(tab.id)}
                      printCue={tabPrintBadge(printCueByTab[tab.id], backgroundPrintByTab[tab.id])}
                      onSelect={() => onSelectTab(tab.id)}
                      onClose={(e) => handleCloseTab(tab.id, e)}
                      onContextMenu={(e) => handleContextMenu(e, tab.id)}
                      onMore={(e) => handleMore(e, tab.id)}
                    />
                    {/* Chrome-style divider between inactive tabs */}
                    {showDivider && (
                      <div
                        className="entry-tab__divider absolute right-0 top-2 bottom-2 w-px opacity-50"
                        style={{ backgroundColor: 'rgb(var(--text-secondary))' }}
                      />
                    )}
                  </div>
                );
              })}
            </SortableContext>
          </DndContext>

          {/* 畳んだ空白は最後の標籤と「＋」の間に 1 つ分の幅（押すと小さな一覧。選ぶとその標籤へ戻る）。
              最小幅でも溢れるときだけ出る（大王 2026-10-24 屏 B） */}
          {blankTabs.length > 0 && (
            <div ref={blankRef} className="relative flex shrink-0 items-center self-center px-1">
              <button
                ref={blankPillRef}
                type="button"
                data-testid="tab-blank-pill"
                onClick={toggleBlank}
                aria-haspopup="dialog"
                aria-expanded={blankOpen}
                className="entry-tabbar__blank-pill flex h-9 shrink-0 items-center rounded-full px-3.5 text-[13px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                {t('ui.tab.blankPill', { count: blankTabs.length })}
              </button>
              {blankOpen && blankListPos && createPortal(
                <div
                  ref={blankListRef}
                  role="dialog"
                  aria-modal="true"
                  aria-label={t('ui.tab.blankListTitle')}
                  data-testid="tab-blank-list"
                  // 軌道は横送りで overflow を切っているので、一覧は body へ出して胶囊の下へ固定で置く
                  className="fixed z-50 w-72 rounded-xl border border-line bg-surface-content p-1.5 shadow-lg"
                  style={{ top: blankListPos.top, left: blankListPos.left }}
                >
                  <div className="px-2 py-1 text-xs text-content-secondary">{t('ui.tab.blankListTitle')}</div>
                  {blankTabs.map(({ tab }, index) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => { closeBlank(); onSelectTab(tab.id); }}
                      className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-sm text-content hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      <span className="flex items-center gap-2 font-semibold">
                        <SlipTypeBadge slipType={tab.slipType} compact />
                        {t('ui.tab.newSlip')}
                      </span>
                      <span className="text-xs text-content-secondary">{index + 1}</span>
                    </button>
                  ))}
                  <button
                    type="button"
                    data-testid="tab-blank-close-all"
                    onClick={() => { closeBlank(); blankTabs.forEach(({ tab }) => onCloseTab(tab.id)); }}
                    className="mt-1 flex w-full items-center rounded-lg border-t border-line px-2.5 py-2 text-left text-sm font-semibold text-red-700 hover:bg-surface-hover dark:text-red-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    {t('ui.tab.blankCloseAll')}
                  </button>
                </div>,
                document.body,
              )}
            </div>
          )}
          {/* 新規タブは最後のタブのすぐ右（Chrome と同じ位置）。
              タブが溢れて横スクロールになったら軌道の右端に貼り付き、何枚開いていても押せる
              — 旧「＋新規伝票」がスクロールの外側で担っていた役目をここが継ぐ。 */}
          <button
            type="button"
            data-tour="tab-add"
            onClick={onAddTab}
            // 焦点環は index.css の `.entry-tabbar__new-tab:focus-visible` が持つ。
            // ここに Tailwind の focus-visible:outline-* を足しても、同特異度で後に来る
            // 自作規則が勝つので**効かない死んだ類**になる（w-* と同じ理由）。
            className="entry-tabbar__new-tab sticky right-0 z-10 flex h-12 shrink-0 items-center justify-center text-content-secondary"
            title={newTabTitle}
            aria-label={t('ui.tab.newSlip')}
          >
            {/* 押せる面はタブと同じ高さ×--new-tab-slot（48px 以上＝TOUCH_MIN）。丸いのは見た目だけ。 */}
            {/* 細い「＋」（Chrome と同じ。大王 2026-10-24 屏 A）。hover で角丸 8 の淡い地 */}
            <span aria-hidden="true" className="entry-tabbar__new-tab__dot flex h-9 w-9 items-center justify-center rounded-lg transition-colors">
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                <path d="M10 4v12M4 10h12" />
              </svg>
            </span>
          </button>
        </div>

        {/* 両端の頁送り。絶対配置で流れに乗らない（流れに置くと 60px ぶん溢れやすくなり、
            出す→溢れる→出す、の自分で自分を呼ぶ形になる）。左は左に隠れた分が、
            右は右に隠れた分があるときだけ出る（印は syncMoreRight が付ける）。 */}
        <button
          type="button"
          className="entry-tabbar__page entry-tabbar__page--left"
          aria-label={t('ui.tab.pageLeft')}
          title={t('ui.tab.pageLeft')}
          tabIndex={-1}
          onPointerDown={startPageRepeat(-1)}
          onPointerUp={stopPageRepeat}
          onPointerLeave={stopPageRepeat}
          onPointerCancel={stopPageRepeat}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5"><path fillRule="evenodd" d="M12.707 5.293a1 1 0 010 1.414L9.414 10l3.293 3.293a1 1 0 01-1.414 1.414l-4-4a1 1 0 010-1.414l4-4a1 1 0 011.414 0z" clipRule="evenodd" /></svg>
        </button>
        <button
          type="button"
          className="entry-tabbar__page entry-tabbar__page--right"
          aria-label={t('ui.tab.pageRight')}
          title={t('ui.tab.pageRight')}
          tabIndex={-1}
          onPointerDown={startPageRepeat(1)}
          onPointerUp={stopPageRepeat}
          onPointerLeave={stopPageRepeat}
          onPointerCancel={stopPageRepeat}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="currentColor" className="w-5 h-5"><path fillRule="evenodd" d="M7.293 14.707a1 1 0 010-1.414L10.586 10 7.293 6.707a1 1 0 011.414-1.414l4 4a1 1 0 010 1.414l-4 4a1 1 0 01-1.414 0z" clipRule="evenodd" /></svg>
        </button>

        {/* 掴んで送るためのつまみ。**場所を取らない**（絶対配置）ので、
            何枚開いてもタブ列の高さは 56px のまま。溢れたときだけ出る。 */}
        <div ref={railRef} className="entry-tabbar__rail" style={{ visibility: 'hidden' }} aria-hidden="true">
          <div
            ref={thumbRef}
            className="entry-tabbar__thumb"
            onPointerDown={onThumbPointerDown}
            onPointerMove={onThumbPointerMove}
            onPointerUp={endThumbDrag}
            onPointerCancel={endThumbDrag}
          />
        </div>

        {/* iPad を握る標籤が画面の外にあるとき、端に印を立てて一押しで跳ぶ（一行の標籤栏で最大 1 枚）。
            標籤の中の印はそのまま。ここは「外にいる」ときだけ。色は標籤内の iPad 印と同じ青。 */}
        {holderOff && holderTab && (
          <button
            type="button"
            data-testid="tab-ipad-pin"
            data-side={holderOff}
            onClick={() => onSelectTab(holderTab.id)}
            className={`absolute top-1 z-20 inline-flex h-7 items-center gap-1 rounded-full bg-blue-600 px-3 text-[13px] font-bold text-white shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${holderOff === 'left' ? 'left-12' : 'right-14'}`}
          >
            {holderOff === 'left' ? <span aria-hidden="true">◀</span> : null}
            {t('ui.tab.ipadPin', { plate: holderTab.plateNo || holderTab.customerName || '' })}
            {holderOff === 'right' ? <span aria-hidden="true">▶</span> : null}
          </button>
        )}
      </div>

        {/* 整単の操作は横スクロールの外に置き、開いている枚数に関係なく押せる。 */}
        <div className="entry-tabbar__actions order-tab-tools flex shrink-0 items-center gap-1 pb-1">
          <PendingConfirmChip tabs={orderedTabs} onSelectTab={onSelectTab} />
          {/* 道具は交易条の右の胶囊へ出す（大王 2026-10-24 屏 A）。置き場が無い画面（手機・試験）ではここに並ぶ */}
          <div ref={toolsInlineRef} className="contents" data-testid="order-tools-inline" />
          {toolsEl && createPortal(<>
            <button type="button" className="order-tools-menu__trigger" data-testid="order-tools-menu"
              aria-haspopup="menu" aria-expanded={panelOpen}
              aria-label={menuAlert ? `${t('ui.tab.toolsMenu')}（${t(MENU_ALERT_KEY[menuAlert])}）` : t('ui.tab.toolsMenu')}
              title={menuAlert ? t(MENU_ALERT_KEY[menuAlert]) : t('ui.tab.toolsMenu')}
              onClick={() => setMenuOpen(!panelOpen)}>
              <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h12M4 10h12M4 14h12" /></svg>
              {/* 点は釦の角に重ねるだけ（場所を取らない・裁定 111）。状態は ☰ を開いた一覧の上の格で読む */}
              {menuAlert && <span aria-hidden="true" className="order-tools-menu__dot" data-tone={menuAlert} data-testid="order-tools-menu-dot" />}
            </button>
            <div className="order-tools-menu__panel" data-open={panelOpen ? 'true' : 'false'} data-testid="order-tools-panel">
            {/* OCR・外場の格は一覧のいちばん上（大王 2026-11-07 問答卡）。置き場が無い横並びの画面（手機）では出さない（CSS・220 ⑤のまま） */}
            {rowNotice && <>
              <div className="order-tools-menu__status" data-testid="order-tools-status">{rowNotice}</div>
              <div className="order-tools-menu__sep" aria-hidden="true" />
            </>}
            {menuSection}
            {/* 順は大王 2026-10-24 屏 A: 完了済みを閉じる（在るときだけ）→ 本日の出納帳 → 現金補充 → すべての伝票 → 下書き一覧 → 入力の記録 */}
            {onCloseFinished && finishedCount > 0 && (
              <button
                type="button"
                onClick={() => { closeMenu(); onCloseFinished?.(); }}
                className="entry-tabbar__action order-tab-secondary order-tool"
                title={t('ui.tab.closeFinishedTitle')}
                data-testid="close-finished-tabs"
                aria-label={t('ui.tab.closeFinished')}
              >
                <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7" /><path d="M6.8 10.2l2.2 2.2 4.2-4.6" /></svg>
                <span className="order-tool__label">{t('ui.tab.closeFinished')}</span>
                <span className="order-tabs-count">{finishedCount}</span>
                <OrderShortcutCaps action="closeFinished" />
              </button>
            )}
            {ledgerChip}
            <button ref={allOrdersRef} type="button" className="entry-tabbar__action order-tabs-open order-tool"
              onClick={() => { closeMenu(); setListOpen(true); }} aria-haspopup="dialog" aria-expanded={listOpen}
              title={copy.all}>
              <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3.5" width="14" height="13" rx="2" /><path d="M6.5 7.5h7M6.5 10h7M6.5 12.5h4" /></svg>
              <span className="order-tool__label">{copy.all}</span><span className="order-tabs-count">{orderedTabs.length}</span>
              <OrderShortcutCaps action="allOrders" />
            </button>
            {/* 下書き一覧（サーバー保存分）*/}
            {onOpenDrafts && (
              <button
                type="button"
                onClick={() => { closeMenu(); onOpenDrafts(); }}
                className="entry-tabbar__action order-tab-secondary order-tool"
                title={t('ui.tab.draftList')}
                aria-label={t('ui.tab.draftList')}
              >
                <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2.5 6.5a1.5 1.5 0 011.5-1.5h3.5l1.8 1.8H16a1.5 1.5 0 011.5 1.5v6.2A1.5 1.5 0 0116 16H4a1.5 1.5 0 01-1.5-1.5z" /></svg>
                <span className="order-tool__label">{t('ui.tab.draftList')}</span>
                <OrderShortcutCaps action="drafts" />
              </button>
            )}
            {/* 入力の記録 — 下書き（わざと残したもの）の隣に、消えてしまったものを置く */}
            {onOpenHistory && (
              <button
                type="button"
                onClick={() => { closeMenu(); onOpenHistory(); }}
                className="entry-tabbar__action order-tab-secondary order-tool"
                title={t('ui.tab.inputHistoryTooltip')}
                aria-label={t('ui.history.title')}
              >
                <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="10" r="7" /><path d="M10 6.5V10l2.3 2.3" /></svg>
                <span className="order-tool__label">{t('ui.history.title')}</span>
                <OrderShortcutCaps action="inputHistory" />
              </button>
            )}
            {/* 表示の 3 行（初期行数・背景色・明暗）は品目明細の見出しから移した（方案 A・大王 11-07）。横並びの画面では出さない（CSS） */}
            <div className="order-tools-menu__sep" aria-hidden="true" />
            <SlipViewPrefsMenu />
            {/* 最下にショートカットの設定（裁定③）。置き場が無い横並びの画面では出さない（CSS） */}
            <div className="order-tools-menu__sep" aria-hidden="true" />
            <button type="button" className="entry-tabbar__action order-tool order-tools-menu__settings" data-testid="order-shortcut-settings-open"
              onClick={() => { closeMenu(); setShortcutSettingsOpen(true); }} aria-haspopup="dialog">
              <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="16" height="10" rx="2" /><path d="M5 8h1M8 8h1M11 8h1M14 8h1M6 12h8" /></svg>
              <span className="order-tool__label">{t('shortcutSettings.open')}</span>
            </button>
            </div>
          </>, toolsEl)}
        </div>

      </div>

      {shortcutSettingsOpen && <OrderShortcutSettingsDialog onClose={() => setShortcutSettingsOpen(false)} />}
      {afterChange && (
        <SlipAfterChangeDialog slipId={afterChange.slipId} mode={afterChange.mode}
          onClose={() => setAfterChange(null)}
          onDone={() => { const tabId = afterChange.tabId; setAfterChange(null); onRefreshTab(tabId); }} />
      )}

      {listOpen && <OrderListDrawer
        tabs={orderedTabs} activeTabId={activeTabId}
        statusLabel={tab => getDocumentLabel(tab, t)}
        onClose={() => setListOpen(false)} onSelect={onSelectTab}
        onCloseTab={onCloseTab} onCloseOthers={onCloseOthers} onCloseAll={onCloseAll}
        onCopy={onCopyTab} onRefresh={onRefreshTab}
        onOpenDrafts={onOpenDrafts} onOpenHistory={onOpenHistory}
        onCloseFinished={finishedCount > 0 ? onCloseFinished : undefined}
        autoCloseFinished={autoCloseFinished} onToggleAutoCloseFinished={onToggleAutoCloseFinished}
      />}

      {contextMenu && (
        <TabContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          tabId={contextMenu.tabId}
          onClose={() => setContextMenu(null)}
          onCloseTab={(id) => handleCloseTab(id)}
          onCloseOthers={onCloseOthers}
          onCloseAll={onCloseAll}
          onCopy={onCopyTab}
          onCopyFull={onCopyFullTab}
          onRefresh={onRefreshTab}
          onForceDelete={isAdmin && forceDeletable(tabs.find((x) => x.id === contextMenu.tabId))
            ? (id) => setForceDeleteTabId(id) : undefined}
        />
      )}
      {forceDeleteTabId && <FieldForceDeleteDialog tabId={forceDeleteTabId} onClose={() => setForceDeleteTabId(null)} />}
    </>
  );
}
