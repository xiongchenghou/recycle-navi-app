import client from './client';

export interface ManagedOperator {
  id: number;
  name: string;
  loginCode: string | null;
  role: 'ADMIN' | 'OPERATOR' | string;
  active: boolean;
  lastLoginAt: string | null;
  /** 緊急ロックの特別アカウント（裁定 300）。ほかの管理者からは変えられない（後端が 403 で守る）。古い後端では来ない */
  emergencyLock?: boolean;
  /** 以下 V222〔仮番〕・裁定 305〔仮番〕。古い後端では来ない（画面は「—」） */
  mustChangePassword?: boolean;
  /** NULL = V50 より前に作られた行 */
  createdAt?: string | null;
  /** 検証用の札（管理者が手で付ける） */
  testAccount?: boolean;
  /** 最後に成功したログインの端末（「Chrome・Windows」） */
  lastLoginDevice?: string | null;
  /** 今日（4:00 から）ログインした端末の数。本当に今つながっている台数ではない */
  todayDevices?: number;
  /** 直近 30 日の伝票（旧い名前の分も含む） */
  slips30d?: number;
}

export interface CreateOperatorRequest {
  name: string;
  loginCode: string;
  password: string;
  role: 'ADMIN' | 'OPERATOR';
}

/** 人事档案（V50）。すべて任意項目 — 作成時は空でよく、後からいつでも足せる */
export interface OperatorProfile {
  operatorId?: number;
  postalCode?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  birthDate?: string | null;
  hiredOn?: string | null;
  retiredOn?: string | null;
  jobTitle?: string | null;
  department?: string | null;
  idDocumentType?: string | null;
  idDocumentNo?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  note?: string | null;
  /** 本人写真の base64（compressImage() で縮小済み） */
  photoImage?: string | null;
  /** 証件写しの base64 を JSON 配列で（parsePhotos() が解く） */
  documentImages?: string | null;
}

export interface OperatorDetail extends ManagedOperator {
  /** NULL = V50 より前に作られた行（作成時刻は不明。推測して埋めていない） */
  createdAt: string | null;
  profile: OperatorProfile;
  stats: {
    byType: Array<{
      slip_type: string | null;
      slip_count: number;
      total_amount: number;
      last_date: string | null;
    }>;
    monthly: Array<{ ym: string; slip_count: number; total_amount: number }>;
    totalSlips: number;
    matchedByName: string;
    /** 旧い名前ごとの伝票数（V222〔仮番〕・実績に含めた分）。古い後端では来ない */
    formerNames?: Array<{ name: string; slip_count: number }>;
  };
  /** 現在有効な能力（capability）名の一覧（例: CASH_FUND_MANAGE）。2026-09-01 追加 */
  capabilities?: string[];
  /** 後端の判定。前端で組み立て直さない（口径が二重になる） */
  deletable: boolean;
  deleteBlockers: Array<{ kind: string; label: string; count: number }>;
  isSelf: boolean;
  /** 以下 V222〔仮番〕 */
  formerNames?: Array<{ name: string; changedAt: string | null }>;
  devicesToday?: Array<{ label: string | null; since: string | null; newDevice: boolean; ip: string | null }>;
  recentChanges?: OperatorChangeEvent[];
  /** 記録の始まり（V222 の適用時刻）。null = 分からない */
  recordsSince?: string | null;
}

/** ログインの記録の結果（後端 operator_login_events.result） */
export type LoginEventResult =
  | 'SUCCESS' | 'BAD_PASSWORD' | 'UNKNOWN_ID' | 'INACTIVE' | 'LOCKED' | 'LOCKDOWN' | 'FORCED_LOGOUT';

export interface OperatorLoginEvent {
  id: number;
  occurredAt: string;
  operatorId: number | null;
  operatorName: string | null;
  role: string | null;
  result: LoginEventResult | string;
  attemptNo: number | null;
  /** 「Chrome・Windows」 */
  device: string | null;
  /** 伏せてある（192.xx.xx.25） */
  ip: string | null;
  newDevice: boolean;
  slackNotified: boolean;
  /** FORCED_LOGOUT のとき押した人 */
  actorName: string | null;
}

export interface LoginEventsResponse {
  since: string | null;
  days: number;
  events: OperatorLoginEvent[];
  summary: {
    success: number;
    failed: number;
    newDevices: number;
    newDevicesNotified: number;
    lockedPeople?: number;
  };
}

/** 変更の記録の何を（後端 OperatorChangeEventService の定数） */
export type ChangeAction =
  | 'CREATE' | 'RENAME' | 'LOGIN_CODE' | 'ROLE' | 'DEACTIVATE' | 'REACTIVATE' | 'PASSWORD_RESET'
  | 'LOGOUT' | 'DELETE' | 'CAPABILITY_GRANT' | 'CAPABILITY_REVOKE' | 'TEST_ACCOUNT' | 'PROFILE' | 'LOGIN_UNLOCK';

export interface OperatorChangeEvent {
  id: number;
  occurredAt: string;
  actorName: string | null;
  actorLoginCode: string | null;
  targetId: number | null;
  targetName: string | null;
  targetLoginCode: string | null;
  action: ChangeAction | string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface ChangeEventsResponse {
  since: string | null;
  events: OperatorChangeEvent[];
}

/** 操作員管理 API（全端点 ADMIN 限定, F6） */
export const operatorAdminApi = {
  list: () => client.get<ManagedOperator[]>('/operators/manage'),
  create: (req: CreateOperatorRequest) => client.post('/operators', req),
  changeRole: (id: number, role: 'ADMIN' | 'OPERATOR') =>
    client.patch(`/operators/${id}/role`, { role }),
  changeActive: (id: number, active: boolean) =>
    client.patch(`/operators/${id}/active`, { active }),
  resetPassword: (id: number, password: string) =>
    client.post(`/operators/${id}/reset-password`, { password }),

  /** 詳細パネル用。档案 + 実績 + 削除可否を 1 往復で取る */
  detail: (id: number) => client.get<OperatorDetail>(`/operators/${id}/detail`),
  /**
   * 能力の付与（ADMIN）。白名単は後端が持つ — 現状 CASH_FUND_MANAGE のみ
   * （三勘定現金締めの運用開始・資金操作の鍵。付与手段が製品に無く SQL 直打ちしか
   * なかった死結を解いた 2026-09-01 F-01）。冪等: 既に有効なら granted:false。
   */
  grantCapability: (id: number, capability: string) =>
    client.post<{ granted: boolean; alreadyActive?: boolean }>(`/operators/${id}/capabilities`, { capability }),
  /** 能力の撤回（revoked_at を打つだけで行は消さない — 監査痕跡）。無ければ revoked:false */
  revokeCapability: (id: number, capability: string) =>
    client.delete<{ revoked: boolean }>(`/operators/${id}/capabilities/${capability}`),
  saveProfile: (id: number, profile: OperatorProfile) =>
    client.put(`/operators/${id}/profile`, profile),
  /** 物理削除。痕跡があると後端が 409 で止める（前端は事前に detail で判って無効化しておく） */
  remove: (id: number) => client.delete(`/operators/${id}`),

  /** ログインの締め出し中の人（ID ごと、またはどれかの端末で）。lockedUntil は JST の壁時計 */
  listLoginLocks: () => client.get<LoginLockRow[]>('/operators/login-locks'),
  /** 締め出しを解く（その ID の全端末分・大王 2026-11-16「全按推荐」②）。もう解けていれば unlocked:false */
  unlockLogin: (id: number) => client.post<{ id: number; unlocked: boolean }>(`/operators/${id}/login-unlock`),

  /**
   * すべての端末をログアウト（裁定 305〔仮番〕）。自分に押すと「ほかの端末をログアウト」で、
   * 本機用の新しいトークンが token に入って返る（呼び元が差し替える）。
   */
  logoutEverywhere: (id: number) =>
    client.post<{ id: number; self: boolean; token?: string }>(`/operators/${id}/logout`),
  rename: (id: number, name: string) => client.patch(`/operators/${id}/name`, { name }),
  changeLoginCode: (id: number, loginCode: string) => client.patch(`/operators/${id}/login-code`, { loginCode }),
  setTestAccount: (id: number, testAccount: boolean) =>
    client.patch(`/operators/${id}/test-account`, { testAccount }),
  /** ログインの記録。days は 1（今日・4:00 から）/ 7 / 30 */
  loginEvents: (params: { days: 1 | 7 | 30; operatorId?: number; failuresOnly?: boolean }) =>
    client.get<LoginEventsResponse>('/operators/login-events', { params }),
  changeEvents: (params: { operatorId?: number; limit?: number } = {}) =>
    client.get<ChangeEventsResponse>('/operators/change-events', { params }),
};

export interface LoginLockRow {
  operatorId: number;
  lockedUntil: string;
}
