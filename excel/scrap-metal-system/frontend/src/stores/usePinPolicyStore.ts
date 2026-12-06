import { create } from 'zustand';
import { authApi } from '../api/auth';
import {
  DEFAULT_PIN_PROTECTED_PATHS,
  DEFAULT_IDLE_LOCK_SECONDS,
  DEFAULT_PIN_MAX_AGE_DAYS,
} from '../pinProtectedRoutes';

/**
 * PIN の関所の方針（会社で 1 つ）。
 *
 * ⚠️ <b>persist しない。</b> localStorage に置くと、悪意ある端末側の書き換えで
 * 「守る画面ゼロ」に化けられる。毎回サーバから取り、取れないあいだは既定で守る。
 */
export interface PinPolicy {
  protectedPaths: string[];
  idleLockSeconds: number;
  pinMaxAgeDays: number;
  /** この時刻まで関所を停止（ISO 文字列）。null = 稼働中 */
  pausedUntil: string | null;
  pausedBy: string | null;
}

const FALLBACK: PinPolicy = {
  protectedPaths: [...DEFAULT_PIN_PROTECTED_PATHS],
  idleLockSeconds: DEFAULT_IDLE_LOCK_SECONDS,
  pinMaxAgeDays: DEFAULT_PIN_MAX_AGE_DAYS,
  // 🔴 取れないときは<b>停止していない</b>へ倒す。fail-closed の一部 ——
  // 通信が失敗しただけで保護が消えてはいけない。
  pausedUntil: null,
  pausedBy: null,
};

interface State {
  policy: PinPolicy;
  loaded: boolean;
  loading: boolean;
  load: (force?: boolean) => Promise<void>;
  set: (p: PinPolicy) => void;
}

export const usePinPolicyStore = create<State>((set, get) => ({
  policy: FALLBACK,
  loaded: false,
  loading: false,

  load: async (force = false) => {
    if (get().loading) return;
    if (get().loaded && !force) return;
    set({ loading: true });
    try {
      const res = await authApi.getPinPolicy();
      const d = res.data;
      set({
        policy: {
          // 🔴 サーバが壊れた形を返したときも「守らない」へは倒さない。
          // ただし<b>意図して空にした</b>場合（配列だが 0 件）はその通りに扱う。
          protectedPaths: Array.isArray(d.protectedPaths) ? d.protectedPaths : FALLBACK.protectedPaths,
          idleLockSeconds: Number.isFinite(d.idleLockSeconds) && d.idleLockSeconds > 0
            ? d.idleLockSeconds : FALLBACK.idleLockSeconds,
          pinMaxAgeDays: Number.isFinite(d.pinMaxAgeDays) && d.pinMaxAgeDays > 0
            ? d.pinMaxAgeDays : FALLBACK.pinMaxAgeDays,
          pausedUntil: typeof d.pausedUntil === 'string' ? d.pausedUntil : null,
          pausedBy: typeof d.pausedBy === 'string' ? d.pausedBy : null,
        },
        loaded: true,
      });
    } catch {
      // 🔴 取れなかった＝保護しない、にしない。既定のまま「守る」で続ける。
      // loaded は立てない（次の画面遷移でもう一度取りに行く）。
      set({ policy: FALLBACK });
    } finally {
      set({ loading: false });
    }
  },

  set: (p) => set({ policy: p, loaded: true }),
}));
