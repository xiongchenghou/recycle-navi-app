/**
 * 補発: 台帳の「未同期」（と手で足した行）を伝票ごとに後端へ送る。
 * 面板の起動時・ネットが戻ったとき・保存のたびに呼ぶ。同時に 2 本は走らせない。
 * clientId が無い伝票（手で足した行）は、送る**前に**作って台帳に書く —— 送れたのに返事を受け取れず
 * もう一度送っても、同じ clientId なので後端で 1 枚にしかならない。
 */
import { ApiError, type Api } from './api';
import type { Book } from './book';
import { CHECK, collectPending, droppedChanges, failureChanges, groupSuccessChanges, ledgerFailChanges, onlyChanged, problemChanges, successChanges, type PendingSlip, type Row, type RowChange } from './ledger';
import { alreadyConfirmed } from './ledgerConfirm';
import { toCreateRequest, type Draft } from './model';
import { editRequest } from './reopen';
import { viaLabel } from './conflict';
import { PICK, type WebSlip } from './webPull';

/** Excel の直しと Web の直しがぶつかった（後端 409 VERSION_CONFLICT の中身）。人が選ぶまで送らない */
export interface Conflict {
  slipNo: number; clientId: string; diff: Array<{ field: string; excel: unknown; server: unknown }>;
  server: WebSlip; changedVia?: string | null; changedBy?: string | null; changedAt?: string | null; mine?: Draft;
}

export interface SyncResult {
  sent: number; failed: number; check: number; ms: number; offline: boolean;
  slips: Map<string, { id: number; slipNo: number; slip: any; slips?: any[] }>;
  /** 要選択にした直し（clientId → 差）。大窓の「どちらの版を使いますか」 */
  conflicts: Map<string, Conflict>;
}

/** confirmLedger は断網中に記入した伝票があるときだけ、updateSlip・lookup は「この伝票を直す」の直しだけ使う */
type SyncApi = Pick<Api, 'createSlip'> & Partial<Pick<Api, 'confirmLedger' | 'updateSlip' | 'lookup'>>;
/**
 * force: 「Excel の版を使う」を押した直しの clientId（後端が上書きを監査に残す）。
 * timeoutMs: 補発 1 枚の待ち時間（既定 RESEND_MS）。半開きの接続で補発が止まり続けないように（A 予審③・正式版は網越しに直接 api）
 * hold: まだ書いている手書きの伝票の番号（handWatch.ts held）。送らない・台帳にも書かない（要確認にもしない）。A 差し戻し①
 */
export interface SyncOptions { force?: Set<string>; timeoutMs?: number; hold?: Set<string> }
/** 補発 1 枚を待つ長さ。切れたら「つながらない」扱いで次の機会に（同じ clientId なので届いていても 1 枚のまま） */
export const RESEND_MS = 20_000;

/** 同じ行か見る列（金額を決める入力と、式の答えの金額。A 探針: 品名・総重量が同じで皮重だけ違う行の対調も見抜く） */
const SAME_COLS = ['品名', '総重量', '皮重', '重量引', '単価入力', 'ダスト率入力', '金額'] as const;
/** 行の鍵: clientId（送る前に必ず付く・後で変わらない）。無い行（単価 0 で外した手書きの行）は伝票番号 */
function rowKey(r: Row | undefined): string {
  if (!r) return '';
  const c = String(r.clientId ?? '').trim();
  if (c) return `c:${c}`;
  const n = String(r.伝票番号 ?? '').trim();
  return n ? `n:${n}` : '';
}
/**
 * 前に読んだ行番号 → 今の行番号（A 予審①: 送っている間に人が行を挿入・並べ替え・削除しても別の行へ書かない）。
 * 同じ鍵の行数が前と今で同じときだけ、鍵の中の順番で対応させる。
 * 行数が変わった鍵（A 正式審査: 3 行の真ん中が消えると「3 番目」が別の品目の行になり、金額を取り違える）は
 * 1 行も対応させず changed に入れる＝書かずに要確認。行数が同じでも、対応させた行の中身（SAME_COLS）が送った時と違えば
 * （A 復審の注記: 行の順番が入れ替わると金額を入れ違える）同じく changed。今は見つからない行・鍵の無い行も入れない＝書かない
 */
export function remapRows(before: Row[], now: Row[], idx: number[]): { at: Map<number, number>; changed: Map<string, { was: number; now: number[]; reordered?: boolean }> } {
  const group = (rows: Row[]) => {
    const g = new Map<string, number[]>();
    rows.forEach((r, i) => { const k = rowKey(r); if (k) g.set(k, [...(g.get(k) ?? []), i]); });
    return g;
  };
  const was = group(before), cur = group(now);
  const at = new Map<number, number>(), changed = new Map<string, { was: number; now: number[]; reordered?: boolean }>();
  const same = (a: Row, b: Row) => SAME_COLS.every((c) => String(a[c] ?? '') === String(b[c] ?? ''));
  for (const i of idx) {
    const k = rowKey(before[i]);
    if (!k) continue;
    const w = was.get(k)!, n = cur.get(k) ?? [];
    if (!n.length) continue; // 全部消された: 書く所が無い
    if (n.length !== w.length) { changed.set(k, { was: w.length, now: n }); continue; }
    if (!w.every((x, m) => same(before[x], now[n[m]]))) { changed.set(k, { was: w.length, now: n, reordered: true }); continue; }
    at.set(i, n[w.indexOf(i)]);
  }
  return { at, changed };
}
/** 読み直してから書く（行番号は送る前に読んだ台帳のもの）。行数が変わった伝票は書かずに要確認 */
async function applyAt(book: Book, before: Row[], ch: RowChange[]) {
  if (!ch.length) return;
  const { at, changed } = remapRows(before, await book.readLedger(), ch.map((c) => c.idx));
  const moved = ch.filter((c) => at.has(c.idx)).map((c) => ({ ...c, idx: at.get(c.idx)! }));
  for (const { was, now, reordered } of changed.values()) {
    const why = reordered ? '送っている間に行の順番が変わりました。系統の伝票と見比べて直してください'
      : `送っている間にこの伝票の行数が変わりました（${was} 行 → ${now.length} 行）。系統の伝票と見比べて直してください`;
    for (const j of now) moved.push({ idx: j, set: { 状態: CHECK, 最後エラー: why } as Row });
  }
  if (moved.length) await book.applyChanges(moved);
}
/** 待ち時間つきの signal（切れたら中止） */
function limit(ms: number): { signal: AbortSignal; done: () => void } {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  return { signal: c.signal, done: () => clearTimeout(t) };
}

let running: Promise<SyncResult> | undefined;

export function resync(book: Book, api: SyncApi, newId: () => string, opts: SyncOptions = {}): Promise<SyncResult> {
  if (running) return running.then(() => resync(book, api, newId, opts)); // 走っている間に増えた行も拾う
  running = gate.then(() => run(book, api, newId, opts)).finally(() => { running = undefined; });
  return running;
}

let gate: Promise<unknown> = Promise.resolve();
/**
 * 補発と重ならずに台帳を読み書きする（断網中の「印刷成功」: 送っている最中に印刷時刻を書くと、時刻抜きで入って印刷済が落ちる）。
 * 走っている補発が終わってから fn。fn の間に始まった補発は fn の後
 */
export function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  // 今走っている補発をここで掴む（後で始まる補発は gate＝この fn を待つので、後から読むと互いに待って止まる）
  const now = running;
  const p = gate.then(() => now?.catch(() => undefined)).then(fn);
  gate = p.catch(() => undefined);
  return p;
}

async function run(book: Book, api: SyncApi, newId: () => string, opts: SyncOptions): Promise<SyncResult> {
  const t0 = performance.now();
  const res: SyncResult = { sent: 0, failed: 0, check: 0, ms: 0, offline: false, slips: new Map(), conflicts: new Map() };
  const [rows, customers, products] = await Promise.all([book.readLedger(), book.readCustomers(), book.readProducts()]);
  const pending = collectPending(rows, customers, products);
  const apply = (ch: RowChange[]) => applyAt(book, rows, ch);
  for (const p of pending) {
    if (opts.hold?.size && p.rowIdx.some((i) => opts.hold!.has(String(rows[i].伝票番号 ?? '').trim()))) continue;
    if (p.problem) {
      await apply(onlyChanged(rows, problemChanges(p)));
      res.check++;
      continue;
    }
    if (!p.clientId) {
      p.clientId = newId();
      p.draft!.clientId = p.clientId;
      await apply(p.rowIdx.map((idx): RowChange => ({ idx, set: { clientId: p.clientId } })));
      for (const i of p.rowIdx) rows[i] = { ...rows[i], clientId: p.clientId }; // 以後この行は clientId で引く
    }
    if (p.baseVersion != null) {
      if ((await sendEdit(apply, api, p, rows, res, opts.force?.has(p.clientId) ?? false)) === 'offline') { res.offline = true; break; }
      continue;
    }
    try {
      const local = p.localPrintedAt ? { localPrintedAt: p.localPrintedAt } : undefined;
      const prov = p.provisionalNo ? { provisionalNo: p.provisionalNo, deviceId: await deviceIdOf(book) } : undefined;
      const wait = limit(opts.timeoutMs ?? RESEND_MS);
      // 数字の番号の未同期（号池のころの行）: 番号は送らない（① 53aa2faea で 400）。サーバーが振った番号で台帳を書き直す。届いていたら同じ clientId で 1 枚のまま
      const r = await api.createSlip(p.clientId, toCreateRequest(p.draft!, null, p.date!), undefined, prov, local, wait.signal).finally(wait.done);
      const ok = groupSuccessChanges(p, rows, r.slip, r.slips, r.provisionalConflict);
      await apply(droppedChanges(p, ok, r.slip.slipNo));
      await confirmKept(apply, api, p, r);
      res.sent++;
      res.slips.set(p.clientId, { id: r.slip.id, slipNo: r.slip.slipNo, slip: r.slip, slips: r.slips });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw e; // ログインし直してから続ける
      const ch = failureChanges(p, e);
      await apply(onlyChanged(rows, ch));
      if (ch[0].set.状態 === '要確認') res.check++;
      else res.failed++;
      if (unreachable(e)) { res.offline = true; break; } // つながらない: 残りは次の機会に（1 枚ずつ待たない）
    }
  }
  res.ms = performance.now() - t0;
  return res;
}

/**
 * 断網中に「出納帳へ記入」を押した伝票: 入った後に全枚を記入（confirmedAt＝押した時刻）。
 * 束の途中で止まったら残りは記入しない（Web と同じ）。もう記入済みは成功。送れなければ同期済のまま Web へ回す
 */
type Apply = (ch: RowChange[]) => Promise<void>;
async function confirmKept(apply: Apply, api: SyncApi, p: PendingSlip, r: { slip: any; slips?: any[] }) {
  if (!p.ledgerAt || !p.localPrintedAt || !api.confirmLedger) return;
  const sheets: Array<{ id: number }> = r.slips && r.slips.length ? r.slips : [r.slip];
  for (const sh of sheets) {
    try {
      await api.confirmLedger(sh.id, p.ledgerAt);
    } catch (e) {
      if (alreadyConfirmed(e)) continue;
      if (e instanceof ApiError && e.status === 401) throw e;
      await apply(ledgerFailChanges(p, e, r.slip.slipNo));
      return;
    }
  }
}

/** 409 VERSION_CONFLICT の中身（それ以外の 409 は undefined） */
function conflictOf(e: unknown): Omit<Conflict, 'slipNo' | 'clientId'> | undefined {
  const b = e instanceof ApiError && e.status === 409 ? (e.body as any) : undefined;
  return b?.error === 'VERSION_CONFLICT' && b.server ? { diff: Array.isArray(b.diff) ? b.diff : [], server: b.server, changedVia: b.changedVia ?? null, changedBy: b.changedBy, changedAt: b.changedAt } : undefined;
}

/**
 * 「この伝票を直す」の直しを送る（PUT /excel/slips/{no}）。送る直前に系統の今を見る:
 *   作廃・無い → 送らずに要確認（打った内容は台帳に残る）／Excel が触らない欄は今の値を返す（reopen.ts editRequest）
 * 409 で差が空（Web は印刷・記入だけ）→ 系統の版で 1 度だけ送り直す。差がある → 要選択（人が選ぶまで送らない）
 */
async function sendEdit(apply: Apply, api: SyncApi, p: PendingSlip, rows: Row[], res: SyncResult, force: boolean): Promise<'offline' | void> {
  const no = p.slipNo as number;
  const idx = [...p.rowIdx, ...(p.dropped?.idx ?? [])];
  const mark = async (状態: string, why: string) => apply(onlyChanged(rows, idx.map((i) => ({ idx: i, set: { 状態, 最後エラー: why.slice(0, 200) } }))));
  try {
    if (!api.lookup || !api.updateSlip) throw new ApiError(400, 'この面板は直しを送れません（面板を開き直してください）');
    const cur = (await api.lookup([no])).slips.find((s) => s.slipNo === no);
    if (!cur) { await mark(CHECK, `Web に No.${no} が見つかりません。この直しは送っていません`); res.check++; return; }
    if (cur.status === 'VOID') { await mark(CHECK, `No.${no} は Web で作廃されています。この直しは送っていません（打った内容は台帳に残っています）`); res.check++; return; }
    const req = editRequest(p.draft!, cur);
    let base = p.baseVersion!;
    let r: any;
    for (let again = true; ; again = false) {
      try {
        r = await api.updateSlip(no, base, req, force);
        break;
      } catch (e) {
        const c = conflictOf(e);
        if (c && !c.diff.length && again) { base = c.server.version; continue; }
        throw e;
      }
    }
    await apply(successChanges(p, rows, r));
    res.sent++;
    res.slips.set(p.clientId!, { id: r.id, slipNo: r.slipNo, slip: r, slips: r.slips });
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw e;
    const c = conflictOf(e);
    if (c) {
      const at = String(c.changedAt ?? '').slice(11, 16);
      const who = [c.changedBy, at].filter(Boolean).join(' ');
      await mark(PICK, `${viaLabel(c.changedVia)} でも直されています${who ? `（${who}）` : ''}。どちらの版を使うか選んでください（選ぶまで Web の版のまま）`);
      const mine = p.draft && { ...p.draft, clientId: p.clientId!, slipNo: undefined, edit: { slipNo: no, baseVersion: p.baseVersion!, date: p.date ?? '' } };
      res.conflicts.set(p.clientId!, { ...c, slipNo: no, clientId: p.clientId!, mine });
      return;
    }
    const ch = failureChanges(p, e);
    await apply(onlyChanged(rows, ch));
    if (ch[0].set.状態 === CHECK) res.check++;
    else res.failed++;
    if (unreachable(e)) return 'offline';
  }
}

/** 仮番に添える端末ID（後端が撞号のとき「どの端末の紙か」を示す）。読めなくても送る */
async function deviceIdOf(book: Book): Promise<string | undefined> {
  try { return (await book.readDevice()).deviceId; } catch { return undefined; }
}

/** 届かなかった: 網が切れている、または後端が止まって手前の関所（nginx / proxy）が 502・503・504 を返した */
export function unreachable(e: unknown): boolean {
  return !(e instanceof ApiError) || e.status === 502 || e.status === 503 || e.status === 504;
}
