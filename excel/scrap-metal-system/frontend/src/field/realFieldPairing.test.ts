// 接続コード画面のポートを、偽の後端の上で本物の規約（protocol/fieldPairingSession）に通す。網には出ない。
import { describe, expect, it } from 'vitest';
import type { FieldPortEvent } from './fieldPort';
import { createRealFieldRuntime } from './realFieldPort';
import { isRevokedFailure, joinOutcomeOf } from './realFieldPairing';
import { createFakeFieldBackend, FAKE_FIELD_API } from './realFieldPortFakeBackend';

const stillTimers = { setTimeout: (() => 0) as unknown as typeof setTimeout, clearTimeout: (() => undefined) as typeof clearTimeout };
const stillIntervals = { setInterval: (() => 0) as unknown as typeof setInterval, clearInterval: (() => undefined) as typeof clearInterval };

function setup(online = true) {
  const backend = createFakeFieldBackend();
  const listeners = new Set<(o: boolean) => void>();
  let net = online;
  const rt = createRealFieldRuntime({
    apiBaseUrl: FAKE_FIELD_API, fetchImpl: backend.fetchImpl, timers: stillTimers, intervals: stillIntervals,
    online: { get: () => net, subscribe: (l) => { listeners.add(l); return () => listeners.delete(l); } },
  });
  const setNet = (v: boolean) => { net = v; for (const l of listeners) l(v); };
  const joins = () => backend.requests.filter((r) => r.path === 'join').length;
  const leaves = () => backend.requests.filter((r) => r.path === 'leave').length;
  return { backend, rt, pairing: rt.pairing, setNet, joins, leaves };
}

describe('join の返事 → 画面の結果（純関数）', () => {
  it('404 等の 4xx は違う・429 は秒数なしの待ち・408／5xx／届かないは結果不明', () => {
    expect(joinOutcomeOf({ code: 'FIELD_HTTP_REJECTED', status: 404 })).toEqual({ kind: 'bad' });
    expect(joinOutcomeOf({ code: 'FIELD_HTTP_REJECTED', status: 400 })).toEqual({ kind: 'bad' });
    expect(joinOutcomeOf({ code: 'INVALID_PAIRING_CODE' })).toEqual({ kind: 'bad' });
    expect(joinOutcomeOf({ code: 'FIELD_HTTP_REJECTED', status: 429 })).toEqual({ kind: 'locked', retryAfterSec: null });
    expect(joinOutcomeOf({ code: 'FIELD_HTTP_REJECTED', status: 408 })).toEqual({ kind: 'unknown' });
    expect(joinOutcomeOf({ code: 'FIELD_HTTP_REJECTED', status: 503 })).toEqual({ kind: 'unknown' });
    expect(joinOutcomeOf({ code: 'FIELD_REQUEST_UNKNOWN' })).toEqual({ kind: 'unknown' });
    expect(joinOutcomeOf(null)).toEqual({ kind: 'unknown' });
  });
  it('鍵が使えないのは 401 だけ（403・断網は違う）', () => {
    expect(isRevokedFailure({ code: 'FIELD_HTTP_REJECTED', status: 401 })).toBe(true);
    expect(isRevokedFailure({ code: 'FIELD_HTTP_REJECTED', status: 403 })).toBe(false);
    expect(isRevokedFailure({ code: 'FIELD_REQUEST_UNKNOWN' })).toBe(false);
    expect(isRevokedFailure(null)).toBe(false);
  });
});

describe('realFieldPairing（偽の後端）', () => {
  it('正しいコードでつながり、開単のポートが使える', async () => {
    const { backend, rt, pairing } = setup();
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'joined' });
    expect(rt.session.getSnapshot().status).toBe('paired');
    await expect(rt.port.catalog()).resolves.toBeTruthy();
  });

  it('違うコードは bad・すぐ打ち直してつながる', async () => {
    const { backend, pairing } = setup();
    expect(await pairing.join('000000')).toEqual({ kind: 'bad' });
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'joined' });
  });

  it('429 は待ち（後端は秒数をくれないので null）', async () => {
    const { backend, pairing } = setup();
    backend.joinReplyNext(429);
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'locked', retryAfterSec: null });
  });

  it('返事が届かなければ結果不明・「結果を確認」でも同じコードを送り直さない', async () => {
    const { backend, rt, pairing, joins } = setup();
    backend.joinReplyNext('lost');
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'unknown' });
    expect(joins()).toBe(1);
    expect(rt.session.getSnapshot().status).not.toBe('paired');
    expect(await pairing.checkResult()).toEqual({ kind: 'unknown' });
    expect(joins()).toBe(1);
  });

  it('鍵は出たのに資格の確かめで落ちたら結果不明・「やめて」で鍵を外す', async () => {
    const { backend, pairing, joins, leaves } = setup();
    backend.qualificationReplyNext(503);
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'unknown' });
    expect(await pairing.checkResult()).toEqual({ kind: 'unknown' });
    expect(joins()).toBe(1);
    await pairing.abandon();
    expect(leaves()).toBe(1);
  });

  it('「やめて新しいコードで」は何も送らずに空へ戻す', async () => {
    const { backend, pairing, joins } = setup();
    backend.joinReplyNext('lost');
    await pairing.join(backend.pairingCode);
    await pairing.abandon();
    expect(joins()).toBe(1);
    expect(await pairing.checkResult()).toEqual({ kind: 'unknown' });
    expect(joins()).toBe(1);
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'joined' });
  });

  it('外すと後端へ leave を送り、もう一度コードから', async () => {
    const { backend, rt, pairing, leaves } = setup();
    await pairing.join(backend.pairingCode);
    await pairing.leave();
    expect(leaves()).toBe(1);
    expect(rt.session.getSnapshot().status).toBe('idle');
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'joined' });
  });

  it('外す返事が来なければ投げる（開単画面が「外せたか確認できていません」を出す）', async () => {
    const { backend, pairing } = setup();
    await pairing.join(backend.pairingCode);
    backend.setOffline(true);
    await expect(pairing.leave()).rejects.toBeTruthy();
  });

  it('班次が閉じた（鍵が 401）ら開単画面へ ended を 1 回だけ出す・断網では出さない', async () => {
    const { backend, rt, pairing } = setup();
    await pairing.join(backend.pairingCode);
    const events: FieldPortEvent['kind'][] = [];
    const off = rt.port.subscribe((e) => events.push(e.kind), () => undefined);
    backend.setOffline(true);
    await rt.port.pollNow();
    expect(events).not.toContain('ended');
    backend.setOffline(false);
    backend.revoke();
    await rt.port.pollNow();
    await rt.port.pollNow();
    expect(events.filter((k) => k === 'ended')).toHaveLength(1);
    expect(rt.session.getSnapshot().status).toBe('idle');
    off();
    expect(await pairing.join(backend.pairingCode)).toEqual({ kind: 'joined' });
  });

  it('つながっているかは渡した online に従う', () => {
    const { pairing, setNet } = setup(false);
    const seen: boolean[] = [];
    const off = pairing.onOnline((o) => seen.push(o));
    setNet(true);
    off();
    setNet(false);
    expect(seen).toEqual([false, true]);
  });
});
