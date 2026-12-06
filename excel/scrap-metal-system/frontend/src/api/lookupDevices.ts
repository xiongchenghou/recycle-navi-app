import client from './client';

/**
 * 会社しらべ（kaisha.recycle-navi.co.jp）の端末管理 API（V98、全端点 ADMIN 限定）。
 *
 * <p>契約は後端 {@code LookupDeviceAdminController} が正本。応答に令牌やコードの
 * <b>ハッシュは含まれない</b>（後端が画面向けの形に落としてから返す）。
 * 発行したコードの原文は {@link lookupDeviceAdminApi.issueCode} の応答で 1 回だけ返り、
 * 二度と取り出せない。</p>
 */

/** ⚠️ 後端は `spring.jackson.default-property-inclusion=non_null` なので null の項目は応答から<b>消える</b>。型は optional */
export interface LookupDeviceView {
  id: number;
  label: string;
  activatedAt: string;
  lastSeenAt?: string | null;
  requestCount: number;
  revokedAt?: string | null;
  revokedBy?: string | null;
  /** 登録したときの IP（V100） */
  activatedIp?: string | null;
  /** 最後に使ったときの IP（V100） */
  lastSeenIp?: string | null;
  /** 登録したときの User-Agent。機種は<b>推定</b>（MAC アドレスはブラウザから取れない・V100） */
  userAgent?: string | null;
  /** この端末を登録するのに使ったコードを発行した人（V100） */
  issuedBy?: string | null;
}

/** 端末の履歴（V100）。端末を消しても残る */
export interface LookupDeviceEvent {
  id: number;
  deviceId?: number | null;
  deviceLabel: string;
  /** ACTIVATE / SEARCH / REGISTRATION / REVOKE / RESUME / DELETE */
  kind: string;
  at: string;
  ip?: string | null;
  detail?: string | null;
}

export interface LookupPendingCode {
  id: number;
  deviceLabel: string;
  issuedBy?: string | null;
  issuedAt: string;
  expiresAt: string;
}

export interface LookupDevicesOverview {
  /** false = サーバ側で通路が閉じている（COMPANY_LOOKUP_ENABLED=false）。発行しても端末は使えない */
  enabled: boolean;
  devices: LookupDeviceView[];
  pendingCodes: LookupPendingCode[];
}

export interface IssuedLookupCode {
  /** 原文。この応答でだけ見える */
  code: string;
  deviceLabel: string;
  expiresAt: string;
}

export const lookupDeviceAdminApi = {
  overview: () => client.get<LookupDevicesOverview>('/lookup-devices'),
  issueCode: (label: string) => client.post<IssuedLookupCode>('/lookup-devices/codes', { label }),
  revoke: (id: number) => client.post<void>(`/lookup-devices/${id}/revoke`),
  /** 停止を解く。同じ令牌のまま戻るので新しいコードは要らない（V100） */
  resume: (id: number) => client.post<void>(`/lookup-devices/${id}/resume`),
  /** 行ごと消す。令牌も消えるので元に戻せない（失くした端末はこちら・V100） */
  remove: (id: number) => client.delete<void>(`/lookup-devices/${id}`),
  events: (deviceId?: number, limit = 50) =>
    client.get<LookupDeviceEvent[]>('/lookup-devices/events', { params: { deviceId, limit } }),
};
