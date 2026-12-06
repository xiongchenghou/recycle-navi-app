import { create } from 'zustand';
import type { PrintCueBadge } from '../utils/printCue';

/**
 * 「印刷待ち」「確認済」の小牌をタブごとに持ち回る（大王 2026-10-13 方案 B・RULINGS 92 ④）。
 * 判断は `utils/printCue.ts`。各 SlipForm が自分のタブの答えを書き、TabBar と F8 が読む。
 */
/** 裏のタブで自動印刷した結果（大王 11-08 卡答「走代理的电脑后台也打」）。表へ戻ったら消す。
 *  attention = 刷れなかったのではなく「人の答えが要る」（紙が出たか分からない／同名・登録番号の確認の窓が開いた） */
export type BackgroundPrintResult = 'printed' | 'failed' | 'attention';
/** 標签に出す札（裏の結果が印刷待ちより先） */
export type TabPrintBadge = PrintCueBadge | 'backgroundPrinted' | 'backgroundFailed' | 'backgroundAttention';

export function tabPrintBadge(cue: PrintCueBadge | null | undefined, background: BackgroundPrintResult | null | undefined): TabPrintBadge | null {
  if (background === 'printed') return 'backgroundPrinted';
  if (background === 'failed') return 'backgroundFailed';
  if (background === 'attention') return 'backgroundAttention';
  return cue ?? null;
}

interface PrintCueStoreState {
  byTab: Record<string, PrintCueBadge>;
  background: Record<string, BackgroundPrintResult>;
  setBackgroundPrint: (tabId: string, result: BackgroundPrintResult | null) => void;
  /** 鳴らした「その瞬間」の鍵（受付＋版）。同じ瞬間を 2 枚の SlipForm・再描画で二度鳴らさない */
  chimed: Set<string>;
  setBadge: (tabId: string, badge: PrintCueBadge | null) => void;
  /** @returns 初めてなら true（＝鳴らしてよい） */
  claimChime: (key: string) => boolean;
}

export const usePrintCueStore = create<PrintCueStoreState>((set, get) => ({
  byTab: {},
  background: {},
  setBackgroundPrint: (tabId, result) => {
    if ((get().background[tabId] ?? null) === result) return;
    const background = { ...get().background };
    if (result) background[tabId] = result;
    else delete background[tabId];
    set({ background });
  },
  chimed: new Set(),
  setBadge: (tabId, badge) => {
    const current = get().byTab[tabId] ?? null;
    if (current === badge) return;
    const byTab = { ...get().byTab };
    if (badge) byTab[tabId] = badge;
    else delete byTab[tabId];
    set({ byTab });
  },
  claimChime: (key) => {
    if (get().chimed.has(key)) return false;
    get().chimed.add(key);
    return true;
  },
}));

/** 印刷待ちのタブ（F8 の行き先の候補） */
export function printWaitingTabIds(byTab: Record<string, PrintCueBadge>): string[] {
  return Object.keys(byTab).filter((id) => byTab[id] === 'waiting');
}
