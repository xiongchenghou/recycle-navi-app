import { describe, expect, it } from 'vitest';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';

// 2.2 #1420 の releaseUnsettledReadings（結果の分からない読取を手放す）の 3 つの安全な枝を釘付けにする（A #1420 査読: 変異しても緑だった）。
// #1477 で変化待ちが pollNow → recheck → settleReading を頻繁に回すようになったので、ここが緩むと書き込み中の読取を捨てうる。
type Snap = { lineId: string | null; status: string; unknownQueries?: number };

function harness(opts: { journal?: boolean } = {}) {
  const client = { prepare: () => undefined, send: () => undefined, queryOutcome: () => undefined };
  const session = { getSnapshot: () => ({ status: 'paired', error: null }), subscribe: () => () => undefined, getWorkClient: () => client };
  const work = {
    getSnapshot: () => ({ workId: 'w1', status: 'ready', view: { kernel: { result: { state: { lines: {} } } } } }),
    subscribe: () => () => undefined, invalidate: () => undefined,
  };
  const children: Array<{ snap: Snap; pending: boolean; invalidated: boolean }> = [];
  const createReadingController = () => {
    const c = { snap: { lineId: 'l1', status: 'unknown', unknownQueries: 1 } as Snap, pending: false, invalidated: false };
    children.push(c);
    return { getSnapshot: () => c.snap, hasPending: () => c.pending, invalidate: () => { c.invalidated = true; }, subscribe: () => () => undefined };
  };
  const connection = createFieldWorkConnection({
    session, createController: () => work, createReadingController,
    ...(opts.journal ? { getRecoveryContext: () => null } : {}),
  } as never) as unknown as { getReadingController(): unknown; releaseUnsettledReadings(only?: unknown): boolean };
  // 帳簿のある端末は読取を作るのに本物の復元文脈が要る —— 守衛は関数の 1 行目なので、作らずに呼ぶ
  const first = opts.journal ? null : connection.getReadingController();
  return { connection, first, children };
}

describe('releaseUnsettledReadings の安全な枝', () => {
  it('対照: 後端が答えた（unknownQueries≥1）未記録の読取は手放す', () => {
    const { connection, children } = harness();
    expect(connection.releaseUnsettledReadings()).toBe(true);
    expect(children[0].invalidated).toBe(true);
  });

  it('🔴 ① 書き込みが途中（recording／creating／まだ答えの無い unknown）の読取は手放さない', () => {
    for (const snap of [{ lineId: 'l1', status: 'recording' }, { lineId: 'l1', status: 'creating' }, { lineId: 'l1', status: 'unknown', unknownQueries: 0 }]) {
      const { connection, children } = harness();
      children[0].snap = snap;
      expect(connection.releaseUnsettledReadings(), snap.status).toBe(false);
      expect(children[0].invalidated, snap.status).toBe(false);
    }
  });

  it('🔴 ② only を渡したら、その読取だけを見る（別の読取は手放さない）', () => {
    const { connection, children } = harness();
    const other = { getSnapshot: () => ({ lineId: 'x', status: 'unknown', unknownQueries: 1 }), hasPending: () => true };
    expect(connection.releaseUnsettledReadings(other)).toBe(true);
    expect(children[0].invalidated).toBe(false);
  });

  it('🔴 ③ 帳簿（journal）のある端末では手放さない（帳簿の側で片付ける）', () => {
    const { connection, children } = harness({ journal: true });
    expect(connection.releaseUnsettledReadings()).toBe(false);
    expect(children.every((c) => !c.invalidated)).toBe(true);
  });
});
