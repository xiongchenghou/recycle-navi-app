import type { FieldTerminalStatus, OcrConnectedTerminal, OcrTerminalStatus, OpenTerminalCode, RegisteredTerminal, TerminalCodeKind, TerminalOverview, TodayOnlyTerminal } from '../api/counterTerminals';

/**
 * 「登録済み端末」の判断（V166・大王 2026-10-19 草稿 v2）。JSX に判断を書かないための置き場（並行窓口の作法 ⑦）。
 */

export type TerminalStatusKind = 'connected' | 'waiting' | 'revoked';

/** 状態の札。🔴 作廃済みは接続していても「作廃済み」（もう入れない） */
export function terminalStatusKind(t: Pick<RegisteredTerminal, 'status' | 'connected'>): TerminalStatusKind {
  if (t.status !== 'ACTIVE') return 'revoked';
  return t.connected ? 'connected' : 'waiting';
}

/** 一覧の並び: 使える端末（名前順）→ 作廃済み（作廃が新しい順）。作廃済みは灰色で残す（いつ誰が作廃したか見える） */
export function sortTerminals<T extends Pick<RegisteredTerminal, 'status' | 'name' | 'revokedAt'>>(rows: readonly T[]): T[] {
  const active = rows.filter((r) => r.status === 'ACTIVE').sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  const revoked = rows.filter((r) => r.status !== 'ACTIVE')
    .sort((a, b) => (b.revokedAt ?? '').localeCompare(a.revokedAt ?? ''));
  return [...active, ...revoked];
}

/** 6 桁の残り時間「m:ss」。切れていれば null（画面から消す） */
export function codeRemaining(expiresAt: string | null | undefined, nowMs: number): string | null {
  const t = expiresAt ? Date.parse(expiresAt) : NaN;
  if (Number.isNaN(t)) return null;
  const sec = Math.floor((t - nowMs) / 1000);
  if (sec <= 0) return null;
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/**
 * 前の一覧に無かった使える端末（「新しい端末が登録されました」の知らせ）。
 * {@code previous} が null（初めての読み込み）なら何も知らせない —— 開いた瞬間に全部を「新しい」と言わない。
 */
export function newlyRegisteredTerminals<T extends Pick<RegisteredTerminal, 'id' | 'status'>>(
  previous: ReadonlySet<string> | null, rows: readonly T[]): T[] {
  if (previous == null) return [];
  return rows.filter((r) => r.status === 'ACTIVE' && !previous.has(r.id));
}

/** 「M/D HH:mm」。今日なら「今日 HH:mm」の形にするため {@code today} を返す。読めなければ null（「いつ」を捏造しない） */
export function terminalWhen(iso: string | null | undefined, now: Date):
  { today: true; clock: string } | { today: false; date: string; clock: string } | null {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso) : null;
  if (!m) return null;
  const clock = `${m[4]}:${m[5]}`;
  const sameDay = Number(m[1]) === now.getFullYear() && Number(m[2]) === now.getMonth() + 1 && Number(m[3]) === now.getDate();
  return sameDay ? { today: true, clock } : { today: false, date: `${Number(m[2])}/${Number(m[3])}`, clock };
}

/** コードの種類の札の鍵 */
export function codeKindLabelKey(kind: TerminalCodeKind | string):
  'counterTerminals.codeKind.REGISTER' | 'counterTerminals.codeKind.TODAY' | 'counterTerminals.codeKind.REKEY' {
  return kind === 'TODAY' ? 'counterTerminals.codeKind.TODAY'
    : kind === 'REKEY' ? 'counterTerminals.codeKind.REKEY' : 'counterTerminals.codeKind.REGISTER';
}

/** まだ使えるコード（期限内）。期限の近い順 */
export function liveCodes<T extends Pick<OpenTerminalCode, 'expiresAt'>>(codes: readonly T[], nowMs: number): T[] {
  return codes.filter((c) => codeRemaining(c.expiresAt, nowMs) != null)
    .sort((a, b) => Date.parse(a.expiresAt) - Date.parse(b.expiresAt));
}

/** 一覧に並べる用途（後端 RegisteredTerminalPurpose: OCR＝受付の iPad・FIELD＝外場の DT3） */
export const TERMINAL_PURPOSES = ['OCR', 'FIELD'] as const;
export type TerminalPurpose = (typeof TERMINAL_PURPOSES)[number];

export type MergedTerminalOverview = {
  requireRegistered: boolean;
  terminals: RegisteredTerminal[];
  /** 今日だけの端末は用途を持たないので、どちらの一覧から来たかを付ける（切るときに要る） */
  todayOnly: (TodayOnlyTerminal & { purpose: TerminalPurpose })[];
  openCodes: OpenTerminalCode[];
};

/**
 * 用途ごとの一覧（TERMINAL_PURPOSES の順・読めなかった方は null）を 1 枚にする。
 * 読めなかった用途は前の値をそのまま残す（一覧から端末が消えたように見せない）。
 * 「未登録の端末を通さない」は全用途で 1 つ —— 読めた方の値を使う。
 */
export function mergeTerminalOverviews(
  parts: readonly (TerminalOverview | null)[],
  prev: MergedTerminalOverview | null,
): MergedTerminalOverview {
  const out: MergedTerminalOverview = { requireRegistered: prev?.requireRegistered ?? false, terminals: [], todayOnly: [], openCodes: [] };
  let required: boolean | null = null;
  TERMINAL_PURPOSES.forEach((purpose, i) => {
    const part = parts[i] ?? null;
    if (part) {
      if (required === null) required = part.requireRegistered;
      out.terminals.push(...part.terminals.map((r) => ({ ...r, purpose })));
      out.todayOnly.push(...part.todayOnly.map((d) => ({ ...d, purpose })));
      out.openCodes.push(...part.openCodes.map((c) => ({ ...c, purpose })));
    } else if (prev) {
      out.terminals.push(...prev.terminals.filter((r) => r.purpose === purpose));
      out.todayOnly.push(...prev.todayOnly.filter((d) => d.purpose === purpose));
      out.openCodes.push(...prev.openCodes.filter((c) => c.purpose === purpose));
    }
  });
  if (required !== null) out.requireRegistered = required;
  return out;
}

/* ══════════════════ 開単頁の帯（大王 2026-10-20 問答卡・D 窓 草稿 v2 ①〜⑥） ══════════════════ */

/**
 * 帯の形。{@code pre} = 営業前（青・営業開始）／{@code none} = 営業中・登録 0 台（黄）／
 * {@code off} = 営業中・登録はあるがつながっていない（黄）／null = 出さない。
 */
export type OcrBannerState = 'pre' | 'none' | 'off' | null;

export interface OcrBannerInput {
  /** 営業の回が開いているか。null = まだ判らない */
  liveOpen: boolean | null;
  /** この PC の利用者のテストの回が開いている（テストは自分のコードを持つので黄色は出さない） */
  testOpen: boolean;
  /** 後端の答え。null = まだ判らない・読めなかった */
  terminalStatus: OcrTerminalStatus | null;
}

/**
 * <ul>
 *   <li>営業前は青（10-19 のまま）</li>
 *   <li>🔴 営業中でつながっている OCR 端末が 0 台なら黄。手で閉じられない（つながると自分で消える）</li>
 *   <li>テストの回を開いている・判らない間は出さない —— 判らないことで操作員を急かさない</li>
 * </ul>
 */
export function ocrBannerState(input: OcrBannerInput): OcrBannerState {
  if (input.liveOpen === false) return 'pre';
  if (input.liveOpen !== true || input.testOpen) return null;
  const s = input.terminalStatus;
  if (!s || !s.live || s.connected.length > 0) return null;
  return s.registered === 0 ? 'none' : 'off';
}

/**
 * 交易条の ☰ の左の OCR の格（外寸固定・大王 2026-11-05 問答卡）がいま何を言うか。格は<b>常にある</b>ので、
 * 黄・青・緑の他に「平常（✓ OCR）」「テスト中」「判らない（—）」も持つ —— どの状態でも外寸は同じ（裁定 111）。
 * 黄・青の判断は {@link ocrBannerState} のまま（ここは包むだけ）。
 */
export type OcrSlotState = 'pre' | 'none' | 'off' | 'just' | 'ok' | 'test' | 'idle';

export function ocrSlotState(input: OcrBannerInput & { justConnected: string | null }): OcrSlotState {
  const banner = ocrBannerState(input);
  if (banner) return banner;
  if (input.liveOpen !== true) return 'idle';
  if (input.testOpen) return 'test';
  if (input.justConnected) return 'just';
  return (input.terminalStatus?.connected.length ?? 0) > 0 ? 'ok' : 'idle';
}

/** 営業中なのにつながっている OCR 端末が 0 台（黄色の帯が出ている）。「OCR へ渡す」は送らずに案内の枠を出す */
export function noConnectedOcrTerminal(input: OcrBannerInput): boolean {
  const state = ocrBannerState(input);
  return state === 'none' || state === 'off';
}

/* ── 外場の帯（D 窓 草稿 v1 ①〜④・大王 2026-10-20） ── */

export type FieldBannerState = 'none' | 'off' | null;

export interface FieldBannerInput {
  liveOpen: boolean | null;
  testOpen: boolean;
  fieldStatus: FieldTerminalStatus | null;
}

/**
 * 外場の黄色の帯。営業中（受付の班が LIVE）・テスト中でない・外場の開関が開いている・外場の営業の班が開いている・
 * つながっている外場端末が 0 台・「今日は外場を使わない」が押されていない —— のときだけ出す。
 * 登録 0 台なら ①、登録はあるがつながっていなければ ②。OCR と違い営業前の青い帯は無い（外場は営業開始で一緒に開く）。
 */
export function fieldBannerState(input: FieldBannerInput): FieldBannerState {
  if (input.liveOpen !== true || input.testOpen) return null;
  const s = input.fieldStatus;
  if (!s || !s.enabled || !s.live || s.connected.length > 0 || s.dismissed) return null;
  return s.registered === 0 ? 'none' : 'off';
}

/**
 * 外場端末を待っている（つながっている外場端末が 0 台）。「今日は外場を使わない」で帯を畳んでいても待っている扱い ——
 * その後に外場の平板がつながったら緑の帯を出す（草稿 ③）。
 */
export function fieldAwaitingTerminal(input: FieldBannerInput): boolean {
  if (input.liveOpen !== true || input.testOpen) return false;
  const s = input.fieldStatus;
  return !!s && s.enabled && s.live && s.connected.length === 0;
}

/** {@link terminalWhen} の時刻が「昨日」か（② の「最後の接続 昨日 17:40」） */
export function isYesterday(iso: string | null | undefined, now: Date): boolean {
  const m = iso ? /^(\d{4})-(\d{2})-(\d{2})T/.exec(iso) : null;
  if (!m) return false;
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return Number(m[1]) === y.getFullYear() && Number(m[2]) === y.getMonth() + 1 && Number(m[3]) === y.getDate();
}

/**
 * 案内の枠が出ている間に端末がつながった → 送り先にする平板の行。
 * 登録端末は登録簿の id で、今日だけは行 id で突き合わせる（同じ登録端末の行が複数なら新しく入った方）。
 */
export function connectedDispatchCandidate<T extends { id: string; registeredTerminalId?: string | null; joinedAt?: string | null }>(
  connected: readonly OcrConnectedTerminal[], candidates: readonly T[]): T | null {
  for (const c of connected) {
    const hit = candidates
      .filter((d) => (c.registeredTerminalId != null && d.registeredTerminalId === c.registeredTerminalId)
        || (c.todayId != null && d.id === c.todayId))
      .sort((a, b) => (b.joinedAt ?? '').localeCompare(a.joinedAt ?? ''))[0];
    if (hit) return hit;
  }
  return null;
}

/* ── ☰ の角の点（大王 2026-11-07 問答卡「☰ 上亮小圆点」） ── */

/** OCR・外場の格は ☰ の一覧の中へ入った。閉じた ☰ からも問題が判るよう角に点を灯す: 黄＝問題（黄・橙の格）・青＝営業前 */
export type OrderStatusAlert = 'warn' | 'pre' | null;

/** OCR・外場の格の浮き層に付ける印。☰ はこの中の押下では閉じない（浮き層は body へ描かれ ☰ の外になるため） */
export const ORDER_STATUS_POP = 'order-status-pop';

export interface OrderStatusAlertInput {
  ocr: OcrSlotState;
  field: FieldBannerState;
  /** 外場の格が出る店か（外場の開関が開いていて、端末状態が無効でない） */
  fieldShown: boolean;
  /** 外場の同期（開単の受け渡し）が切れている —— 開関に関係なく格は橙になる */
  fieldLinkError: boolean;
}

/** 格が黄・橙なら 'warn'、OCR が営業前（青）なら 'pre'、それ以外（平常・緑の 5 秒・灰）は点を出さない */
export function orderStatusAlert(input: OrderStatusAlertInput): OrderStatusAlert {
  if (input.ocr === 'none' || input.ocr === 'off') return 'warn';
  if (input.fieldLinkError) return 'warn';
  if (input.fieldShown && (input.field === 'none' || input.field === 'off')) return 'warn';
  if (input.ocr === 'pre') return 'pre';
  return null;
}
