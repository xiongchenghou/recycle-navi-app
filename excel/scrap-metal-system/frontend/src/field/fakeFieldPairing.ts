/**
 * 接続コードの偽物（/field の見本・描画テスト用。何も送らない）。
 * 123456 → つながる / 000000 → 待ち 292 秒 / 111111 → 待ち（秒数なし） / 999999 → 結果不明 / それ以外 → 違う
 */
import type { FieldJoinOutcome } from './fieldPairing';
import type { FieldPairingPort } from './fieldPairingPort';

export const FAKE_PAIRING_CODES = { ok: '123456', locked: '000000', lockedNoTime: '111111', unknown: '999999' } as const;

export function createFakeFieldPairing(opts: { online?: boolean; delayMs?: number } = {}): FieldPairingPort {
  const delay = opts.delayMs ?? 600;
  let pending = false;
  const wait = <T,>(v: T) => new Promise<T>((r) => window.setTimeout(() => r(v), delay));
  return {
    join(code) {
      let out: FieldJoinOutcome;
      if (code === FAKE_PAIRING_CODES.ok) out = { kind: 'joined' };
      else if (code === FAKE_PAIRING_CODES.locked) out = { kind: 'locked', retryAfterSec: 292 };
      else if (code === FAKE_PAIRING_CODES.lockedNoTime) out = { kind: 'locked', retryAfterSec: null };
      else if (code === FAKE_PAIRING_CODES.unknown) { pending = true; out = { kind: 'unknown' }; }
      else out = { kind: 'bad' };
      return wait(out);
    },
    // 見本では「結果を確認」でつながったことにする
    checkResult: () => wait<FieldJoinOutcome>(pending ? { kind: 'joined' } : { kind: 'bad' }),
    abandon: () => { pending = false; return wait(undefined); },
    leave: () => wait(undefined),
    onOnline(listener) {
      listener(opts.online ?? true);
      return () => undefined;
    },
  };
}
