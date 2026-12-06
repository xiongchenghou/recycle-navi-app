import { create } from 'zustand';

interface AuthState {
  token: string | null;
  operatorId: number | null;
  operatorName: string | null;
  /**
   * ログインIDは秘密情報ではないが、PIN 設定のように「今だれの設定を変えるか」を
   * 間違えないため、表示用に現在のセッションへ残す。
   */
  loginCode: string | null;
  role: string | null;
  mustChangePassword: boolean;
  isAuthenticated: boolean;
  /**
   * PIN を設定済みか。既定値は **true**（false ではない）。
   * 起動直後、サーバの答えが来るまでの一瞬 false だと PinGate が誤って
   * 強制設定画面へ飛ばし、画面が点滅する。サーバの /auth/me が返ってから
   * 実際の値へ訂正する（`login()` / `restore()` 双方の `syncWithServer` 参照）。
   */
  hasPin: boolean;
  /**
   * 次に PIN を聞かれるまでの免除時間（時間）。既定値は後端の既定 24 と揃える。
   * hasPin と同じ理由でサーバを正とする（`syncWithServer` 参照）。
   * `PinSettingsPage.tsx` の免除時間入力欄はここから初期値を取る —
   * 決め打ち 24 のままだと、既に 72h に設定済みの操作員が PIN 変更のたびに
   * 気づかず 24h へ戻してしまう（最終査読 Fix 5）。
   */
  /** PIN が寿命を過ぎている（既定10日）。true なら PinGate が変更画面へ送る */
  pinExpired: boolean;
  /** 他人の PIN を再設定できるか（PIN_RESET） */
  canResetOthersPin: boolean;
  /**
   * 緊急ロックの特別アカウントか（/auth/me の emergencyLock・裁定 300）。true ならこの人には緊急ロックの頁だけを出す。
   * サーバを正とし、再読込の一瞬に業務画面が出ないよう auth_operator にも写しを置く。
   */
  emergencyLock: boolean;
  /** POST /emergency-lock/lock が返した新しい鍵へ差し替える（古い鍵はもう通らない） */
  replaceToken: (token: string) => void;
  /** PIN を変えた直後などに hasPin/pinExpired をサーバへ聞き直す */
  refreshPinState: () => Promise<void>;

  login: (token: string, operatorId: number, name: string, role: string,
          mustChangePassword?: boolean, loginCode?: string | null) => void;
  clearMustChangePassword: () => void;
  setHasPin: (v: boolean) => void;
  logout: () => void;
  restore: () => boolean;
}

export const useAuthStore = create<AuthState>((set) => {
  /**
   * サーバの /auth/me に role と hasPin を答え合わせする。
   * localStorage の role は改ざん可能なスナップショットに過ぎない（F6）。
   * hasPin も同じ理由でサーバを正とする — localStorage へは持たせていないが、
   * 未確認の間の既定値（true）はあくまで安全側の仮置きで、真実源はサーバ。
   * 失敗時は今の値のまま — オフライン起動やサーバ再起動中に締め出さない。
   *
   * <p>⚠️ `login()` と `restore()` の双方から呼ぶ。`restore()` だけに置くと、
   * 対話的ログイン直後（<App/> が再 mount されず次の restore() が走らない）に
   * hasPin が起動時の既定値 true のまま session 全体で訂正されない — 初めて
   * PIN を設定する新規操作員がまさにこのケースで、強制設定へ一度も飛ばされない
   * まま働けてしまう（fix round 1, 2026-08-22）。</p>
   */
  const syncWithServer = (currentRole: string | null) => {
    import('../api/auth').then(({ authApi }) =>
      authApi.me().then(res => {
        const serverRole = res.data.role;
        if (serverRole && serverRole !== currentRole) {
          const stored = JSON.parse(localStorage.getItem('auth_operator') || '{}');
          stored.role = serverRole;
          localStorage.setItem('auth_operator', JSON.stringify(stored));
          set({ role: serverRole });
        }
        // loginCode はログイン画面の入力値だけを信用し続けず、/auth/me が返せる環境では
        // サーバ値で答え合わせする。古いバックエンドとの互換のため未返却なら現値を残す。
        if (res.data.loginCode) {
          const stored = JSON.parse(localStorage.getItem('auth_operator') || '{}');
          stored.loginCode = res.data.loginCode;
          localStorage.setItem('auth_operator', JSON.stringify(stored));
          set({ loginCode: res.data.loginCode });
        }
        const emergencyLock = res.data.emergencyLock === true;
        try {
          const stored = JSON.parse(localStorage.getItem('auth_operator') || '{}');
          if (stored.emergencyLock !== emergencyLock) {
            stored.emergencyLock = emergencyLock;
            localStorage.setItem('auth_operator', JSON.stringify(stored));
          }
        } catch { /* 写しが置けなくてもサーバの答えで動く */ }
        set({ hasPin: res.data.hasPin, pinExpired: res.data.pinExpired,
              canResetOthersPin: res.data.canResetOthersPin, emergencyLock });
      }).catch(() => {})
    ).catch(() => {});
  };

  return {
    token: null,
    operatorId: null,
    operatorName: null,
    loginCode: null,
    role: null,
    mustChangePassword: false,
    isAuthenticated: false,
    hasPin: true,
    pinExpired: false,
    canResetOthersPin: false,
    emergencyLock: false,

    replaceToken: (token) => {
      try { localStorage.setItem('auth_token', token); } catch { /* 置けなければ次の要求で 401 → 入り直し */ }
      set({ token });
    },

    /**
     * PIN を変えた直後に呼ぶ。⚠️ <b>await できる形にしてある</b> —
     * `syncWithServer` は fire-and-forget なので、変更直後に画面を切り替えると
     * 「まだ期限切れ」の古い state で PinGate がもう一度ここへ弾き返す。
     */
    refreshPinState: async () => {
      try {
        const { authApi } = await import('../api/auth');
        const res = await authApi.me();
        set({ hasPin: res.data.hasPin, pinExpired: res.data.pinExpired,
              canResetOthersPin: res.data.canResetOthersPin });
      } catch {
        // 失敗しても今の値のまま — 締め出さない
      }
    },

    login: (token, operatorId, name, role, mustChangePassword = false, loginCode = null) => {
      const normalizedLoginCode = loginCode?.trim() || null;
      localStorage.setItem('auth_token', token);
      localStorage.setItem('auth_operator', JSON.stringify({
        operatorId, name, role, mustChangePassword, loginCode: normalizedLoginCode,
      }));
      set({ token, operatorId, operatorName: name, loginCode: normalizedLoginCode,
            role, mustChangePassword, isAuthenticated: true });
      // LoginResponse に hasPin は無い（/auth/login は拡張していない）。
      // ここで /auth/me に答え合わせしないと、リロードするまで既定値 true のまま
      // session 全体が訂正されない（PIN 未設定の新規操作員が強制設定へ飛ばされない）。
      syncWithServer(role);
    },

    clearMustChangePassword: () => {
      set({ mustChangePassword: false });
      const operatorStr = localStorage.getItem('auth_operator');
      if (operatorStr) {
        try {
          const data = JSON.parse(operatorStr);
          data.mustChangePassword = false;
          localStorage.setItem('auth_operator', JSON.stringify(data));
        } catch { /* ignore */ }
      }
    },

    setHasPin: (v) => set({ hasPin: v }),

    logout: () => {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_operator');
      // hasPin/pinExpired は次回ログインで /auth/me を通じてサーバから答え合わせされる。
      // 前の操作員の状態を持ち越さないよう、既定値（hasPin=true = 誤リダイレクトしない
      // 安全側 = 「PIN は在る」に倒す。無いことにすると設定画面へ飛ばしてしまう）。
      set({ token: null, operatorId: null, operatorName: null, loginCode: null,
            role: null, mustChangePassword: false, isAuthenticated: false,
            hasPin: true, pinExpired: false, canResetOthersPin: false, emergencyLock: false });
    },

    restore: () => {
      const token = localStorage.getItem('auth_token');
      const operatorStr = localStorage.getItem('auth_operator');
      if (token && operatorStr) {
        try {
          const { operatorId, name, role, mustChangePassword, loginCode, emergencyLock } = JSON.parse(operatorStr);
          set({ token, operatorId, operatorName: name, loginCode: loginCode || null,
                role, mustChangePassword: mustChangePassword || false, isAuthenticated: true,
                emergencyLock: emergencyLock === true });
          syncWithServer(role);
          return true;
        } catch {
          localStorage.removeItem('auth_token');
          localStorage.removeItem('auth_operator');
        }
      }
      return false;
    },
  };
});
