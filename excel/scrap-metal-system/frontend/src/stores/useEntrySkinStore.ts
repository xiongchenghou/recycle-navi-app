import { create } from 'zustand';
import { uiPrefsApi } from '../api/uiPrefs';
import { DEFAULT_ENTRY_SKIN, nextEntrySkin, sanitizeEntrySkin, type EntrySkin } from '../utils/entrySkin';
import { useAuthStore } from './useAuthStore';

/**
 * 開単頁左側の見た目（utils/entrySkin）。<b>ログインした人ごと</b>に後端 `/ui-prefs/orderPage.skin` へ保存する
 * （大王 2026-11-19 問答卡「按账号记住」）。作りは useOrderLayoutStore と同じ:
 * 最初の描画は端末の写し（localStorage・人ごと）から<b>同期で</b>取る —— 後端の答えを待ってから見た目を変えると、開いた後に画面が替わる（裁定 111）。
 * 保存・読み込みに失敗しても黙って写し（無ければ元のまま）で描く（開単は止めない）。
 */
const PREF_KEY = 'orderPage.skin';
const CACHE_PREFIX = 'order-skin:';
const SAVE_DEBOUNCE_MS = 400;

interface EntrySkinState {
  skin: EntrySkin;
  operatorId: number | null;
  setSkin: (skin: EntrySkin) => void;
  cycle: () => void;
}

function readCache(operatorId: number | null): EntrySkin {
  if (operatorId == null) return DEFAULT_ENTRY_SKIN;
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + operatorId);
    return sanitizeEntrySkin(raw ? JSON.parse(raw) : null);
  } catch {
    return DEFAULT_ENTRY_SKIN;
  }
}

function writeCache(operatorId: number | null, skin: EntrySkin) {
  if (operatorId == null) return;
  try {
    localStorage.setItem(CACHE_PREFIX + operatorId, JSON.stringify({ skin }));
  } catch { /* 写しが書けなくても後端には残る */ }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 書いている最中に後端の古い答えが返ってきても、利用者の操作を上書きしない */
let localEditSeq = 0;

export const useEntrySkinStore = create<EntrySkinState>((set, get) => {
  const commit = (skin: EntrySkin) => {
    const { operatorId } = get();
    localEditSeq += 1;
    set({ skin });
    writeCache(operatorId, skin);
    if (operatorId == null) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      const now = get();
      if (now.operatorId !== operatorId) return;
      void uiPrefsApi.put(PREF_KEY, { skin: now.skin }).catch(() => { /* 黙って写しだけ残す */ });
    }, SAVE_DEBOUNCE_MS);
  };
  return {
    skin: DEFAULT_ENTRY_SKIN,
    operatorId: null,
    setSkin: (skin) => commit(skin),
    cycle: () => commit(nextEntrySkin(get().skin)),
  };
});

/** 人が替わったら、写しを同期で読み、後端の値を取りに行く */
export function syncEntrySkinOperator(operatorId: number | null) {
  if (useEntrySkinStore.getState().operatorId === operatorId) return;
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  useEntrySkinStore.setState({ operatorId, skin: readCache(operatorId) });
  if (operatorId == null) return;
  const seqAtStart = localEditSeq;
  uiPrefsApi.get(PREF_KEY)
    .then(value => {
      const st = useEntrySkinStore.getState();
      if (st.operatorId !== operatorId || localEditSeq !== seqAtStart) return;
      if (value == null) return; // 後端に無い＝写し（または既定＝元のまま）のまま
      const skin = sanitizeEntrySkin(value);
      useEntrySkinStore.setState({ skin });
      writeCache(operatorId, skin);
    })
    .catch(() => { /* 取れなくても写しのまま */ });
}

syncEntrySkinOperator(useAuthStore.getState().operatorId);
useAuthStore.subscribe(s => syncEntrySkinOperator(s.operatorId));
