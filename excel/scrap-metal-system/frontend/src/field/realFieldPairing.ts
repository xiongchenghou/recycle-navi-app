/**
 * 接続コード画面（FieldPairingPort）を本物の規約（protocol/fieldPairingSession）へつなぐ。
 *
 * - 規約の session は失敗を FIELD_PAIRING_FAILED へ畳むので、HTTP の状態は join の口で先に控える（joinOutcomeOf）
 * - 404 等の 4xx＝違う、429＝待ち（後端は Retry-After を返さないので秒数なし＝「しばらく」）、返事が届かない・5xx＝結果不明
 * - 🔴 同じコードは二度と送らない（fieldPairingPort）。端末はメモリ版（本機の保存なし）で、送ったコードの結果を
 *   後端へ尋ねる口が規約に無い → 「結果を確認」は手元でつながっていれば joined、そうでなければ結果不明のまま。
 *   その先は「やめて新しいコードで」（控えた鍵があれば外す）。後端に余った端末は事務所が外す／班次が閉じれば消える
 * - 班次が閉じた・外された：鍵の口が 401 → isEnded() が true（開単画面はそれで ⑤ へ戻る）
 */
import type { FieldJoinOutcome } from './fieldPairing';
import type { FieldPairingPort } from './fieldPairingPort';
import type { FieldPairingPorts } from './protocol/fieldPairingPorts.mjs';
import type { FieldPairingSession } from './protocol/fieldWorkConnection.mjs';

export type JoinFailure = { code?: string; status?: number } | null;

const failureOf = (e: unknown): JoinFailure => {
  const x = e as { code?: unknown; status?: unknown } | null;
  return { code: typeof x?.code === 'string' ? x.code : undefined, status: typeof x?.status === 'number' ? x.status : undefined };
};

/** join の口で見た失敗 → 画面の結果。join まで届かなかった失敗（null）は結果不明 */
export function joinOutcomeOf(failure: JoinFailure): FieldJoinOutcome {
  if (failure?.code === 'INVALID_PAIRING_CODE') return { kind: 'bad' };
  if (failure?.code === 'FIELD_HTTP_REJECTED' && failure.status !== undefined) {
    if (failure.status === 429) return { kind: 'locked', retryAfterSec: null };
    if (failure.status >= 400 && failure.status < 500 && failure.status !== 408) return { kind: 'bad' };
  }
  return { kind: 'unknown' };
}

/** 鍵の口の失敗が「この鍵はもう使えない」か（後端 FieldTerminalService.verify は 401） */
export function isRevokedFailure(e: unknown): boolean {
  const f = failureOf(e);
  return f?.code === 'FIELD_HTTP_REJECTED' && f.status === 401;
}

export type OnlineSource = { get(): boolean; subscribe(listener: (online: boolean) => void): () => void };

export function browserOnline(): OnlineSource {
  return {
    get: () => (typeof navigator === 'undefined' ? true : navigator.onLine !== false),
    subscribe(listener) {
      const on = () => listener(true);
      const off = () => listener(false);
      window.addEventListener('online', on);
      window.addEventListener('offline', off);
      return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
    },
  };
}

/**
 * join を控える口。session へ渡す ports はこれで包む（session は受け取った鍵を外へ出さないので、ここで覚える）。
 */
export function recordingPairingPorts(ports: FieldPairingPorts) {
  let lastFailure: JoinFailure = null;
  let receipt: unknown = null;
  const wrapped: FieldPairingPorts = {
    async join(code) {
      lastFailure = null;
      try { receipt = await ports.join(code); return receipt; } catch (e) { lastFailure = failureOf(e); throw e; }
    },
    qualification: (s) => ports.qualification(s),
    async leave(s) { await ports.leave(s); receipt = null; },
  };
  return {
    ports: wrapped,
    lastFailure: () => lastFailure,
    receipt: () => receipt,
    forget() { receipt = null; lastFailure = null; },
  };
}

export type RecordingPairingPorts = ReturnType<typeof recordingPairingPorts>;

export function createRealFieldPairing(deps: { session: FieldPairingSession; recorder: RecordingPairingPorts; raw: FieldPairingPorts; online?: OnlineSource }): FieldPairingPort & { isEnded(): Promise<boolean> } {
  const { session, recorder, raw } = deps;
  const online = deps.online ?? browserOnline();
  async function join(code: string): Promise<FieldJoinOutcome> {
    try { await session.pair(code); return { kind: 'joined' }; } catch { /* 下で分ける */ }
    // 鍵は出た（join は通った）のに資格の確かめで落ちた → 結果不明
    if (recorder.receipt() !== null) return { kind: 'unknown' };
    return joinOutcomeOf(recorder.lastFailure());
  }

  /** 控えた鍵があれば外して（事務所の一覧に余らせない）、この画面の session を空にする */
  async function dropLocal(): Promise<void> {
    const r = recorder.receipt();
    if (r !== null) { try { await raw.leave(r); } catch { /* 外せなくても班次が閉じれば消える。事務所でも外せる */ } }
    session.invalidate();
    recorder.forget();
  }

  return {
    join,
    async checkResult() {
      return session.getSnapshot().status === 'paired' ? { kind: 'joined' } : { kind: 'unknown' };
    },
    async abandon() { await dropLocal(); },
    async leave() {
      if (recorder.receipt() === null && session.getSnapshot().status !== 'paired') { session.invalidate(); return; }
      await session.leave(); // 失敗は投げる → 開単画面が「外せたか確認できていません」
      recorder.forget();
    },
    onOnline(listener) {
      listener(online.get());
      return online.subscribe(listener);
    },
    /** 一覧が読めなかったときに呼ぶ。鍵が 401 なら session を空にして true（1 回だけ） */
    async isEnded() {
      const r = recorder.receipt();
      if (r === null || session.getSnapshot().status !== 'paired') return false;
      try { await raw.qualification(r); return false; } catch (e) {
        if (!isRevokedFailure(e)) return false;
        session.invalidate();
        recorder.forget();
        return true;
      }
    },
  };
}
