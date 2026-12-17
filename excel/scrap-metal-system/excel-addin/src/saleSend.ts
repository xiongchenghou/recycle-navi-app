/**
 * 「売鉄を送る」の送り方（裁定 307・接口契約 v1）。Excel は触らない（読むのは saleLedgerBook）。
 *
 * - 押すたびに新しい snapshotId（表を読み直した＝新しい中身）
 * - 網が切れた・ログインが切れた・409 → 中身と ID を残し、送り直しは同じ ID・同じ中身（後端は一度だけ反映する）
 * - 409 は少し待って自動でもう一度（3 回まで）
 * - 400 などは送り直しても直らないので残さない
 */
import { failureOf, summarize, type SyncRequest, type SyncResult, type Summary } from './saleLedger';

/** 送る前の中身（snapshotId はここで付ける）と「行へ」のための行番号 */
export interface Draft { body: Omit<SyncRequest, 'snapshotId'>; rowOf: Array<[string, number]> }
export interface Pending { body: SyncRequest; rowOf: Array<[string, number]> }
export interface Last { at: string; rows: number }

export type Outcome =
  | { kind: 'done'; summary: Summary; rows: number }
  | { kind: 'login' | 'net' | 'busy' }
  | { kind: 'bad'; message: string };

const K_PENDING = 'rn.saleSend.pending';
const K_LAST = 'rn.saleSend.last.';
const BUSY_TRIES = 3;
const BUSY_WAIT_MS = 5_000;

export function createSaleSender(o: {
  sync: (body: SyncRequest) => Promise<SyncResult>;
  newId: () => string;
  load: <T>(key: string, fallback: T) => T;
  save: (key: string, value: unknown) => void;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}) {
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? (() => new Date());

  async function run(p: Pending, onBusy?: () => void): Promise<Outcome> {
    for (let i = 0; ; i++) {
      try {
        const res = await o.sync(p.body);
        o.save(K_PENDING, undefined);
        const rows = p.body.rows.length;
        o.save(K_LAST + p.body.workbookId, { at: now().toISOString(), rows } satisfies Last);
        return { kind: 'done', summary: summarize(res, new Map(p.rowOf)), rows };
      } catch (e) {
        const f = failureOf(e);
        if (f === 'busy' && i + 1 < BUSY_TRIES) { onBusy?.(); await sleep(BUSY_WAIT_MS); continue; }
        if (f === 'bad') {
          o.save(K_PENDING, undefined);
          return { kind: 'bad', message: (e as Error)?.message || '送れませんでした' };
        }
        return { kind: f };
      }
    }
  }

  return {
    /** 読み直した中身を新しい ID で送る（前の待ちは捨てる） */
    send(d: Draft, onBusy?: () => void): Promise<Outcome> {
      const p: Pending = { body: { ...d.body, snapshotId: o.newId() } as SyncRequest, rowOf: d.rowOf };
      o.save(K_PENDING, p);
      return run(p, onBusy);
    },
    /** さっきと同じ中身・同じ ID で（待ちが無ければ何もしない） */
    async resend(onBusy?: () => void): Promise<Outcome | null> {
      const p = this.pending();
      return p ? run(p, onBusy) : null;
    },
    pending(): Pending | null { return o.load<Pending | null>(K_PENDING, null); },
    last(workbookId: string): Last | null { return o.load<Last | null>(K_LAST + workbookId, null); },
  };
}

export type SaleSender = ReturnType<typeof createSaleSender>;
