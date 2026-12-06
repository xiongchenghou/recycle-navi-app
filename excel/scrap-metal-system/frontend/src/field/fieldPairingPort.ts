/**
 * 外場の接続コード（/field-agent/join）↔ 画面の継ぎ目。画面はこの形だけを知り、本物と偽物（fakeFieldPairing）を差し替える。
 * 🔴 join は送ったきり返事が無ければ 'unknown' を返し、二度と自動で送らない（同じコードが二重に端末を作る）。
 */
import type { FieldJoinOutcome } from './fieldPairing';

export interface FieldPairingPort {
  join(code: string): Promise<FieldJoinOutcome>;
  /** ⑦「結果を確認」：前に送ったコードでつながったかを読み直す（送り直さない） */
  checkResult(): Promise<FieldJoinOutcome>;
  /** ⑦「やめて新しいコードで」：手元の送りかけを捨てる */
  abandon(): Promise<void>;
  /** ⑧ この端末を外す（離脱）。成否が分からなければ throw する */
  leave(): Promise<void>;
  onOnline(listener: (online: boolean) => void): () => void;
  /** 固定端末の入場（V164・realFieldEntry.ts）。無ければ今までどおり 6 桁だけ（見本・偽物） */
  entry?: FieldEntryPort;
}

/**
 * 固定端末の入場の結果（大王 2026-10-19 草稿 v2）。
 * registered は「いま登録した（鍵の作り直しを含む）」ときの名前 —— 画面は「「X」を登録しました」を挟む。
 */
export type FieldEntryOutcome =
  | { kind: 'joined'; registered: string | null }
  /** 営業開始の前（10 秒ごとに聞き直す）。name は登録名（今日だけ・名前なしは null） */
  | { kind: 'waiting'; name: string | null; registered: string | null }
  | { kind: 'choose'; codeKind: 'REGISTER' | 'TODAY' }
  /** 鍵が無い・作廃された・作り直された（鍵は消した） */
  | { kind: 'notRegistered' }
  /** 鍵で入れなかったが、もう一度聞いてよい（網・資格の確かめ） */
  | { kind: 'retry' }
  | { kind: 'nameTaken' }
  | { kind: 'nameInvalid' }
  | { kind: 'todayOnlyCode' }
  | { kind: 'bad' }
  | { kind: 'locked'; retryAfterSec: number | null }
  | { kind: 'unknown' };

export interface FieldEntryPort {
  hasKey(): boolean;
  enterWithKey(): Promise<FieldEntryOutcome>;
  code(code: string): Promise<FieldEntryOutcome>;
  enroll(code: string, choice: 'REGISTER' | 'TODAY', name: string | null): Promise<FieldEntryOutcome>;
}
