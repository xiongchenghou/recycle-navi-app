import client from './client';

export interface LoginRequest {
  /** ログインID（推奨） */
  loginCode: string;
  password: string;
  /** この端末の目印（utils/loginDevice.ts）。締め出しを端末ごとにする */
  deviceId?: string;
}

export interface BrandingResponse {
  companyName?: string;
  sloganText?: string;
  logoImage?: string;
}

/** ログイン画面の相場板の1行（公開端点 — 金属種・円建て価格・日付のみ） */
export interface MarketBoardRow {
  metalType: string;
  price: number;
  priceDate: string;
}

export interface LoginResponse {
  token: string;
  operatorId: number;
  operatorName: string;
  role: string;
  mustChangePassword: boolean;
}

export interface MeResponse {
  operatorId: number;
  operatorName: string;
  /** 表示用。PIN 設定などで「今どの操作員か」を取り違えないために使う。 */
  loginCode?: string | null;
  role: string;
  hasPin: boolean;
  /** PIN が寿命（既定10日）を過ぎている。true なら前端は PIN 変更画面へ送る */
  pinExpired: boolean;
  /** 他人の PIN を再設定できるか（PIN_RESET capability。既定は makoto だけ） */
  canResetOthersPin: boolean;
  /** 緊急ロックの特別アカウントか（裁定 300）。true なら緊急ロックの頁だけを出す。古い後端では来ない */
  emergencyLock?: boolean;
}

export const authApi = {
  /** ログイン画面用ブランディング（公開エンドポイント） */
  branding: () => client.get<BrandingResponse>('/auth/branding'),

  /** ログイン画面の相場板（公開エンドポイント。空配列なら前端は標語へ降格） */
  marketBoard: () => client.get<MarketBoardRow[]>('/auth/market-board'),

  /** Login with loginCode + password */
  // 401 は「パスワード違い」であって期限切れではない → 強制ログアウトから外す（入り直しの小窓で間違えても頁を離れない）
  login: (data: LoginRequest) => client.post<LoginResponse>('/auth/login', data, { skipAuthRedirect: true }),

  /** Get current user info (requires auth) */
  me: () => client.get<MeResponse>('/auth/me'),

  /** Change password (requires auth) */
  changePassword: (data: { oldPassword: string; newPassword: string }) =>
    client.post('/auth/change-password', data),

  /** PIN 設定・変更（初回は currentPassword、以降は currentPin で本人確認） */
  setPin: (data: { currentPassword?: string; currentPin?: string; newPin: string }) =>
    client.post<{ message: string }>('/auth/pin', data),

  /**
   * PIN 検証（成功時は今回の免除時間 graceHours を返す）。
   * 失敗時は 401（「PIN が違います」）— ログイン中の JWT が切れたわけではないので、
   * `skipAuthRedirect` でグローバル拦截器の強制ログアウトから外す（`api/client.ts` 参照）。
   */
  /**
   * PIN 照合。⚠️ `password` は<b>PIN の代わり</b>（大王裁定 2026-08-22）。
   * どちらか一方だけを送る。`path` はどの画面で通ったかの記録用（後端が WARN に残す）。
   */
  verifyPin: (body: { pin?: string; password?: string; path?: string }) =>
    client.post<{ verified: boolean; byPassword?: boolean }>('/auth/pin/verify', body, { skipAuthRedirect: true }),

  /** PIN の関所の方針（ログインしていれば誰でも読める） */
  getPinPolicy: () =>
    client.get<PinPolicyDTO>('/auth/pin-policy'),

  /** 方針の保存（ADMIN のみ） */
  savePinPolicy: (data: { protectedPaths: string[]; idleLockSeconds: number; pinMaxAgeDays: number }) =>
    client.put<PinPolicyDTO>('/auth/pin-policy', data),

  /** 関所を一時停止（ADMIN のみ。この画面自体が PIN の内側にある） */
  pausePinPolicy: (hours: number) =>
    client.post<PinPolicyDTO>('/auth/pin-policy/pause', { hours }),

  /** 停止を解いて即座に稼働へ戻す（ADMIN のみ） */
  resumePinPolicy: () =>
    client.post<PinPolicyDTO>('/auth/pin-policy/resume'),

  /** 全操作員の PIN 状態（ADMIN のみ）。hash は含まない */
  getPinStatus: () =>
    client.get<PinStatusRow[]>('/auth/pin-status'),

  /** 他人の PIN を消す（ADMIN かつ PIN_RESET。新しい PIN はこちらで決めない） */
  resetOthersPin: (operatorId: number) =>
    client.post<{ message: string }>(`/auth/pin/reset/${operatorId}`),
};

export interface PinPolicyDTO {
  protectedPaths: string[];
  idleLockSeconds: number;
  pinMaxAgeDays: number;
  /** この時刻まで関所を停止（ISO）。null = 稼働中 */
  pausedUntil?: string | null;
  pausedBy?: string | null;
  /** サーバが判定した「いま停止中か」。⚠️ 期限の正はサーバの時計 */
  paused?: boolean;
  pauseMaxHours?: number;
}

export interface PinStatusRow {
  operatorId: number;
  loginCode: string;
  name: string;
  role: string;
  active: boolean;
  hasPin: boolean;
  pinSetAt: string | null;
  pinExpired: boolean;
}
