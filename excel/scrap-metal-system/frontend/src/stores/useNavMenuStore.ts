import { create } from 'zustand';
import { uiPrefsApi } from '../api/uiPrefs';
import type { MenuGroup } from '../navConfig';
import {
  DEFAULT_NAV_MENU_PREFS,
  sanitizeNavMenuPrefs,
  toggleFavorite as toggleFavoritePure,
  toggleOpenGroup as toggleOpenGroupPure,
  type NavMenuMode,
  type NavMenuPrefs,
} from '../utils/navMenu';
import { useAuthStore } from './useAuthStore';

/**
 * 縦サイドバーの好み（表示方式・★・組の開閉）。<b>ログインした人ごと</b>に後端 `/ui-prefs/nav.menu` へ保存し、
 * どの PC でも同じになる（大王 2026-10-26）。
 *
 * <p>最初の描画は端末の写し（localStorage・人ごと）から<b>同期で</b>取る —— 後端の答えを待ってから
 * 幅を変えると、開いた後に画面が動く（裁定 111）。写しの無い端末で初めて開いたときだけ、
 * 後端の答えで一度だけ変わり得る。保存に失敗しても黙って今の値のまま（メニューは止めない）。</p>
 */
const PREF_KEY = 'nav.menu';
const CACHE_PREFIX = 'nav-menu:';
const SAVE_DEBOUNCE_MS = 400;

interface NavMenuState {
  prefs: NavMenuPrefs;
  /** 今の好みが誰のものか（null = 未ログイン） */
  operatorId: number | null;
  setMode: (mode: NavMenuMode) => void;
  /** 上限で断ったら 'max' を返す（呼ぶ側が toast） */
  toggleFavorite: (to: string) => 'max' | null;
  toggleGroup: (group: MenuGroup) => void;
}

function readCache(operatorId: number | null): NavMenuPrefs {
  if (operatorId == null) return sanitizeNavMenuPrefs(null);
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + operatorId);
    return sanitizeNavMenuPrefs(raw ? JSON.parse(raw) : null);
  } catch {
    return sanitizeNavMenuPrefs(null);
  }
}

function writeCache(operatorId: number | null, prefs: NavMenuPrefs) {
  if (operatorId == null) return;
  try {
    localStorage.setItem(CACHE_PREFIX + operatorId, JSON.stringify(prefs));
  } catch { /* 写しが書けなくても後端には残る */ }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 書いている最中に後端の古い答えが返ってきても、利用者の操作を上書きしない */
let localEditSeq = 0;

export const useNavMenuStore = create<NavMenuState>((set, get) => {
  const commit = (next: NavMenuPrefs) => {
    const { operatorId } = get();
    localEditSeq += 1;
    set({ prefs: next });
    writeCache(operatorId, next);
    if (operatorId == null) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      // 送る瞬間の人と値で送る（途中でログアウトしたら送らない）
      const now = get();
      if (now.operatorId !== operatorId) return;
      void uiPrefsApi.put(PREF_KEY, { ...now.prefs }).catch(() => { /* 黙って写しだけ残す */ });
    }, SAVE_DEBOUNCE_MS);
  };

  return {
    prefs: { ...DEFAULT_NAV_MENU_PREFS, favorites: [...DEFAULT_NAV_MENU_PREFS.favorites] },
    operatorId: null,
    setMode: (mode) => commit({ ...get().prefs, mode }),
    toggleFavorite: (to) => {
      const { prefs, rejected } = toggleFavoritePure(get().prefs, to);
      if (rejected === 'max') return 'max';
      if (rejected) return null;
      commit(prefs);
      return null;
    },
    toggleGroup: (group) => commit(toggleOpenGroupPure(get().prefs, group)),
  };
});

/** 人が替わったら、写しを同期で読み、後端の値を取りに行く */
export function syncNavMenuOperator(operatorId: number | null) {
  if (useNavMenuStore.getState().operatorId === operatorId) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  useNavMenuStore.setState({ operatorId, prefs: readCache(operatorId) });
  if (operatorId == null) return;
  const seqAtStart = localEditSeq;
  uiPrefsApi.get(PREF_KEY)
    .then(value => {
      const st = useNavMenuStore.getState();
      if (st.operatorId !== operatorId || localEditSeq !== seqAtStart) return;
      if (value == null) return; // 後端に無い＝写し（または既定）のまま
      const prefs = sanitizeNavMenuPrefs(value);
      useNavMenuStore.setState({ prefs });
      writeCache(operatorId, prefs);
    })
    .catch(() => { /* 取れなくても写しのまま */ });
}

// ログイン・ログアウト・復元（restore は同期）に追随する。最初の描画より前に写しが入る
syncNavMenuOperator(useAuthStore.getState().operatorId);
useAuthStore.subscribe(s => syncNavMenuOperator(s.operatorId));
