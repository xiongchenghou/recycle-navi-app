/**
 * 拉回の一回分（面板が 5 秒ごと・補発と重ならないよう sync.ts の exclusive の中で呼ぶ）。
 * ① #1689「Web → Excel 拉回の対照表」:
 *   - 游標から changes を hasMore=false まで。SLIP は番号をまとめて POST /excel/slips/lookup（1 回 200 まで）
 *   - seq の飛びは正常（取り直さない）。resetRequired（掃除された・游標が DB より新しい）か游標が無いときだけ snapshot（今日の分だけ）
 *   - CUSTOMER / PRODUCT は数を返す → 呼び手が名簿・品目を取り直す（顧客の改名で古い伝票の客名は変わらない＝控え）
 *   - 取れなかった: 游標も台帳も触らない。開単は止めない（面板が「Web の変更を取れていません（最後 hh:mm）」）
 */
import type { Book } from './book';
import { planPull, type WebSlip } from './webPull';
import { serverDayOf } from './rollOff';

export interface Change { seq: number; entity: string; entityId: number; slipNo: number | null; version: number | null; op: string; source: string; changedAt: string }
/** lookup の lastChanged[番号]（①）。人と時刻は監査表、来源は変更表から ——ずれることがあるので、無い・欠けは名前なしで続ける */
export interface LastChanged { changedBy?: string | null; changedAt?: string | null; changedVia?: string | null }
/** 帯に出す「15:20 山田」。名前が無ければ出さない */
export function changedByText(l?: LastChanged): string | undefined {
  if (!l?.changedBy) return undefined;
  return [String(l.changedAt ?? '').slice(11, 16), l.changedBy].filter(Boolean).join(' ');
}
export interface PullApi {
  changes(cursor?: string): Promise<{ changes: Change[]; cursor: string; hasMore: boolean; resetRequired: boolean }>;
  lookup(slipNos: number[]): Promise<{ slips: WebSlip[]; missing: number[]; lastChanged?: Record<string, LastChanged> }>;
  snapshot(from: string, to: string): Promise<{ cursor: string; slips: WebSlip[]; truncated: boolean }>;
}
export interface PullResult { ok: boolean; snapshot: boolean; slips: number; customers: number; products: number; truncated?: boolean; error?: unknown;
  /** 今回届いた伝票（大窓で開いている標签に知らせる・webWatch.ts）。who＝「Web」「別の Excel」、at＝HH:mm（日本時間） */
  fresh?: Array<{ slip: WebSlip; who: string; by?: string }>; at?: string;
  /** 取れた時刻 HH:mm（何も変わらない回は工作簿に書かない → 面板はこれを覚える） */
  okAt?: string;
  /** 届いた変更の時刻から分かったサーバーの日付（JST・前日分を外す切れ目・rollOff.ts） */
  serverDay?: string }
export interface PullOptions {
  /**
   * 新しい簿（游標なし）で、台帳へ書く前に待つもの（main は名簿の書き込み）。
   * 11-23 Mac: 台帳 3000 行の後に名簿 9007 行を全部書くと 254 秒 100%（台帳の行ごとの式が名簿を引く）。
   * 名簿を先に書けば、台帳の式は書いた時に一度だけ計算される
   */
  rosterFirst?: () => Promise<unknown>;
}

/**
 * 全量は今日の分だけ（大王 11-17 第五轮「本地只放顾客・品目单价・今天的单」）。
 * 11-23 Mac: 旧版は新しい簿で 31 日分（約 4141 行）を取り込み、台帳の行ごとの式（SUMIFS で伝票合計）が
 * 行数の 2 乗で効いて Excel が 100% のまま戻らなかった。前の日の伝票は Web で見る。
 */
/** 一回の拉回で読む changes の頁の上限（残りは次の回） */
const MAX_PAGES = 20;
const LOOKUP_CHUNK = 200;

const pad = (n: number) => String(n).padStart(2, '0');
/** JST の日付・時刻（端末の時差に依らない） */
function jst(d: Date) {
  const t = new Date(d.getTime() + 9 * 3600_000);
  return { day: `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`, hm: `${pad(t.getUTCHours())}:${pad(t.getUTCMinutes())}` };
}

const sourceLabel = (s?: string) => (s === 'EXCEL' ? '別の Excel' : 'Web');

/**
 * gate: 台帳を読んで書く部分だけをくるむ（main は sync.ts の exclusive）。通信は gate の外 ——
 * 拉回の通信が遅れても開単・補発を待たせない（宁可记错，也不能挡营业）
 */
export async function pullOnce(book: Book, api: PullApi, now: Date, gate: <T>(fn: () => Promise<T>) => Promise<T> = (fn) => fn(), opts: PullOptions = {}): Promise<PullResult> {
  const res: PullResult = { ok: false, snapshot: false, slips: 0, customers: 0, products: 0 };
  const { day, hm } = jst(now);
  try {
    const mark = await book.readPull();
    let cursor = mark.cursor;
    let slips: WebSlip[] = [];
    const src = new Map<number, string>();
    const last = new Map<number, LastChanged>();
    let reset = !cursor;
    const stamps: string[] = [];
    // 来源は lastChanged の changedVia を優先、無ければ changes の source
    const via = (no: number) => sourceLabel(last.get(no)?.changedVia ?? src.get(no));
    if (cursor) {
      const nos = new Set<number>();
      for (let i = 0; i < MAX_PAGES; i++) {
        const page = await api.changes(cursor);
        if (page.resetRequired) { reset = true; break; }
        for (const c of page.changes) {
          stamps.push(c.changedAt);
          if (c.entity === 'SLIP' && c.slipNo != null) { nos.add(c.slipNo); src.set(c.slipNo, c.source); }
          else if (c.entity === 'CUSTOMER') res.customers++;
          else if (c.entity === 'PRODUCT') res.products++;
        }
        cursor = page.cursor;
        if (!page.hasMore) break;
      }
      if (!reset) {
        const list = [...nos];
        for (let i = 0; i < list.length; i += LOOKUP_CHUNK) {
          const got = await api.lookup(list.slice(i, i + LOOKUP_CHUNK));
          slips.push(...got.slips);
          for (const [k, v] of Object.entries(got.lastChanged ?? {})) if (v && typeof v === 'object') last.set(Number(k), v);
        }
      }
    }
    if (reset) {
      const snap = await api.snapshot(day, day);
      slips = snap.slips;
      cursor = snap.cursor;
      res.snapshot = true;
      res.truncated = snap.truncated;
    }
    const serverDay = serverDayOf(stamps, mark.serverDay);
    res.serverDay = serverDay;
    // 何も変わらない回（伝票なし・游標そのまま・全量でない）は台帳も _端末 も触らない。
    // 11-19 jinwa-pc: 5 秒ごとの書き込みは Excel の「ファイル→印刷」画面を閉じる。時刻は面板が覚える（res.okAt）
    if (!reset && !slips.length && cursor === mark.cursor && serverDay === mark.serverDay) {
      res.ok = true;
      res.fresh = [];
      res.at = hm;
      res.okAt = hm;
      return res;
    }
    // 新しい簿: 名簿を書き終えてから台帳へ（失敗しても台帳は書く・宁可记错，也不能挡营业）
    if (!mark.cursor && opts.rosterFirst) await opts.rosterFirst().catch(() => undefined);
    res.slips = await gate(async () => {
      // 台帳は gate の中で読み直す（通信の間に開単・補発が書いた行も見る）
      const now = await book.readLedger();
      const plan = planPull(now, slips, hm, (s) => via(s.slipNo), day);
      // 状態だけ → 差し替え（後ろから・前の行番号がずれない）→ 足す
      if (plan.set.length) await book.applyChanges(plan.set);
      for (const r of [...plan.replace].sort((a, b) => Math.min(...b.idx) - Math.min(...a.idx))) await book.replaceSlipRows(r.idx, r.rows);
      if (plan.append.length) await book.appendRows(plan.append);
      await book.writePull({ ...mark, cursor, okAt: hm, serverDay });
      return new Set([
        ...plan.set.map((c) => String(now[c.idx]?.伝票番号)),
        ...plan.replace.map((r) => String(now[r.idx[0]]?.伝票番号)),
        ...plan.append.map((r) => String(r.伝票番号)),
      ]).size;
    });
    res.ok = true;
    res.fresh = slips.map((s) => ({ slip: s, who: via(s.slipNo), by: changedByText(last.get(s.slipNo)) }));
    res.at = hm;
    res.okAt = hm;
  } catch (e) {
    res.error = e;
  }
  return res;
}
