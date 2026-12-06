import { describe, it, expect, beforeEach } from 'vitest';
import type { SlipEdit, SlipEditLog } from './slipEditLog';

/**
 * node 環境なので localStorage を自前で置く（`draftStorage.test.ts` と同じ手口）。
 *
 * ⚠️ ただしあちらのモックは<b>絶対に満杯にならない</b>ので、配額の経路を一度も踏めていない。
 * ここでは<b>容量上限つき</b>にして、`QuotaExceededError` を実際に投げさせる —
 * 静默失败こそがこの機能の最大の敵なので、その経路にテストを通す。
 */
const store = new Map<string, string>();
let capacity = Number.POSITIVE_INFINITY;
/** setItem が投げた回数（縮めて再試行しているかの確認に使う） */
let throwCount = 0;

function quotaError(): Error {
  const e = new Error('The quota has been exceeded.');
  e.name = 'QuotaExceededError';
  return e;
}

(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => {
    if (String(v).length > capacity) { throwCount++; throw quotaError(); }
    store.set(k, String(v));
  },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

const { loadEditLog, persistEditLog, clearEditLog, editLogSize, MAX_SERIALIZED_CHARS } =
  await import('./slipEditLogStorage');
const { LOG_EPOCH, MAX_AGE_MS } = await import('./slipEditLog');

const KEY = 'slip-edit-log';
const NOW = 1_755_300_000_000;

function edit(id: number, at = NOW, after = 'x'): SlipEdit {
  return {
    id, startedAt: at, at, tabId: 'tab-1', generation: 0, label: '88-01 柳沢',
    plateNo: '8801', customerName: '柳沢商店',
    changes: [{ row: 0, field: 'grossWeight', before: '', after }],
  };
}
function log(edits: SlipEdit[]): SlipEditLog {
  return { epoch: LOG_EPOCH, nextId: edits.length + 1, edits };
}

beforeEach(() => {
  store.clear();
  capacity = Number.POSITIVE_INFINITY;
  throwCount = 0;
});

describe('往復', () => {
  it('書いて読める', () => {
    const r = persistEditLog(log([edit(1), edit(2)]));
    expect(r).toEqual({ ok: true, dropped: 0 });
    const back = loadEditLog(NOW);
    expect(back.edits.map(e => e.id)).toEqual([1, 2]);
    expect(back.epoch).toBe(LOG_EPOCH);
  });

  it('何も無ければ空の記録', () => {
    expect(loadEditLog(NOW).edits).toEqual([]);
  });

  it('消せる', () => {
    persistEditLog(log([edit(1)]));
    expect(editLogSize()).toBeGreaterThan(0);
    clearEditLog();
    expect(loadEditLog(NOW).edits).toEqual([]);
  });
});

describe('壊れた入力 — 例外を投げず「記録なし」に落とす', () => {
  it('壊れた JSON', () => {
    store.set(KEY, '{{{ not json');
    expect(() => loadEditLog(NOW)).not.toThrow();
    expect(loadEditLog(NOW).edits).toEqual([]);
  });

  it('世代が違えば捨てる', () => {
    store.set(KEY, JSON.stringify({ epoch: LOG_EPOCH + 1, nextId: 1, edits: [edit(1)] }));
    expect(loadEditLog(NOW).edits).toEqual([]);
  });

  it('世代が無い（導入前の残骸）も捨てる', () => {
    store.set(KEY, JSON.stringify({ nextId: 1, edits: [edit(1)] }));
    expect(loadEditLog(NOW).edits).toEqual([]);
  });

  it('edits が配列でなければ捨てる', () => {
    store.set(KEY, JSON.stringify({ epoch: LOG_EPOCH, nextId: 1, edits: 'こわれ' }));
    expect(loadEditLog(NOW).edits).toEqual([]);
  });

  it('nextId が壊れていても、既存 id から作り直す', () => {
    store.set(KEY, JSON.stringify({ epoch: LOG_EPOCH, nextId: null, edits: [edit(7)] }));
    expect(loadEditLog(NOW).nextId).toBe(8);
  });
});

describe('期限 — 直近24時間（大王裁定 2026-08-16）', () => {
  it('保持期間を過ぎたものは読み込み時に落ちる', () => {
    const old = edit(1, NOW - MAX_AGE_MS - 1000);
    const fresh = edit(2, NOW - 1000);
    persistEditLog(log([old, fresh]));
    expect(loadEditLog(NOW).edits.map(e => e.id)).toEqual([2]);
  });

  // ⚠️ 境界の両側を固定する。「1日」を暦日で実装し直すと、
  //    前の晩に打ったぶんが翌朝には消えていて、いちばん困る局面で読めなくなる
  it('⭐ 23時間前は残る（前の晩に打ったぶんが翌朝も読める）', () => {
    const lastNight = edit(1, NOW - 23 * 60 * 60 * 1000);
    const fresh = edit(2, NOW - 1000);
    persistEditLog(log([lastNight, fresh]));
    expect(loadEditLog(NOW).edits.map(e => e.id)).toEqual([1, 2]);
  });

  it('25時間前は落ちる', () => {
    const old = edit(1, NOW - 25 * 60 * 60 * 1000);
    const fresh = edit(2, NOW - 1000);
    persistEditLog(log([old, fresh]));
    expect(loadEditLog(NOW).edits.map(e => e.id)).toEqual([2]);
  });

  it('保持期間はちょうど24時間', () => {
    expect(MAX_AGE_MS).toBe(24 * 60 * 60 * 1000);
  });
});

describe('⭐⭐ 配額 — 黙って失敗しない', () => {
  it('溢れたら古い側を捨てて縮め、書き込みには成功する', () => {
    const many = Array.from({ length: 40 }, (_, i) => edit(i + 1));
    // 40件は入らないが、縮めれば入る容量
    capacity = JSON.stringify({ epoch: LOG_EPOCH, nextId: 41, edits: many }).length / 2;

    const r = persistEditLog(log(many));
    expect(r.ok, '縮めれば入るのに失敗している').toBe(true);
    expect(r.dropped).toBeGreaterThan(0);
    expect(throwCount, '一度も投げていない＝配額の経路を踏んでいない').toBeGreaterThan(0);
  });

  it('⭐ 捨てるのは古い側 — 最新の記録は残る', () => {
    const many = Array.from({ length: 40 }, (_, i) => edit(i + 1, NOW, `v${i + 1}`));
    capacity = JSON.stringify({ epoch: LOG_EPOCH, nextId: 41, edits: many }).length / 2;
    persistEditLog(log(many));

    const back = loadEditLog(NOW);
    expect(back.edits[back.edits.length - 1].changes[0].after).toBe('v40');
  });

  it('⭐ どうやっても入らないときは ok:false を返す（ここが catch {} との違い）', () => {
    capacity = 10; // 1件でも入らない
    const r = persistEditLog(log([edit(1)]));
    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toBe('quota');
  });

  it('自前の上限を超える巨大な記録は、書く前に縮める', () => {
    const huge = Array.from({ length: 60 }, (_, i) =>
      ({ ...edit(i + 1), label: 'あ'.repeat(20_000) }));
    const r = persistEditLog(log(huge));
    expect(r.ok).toBe(true);
    expect(r.dropped).toBeGreaterThan(0);
    expect(editLogSize()).toBeLessThanOrEqual(MAX_SERIALIZED_CHARS);
  });

  it('配額以外の失敗（保存領域が使えない）も ok:false で区別できる', () => {
    const broken = { ...globalThis.localStorage, setItem: () => { throw new Error('disabled'); } };
    const original = globalThis.localStorage;
    (globalThis as unknown as { localStorage: Storage }).localStorage = broken as Storage;
    const r = persistEditLog(log([edit(1)]));
    (globalThis as unknown as { localStorage: Storage }).localStorage = original;

    expect(r.ok).toBe(false);
    expect(r.ok === false && r.reason).toBe('unavailable');
  });
});
