import { create } from 'zustand';
import { uiPrefsApi } from '../api/uiPrefs';
import { DEFAULT_ORDER_LAYOUT, sanitizeOrderLayout, toggledOrderLayout, type OrderLayout } from '../utils/orderLayout';
import { useAuthStore } from './useAuthStore';

/**
 * 開単頁の配置（元の配置／新しい配置・utils/orderLayout）。<b>ログインした人ごと</b>に後端 `/ui-prefs/orderPage.layout` へ保存する
 * （大王 2026-11-18 問答卡「跟着操作员走」）。作りは useNavMenuStore と同じ:
 * 最初の描画は端末の写し（localStorage・人ごと）から<b>同期で</b>取る —— 後端の答えを待ってから配置を変えると、開いた後に画面が動く（裁定 111）。
 * 保存に失敗しても黙って写しのまま（開単は止めない）。
 */
const PREF_KEY = 'orderPage.layout';
const CACHE_PREFIX = 'order-layout:';
const SAVE_DEBOUNCE_MS = 400;

interface OrderLayoutState {
  layout: OrderLayout;
  operatorId: number | null;
  setLayout: (layout: OrderLayout) => void;
  toggle: () => void;
}

function readCache(operatorId: number | null): OrderLayout {
  if (operatorId == null) return DEFAULT_ORDER_LAYOUT;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + operatorId);
    return sanitizeOrderLayout(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_ORDER_LAYOUT;
  }
}

function writeCache(operatorId: number | null, layout: OrderLayout) {
  if (operatorId == null) return;
  try {
    localStorage.setItem(CACHE_PREFIX + operatorId, JSON.stringify({ layout }));
  } catch { /* 写しが書けなくても後端には残る */ }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 書いている最中に後端の古い答えが返ってきても、利用者の操作を上書きしない */
let localEditSeq = 0;

export const useOrderLayoutStore = create<OrderLayoutState>((set, get) => {
  const commit = (layout: OrderLayout) => {
    const { operatorId } = get();
    localEditSeq += 1;
    set({ layout });
    writeCache(operatorId, layout);
    if (operatorId == null) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const now = get();
      if (now.operatorId !== operatorId) return;
      void uiPrefsApi.put(PREF_KEY, { layout: now.layout }).catch(() => { /* 黙って写しだけ残す */ });
    }, SAVE_DEBOUNCE_MS);
  };
  return {
    layout: DEFAULT_ORDER_LAYOUT,
    operatorId: null,
    setLayout: (layout) => commit(layout),
    toggle: () => commit(toggledOrderLayout(get().layout)),
  };
});

/** 人が替わったら、写しを同期で読み、後端の値を取りに行く */
export function syncOrderLayoutOperator(operatorId: number | null) {
  if (useOrderLayoutStore.getState().operatorId === operatorId) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  useOrderLayoutStore.setState({ operatorId, layout: readCache(operatorId) });
  if (operatorId == null) return;
  const seqAtStart = localEditSeq;
  uiPrefsApi.get(PREF_KEY)
    .then(value => {
      const st = useOrderLayoutStore.getState();
      if (st.operatorId !== operatorId || localEditSeq !== seqAtStart) return;
      if (value == null) return; // 後端に無い＝写し（または既定＝新しい配置）のまま
      const layout = sanitizeOrderLayout(value);
      useOrderLayoutStore.setState({ layout });
      writeCache(operatorId, layout);
    })
    .catch(() => { /* 取れなくても写しのまま */ });
}

syncOrderLayoutOperator(useAuthStore.getState().operatorId);
useAuthStore.subscribe(s => syncOrderLayoutOperator(s.operatorId));
