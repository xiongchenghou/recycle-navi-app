/**
 * 🔴 外場の固定端末（DT3）の入場（後端 FieldEntryService・規約 field-enter/1・大王 2026-10-19 草稿 v2
 * https://claude.ai/artifact/GAvdtZJbvaF7Y3H4j9pZcV ）。
 *
 * - 登録した端末は鍵（term1.…）を手元に持ち、開いたら鍵で入る（営業開始の前は WAITING・10 秒ごとに聞き直す）
 * - 6 桁は /field-agent/code へ: 登録用なら CHOOSE（登録する／今日だけ）、鍵の作り直しならその場で入る、班次のコードなら今までどおり
 * - 入れたら返事の中の field-join/1 を、今までの配対の規約（protocol/fieldPairingSession）へそのまま渡す（stagedJoinPorts）。
 *   資格の確かめ・作業の口・外す・班次が閉じたときの 401 は全部今までどおり
 * - 鍵は 401 NOT_REGISTERED（作廃・鍵の作り直し）で消す。鍵の値は画面にもログにも出さない
 *
 * 作業の読み書き（規約 protocol/*.mjs）とは別の口なので、写しの .mjs は触らずここで fetch する（realFieldLaunch.ts と同じ）。
 */
import type { FieldEntryOutcome, FieldEntryPort } from './fieldPairingPort';
import type { FieldPairingPorts } from './protocol/fieldPairingPorts.mjs';
import type { FieldPairingSession } from './protocol/fieldWorkConnection.mjs';
import type { RecordingPairingPorts } from './realFieldPairing';
import { joinOutcomeOf } from './realFieldPairing';

export const FIELD_ENTER_WIRE = 'field-enter/1';
/** 規約の pair(code) は 6 桁を求める。入場の返事を渡すときの名目の数字（網には出ない・stagedJoinPorts が受領書へ差し替える） */
const STAGED_CODE = '000000';
const KEY_PATTERN = /^term1\.[A-Za-z0-9_-]{20,128}$/;

export type FieldEnterReply = {
  state: 'OPEN' | 'WAITING' | 'CHOOSE';
  codeKind: 'REGISTER' | 'TODAY' | null;
  join: unknown;
  terminalKey: string | null;
  terminalName: string | null;
  todayOnly: boolean | null;
};

export class FieldEnterError extends Error {
  constructor(public readonly code: string, public readonly status: number) {
    super(code);
  }
}

/** 返事の形を確かめる（余計な鍵・知らない状態は受け取らない） */
export function decodeFieldEnterReply(value: unknown): FieldEnterReply {
  const keys = ['wireVersion', 'state', 'codeKind', 'join', 'terminalKey', 'terminalName', 'todayOnly'];
  const v = value as Record<string, unknown> | null;
  const bad = () => new FieldEnterError('FIELD_ENTER_INVALID', 200);
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw bad();
  const own = Object.keys(v);
  if (own.length !== keys.length || keys.some((k) => !Object.prototype.hasOwnProperty.call(v, k))) throw bad();
  if (v.wireVersion !== FIELD_ENTER_WIRE) throw bad();
  const state = v.state;
  if (state !== 'OPEN' && state !== 'WAITING' && state !== 'CHOOSE') throw bad();
  if (v.codeKind !== null && v.codeKind !== 'REGISTER' && v.codeKind !== 'TODAY') throw bad();
  if ((state === 'CHOOSE') !== (v.codeKind !== null)) throw bad();
  if ((state === 'OPEN') !== (v.join !== null && typeof v.join === 'object')) throw bad();
  if (v.terminalKey !== null && (typeof v.terminalKey !== 'string' || !KEY_PATTERN.test(v.terminalKey))) throw bad();
  if (v.terminalName !== null && (typeof v.terminalName !== 'string' || v.terminalName.length === 0 || v.terminalName.length > 64)) throw bad();
  if (v.todayOnly !== null && typeof v.todayOnly !== 'boolean') throw bad();
  return {
    state, codeKind: v.codeKind as FieldEnterReply['codeKind'], join: v.join,
    terminalKey: v.terminalKey as string | null, terminalName: v.terminalName as string | null, todayOnly: v.todayOnly as boolean | null,
  };
}

export type FieldEnterClient = {
  enter(terminalKey: string): Promise<FieldEnterReply>;
  code(code: string): Promise<FieldEnterReply>;
  enroll(code: string, choice: 'REGISTER' | 'TODAY', name: string | null): Promise<FieldEnterReply>;
};

export function createFieldEnterClient(deps: { apiBaseUrl: string; fetchImpl: typeof fetch }): FieldEnterClient {
  const api = new URL(deps.apiBaseUrl).origin;
  async function post(route: 'enter' | 'code' | 'enroll', body: Record<string, unknown>): Promise<FieldEnterReply> {
    let response: Response;
    try {
      response = await deps.fetchImpl(`${api}/api/field-agent/${route}`, {
        // POST に cache: 'no-store' を付けない（Chromium が CORS の事前確認を毎回送る・fieldKernelHttpPorts.mjs 参照）
        method: 'POST', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new FieldEnterError('FIELD_REQUEST_UNKNOWN', 0);
    }
    const text = await response.text().catch(() => '');
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (response.status !== 200) {
      const code = (parsed as { error?: { code?: unknown } } | null)?.error?.code;
      throw new FieldEnterError(typeof code === 'string' ? code : 'FIELD_HTTP_REJECTED', response.status);
    }
    return decodeFieldEnterReply(parsed);
  }
  return {
    enter: (terminalKey) => post('enter', { terminalKey }),
    code: (code) => post('code', { code }),
    enroll: (code, choice, name) => post('enroll', { code, choice, name }),
  };
}

/** 端末の鍵の置き場（本番は localStorage）。読めない・書けないときは「鍵なし」として動く（営業を止めない＝6 桁で入れる） */
export type FieldTerminalKeyStore = { get(): string | null; set(key: string): void; clear(): void };

export const FIELD_TERMINAL_KEY_STORAGE = 'scrapmetal.field.terminalKey/1';

export function localFieldTerminalKeyStore(storage: Storage | null | undefined, persist?: () => unknown): FieldTerminalKeyStore {
  return {
    get() {
      try {
        const v = storage?.getItem(FIELD_TERMINAL_KEY_STORAGE) ?? null;
        return v !== null && KEY_PATTERN.test(v) ? v : null;
      } catch { return null; }
    },
    set(key) {
      try { storage?.setItem(FIELD_TERMINAL_KEY_STORAGE, key); } catch { /* 保存できなければ次の起動で 6 桁から */ }
      // 端末の容量が詰まってもブラウザに消されにくくする（効かないブラウザもある）
      try { void persist?.(); } catch { /* 無視 */ }
    },
    clear() {
      try { storage?.removeItem(FIELD_TERMINAL_KEY_STORAGE); } catch { /* 無視 */ }
    },
  };
}

export function memoryFieldTerminalKeyStore(initial: string | null = null): FieldTerminalKeyStore {
  let key = initial;
  return { get: () => key, set: (k) => { key = k; }, clear: () => { key = null; } };
}

/**
 * 配対の口を包み、入場の返事に入っていた受領書を 1 回だけ join の答えとして返す（網には出さない）。
 * 受領書が無いときの join は今までどおり後端の /field-agent/join へ。
 */
export function stagedJoinPorts(raw: FieldPairingPorts) {
  let staged: unknown = null;
  const ports: FieldPairingPorts = {
    async join(code) {
      if (staged !== null) { const r = staged; staged = null; return r; }
      return raw.join(code);
    },
    qualification: (s) => raw.qualification(s),
    leave: (s) => raw.leave(s),
  };
  return { ports, stage(receipt: unknown) { staged = receipt; }, clear() { staged = null; } };
}

export type StagedJoinPorts = ReturnType<typeof stagedJoinPorts>;

/** 6 桁の口の失敗 → 画面の結果（join と同じ: 404 等は違う・429 は待ち・届かない／5xx は結果不明） */
function codeFailure(e: unknown): FieldEntryOutcome {
  if (e instanceof FieldEnterError) {
    if (e.status === 409 && e.code === 'DUPLICATE_NAME') return { kind: 'nameTaken' };
    if (e.status === 400 && e.code === 'INVALID_NAME') return { kind: 'nameInvalid' };
    if (e.status === 403 && e.code === 'TODAY_ONLY_CODE') return { kind: 'todayOnlyCode' };
    if (e.code === 'FIELD_ENTER_INVALID') return { kind: 'unknown' };
    const o = joinOutcomeOf(e.status ? { code: 'FIELD_HTTP_REJECTED', status: e.status } : null);
    return o.kind === 'bad' || o.kind === 'locked' ? o : { kind: 'unknown' };
  }
  return { kind: 'unknown' };
}

export function createRealFieldEntry(deps: {
  client: FieldEnterClient;
  staged: StagedJoinPorts;
  session: FieldPairingSession;
  recorder: RecordingPairingPorts;
  keys: FieldTerminalKeyStore;
}): FieldEntryPort {
  const { client, staged, session, recorder, keys } = deps;

  /** 返事の受領書を規約へ渡す（資格の確かめまで）。前の手元の残り（確かめ損ねた受領書）は先に捨てる */
  async function admit(join: unknown): Promise<boolean> {
    if (session.getSnapshot().status === 'paired') return true;
    session.invalidate();
    recorder.forget();
    staged.stage(join);
    try { await session.pair(STAGED_CODE); return true; } catch { return false; } finally { staged.clear(); }
  }

  /** 返事 → 結果。鍵が来たら先に覚える（資格の確かめが落ちても、登録は済んでいる） */
  async function settle(reply: FieldEnterReply, viaCode: boolean): Promise<FieldEntryOutcome> {
    if (reply.terminalKey) keys.set(reply.terminalKey);
    const registered = viaCode && reply.terminalKey !== null ? reply.terminalName : null;
    if (reply.state === 'CHOOSE') return { kind: 'choose', codeKind: reply.codeKind! };
    if (reply.state === 'WAITING') return { kind: 'waiting', name: reply.terminalName, registered };
    if (await admit(reply.join)) return { kind: 'joined', registered };
    // 鍵で入った（入り直しても前の資格が外れるだけ）なら次の聞き直しでもう一度。6 桁はもう使った → 結果不明
    return viaCode ? { kind: 'unknown' } : { kind: 'retry' };
  }

  return {
    hasKey: () => keys.get() !== null,
    async enterWithKey() {
      const key = keys.get();
      if (key === null) return { kind: 'notRegistered' };
      try {
        return await settle(await client.enter(key), false);
      } catch (e) {
        if (e instanceof FieldEnterError && e.status === 401) { keys.clear(); return { kind: 'notRegistered' }; }
        return { kind: 'retry' };
      }
    },
    async code(code) {
      try { return await settle(await client.code(code), true); } catch (e) { return codeFailure(e); }
    },
    async enroll(code, choice, name) {
      try { return await settle(await client.enroll(code, choice, name), true); } catch (e) { return codeFailure(e); }
    },
  };
}
