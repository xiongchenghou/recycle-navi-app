/**
 * 外場の接続コード画面の判断（D 草稿 v1・大王 10-18 点頭）。画面は FieldPairingPage.tsx が並べるだけ。
 *
 * - 6 桁そろって・つながっていて・待たされていないときだけ「接続」が押せる
 * - 待ち（429）は後端の Retry-After の秒数だけ数える。秒数が来なければ時間を作らず「しばらく」だけ言い、鍵盤は止めない（行き止まりにしない）
 * - 結果が分からない（送ったが返事が来ない）ときは二度と自動で送らない。「結果を確認」か「やめて新しいコードで」だけ
 */
import type { FieldRow, FieldTab } from './fieldModel';
import type { FieldEntryOutcome } from './fieldPairingPort';

export const PAIRING_CODE_LENGTH = 6;

export type PairingNotice = 'bad' | 'ended' | null;

export type PairingView =
  | { kind: 'input'; notice: PairingNotice }
  | { kind: 'busy' }
  /** retryAtMs が null ＝ 後端が秒数をくれなかった */
  | { kind: 'locked'; retryAtMs: number | null }
  | { kind: 'unknown' }
  // ── 固定端末の入場（V164・大王 2026-10-19 草稿 v2）──
  /** 鍵で入っている最中。retrying＝前の聞き直しが網で落ちた（10 秒後にもう一度） */
  | { kind: 'entering'; retrying: boolean }
  /** 「営業開始をお待ちください」。10 秒ごとに retry で聞き直す */
  | { kind: 'waiting'; name: string | null; retry: WaitingRetry }
  /** 「この端末は登録されていません」（鍵が無くなった・作廃された） */
  | { kind: 'unregistered' }
  /** B「この端末をどう使いますか？」 */
  | { kind: 'choose'; code: string }
  /** C「この端末の名前」 */
  | { kind: 'name'; code: string; choice: EntryChoice; notice: EntryNameNotice }
  /** D「「X」を登録しました」→ then へ */
  | { kind: 'registered'; name: string; then: 'joined' | { waitingName: string | null } };

export type EntryChoice = 'REGISTER' | 'TODAY';
export type EntryNameNotice = 'taken' | 'invalid' | 'todayOnly' | null;
/** 待っている間に聞き直す口: 鍵で入る／今日だけ（コードはまだ使っていない） */
export type WaitingRetry = { kind: 'key' } | { kind: 'today'; code: string; name: string };

export type FieldJoinOutcome =
  | { kind: 'joined' }
  | { kind: 'bad' }
  | { kind: 'locked'; retryAfterSec: number | null }
  /** 班次が閉じた・端末が外された（もう一度コードから） */
  | { kind: 'ended' }
  | { kind: 'unknown' };

export type PairingKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'back';

/** 電卓式（7 8 9 が上）＝重量・車番の鍵盤と同じ並び（大王 11-08 卡答・外場体検 11-19 ②） */
export const PAIRING_KEYS: readonly PairingKey[] = ['7', '8', '9', '4', '5', '6', '1', '2', '3', 'back', '0'];

export function pressPairingKey(code: string, key: PairingKey): string {
  if (key === 'back') return code.slice(0, -1);
  return code.length >= PAIRING_CODE_LENGTH ? code : code + key;
}

/** 秒数の付いた待ちは、時刻が来たら ① へ戻す（数え終わったら自動で入れられる） */
export function settlePairingView(view: PairingView, nowMs: number): PairingView {
  if (view.kind === 'locked' && view.retryAtMs !== null && nowMs >= view.retryAtMs) return { kind: 'input', notice: null };
  return view;
}

/** 鍵盤が押せるか。秒数の無い待ちは止めない（いつ解けるか分からないのに止めると出口が無くなる） */
export function pairingKeypadEnabled(view: PairingView): boolean {
  if (view.kind === 'input') return true;
  if (view.kind === 'locked') return view.retryAtMs === null;
  return false;
}

export function canConnectPairing(view: PairingView, code: string, online: boolean): boolean {
  return online && code.length === PAIRING_CODE_LENGTH && pairingKeypadEnabled(view);
}

export function lockRemainingSec(view: PairingView, nowMs: number): number | null {
  if (view.kind !== 'locked' || view.retryAtMs === null) return null;
  return Math.max(0, Math.ceil((view.retryAtMs - nowMs) / 1000));
}

/** 292 → "4:52" */
export function formatPairingCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 返事 → 次の画面。'joined' は開単画面へ移る合図 */
export function viewAfterJoin(outcome: FieldJoinOutcome, nowMs: number): PairingView | 'joined' {
  switch (outcome.kind) {
    case 'joined': return 'joined';
    case 'bad': return { kind: 'input', notice: 'bad' };
    case 'ended': return { kind: 'input', notice: 'ended' };
    case 'locked': {
      const s = outcome.retryAfterSec;
      return { kind: 'locked', retryAtMs: s !== null && Number.isFinite(s) && s > 0 ? nowMs + Math.ceil(s) * 1000 : null };
    }
    case 'unknown': return { kind: 'unknown' };
  }
}

/** 格子に残す数字：違った・待たされた・班が終わったときは消し、送った最中と結果不明のときは送った数字を見せる */
export function codeAfterJoin(outcome: FieldJoinOutcome, sent: string): string {
  return outcome.kind === 'unknown' ? sent : '';
}

export type PairingBanner = 'busy' | 'unknown' | 'locked' | 'offline' | 'bad' | 'ended' | null;

/** 画面の帯は 1 本だけ。強い順：送信中 > 結果不明 > 待ち > 断網 > 違った・班が終わった */
export function pairingBanner(view: PairingView, online: boolean): PairingBanner {
  if (view.kind === 'busy') return 'busy';
  if (view.kind === 'unknown') return 'unknown';
  if (view.kind === 'locked') return 'locked';
  if (!online) return 'offline';
  return view.kind === 'input' ? view.notice : null;
}

/** 押した字で ③⑤ の帯を下ろす（読んだ印）。待ち・結果不明はそのまま */
export function viewAfterKey(view: PairingView): PairingView {
  return view.kind === 'input' && view.notice ? { kind: 'input', notice: null } : view;
}

/**
 * 外すときに「まだ内場へ送っていない」と言う車番。
 * 入力中・戻ってきた・送った後に直した台、それに**手元にしか無い変更**を持つ台（送信済みでも）。
 * まだ何も入れていない台と印刷済みは数えない。
 */
export function unsentVehicleNos(tabs: readonly FieldTab[], localEdits: ReadonlySet<string> = new Set()): string[] {
  return tabs
    .filter((t) => t.status === 'input' || t.status === 'back' || (t.status === 'sent' && t.dirtySinceSend) || localEdits.has(t.key))
    .map((t) => t.vehicleNo);
}

/**
 * 後端へまだ書いていない変更を持つ台の key。
 * 新しい行（品目か総重量が入っているもの・空の行は失っても何も消えない）と、打ちかけの既存行。
 */
export function tabsWithLocalEdits(
  tabs: readonly FieldTab[],
  localRows: Readonly<Record<string, readonly FieldRow[]>>,
  editingRowKeys: readonly string[],
): Set<string> {
  const editing = new Set(editingRowKeys);
  return new Set(
    tabs
      .filter((t) => (localRows[t.key] ?? []).some((r) => r.productId !== null || r.gross.trim() !== '') || t.rows.some((r) => editing.has(r.key)))
      .map((t) => t.key),
  );
}

/** 鍵盤の寸法（草稿 v1 の式そのまま）。低い画面 ≤600・縦持ち・その他 */
export function pairingKeySize(width: number, height: number): { keyW: number; keyH: number; tight: boolean; portrait: boolean } {
  const tight = height <= 600;
  const portrait = height > width;
  const keyH = tight ? Math.round((height - 70 - 24 - 28 - 36) / 4) : portrait ? 150 : Math.min(140, Math.round((height - 70 - 44 - 28 - 36) / 4));
  return { keyW: Math.round(keyH * 1.3), keyH, tight, portrait };
}

// ── 固定端末の入場（V164・大王 2026-10-19 草稿 v2 https://claude.ai/artifact/GAvdtZJbvaF7Y3H4j9pZcV ）──

/** 待っている間・網で落ちたときに聞き直す間隔 */
export const ENTRY_POLL_MS = 10_000;
/** D「登録しました」を見せる時間（注意書きを読める長さ・「つづける」で先へ） */
export const REGISTERED_SHOW_MS = 6_000;
/** 後端 RegisteredTerminalService.NAME_MAX */
export const ENTRY_NAME_MAX = 32;

/** 後端 normalizeName と同じ（前後の空白を落とし、続く空白を 1 つに） */
export function normalizeEntryName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/**
 * 名前の初期値（大王 2026-10-22 DT3 実機: 空の欄に薄い「例：外場 DT3」だけだと入っているように見え、灰色の釦で詰まった）。
 * そのまま押せる・打てば置き換わる（欄に入ると全選択）。PC の一覧に出る名前なので画面の言語によらず日本語。
 */
export function defaultEntryName(choice: EntryChoice): string {
  return choice === 'TODAY' ? '臨時：外場' : '外場 DT3';
}

export function canSubmitEntryName(raw: string): boolean {
  const n = normalizeEntryName(raw);
  return n.length > 0 && n.length <= ENTRY_NAME_MAX;
}

/** 何を送った結果か（返事の読み方が変わる） */
export type EntryRequest =
  | { via: 'key' }
  | { via: 'code'; code: string }
  | { via: 'enroll'; code: string; choice: EntryChoice; name: string };

/** 入場の返事 → 次の画面。'joined' は開単画面へ移る合図 */
export function viewAfterEntry(outcome: FieldEntryOutcome, req: EntryRequest, nowMs: number): PairingView | 'joined' {
  const code = req.via === 'key' ? '' : req.code;
  const nameView = (choice: EntryChoice, notice: EntryNameNotice): PairingView => ({ kind: 'name', code, choice, notice });
  switch (outcome.kind) {
    case 'joined':
      return outcome.registered ? { kind: 'registered', name: outcome.registered, then: 'joined' } : 'joined';
    case 'waiting': {
      if (outcome.registered) return { kind: 'registered', name: outcome.registered, then: { waitingName: outcome.name } };
      const retry: WaitingRetry = req.via === 'enroll' && req.choice === 'TODAY' ? { kind: 'today', code: req.code, name: req.name } : { kind: 'key' };
      return { kind: 'waiting', name: retry.kind === 'today' ? retry.name : outcome.name, retry };
    }
    // 今日だけのコードは「登録する」を出さない（押しても断られるだけ）—— そのまま名前へ
    case 'choose': return outcome.codeKind === 'TODAY' ? nameView('TODAY', null) : { kind: 'choose', code };
    case 'notRegistered': return { kind: 'unregistered' };
    case 'retry': return { kind: 'entering', retrying: true };
    case 'nameTaken': return nameView(req.via === 'enroll' ? req.choice : 'REGISTER', 'taken');
    case 'nameInvalid': return nameView(req.via === 'enroll' ? req.choice : 'REGISTER', 'invalid');
    case 'todayOnlyCode': return nameView('TODAY', 'todayOnly');
    // 待っている間に今日だけのコードが切れた（10 分）・使われた → 6 桁から
    case 'bad': return { kind: 'input', notice: 'bad' };
    case 'locked': return viewAfterJoin(outcome, nowMs) as PairingView;
    case 'unknown': return { kind: 'unknown' };
  }
}

/** 開いた最初の画面: 鍵のある固定端末は鍵で入る、それ以外は 6 桁 */
export function initialPairingView(enterWithKey: boolean, notice: PairingNotice): PairingView {
  return enterWithKey ? { kind: 'entering', retrying: false } : { kind: 'input', notice };
}

/** 登録の画面（B・C・D・待ち・未登録・鍵で入っている最中）は 6 桁の鍵盤を出さない */
export function isEntryView(view: PairingView): boolean {
  return view.kind === 'entering' || view.kind === 'waiting' || view.kind === 'unregistered'
    || view.kind === 'choose' || view.kind === 'name' || view.kind === 'registered';
}

/** 聞き直しの時計を回す画面か（待ち・網で落ちた鍵の入場） */
export function entryPolls(view: PairingView): boolean {
  return view.kind === 'waiting' || (view.kind === 'entering' && view.retrying);
}
