/**
 * 営業中にログインの期限が来たとき、画面を捨てずにその場でパスワードだけ聞き直す
 * （大王 2026-11-16 問答卡「全按推荐」・登録頁改版①）。
 *
 * <p>以前は 401 を受けた瞬間に {@code window.location.href = '/login'} で頁ごと捨てていたので、
 * 開単の途中で打った重量・メモと、そのとき押した保存が消えていた。
 * いまは API 層（{@code api/client.ts}）がここで小窓を頼み、通ったら<b>断られた要求をそのまま出し直す</b>。
 * 401 は後端の認証フィルタが中へ通す前に返すので、出し直しても二重に処理されない。</p>
 *
 * <p>小窓（{@code components/ReauthDialog.tsx}）が画面に居ない場所（ログイン頁など）では
 * {@link canReauthInPlace} が false になり、従来どおりログイン頁へ移る。</p>
 */
import type { SessionRevoked } from './operatorAdmin';

export type ReauthOutcome = 'renewed' | 'abandoned';

let hosts = 0;
let pending: { promise: Promise<ReauthOutcome>; resolve: (o: ReauthOutcome) => void } | null = null;
/**
 * 小窓が開いた理由（裁定 305〔仮番〕）。null は従来どおりの「期限が切れました」。
 * 管理者が停止・役割変更・パスワード再設定・ログアウトをしたとき、後端の 401 本文から読んで渡される。
 */
let reason: SessionRevoked | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/** 小窓が画面に載ったら呼ぶ。戻り値で降ろす */
export function registerReauthHost(): () => void {
  hosts += 1;
  return () => {
    hosts = Math.max(0, hosts - 1);
  };
}

export function canReauthInPlace(): boolean {
  return hosts > 0;
}

/**
 * 小窓を開いてもらう。同時に何本 401 が来ても小窓は 1 つ・答えも 1 つ。
 * 理由は分かった物で上書きする（理由なしの 401 で、先に分かった理由を消さない）。
 * 停止は最優先（後から来た別の理由で「続けられる」顔に戻さない）。
 */
export function requestReauth(why: SessionRevoked | null = null): Promise<ReauthOutcome> {
  const nextReason = mergeReason(reason, why);
  const changed = nextReason !== reason;
  reason = nextReason;
  if (!pending) {
    let resolve!: (o: ReauthOutcome) => void;
    const promise = new Promise<ReauthOutcome>(r => { resolve = r; });
    pending = { promise, resolve };
    emit();
  } else if (changed) {
    emit();
  }
  return pending.promise;
}

export function mergeReason(current: SessionRevoked | null, incoming: SessionRevoked | null): SessionRevoked | null {
  if (!incoming) return current;
  if (current?.reason === 'DEACTIVATED') return current;
  return incoming;
}

/** いま開いている小窓の理由（無ければ null） */
export function reauthReason(): SessionRevoked | null {
  return reason;
}

export function isReauthOpen(): boolean {
  return pending !== null;
}

export function settleReauth(outcome: ReauthOutcome): void {
  const p = pending;
  pending = null;
  reason = null;
  emit();
  p?.resolve(outcome);
}

export function subscribeReauth(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * この 401 を小窓で受け止めるか、それとも黙って出し直すか、従来どおり頁を移るか。
 *
 * <ul>
 *   <li>{@code retry-now}: 送った後に別の所（この窓の小窓・別の標签）で<b>同じ人が</b>入り直していた。今の鍵で出し直すだけ</li>
 *   <li>{@code drop}: 送った後に<b>別の人</b>が入っていた。A の打ちかけを B の名前で出さない —— 要求だけ断り、B の鍵は消さない
 *       （2026-11-17 Codex 査読 P1）</li>
 *   <li>{@code ask}: 小窓で聞く</li>
 *   <li>{@code leave}: ログインの端点自身・一度出し直してまた断られた・小窓が居ない → ログイン頁へ</li>
 * </ul>
 */
export function reauthDecision(input: {
  url: string | undefined;
  alreadyRetried: boolean;
  sentAuthorization: string | undefined;
  currentToken: string | null;
  hostAvailable: boolean;
  /** 送ったときの操作員 id（分からなければ null） */
  sentOperatorId?: number | null;
  /** いま鍵を持っている操作員 id（分からなければ null） */
  currentOperatorId?: number | null;
}): 'retry-now' | 'drop' | 'ask' | 'leave' {
  const url = input.url ?? '';
  if (url.includes('/auth/login')) return 'leave';
  if (input.alreadyRetried) return 'leave';
  if (input.currentToken && input.sentAuthorization !== `Bearer ${input.currentToken}`) {
    return sameOperator(input.sentOperatorId, input.currentOperatorId) ? 'retry-now' : 'drop';
  }
  return input.hostAvailable ? 'ask' : 'leave';
}

/** 両方分かっていて同じときだけ「同じ人」。分からなければ別人扱い（出し直さない側へ倒す） */
export function sameOperator(a: number | null | undefined, b: number | null | undefined): boolean {
  return a != null && b != null && a === b;
}

/** 試験用 */
export function resetReauthForTest(): void {
  hosts = 0;
  pending = null;
  reason = null;
  listeners.clear();
}
