import { create } from 'zustand';
import { uiPrefsApi } from '../api/uiPrefs';
import {
  DEFAULT_SHORTCUTS, SHORTCUT_PREF_KEY, parseBindings, serializeBindings, type ShortcutBindings, type ShortcutGate,
} from '../utils/orderShortcuts';

/**
 * 開単の ☰ 菜単のショートカット（本人の設定・アカウントに保存）。
 *
 * <p>読めるまで・読めなかったときは既定（F4・Ctrl+Shift+O）で動く —— 設定が取れないことで営業の手を止めない。
 * 変えるたびにその場で保存する（保存釦は無い・草稿）。保存に失敗しても画面の設定はそのまま効き、呼び出し側が一行で言う。</p>
 */
interface OrderShortcutState {
  bindings: ShortcutBindings;
  /** 本人が変えた回数。読み込み中に変えたら、遅れて届いた読み込みで上書きしない */
  revision: number;
  /** 読み込んだ利用者（替わったら読み直す） */
  loadedFor: number | null;
  /** キーがいま効くか（useOrderShortcuts が書く）。F8・F9 の表示を効き方に揃える */
  gate: ShortcutGate;
  load: (operatorId: number) => Promise<void>;
  /** @return 保存できたか */
  save: (bindings: ShortcutBindings) => Promise<boolean>;
}

/** 保存は押した順に 1 本ずつ送る（並んで送ると、先の古い写しが後から着いて最後の変更を消す） */
let saveQueue: Promise<unknown> = Promise.resolve();

export const useOrderShortcutStore = create<OrderShortcutState>((set, get) => ({
  bindings: { ...DEFAULT_SHORTCUTS },
  revision: 0,
  loadedFor: null,
  gate: { pageMounted: false, truckOn: false, smallOn: false },
  load: async (operatorId) => {
    if (get().loadedFor === operatorId) return;
    set({ loadedFor: operatorId, bindings: { ...DEFAULT_SHORTCUTS } });
    const revisionAtStart = get().revision;
    try {
      const value = await uiPrefsApi.get(SHORTCUT_PREF_KEY);
      if (get().loadedFor !== operatorId || get().revision !== revisionAtStart) return;
      set({ bindings: value == null ? { ...DEFAULT_SHORTCUTS } : parseBindings(value) });
    } catch {
      // 既定のまま動かす（次にこの頁を開いたとき読み直す）
      if (get().loadedFor === operatorId) set({ loadedFor: null });
    }
  },
  save: (bindings) => {
    set({ bindings, revision: get().revision + 1 });
    const result = saveQueue.then(() => uiPrefsApi.put(SHORTCUT_PREF_KEY, serializeBindings(bindings))).then(() => true, () => false);
    saveQueue = result;
    return result;
  },
}));
