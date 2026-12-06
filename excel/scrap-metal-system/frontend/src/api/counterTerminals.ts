import client from './client';

/**
 * 固定端末の登録（V166・大王 2026-10-19 草稿 v2「登録済み端末」）。{@code /counter/terminals}。
 *
 * <p>🔴 権限は後端で決まる（登録・鍵の作り直し・名前の変更・作廃・「未登録の端末を通さない」は ADMIN だけ）。
 * 画面で釦を隠すのは見た目だけ —— 操作員が叩いても 403 が返る。</p>
 */

export type TerminalCodeKind = 'REGISTER' | 'TODAY' | 'REKEY';

/** 登録端末 1 台。{@code connected} はいま営業の回でつながっているか */
export interface RegisteredTerminal {
  id: string;
  purpose: string;
  name: string;
  status: 'ACTIVE' | 'REVOKED' | string;
  connected: boolean;
  registeredAt?: string | null;
  /** 登録のコードを出した人（平板には人が居ないので、コードを出した PC の利用者） */
  registeredBy?: string | null;
  rekeyedAt?: string | null;
  lastSeenAt?: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  revokedReason?: string | null;
  /** 最後に名乗った前端の版（外場だけ・後端が覚えていなければ無い） */
  appVersion?: string | null;
}

/** 今日だけ使っている端末（0:00 で切れる） */
export interface TodayOnlyTerminal {
  id: string;
  name: string;
  joinedAt?: string | null;
  lastSeenAt?: string | null;
  connected: boolean;
}

/** まだ使える 6 桁（平文は出さない —— 出した直後の {@link IssuedTerminalCode} だけが持つ） */
export interface OpenTerminalCode {
  id: string;
  purpose: string;
  kind: TerminalCodeKind;
  targetTerminalId?: string | null;
  issuedBy?: string | null;
  issuedAt?: string | null;
  expiresAt: string;
}

export interface IssuedTerminalCode {
  id: string;
  purpose: string;
  kind: TerminalCodeKind;
  /** 6 桁。🔴 この応答にしか存在しない（再読込すると見えない。取り消して出し直す） */
  code: string;
  targetTerminalId?: string | null;
  expiresAt: string;
}

export interface TerminalOverview {
  purpose: string;
  /** 「未登録の端末を通さない」（二段の上線の第 2 段） */
  requireRegistered: boolean;
  terminals: RegisteredTerminal[];
  todayOnly: TodayOnlyTerminal[];
  openCodes: OpenTerminalCode[];
}

export async function getTerminalOverview(purpose = 'OCR'): Promise<TerminalOverview> {
  const { data } = await client.get<TerminalOverview>('/counter/terminals', { params: { purpose } });
  return {
    ...data,
    terminals: data.terminals ?? [],
    todayOnly: data.todayOnly ?? [],
    openCodes: data.openCodes ?? [],
  };
}

/** 「＋ 端末を登録する」—— ADMIN だけ */
export async function issueRegisterCode(purpose = 'OCR'): Promise<IssuedTerminalCode> {
  return (await client.post<IssuedTerminalCode>('/counter/terminals/register-code', null, { params: { purpose } })).data;
}

/** 今日だけのコード —— ADMIN と操作員 */
export async function issueTodayCode(purpose = 'OCR'): Promise<IssuedTerminalCode> {
  return (await client.post<IssuedTerminalCode>('/counter/terminals/today-code', null, { params: { purpose } })).data;
}

/** 鍵を作り直す（この端末だけに効く 6 桁）—— ADMIN だけ */
export async function issueRekeyCode(terminalId: string, purpose = 'OCR'): Promise<IssuedTerminalCode> {
  return (await client.post<IssuedTerminalCode>(`/counter/terminals/${terminalId}/rekey-code`, null,
    { params: { purpose } })).data;
}

export async function cancelTerminalCode(codeId: string): Promise<void> {
  await client.post(`/counter/terminals/codes/${codeId}/cancel`);
}

export async function renameTerminal(terminalId: string, name: string): Promise<void> {
  await client.post(`/counter/terminals/${terminalId}/rename`, { name });
}

export async function revokeTerminal(terminalId: string, reason?: string | null): Promise<void> {
  await client.post(`/counter/terminals/${terminalId}/revoke`, { reason: reason ?? null });
}

/** 今日だけの端末を今すぐ切る —— ADMIN と操作員 */
export async function cutTodayTerminal(todayId: string, purpose = 'OCR'): Promise<void> {
  await client.post(`/counter/terminals/today/${todayId}/cut`, null, { params: { purpose } });
}

export async function setRequireRegistered(requireRegistered: boolean): Promise<void> {
  await client.put('/counter/terminals/settings', { requireRegistered });
}

/* ══════════════════ 開単頁の帯（大王 2026-10-20・D 窓 草稿 v2） ══════════════════ */

/** つながっている OCR 端末 1 台。登録端末は {@code registeredTerminalId}、今日だけは {@code todayId}（当日の端末の行 id） */
export interface OcrConnectedTerminal {
  name: string;
  registeredTerminalId?: string | null;
  todayId?: string | null;
}

/** 登録してあるが、いまつながっていない端末。最後の接続が新しい順 */
export interface OcrOfflineTerminal {
  name: string;
  lastSeenAt?: string | null;
}

/** 帯に出す 6 桁。🔴 同じ権限の PC には同じ番号（ADMIN は登録、操作員は今日だけ）。使われる・切れると次の問いで新しくなる */
export interface OcrSharedCode {
  code: string;
  kind: TerminalCodeKind;
  expiresAt: string;
}

export interface OcrTerminalStatus {
  live: boolean;
  /** 使える登録端末の台数（作廃は数えない） */
  registered: number;
  connected: OcrConnectedTerminal[];
  offline: OcrOfflineTerminal[];
  /** 営業中で、つながっている端末が 0 台のときだけ */
  code?: OcrSharedCode | null;
}

export async function getOcrTerminalStatus(): Promise<OcrTerminalStatus> {
  const { data } = await client.get<OcrTerminalStatus>('/counter/terminals/ocr-status');
  return { ...data, registered: data.registered ?? 0, connected: data.connected ?? [], offline: data.offline ?? [] };
}

/* ══════════════════ 開単頁の外場の帯（大王 2026-10-20・D 窓 草稿 v1 ①〜④） ══════════════════ */

/** 「今日は外場を使わない」を押した人と時刻（この営業の班だけ。次の営業開始でまた帯が出る） */
export interface FieldBannerDismissal {
  by: string;
  at: string;
}

/** OCR の帯と同じ形に、外場の開関と「今日は外場を使わない」を足したもの */
export interface FieldTerminalStatus extends OcrTerminalStatus {
  /** 後端の外場開関（app.field.enabled）。false なら他は全部空 */
  enabled: boolean;
  /** この班で「今日は外場を使わない」が押されていれば。押されている間はコードを出さない */
  dismissed?: FieldBannerDismissal | null;
}

function normalizeField(data: FieldTerminalStatus): FieldTerminalStatus {
  return { ...data, enabled: data.enabled === true, registered: data.registered ?? 0,
    connected: data.connected ?? [], offline: data.offline ?? [], dismissed: data.dismissed ?? null };
}

export async function getFieldTerminalStatus(): Promise<FieldTerminalStatus> {
  const { data } = await client.get<FieldTerminalStatus>('/counter/terminals/field-status');
  return normalizeField(data);
}

/** 「今日は外場を使わない」。誰が・いつ押したかは後端が班に残す */
export async function dismissFieldBanner(): Promise<FieldTerminalStatus> {
  const { data } = await client.post<FieldTerminalStatus>('/counter/terminals/field-banner/dismiss');
  return normalizeField(data);
}
