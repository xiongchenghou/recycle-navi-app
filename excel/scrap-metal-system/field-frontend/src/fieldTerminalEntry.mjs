// 外場の固定端末（DT3）の入場 —— 外場の平板版（D 草稿 v1・大王 2026-10-20 点頭 https://claude.ai/artifact/CP9Uf9vA5XGt13EH6x6mCa ）。
// 主前端 frontend/src/field/realFieldEntry.ts（#982・規約 field-enter/1・後端 FieldEntryService）と同じ口と同じ読み方。
//
// - 登録した端末は鍵（term1.…）を手元に持ち、開いたら鍵で入る（営業開始の前は WAITING・10 秒ごとに聞き直す）
// - 6 桁は /field-agent/code へ: 登録用なら CHOOSE（登録する／今日だけ）、鍵の作り直しならその場で入る、班次のコードなら今までどおり入る
// - 入れたら返事の中の field-join/1 を、今までの配対の規約（fieldPairingSession）へそのまま渡す（observedJoinPorts の stage）。
//   資格の確かめ・作業の口・外す・本機の保存（IndexedDB）は全部今までどおり
// - 鍵は 401 NOT_REGISTERED（作廃・鍵の作り直し）で消す。鍵の値は画面にもログにも出さない
// - 班次が閉じた・外された（資格の確かめが 401）: 外す（後端の leave は閉じた班次でも通る）→ 鍵があれば鍵で入り直す・無ければコードの画面
//
// 規約の写し（frontend/src/field/protocol/*.mjs と逐バイト一致）は触らない。この口は写しの外で fetch する。

export const FIELD_ENTER_WIRE = 'field-enter/1';
/** 規約の pair(code) は 6 桁を求める。入場の返事を渡すときの名目の数字（網には出ない・stage した受領書へ差し替わる） */
export const STAGED_CODE = '000000';
const KEY_PATTERN = /^term1\.[A-Za-z0-9_-]{20,128}$/;
const REPLY_KEYS = ['wireVersion', 'state', 'codeKind', 'join', 'terminalKey', 'terminalName', 'todayOnly'];

export class FieldEnterError extends Error {
  constructor(code, status) { super(code); this.code = code; this.status = status; }
}

/** 返事の形を確かめる（余計な鍵・知らない状態は受け取らない） */
export function decodeFieldEnterReply(value) {
  const bad = () => new FieldEnterError('FIELD_ENTER_INVALID', 200);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw bad();
  const own = Object.keys(value);
  if (own.length !== REPLY_KEYS.length || REPLY_KEYS.some(k => !Object.prototype.hasOwnProperty.call(value, k))) throw bad();
  if (value.wireVersion !== FIELD_ENTER_WIRE) throw bad();
  const state = value.state;
  if (state !== 'OPEN' && state !== 'WAITING' && state !== 'CHOOSE') throw bad();
  if (value.codeKind !== null && value.codeKind !== 'REGISTER' && value.codeKind !== 'TODAY') throw bad();
  if ((state === 'CHOOSE') !== (value.codeKind !== null)) throw bad();
  if ((state === 'OPEN') !== (value.join !== null && typeof value.join === 'object')) throw bad();
  if (value.terminalKey !== null && (typeof value.terminalKey !== 'string' || !KEY_PATTERN.test(value.terminalKey))) throw bad();
  if (value.terminalName !== null && (typeof value.terminalName !== 'string' || value.terminalName.length === 0 || value.terminalName.length > 64)) throw bad();
  if (value.todayOnly !== null && typeof value.todayOnly !== 'boolean') throw bad();
  return { state, codeKind: value.codeKind, join: value.join, terminalKey: value.terminalKey, terminalName: value.terminalName, todayOnly: value.todayOnly };
}

// apiBaseUrl は管理されたビルド設定だけ（URL・クエリからは取らない。createFieldPairingPorts と同じ）
export function createFieldEnterClient({ apiBaseUrl, fetchImpl = (...args) => globalThis.fetch(...args) }) {
  const api = new URL(apiBaseUrl).origin;
  async function post(route, body) {
    let response;
    try {
      response = await fetchImpl(`${api}/api/field-agent/${route}`, {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      throw new FieldEnterError('FIELD_REQUEST_UNKNOWN', 0);
    }
    const text = await response.text().catch(() => '');
    let parsed = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = null; }
    if (response.status !== 200) {
      const code = parsed?.error?.code;
      throw new FieldEnterError(typeof code === 'string' ? code : 'FIELD_HTTP_REJECTED', response.status);
    }
    return decodeFieldEnterReply(parsed);
  }
  return {
    enter: terminalKey => post('enter', { terminalKey }),
    code: code => post('code', { code }),
    enroll: (code, choice, name) => post('enroll', { code, choice, name }),
  };
}

export const FIELD_TERMINAL_KEY_STORAGE = 'scrapmetal.field.terminalKey/1';

/** 端末の鍵の置き場（本番は localStorage）。読めない・書けないときは「鍵なし」として動く（営業を止めない＝6 桁で入れる） */
export function localFieldTerminalKeyStore(storage, persist) {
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

export function memoryFieldTerminalKeyStore(initial = null) {
  let key = initial;
  return { get: () => key, set: k => { key = k; }, clear: () => { key = null; } };
}

/**
 * 配対の口を包む。
 * - 入場の返事に入っていた受領書を 1 回だけ join の答えとして返す（網には出さない）。無いときの join は今までどおり後端へ
 * - 最後に見た受領書と、資格の確かめの最後の HTTP 状態を控える（班次が閉じた＝401 を見分けるため・値は画面に出さない）
 */
export function observedJoinPorts(raw) {
  let staged = null, receipt = null, qualificationStatus = null;
  const statusOf = error => (error?.code === 'FIELD_HTTP_REJECTED' && Number.isInteger(error.status) ? error.status : null);
  const ports = {
    async join(code) {
      if (staged !== null) { const r = staged; staged = null; receipt = r; return r; }
      const r = await raw.join(code);
      receipt = r;
      return r;
    },
    async qualification(session) {
      receipt = session;
      try { const q = await raw.qualification(session); qualificationStatus = 200; return q; }
      catch (error) { qualificationStatus = statusOf(error); throw error; }
    },
    leave: session => raw.leave(session),
  };
  return {
    ports,
    stage(join) { staged = join; },
    clear() { staged = null; },
    /** 資格の確かめが「この鍵はもう使えない」と答えたか（後端 FieldTerminalService は 401） */
    lastQualificationRevoked: () => qualificationStatus === 401,
    /** いまの受領書で資格をもう一度確かめる。401 なら true（班次が閉じた・外された） */
    async checkRevoked() {
      if (receipt === null) return false;
      try { await ports.qualification(receipt); return false; } catch { return qualificationStatus === 401; }
    },
    forget() { receipt = null; qualificationStatus = null; },
  };
}

/** 6 桁の口の失敗 → 画面の結果（今までの join と同じ: 4xx は違う・429 は待ち・届かない／5xx は結果不明） */
function codeFailure(e) {
  if (e instanceof FieldEnterError) {
    if (e.status === 409 && e.code === 'DUPLICATE_NAME') return { kind: 'nameTaken' };
    if (e.status === 400 && e.code === 'INVALID_NAME') return { kind: 'nameInvalid' };
    if (e.status === 403 && e.code === 'TODAY_ONLY_CODE') return { kind: 'todayOnlyCode' };
    if (e.status === 429) return { kind: 'locked' };
    if (e.status >= 400 && e.status < 500 && e.status !== 408) return { kind: 'bad' };
  }
  return { kind: 'unknown' };
}

/**
 * 入場の口。結果は { kind } で返す:
 * joined{registered} / waiting{name,registered} / choose{codeKind} / notRegistered / retry /
 * nameTaken / nameInvalid / todayOnlyCode / bad / locked / unknown
 */
export function createFieldEntry({ client, observed, session, keys }) {
  /** 返事の受領書を規約へ渡す（資格の確かめまで）。つながっている最中なら今の接続を残す（⑩ 作業中の登録） */
  async function admit(join) {
    if (session.getSnapshot().status === 'paired') return true;
    session.invalidate();
    observed.stage(join);
    try { await session.pair(STAGED_CODE); return true; } catch { return false; } finally { observed.clear(); }
  }

  /** 返事 → 結果。鍵が来たら先に覚える（資格の確かめが落ちても、登録は済んでいる） */
  async function settle(reply, viaCode) {
    if (reply.terminalKey) keys.set(reply.terminalKey);
    const registered = viaCode && reply.terminalKey !== null ? reply.terminalName : null;
    if (reply.state === 'CHOOSE') return { kind: 'choose', codeKind: reply.codeKind };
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
    /**
     * 班次が閉じた・外された（資格の確かめが 401）ときの片付け: 外して（後端の leave は閉じた班次でも 204）本機の保存も空にする。
     * fromRestore＝開いたときの資格の確かめが落ちた（その答えが 401 だったときだけ）。そうでなければ今の受領書でもう一度確かめる。
     * 片付けたら true。401 でなければ何もしない（網が落ちただけかもしれない）
     */
    async recoverEnded({ fromRestore = false } = {}) {
      const revoked = fromRestore ? observed.lastQualificationRevoked() : await observed.checkRevoked();
      if (!revoked) return false;
      try { await session.leave(); } catch { return false; }
      observed.forget();
      return true;
    },
  };
}
