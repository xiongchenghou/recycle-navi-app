import { useEffect, useMemo } from 'react';
import { create } from 'zustand';
import type { YardArrival } from '../api/yardArrivals';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useIsMobile } from './useIsMobile';
import type { ScaleField, ScaleHintKind } from '../utils/yardScale';
import {
  cameraMarkState, forgetDismissed, plateKey, prefillHint, prefillView, pruneDismissed, rememberDismissed,
  targetAcceptsPrefill, yardDotLit, yardSeats,
  type CameraMark, type PrefillTarget, type TabYardChoice, type YardSeat,
} from '../utils/yardArrival';
import { dismissYardArrival, restoreYardArrival, useYardArrivalList, useYardArrivalStore } from './useYardArrivals';

/**
 * 開単の来車の預填（大王 2026-11-10 問答卡「全照这版做」・D 稿 3eCP7mVRJgwqBZ45uibVr8）の画面側の状態。
 *
 * <p>どれも<b>この PC のこの画面だけ</b>の物で、保存しない（再読込で消えてよい）:
 * タブごとの「☰ で選んだ車／✕」・入れた読み（カメラ一致の札と小図のため）・この PC で「不要」にした車（灰の席のため）。
 * いま表に出ているタブが「預填を受けられるか・どの車を出しているか」も、☰ の一覧と点のためにここへ載せる。
 * 判断は全部 {@code utils/yardArrival.ts}。</p>
 */

export interface ActiveYardView {
  tabId: string;
  /** このタブが預填を受けられる形か（☰ の行を押せるか） */
  accepts: boolean;
  /** 画面に出している預填の車（plateKey）。出していなければ null */
  prefillKey: string | null;
  /** 2 台以上を並べた札を出している（☰ の点を灯さない） */
  cardsShown?: boolean;
}

/** 大秤（F8／F9）で決めたこのタブの車の状態（hooks/useYardScalePress.ts が書く・D 稿 KiDWLsH5 情形 6〜15） */
export interface TabScaleState {
  /** 総重量・皮重それぞれを取ったとき大秤の上に居た車（反対の格で比べる） */
  weighed?: Partial<Record<ScaleField, YardArrival>>;
  /** 「元に戻す」をした車（plateKey）。このタブへはもう自動で書かない */
  declined?: string[];
  /** 読みが弱いので青の未確定にした大秤の車 */
  pending?: YardArrival | null;
  /** 直接書いた車。札と角標「カメラ」と「元に戻す」に使う */
  cam?: {
    arrival: YardArrival;
    field: ScaleField;
    /** それまで青の未確定にしていた別の車の車号（「選んでいた ○○ から替えました」） */
    from: string | null;
    /** 押す前の☰の選び（元に戻すで戻す） */
    prevChoice?: TabYardChoice;
    prevPending?: YardArrival | null;
    written: { key: string; region: string; classNo: string; kana: string };
  } | null;
  /** 書いた直後の札を出しているか（5 秒か次の操作で畳む） */
  chip?: boolean;
  /** 「読取中…」 */
  reading?: boolean;
  /**
   * 人が「看车牌」で入れた（大王 2026-11-25「手动先开」）。手が勝つ: 以後この伝票へ F8/F9 の読みは何も書かない・札も出さない
   * （後端では比べるために読み続ける）。車号を消したら効かなくなる（applyScaleAnswer が車号の有無で見る）
   */
  manual?: boolean;
  /** 車号がもう同じだった（緑の「カメラ一致」）。plateKey */
  match?: string | null;
  /** 黄の注意。plateAt＝出したときの車号（変わったら消える） */
  hint?: { kind: ScaleHintKind; arrival: YardArrival; plateAt: string } | null;
}

interface YardPrefillState {
  choices: Record<string, TabYardChoice>;
  marks: Record<string, CameraMark>;
  dismissed: YardArrival[];
  active: ActiveYardView | null;
  scale: Record<string, TabScaleState>;
  patchScale: (tabId: string, patch: Partial<TabScaleState>) => void;
  setChoice: (tabId: string, choice: TabYardChoice | undefined) => void;
  choose: (tabId: string, key: string) => void;
  skip: (tabId: string) => void;
  setMark: (tabId: string, mark: CameraMark | null) => void;
  setActive: (view: ActiveYardView | null) => void;
  remember: (arrival: YardArrival) => void;
  forget: (key: string) => void;
}

export const useYardPrefillStore = create<YardPrefillState>((set) => ({
  choices: {},
  marks: {},
  dismissed: [],
  active: null,
  scale: {},
  patchScale: (tabId, patch) => set((s) => ({ scale: { ...s.scale, [tabId]: { ...s.scale[tabId], ...patch } } })),
  setChoice: (tabId, choice) => set((s) => {
    const choices = { ...s.choices };
    if (choice) choices[tabId] = choice; else delete choices[tabId];
    return { choices };
  }),
  // ☰／札で選ぶ・✕ は、大秤の弱い読み（青の未確定）より強い
  choose: (tabId, key) => set((s) => ({
    choices: { ...s.choices, [tabId]: { chosenKey: key } },
    scale: s.scale[tabId]?.pending ? { ...s.scale, [tabId]: { ...s.scale[tabId], pending: null } } : s.scale,
  })),
  skip: (tabId) => set((s) => ({
    choices: { ...s.choices, [tabId]: { off: true } },
    scale: s.scale[tabId]?.pending ? { ...s.scale, [tabId]: { ...s.scale[tabId], pending: null } } : s.scale,
  })),
  setMark: (tabId, mark) => set((s) => {
    const marks = { ...s.marks };
    if (mark) marks[tabId] = mark; else delete marks[tabId];
    return { marks };
  }),
  setActive: (view) => set((s) => {
    const a = s.active;
    if (a === view || (a && view && a.tabId === view.tabId && a.accepts === view.accepts && a.prefillKey === view.prefillKey
      && Boolean(a.cardsShown) === Boolean(view.cardsShown))) return s;
    return { active: view };
  }),
  remember: (arrival) => set((s) => ({ dismissed: rememberDismissed(s.dismissed, arrival) })),
  forget: (key) => set((s) => ({ dismissed: forgetDismissed(s.dismissed, key) })),
}));

const SEP = '\u0000';

/** 全タブの車号（区切って 1 本の文字列で選ぶ＝誰かが打つたびに全タブを描き直さない） */
function usePlateNos(exceptTabId?: string): string[] {
  const joined = useSlipTabStore((s) => s.tabs.filter((t) => t.id !== exceptTabId).map((t) => t.plateNo ?? '').join(SEP));
  return useMemo(() => (joined === '' ? [] : joined.split(SEP)), [joined]);
}

/**
 * 開単のタブ 1 枚の預填。active＝いま表に出ていて PC の画面（手機は出さない）。
 * 表に出ているタブは、自分の形を ☰ の一覧と点のために載せる。
 */
export function useYardPrefill(tabId: string, target: PrefillTarget, active: boolean) {
  const arrivals = useYardArrivalList();
  const others = usePlateNos(tabId);
  const choice = useYardPrefillStore((s) => s.choices[tabId]);
  const scalePending = useYardPrefillStore((s) => s.scale[tabId]?.pending ?? null);
  const accepts = targetAcceptsPrefill(target);
  const view = active ? prefillView(arrivals, target, others, choice) : null;
  // F8／F9 の弱い読み（大秤の上の車）が在れば、それを青の未確定に出す（並べた札より優先・他のタブで開いていれば出さない）
  const scaleKey = scalePending ? plateKey(scalePending.plateNo) : '';
  const useScale = active && accepts && scaleKey !== '' && !others.some((p) => plateKey(p) === scaleKey);
  const arrival = useScale ? scalePending : view?.pending ?? null;
  const cards = useScale ? [] : view?.cards ?? [];
  const more = useScale ? 0 : view?.more ?? 0;
  const othersWaiting = arrival
    ? arrivals.filter((a) => plateKey(a.plateNo) !== plateKey(arrival.plateNo) && !others.some((p) => plateKey(p) === plateKey(a.plateNo))).length
    : 0;
  const prefillKey = arrival ? plateKey(arrival.plateNo) : null;
  const cardsShown = cards.length > 0;

  useEffect(() => {
    if (!active) return;
    useYardPrefillStore.getState().setActive({ tabId, accepts, prefillKey, cardsShown });
  }, [active, tabId, accepts, prefillKey, cardsShown]);
  useEffect(() => () => {
    const s = useYardPrefillStore.getState();
    if (s.active?.tabId === tabId) s.setActive(null);
  }, [tabId]);

  return { arrival, hint: arrival && !cardsShown ? prefillHint(arrival, othersWaiting) : null, cards, more };
}

/** このタブの大秤の状態（角標・札・黄の注意） */
export function useYardScaleState(tabId: string): TabScaleState | undefined {
  return useYardPrefillStore((s) => s.scale[tabId]);
}

/** 入れた読みのままか（候補の「カメラ一致」・「カメラ HH:mm の読み」） */
export function useYardCameraMark(tabId: string, tab: { plateNo: string; region?: string; classNo?: string; kana?: string }) {
  const mark = useYardPrefillStore((s) => s.marks[tabId]);
  return cameraMarkState(mark, tab);
}

/** ☰ の来車の席。いま表に出ているタブから見た並び */
export function useYardSeats(): { seats: YardSeat[]; active: ActiveYardView | null } {
  const arrivals = useYardArrivalList();
  const now = useYardArrivalStore((s) => s.snapshot?.now ?? null);
  const plates = usePlateNos();
  const dismissed = useYardPrefillStore((s) => s.dismissed);
  const active = useYardPrefillStore((s) => s.active);
  const seats = useMemo(
    () => yardSeats(arrivals, plates, pruneDismissed(dismissed, now), active?.prefillKey ?? null),
    [arrivals, plates, dismissed, now, active?.prefillKey],
  );
  return { seats, active };
}

/** 快捷键から読む今の席（描画の外で読む・同じ並べ方） */
export function yardSeatsNow(): { seats: YardSeat[]; active: ActiveYardView | null } {
  const snap = useYardArrivalStore.getState().snapshot;
  const arrivals = snap?.enabled === true ? snap.arrivals : [];
  const plates = useSlipTabStore.getState().tabs.map((t) => t.plateNo ?? '');
  const s = useYardPrefillStore.getState();
  return { seats: yardSeats(arrivals, plates, pruneDismissed(s.dismissed, snap?.now ?? null), s.active?.prefillKey ?? null), active: s.active };
}

/** ☰ の角の青い点（裁定 256〔仮番〕・D 稿 ③）: 待っている車が在るのに、表のタブには預填が出ていない */
export function useYardMenuDot(): 'yard' | null {
  const isMobile = useIsMobile();
  const { seats, active } = useYardSeats();
  // 手機は ☰ に来車の区を出さない＝点も灯さない（押しても何も無い点にしない）
  return !isMobile && yardDotLit(seats, active?.prefillKey != null || active?.cardsShown === true) ? 'yard' : null;
}

/** 「この車は不要」。後端が外したら、この PC では同じ席に灰で残す */
export async function dismissSeat(arrival: YardArrival): Promise<void> {
  await dismissYardArrival(arrival.id);
  useYardPrefillStore.getState().remember(arrival);
}

/** 「取り消す」 */
export async function restoreSeat(arrival: YardArrival): Promise<void> {
  await restoreYardArrival(arrival.id);
  useYardPrefillStore.getState().forget(plateKey(arrival.plateNo));
}
