// 固定端末の入場（realFieldEntry）を、偽の後端の上で本物の規約（protocol/fieldPairingSession）に通す。網には出ない。
import { describe, expect, it } from 'vitest';
import {
  FIELD_TERMINAL_KEY_STORAGE, decodeFieldEnterReply, localFieldTerminalKeyStore, memoryFieldTerminalKeyStore,
} from './realFieldEntry';
import { createRealFieldRuntime } from './realFieldPort';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };
const KEY = `term1.${'k'.repeat(43)}`;
const KEY2 = `term1.${'n'.repeat(43)}`;

type Reply = { status: number; body: unknown } | 'lost';

function setup(initialKey: string | null = null) {
  const backend = createFakeFieldBackend();
  const replies: Record<'enter' | 'code' | 'enroll', Reply[]> = { enter: [], code: [], enroll: [] };
  const sent: { path: string; body: unknown }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const path = url.pathname.replace(/^\/api\/field-agent\//, '');
    if (path === 'enter' || path === 'code' || path === 'enroll') {
      sent.push({ path, body: JSON.parse(String(init?.body)) });
      const r = replies[path].shift();
      if (!r || r === 'lost') throw new TypeError('fake: lost');
      return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'Content-Type': 'application/json' } });
    }
    return backend.fetchImpl(input, init);
  }) as typeof fetch;
  const keys = memoryFieldTerminalKeyStore(initialKey);
  const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl, timers: stillTimers, intervals: stillIntervals, keyStore: keys });
  const entry = rt.pairing.entry!;
  const wireJoins = () => backend.requests.filter((r) => r.path === 'join').length;
  return { backend, replies, sent, keys, rt, entry, wireJoins };
}

const reply = (state: 'OPEN' | 'WAITING' | 'CHOOSE', extra: Partial<Record<string, unknown>> = {}, join: unknown = null) => ({
  status: 200,
  body: { wireVersion: 'field-enter/1', state, codeKind: null, join, terminalKey: null, terminalName: null, todayOnly: null, ...extra },
});
const err = (status: number, code: string) => ({ status, body: { wireVersion: 'field-enter/1', error: { code } } });

describe('入場の返事の形（decodeFieldEnterReply）', () => {
  const ok = reply('WAITING').body as Record<string, unknown>;
  it('余計な鍵・足りない鍵・知らない版は受け取らない', () => {
    expect(() => decodeFieldEnterReply({ ...ok, extra: 1 })).toThrow();
    const { todayOnly: _drop, ...missing } = ok;
    expect(() => decodeFieldEnterReply(missing)).toThrow();
    expect(() => decodeFieldEnterReply({ ...ok, wireVersion: 'field-enter/2' })).toThrow();
    expect(decodeFieldEnterReply(ok).state).toBe('WAITING');
  });
  it('CHOOSE ⇔ codeKind・OPEN ⇔ join・鍵は term1. の形だけ', () => {
    expect(() => decodeFieldEnterReply({ ...ok, state: 'CHOOSE' })).toThrow();
    expect(() => decodeFieldEnterReply({ ...ok, codeKind: 'REGISTER' })).toThrow();
    expect(() => decodeFieldEnterReply({ ...ok, state: 'OPEN' })).toThrow();
    expect(() => decodeFieldEnterReply({ ...ok, join: {} })).toThrow();
    expect(() => decodeFieldEnterReply({ ...ok, terminalKey: 'field1.xxx' })).toThrow();
    expect(() => decodeFieldEnterReply({ ...ok, terminalName: '' })).toThrow();
    expect(decodeFieldEnterReply({ ...ok, state: 'CHOOSE', codeKind: 'TODAY' }).codeKind).toBe('TODAY');
  });
});

describe('鍵の置き場（localStorage）', () => {
  it('形の合わない値は鍵なし・書けない／読めない置き場でも落ちない', () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } } as unknown as Storage;
    let persisted = 0;
    const store = localFieldTerminalKeyStore(storage, () => { persisted += 1; });
    map.set(FIELD_TERMINAL_KEY_STORAGE, 'garbage');
    expect(store.get()).toBeNull();
    store.set(KEY);
    expect(store.get()).toBe(KEY);
    expect(persisted).toBe(1);
    store.clear();
    expect(store.get()).toBeNull();
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); }, removeItem: () => { throw new Error('x'); } } as unknown as Storage;
    const b = localFieldTerminalKeyStore(broken);
    expect(b.get()).toBeNull();
    expect(() => { b.set(KEY); b.clear(); }).not.toThrow();
  });
});

describe('鍵で入る', () => {
  it('🔴 OPEN の受領書は網へ join を出さずに規約へ渡り、作業の口が使える', async () => {
    const { backend, replies, entry, rt, wireJoins, sent } = setup(KEY);
    replies.enter.push(reply('OPEN', { terminalName: '外場1' }, backend.receipt));
    expect(entry.hasKey()).toBe(true);
    expect(await entry.enterWithKey()).toEqual({ kind: 'joined', registered: null });
    expect(sent[0]).toEqual({ path: 'enter', body: { terminalKey: KEY } });
    expect(wireJoins()).toBe(0);
    expect(rt.session.getSnapshot().status).toBe('paired');
    await expect(rt.port.catalog()).resolves.toBeTruthy();
  });
  it('営業開始の前は WAITING（鍵は残す）', async () => {
    const { replies, entry, keys } = setup(KEY);
    replies.enter.push(reply('WAITING', { terminalName: '外場1' }));
    expect(await entry.enterWithKey()).toEqual({ kind: 'waiting', name: '外場1', registered: null });
    expect(keys.get()).toBe(KEY);
  });
  it('🔴 401（作廃・作り直し）は鍵を消して未登録', async () => {
    const { replies, entry, keys } = setup(KEY);
    replies.enter.push(err(401, 'NOT_REGISTERED'));
    expect(await entry.enterWithKey()).toEqual({ kind: 'notRegistered' });
    expect(keys.get()).toBeNull();
    expect(entry.hasKey()).toBe(false);
  });
  it('網で落ちた・5xx・資格の確かめで落ちた → retry（鍵は残す）', async () => {
    const { backend, replies, entry, keys } = setup(KEY);
    replies.enter.push('lost', err(503, 'X'));
    expect(await entry.enterWithKey()).toEqual({ kind: 'retry' });
    expect(await entry.enterWithKey()).toEqual({ kind: 'retry' });
    backend.qualificationReplyNext(500);
    replies.enter.push(reply('OPEN', {}, backend.receipt));
    expect(await entry.enterWithKey()).toEqual({ kind: 'retry' });
    expect(keys.get()).toBe(KEY);
    // 次の聞き直しで入れる（前の受領書の残りは捨ててから）
    replies.enter.push(reply('OPEN', {}, backend.receipt));
    expect(await entry.enterWithKey()).toEqual({ kind: 'joined', registered: null });
  });
  it('🔴 6 桁で返事は来たのに資格の確かめで落ちた → 結果不明（コードはもう使った・送り直さない）', async () => {
    const { backend, replies, entry, sent } = setup(null);
    backend.qualificationReplyNext(500);
    replies.code.push(reply('OPEN', {}, backend.receipt));
    expect(await entry.code('654321')).toEqual({ kind: 'unknown' });
    expect(sent.filter((r) => r.path === 'code')).toHaveLength(1);
  });
  it('鍵が無ければ網に出ずに未登録', async () => {
    const { entry, sent } = setup(null);
    expect(await entry.enterWithKey()).toEqual({ kind: 'notRegistered' });
    expect(sent).toHaveLength(0);
  });
});

describe('6 桁から', () => {
  it('🔴 登録: CHOOSE → 名前 → 鍵を覚えて「登録しました」→ 次からは鍵で入る', async () => {
    const { backend, replies, entry, keys, sent } = setup(null);
    replies.code.push(reply('CHOOSE', { codeKind: 'REGISTER' }));
    expect(await entry.code('123456')).toEqual({ kind: 'choose', codeKind: 'REGISTER' });
    replies.enroll.push(reply('OPEN', { terminalKey: KEY2, terminalName: '外場 DT3' }, backend.receipt));
    expect(await entry.enroll('123456', 'REGISTER', '外場 DT3')).toEqual({ kind: 'joined', registered: '外場 DT3' });
    expect(sent[1]).toEqual({ path: 'enroll', body: { code: '123456', choice: 'REGISTER', name: '外場 DT3' } });
    expect(keys.get()).toBe(KEY2);
    expect(entry.hasKey()).toBe(true);
  });
  it('登録した直後が営業開始の前なら waiting（登録名つき）', async () => {
    const { replies, entry, keys } = setup(null);
    replies.enroll.push(reply('WAITING', { terminalKey: KEY2, terminalName: '外場 DT3' }));
    expect(await entry.enroll('123456', 'REGISTER', '外場 DT3')).toEqual({ kind: 'waiting', name: '外場 DT3', registered: '外場 DT3' });
    expect(keys.get()).toBe(KEY2);
  });
  it('今日だけは鍵を持たない', async () => {
    const { backend, replies, entry, keys } = setup(null);
    replies.enroll.push(reply('OPEN', { terminalName: '臨時：外場', todayOnly: true }, backend.receipt));
    expect(await entry.enroll('123456', 'TODAY', '臨時：外場')).toEqual({ kind: 'joined', registered: null });
    expect(keys.get()).toBeNull();
  });
  it('班次のコードは今までどおりその場で入る（登録なし）', async () => {
    const { backend, replies, entry } = setup(null);
    replies.code.push(reply('OPEN', {}, backend.receipt));
    expect(await entry.code('654321')).toEqual({ kind: 'joined', registered: null });
  });
  it('🔴 失敗の読み分け: 名前重複・名前不正・今日だけのコード・違う・待ち・結果不明', async () => {
    const { replies, entry } = setup(null);
    replies.enroll.push(err(409, 'DUPLICATE_NAME'), err(400, 'INVALID_NAME'), err(403, 'TODAY_ONLY_CODE'));
    expect(await entry.enroll('123456', 'REGISTER', 'x')).toEqual({ kind: 'nameTaken' });
    expect(await entry.enroll('123456', 'REGISTER', 'x')).toEqual({ kind: 'nameInvalid' });
    expect(await entry.enroll('123456', 'REGISTER', 'x')).toEqual({ kind: 'todayOnlyCode' });
    replies.code.push(err(404, 'NOT_AUTHORIZED'), err(429, 'RATE_LIMITED'), 'lost', err(503, 'X'), { status: 200, body: { nope: 1 } });
    expect(await entry.code('000000')).toEqual({ kind: 'bad' });
    expect(await entry.code('000000')).toEqual({ kind: 'locked', retryAfterSec: null });
    expect(await entry.code('000000')).toEqual({ kind: 'unknown' });
    expect(await entry.code('000000')).toEqual({ kind: 'unknown' });
    expect(await entry.code('000000')).toEqual({ kind: 'unknown' });
  });
});

describe('組み立て', () => {
  it('鍵の置き場を渡さなければ入場の口は無い（見本・試験は今までどおり 6 桁だけ）', () => {
    const backend = createFakeFieldBackend();
    const rt = createRealFieldRuntime({ apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals });
    expect(rt.pairing.entry).toBeUndefined();
  });
});
