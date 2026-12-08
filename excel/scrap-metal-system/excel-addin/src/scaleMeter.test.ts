import { describe, expect, it } from 'vitest';
import { band, NOISE_KG, RESERVE_TIMEOUT_MS, type ScaleOne } from './scale';
import { meterFace, meterKind, type MeterInput } from './scaleMeter';

const one = (o: Partial<ScaleOne> = {}): ScaleOne => ({ enabled: true, connected: true, value: 12486, stable: true, seq: 7, taken: false, step: 10, ...o });
const input = (o: Partial<MeterInput> = {}): MeterInput => ({
  band: band(one(), false), netDown: false, one: one(), now: Date.UTC(2026, 10, 18, 5, 2), reservation: null, taking: false,
  plate: '品川 100 あ 12-34', targets: { gross: 1, tare: 1 }, primary: 'gross', stepRow: { row: 1, gross: 0, tare: 0 },
  locked: false, noiseKg: NOISE_KG, reserveTimeoutMs: RESERVE_TIMEOUT_MS, ...o,
});
const jl = { value: 4865, seq: 6, agoMs: 54000, remainMs: 6000 };

describe('大秤の仪表: 10 の状態（大王 11-18「照草稿做」QKr1juDoAX9kffR3W4EvQm）', () => {
  it('断網と秤の未接続を分けて言う', () => {
    expect(meterKind(input({ band: { kind: 'offline' }, netDown: true, one: null }))).toBe('netDown');
    expect(meterKind(input({ band: { kind: 'offline' }, one: one({ connected: false, value: null }) }))).toBe('scaleDown');
  });
  it('🔴 ageMs が無ければ最後の時刻は書かない（大王 11-18）・あれば HH:MM', () => {
    const f = meterFace(input({ band: { kind: 'offline' }, one: one({ connected: false, value: null, ageMs: null }) }));
    expect(f.sub).toBe('');
    expect(f.pill).toBe('秤 未接続');
    const g = meterFace(input({ band: { kind: 'offline' }, one: one({ connected: false, value: null, ageMs: 60_000 }) }));
    expect(g.sub).toMatch(/\d{2}:\d{2}/);
  });
  it('どちらの切断も古い数字を出さず、キーは押せない', () => {
    for (const f of [meterFace(input({ band: { kind: 'offline' }, netDown: true })), meterFace(input({ band: { kind: 'offline' } }))]) {
      expect(f.num).toBe('—');
      expect(f.keys.every((k) => !k.enabled && !k.go)).toBe(true);
      expect(f.canTake).toBe(false);
    }
  });
  it('空・刻み未設定は取れない（灰／赤）', () => {
    const e = meterFace(input({ band: band(one({ value: 38 }), false) }));
    expect([e.kind, e.tone, e.canTake, e.sub]).toEqual(['empty', 'off', false, `${NOISE_KG} kg 未満は取りません`]);
    const s = meterFace(input({ band: band(one({ step: null }), false) }));
    expect([s.kind, s.tone, s.canTake]).toEqual(['stepUnset', 'err', false]);
  });
  // 刻み未設定でも秤の生の読みは灰色で見せる（旧版も草稿もそう）。切り下げていない数なので取れない
  it('刻み未設定: 生の読みを灰色で出す', () => {
    const o = one({ step: null, value: 12486 });
    const s = meterFace(input({ band: band(o, false), one: o }));
    expect([s.num, s.dim, s.canTake]).toEqual(['12,486', true, false]);
  });
  it('揺れ: 琥珀・押す＝予約・揺れの幅を出す（後端の swing）', () => {
    const f = meterFace(input({ band: band(one({ stable: false }), false), one: one({ stable: false, swing: { min: 12460, max: 12520, mode: 12480 } }) }));
    expect([f.kind, f.tone, f.canTake]).toEqual(['moving', 'wait', false]);
    expect(f.num).toBe('12,486');
    expect(f.bar).toMatchObject({ kind: 'range', textR: '12,460〜12,520 kg' });
    expect(f.keys.every((k) => k.enabled && !k.go)).toBe(true);
  });
  it('予約中: 行き先と残り秒・キーは押せない', () => {
    const f = meterFace(input({ band: band(one({ stable: false }), true), reservation: { row: 1, field: 'gross', elapsedMs: 7_000 } }));
    expect([f.kind, f.tone]).toEqual(['reserved', 'wait']);
    expect(f.say).toContain('2行目');
    expect(f.bar).toMatchObject({ kind: 'count', width: 65 });
    expect(f.keys.every((k) => !k.enabled)).toBe(true);
  });
  it('🔴 安定: 青・太い青枠（大王 11-18）・行き先をキーに書く・行き先の側だけ実心', () => {
    const f = meterFace(input({ band: band(one({ value: 12486 }), false) }));
    expect([f.kind, f.tone, f.canTake, f.num]).toEqual(['ready', 'ready', true, '12,480']);
    expect(f.sub).toBe('10 kg 単位で切り下げ');
    expect(f.keys.map((k) => [k.key, k.title, k.go])).toEqual([['F8', '2行目 総重量', true], ['F9', '2行目 皮重', false]]);
    expect(f.steps).toMatchObject({ cur: 0 });
  });
  it('取得中: 青枠を外しキーは押せない', () => {
    const f = meterFace(input({ taking: true }));
    expect([f.kind, f.canTake]).toEqual(['taking', false]);
    expect(f.keys.every((k) => !k.enabled)).toBe(true);
  });
  it('入れた: 緑・次は皮重', () => {
    const f = meterFace(input({ band: band(one({ taken: true }), false), primary: 'tare', stepRow: { row: 1, gross: 12480, tare: 0 } }));
    expect([f.kind, f.tone, f.canTake]).toEqual(['taken', 'ok', false]);
    expect(f.steps).toMatchObject({ values: ['12,480', '—', '—'], cur: 1 });
  });
  it('🔴 下りた直後: 取れる＝太い青枠・残り時間の帯', () => {
    const f = meterFace(input({ band: band(one({ value: 0, justLeft: jl }), false), one: one({ value: 0, justLeft: jl }), primary: 'tare' }));
    expect([f.kind, f.canTake, f.num]).toEqual(['justLeft', true, '4,860']);
    expect(f.bar).toMatchObject({ kind: 'count', width: 10 });
    expect(f.keys.find((k) => k.go)?.key).toBe('F9');
  });
  it('入れる行が無いときは「入れる行なし」で押せない側は実心にしない', () => {
    const f = meterFace(input({ targets: { gross: null, tare: 1 } }));
    expect(f.keys[0]).toMatchObject({ title: '入れる行なし', go: false });
  });
  it('締めた伝票では押せない', () => {
    expect(meterFace(input({ locked: true })).keys.every((k) => !k.enabled)).toBe(true);
  });
  it('キーの字は本人が替えたキーを出す（裁定 228）', () => {
    expect(meterFace(input({ keyLabels: { gross: 'F2', tare: 'F3' } })).keys.map((k) => k.key)).toEqual(['F2', 'F3']);
  });
});

/** 12px 字の幅の見積り（全角 12・半角 7）。最も細い右の列 232px − 余白と枠 = 約 180px（layoutContract から移した門） */
const w12 = (t: string) => [...t].reduce((a, c) => a + (c.charCodeAt(0) > 0xff ? 12 : 7), 0);
const allFaces = () => {
  const s = one({ stable: false, swing: { min: 12460, max: 12520, mode: 12480 } });
  const cases: Partial<MeterInput>[] = [
    { band: { kind: 'offline' }, netDown: true, one: null },
    { band: { kind: 'offline' }, one: one({ connected: false, value: null, ageMs: 60_000 }) },
    { band: band(one({ value: 38 }), false) },
    { band: band(one({ step: null }), false) },
    { band: band(s, false), one: s },
    { band: band(s, true), one: s, reservation: { row: 98, field: 'gross', elapsedMs: 1000 } },
    { band: band(one(), false), targets: { gross: 98, tare: 98 } },
    { band: band(one(), false), taking: true },
    { band: band(one({ taken: true }), false), primary: 'tare', stepRow: { row: 98, gross: 12480, tare: 0 } },
    { band: band(one({ value: 0, justLeft: jl }), false), one: one({ value: 0, justLeft: jl }), primary: 'tare' },
  ];
  return cases.map((c) => meterFace(input(c)));
};

describe('仪表の小さい字は最も細い右の列（232px）でも 1 行に収まる', () => {
  const faces = allFaces();
  it('10 状態が全部ある（門が空振りしていない）', () => {
    expect(new Set(faces.map((f) => f.kind)).size).toBe(10);
    expect(faces).toHaveLength(10);
  });
  it.each(faces.flatMap((f) => [f.sayNote, f.sub, f.bar?.textL ?? '', f.bar?.textR ?? ''].filter(Boolean)))('%s', (t) => {
    expect(w12(t)).toBeLessThanOrEqual(180);
  });
  // 真 Excel（右の列 290px）で「第 1 行 总…」と切れた。キーの大きい字は 1 段で上に置き、
  // 最も細い列 232px − 枠 30 − 間 8 を 2 等分 − キー余白 12 = 85px に 2 桁の行番号でも収める
  it.each(faces.flatMap((f) => f.keys.map((k) => k.title)))('キーの大きい字 %s', (t) => {
    expect(w12(t)).toBeLessThanOrEqual(85);
  });
  it.each(faces.map((f) => f.say).filter(Boolean))('案内の大きい字 %s', (t) => {
    expect(w12(t)).toBeLessThanOrEqual(200);
  });
});
