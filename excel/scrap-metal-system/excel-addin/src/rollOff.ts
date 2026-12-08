/**
 * 前日までの伝票を台帳から外す（大王 11-23「第二天自动删掉」・11-17「本地只放今天的单」）。
 * 11-23 Mac: 台帳の行ごとの式（顧客の COUNTIF/XLOOKUP）が名簿の全量書きのたびに全行で再計算され、
 * 台帳 3000 行で 254 秒 100% のまま戻らなかった → 済んだ前日の伝票は Web で見る。
 *
 * 外すのは「伝票の全部の行が 系統と揃っている（同期済・完了・作廃）・最後エラーが空・日付が切れ目より前」の伝票だけ。1 行でも残すべき行が
 * あれば、その伝票の行は全部残す（伝票を割らない）。手書き（clientId が空で中身がある）・未同期・要確認・
 * 送れなかった行は残す（宁可记错，也不能挡营业）。
 * Web から取り込んだ行（clientId 空・version あり）は外してよい（Web にある）。
 * 状態は拉回が書く 同期済・完了（記入済）・作廃 なら系統と揃っている（webPull.ts ledgerState）。
 * 11-23 統括窗 Mac 旧簿: Web 来の行は大半が「完了」で、同期済だけ見ていたら 4100 行中 94 行しか外れなかった。
 * 未同期・要確認・要選択・空（手で足した＝これから送る）と、知らない値は残す。
 *
 * 切れ目（この日より前を外す）＝ min(PC の今日（JST）, サーバーの日付)。サーバーの日付は拉回で届いた
 * 変更の時刻（後端は JST の LocalDateTime）の一番新しい日。PC の時計が先へずれていても、サーバーが
 * まだその日を見せていなければ外さない。遅れていれば PC の今日が切れ目になり、外す量が減るだけ。
 * サーバーの日付をまだ一度も見ていない簿（新しい簿）は何も外さない。
 */
import type { Book } from './book';
import { SYNCED, parseDate, slipKeyOf, type Row } from './ledger';
import { DONE, VOIDED } from './webPull';

/** 系統と揃っている状態（拉回・送信が書く値）。これ以外は残す */
const SETTLED = new Set([SYNCED, DONE, VOIDED]);

export interface RollPlan {
  /** 消す行（台帳の何行目・0 始まり・小さい順） */
  idx: number[];
  slips: number;
  /** 消す伝票の一番古い日・新しい日 */
  from?: string;
  to?: string;
  /** 消す行にあった仮番（端末記号ごとの一番大きいもの）。次の仮番が同じ番号を出さないよう _端末 に残す */
  keepNos: string[];
}

const blank = (v: unknown) => v == null || String(v).trim() === '';
/** 人が書く列（式の列は空でも値が出るので見ない） */
const HAND_COLS = ['伝票番号', '日付', '車号', '顧客入力', '品名', '総重量', '皮重', '単価入力', '備考'] as const;
/** 両方とも数で、違う（片方が空・文字なら比べられない＝違うとは言わない） */
const differs = (a: unknown, b: unknown) => {
  if (blank(a) || blank(b)) return false;
  const x = Number(a), y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && x !== y;
};
const hasContent = (r: Row) => HAND_COLS.some((c) => !blank((r as Record<string, unknown>)[c]));

const PANEL_RE = /^仮-([2-9A-HJ-NP-Z]{6})-(\d{3,})(?:-\d+)?$/;

export const rollNote = (n: number) => `前日までの伝票 ${n} 枚を台帳から外しました（Web で見られます）`;

/** 日本時間の yyyy-mm-dd */
export function jstDay(d: Date): string {
  return new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
}

/** 届いた変更の時刻（JST・"2026-11-23T14:09:57"）から、サーバーの日付を進める（戻さない） */
export function serverDayOf(changedAt: Array<string | null | undefined>, prev?: string): string | undefined {
  let day = prev;
  for (const v of changedAt) {
    const d = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? ''))?.[1];
    if (d && (!day || d > day)) day = d;
  }
  return day;
}

/** この日より前を外す。サーバーの日付が無ければ外さない（undefined） */
export function rollCutoff(pcNow: Date, serverDay?: string): string | undefined {
  if (!serverDay) return undefined;
  const pc = jstDay(pcNow);
  return pc < serverDay ? pc : serverDay;
}

export function planRollOff(rows: Row[], cutoff: string | undefined): RollPlan {
  const plan: RollPlan = { idx: [], slips: 0, keepNos: [] };
  if (!cutoff) return plan;
  // 伝票＝番号か clientId でつながった行（続き伝票は番号 2 つ・clientId 1 つ。#1690 線上実測後①）。つながりは union-find
  const up = new Map<string, string>();
  const root = (k: string): string => { let r = k; while (up.get(r) !== r) r = up.get(r)!; up.set(k, r); return r; };
  const join = (a: string, b: string) => { for (const k of [a, b]) if (!up.has(k)) up.set(k, k); up.set(root(a), root(b)); };
  const keys: Array<string | undefined> = [];
  const bad = new Set<string>();
  rows.forEach((r, i) => {
    if (!hasContent(r)) return; // 空の行は数えない・消さない
    const no = blank(r.伝票番号) ? '' : `n:${String(slipKeyOf(r.伝票番号) ?? String(r.伝票番号).trim())}`;
    const cid = blank(r.clientId) ? '' : `c:${String(r.clientId).trim()}`;
    const own = no || cid || `i:${i}`;
    join(own, own);
    if (no && cid) join(no, cid);
    keys[i] = own;
    const day = parseDate(r.日付);
    // 手書き＝clientId も サーバーの版（version）も無い行（送る前に clientId が付く・sync.ts）。Web から取り込んだ行は clientId 空でも version がある
    const hand = blank(r.clientId) && blank(r.version);
    const ok = SETTLED.has(String(r.状態 ?? '').trim()) && blank(r.最後エラー) && !hand && !blank(r.伝票番号) && !!day && day < cutoff
      // 台帳の式の金額が系統と食い違う（赤の行・手で写して足した行で伝票合計が膨らむ）は、Web と同じとは言えない → 残す（②③）
      && !differs(r.金額, r.系統金額) && !differs(r.伝票合計, r.系統合計);
    if (!ok) bad.add(own);
  });
  const groups = new Map<string, number[]>();
  const keep = new Set<string>();
  keys.forEach((k, i) => {
    if (k === undefined) return;
    const g = root(k);
    groups.set(g, [...(groups.get(g) ?? []), i]);
    if (bad.has(k)) keep.add(g);
  });
  const max = new Map<string, { n: number; key: string }>();
  const slipNos = new Set<string>();
  for (const [key, idx] of groups) {
    if (keep.has(key)) continue;
    for (const i of idx) {
      slipNos.add(String(rows[i].伝票番号).trim()); // 続き伝票は 2 枚と数える（紙の枚数）
      plan.idx.push(i);
      const day = parseDate(rows[i].日付)!;
      if (!plan.from || day < plan.from) plan.from = day;
      if (!plan.to || day > plan.to) plan.to = day;
      for (const v of [rows[i].伝票番号, rows[i].仮番]) {
        const m = PANEL_RE.exec(String(v ?? '').trim());
        if (m && (max.get(m[1])?.n ?? 0) < Number(m[2])) max.set(m[1], { n: Number(m[2]), key: `仮-${m[1]}-${m[2]}` });
      }
    }
  }
  plan.slips = slipNos.size;
  plan.idx.sort((a, b) => a - b);
  plan.keepNos = [...max.values()].map((x) => x.key);
  return plan;
}

/** 前に残した仮番と今回の分を、端末記号ごとに大きい方へまとめる */
export function mergeKeepNos(prev: string[], add: string[]): string[] {
  const max = new Map<string, { n: number; key: string }>();
  for (const k of [...prev, ...add]) {
    const m = PANEL_RE.exec(k.trim());
    if (m && (max.get(m[1])?.n ?? 0) < Number(m[2])) max.set(m[1], { n: Number(m[2]), key: `仮-${m[1]}-${m[2]}` });
  }
  return [...max.values()].map((x) => x.key);
}

/** _端末 に残す記録（外す前に書く）: 「11-24 08:01 伝票 N 枚・M 行（2026-10-24〜2026-11-23）」 */
export function rollLog(at: string, p: RollPlan): string {
  return `${at} 伝票 ${p.slips} 枚・${p.idx.length} 行（${p.from}〜${p.to}）`;
}

/**
 * 外す一回分（拉回の後・切れ目が変わったときだけ main が呼ぶ）。台帳の読み書きは gate の中
 * （補発・開単・拉回と重ならない）。外す前に _端末 へ記録と仮番を残してから消す。
 */
export async function rollOffOnce(book: Book, now: Date, at: string, gate: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn()): Promise<RollPlan> {
  return gate(async () => {
    const mark = await book.readPull();
    const plan = planRollOff(await book.readLedger(), rollCutoff(now, mark.serverDay));
    if (!plan.idx.length) return plan;
    await book.writePull({ ...mark, keepNos: mergeKeepNos(mark.keepNos ?? [], plan.keepNos) });
    await book.removeRows(plan.idx, rollLog(at, plan));
    return plan;
  });
}
