/**
 * 開単の番号の決め方（大王 11-18 問答卡「断网一律仮番」・号池は撤去）。
 *   1) 有網: slipNo を空で送り、サーバーの振った番号（Web と連番）を待ってから台帳に書く（同期済）
 *   2) 送れない・時間切れ・後端が 5xx: その場で仮番（仮-XXXXXX-001、続きは -2/-3）を付けて台帳へ（未同期）。
 *      補発は同じ clientId＋仮番。実は 1) が届いていたら後端は先の伝票を返す → 台帳は正式番号・仮番列は残す
 *   3) 送った中身が悪い（400 等）: 台帳に書かずに止める（面板で直してもう一度）
 * 台帳に書いた後のことは sync.ts（補発）と main.ts（印刷・出納帳）。
 */
import type { ProvisionalWhy } from './provisional';
import { ApiError, type Api } from './api';
import type { Book } from './book';
import { continuationSizes } from './continuation';
import { draftToRows, groupSuccessChanges, type PendingSlip } from './ledger';
import { isSlipLine, toCreateRequest, type Draft } from './model';
import { nextProvisional, provisionalKeys, type SlipKey } from './provisional';
import { unreachable } from './sync';

/** 有網の開単を待つ時間。過ぎたら仮番に倒す（先の送信が実は届いていても、補発で同じ伝票に戻る） */
export const ONLINE_SAVE_MS = 10_000;

export type Opened =
  | { kind: 'online'; draft: Draft; nos: number[]; slip: any; slips?: any[] }
  | { kind: 'provisional'; draft: Draft; nos: string[]; why: ProvisionalWhy };

export interface OpenDeps {
  book: Book;
  api: Pick<Api, 'createSlip'>;
  /** 仮番の端末記号に使う端末ID */
  deviceId: () => Promise<string>;
  /** 後端から返事が来ている（reach.ts）。false なら送らずに仮番 */
  online: boolean;
  date: string;
  timeoutMs?: number;
  /** 証件の写しの無い個人か（断網の手元名簿）。仮番の伝票の台帳に「証件未登録」を付ける */
  idMissing?: (customerId: number) => boolean;
}

export async function openSlip(deps: OpenDeps, d: Draft): Promise<Opened> {
  const sheets = Math.max(continuationSizes(d.lines.filter(isSlipLine).length).length, 1);
  if (deps.online) {
    const c = new AbortController();
    const timer = setTimeout(() => c.abort(), deps.timeoutMs ?? ONLINE_SAVE_MS);
    try {
      const r = await deps.api.createSlip(d.clientId, toCreateRequest(d, null, deps.date), undefined, undefined, undefined, c.signal);
      const group: any[] = r.slips && r.slips.length ? r.slips : [r.slip];
      const nos = group.map((s) => Number(s.slipNo));
      const draft = { ...d, slipNo: nos[0], provisionalNo: undefined };
      const rows = draftToRows(draft, nos, deps.date);
      const before = (await deps.book.readLedger()).length;
      await deps.book.appendRows(rows);
      const all = await deps.book.readLedger();
      await deps.book.applyChanges(groupSuccessChanges(pendingOf(draft, nos, before, deps.date), all, r.slip, r.slips));
      return { kind: 'online', draft, nos, slip: r.slip, slips: r.slips };
    } catch (e) {
      const aborted = c.signal.aborted;
      // 404 = この口がまだサーバーに無い（後端の版が面板より古い・発布の途中）。中身の問題ではないので営業を止めない（宁可记错，也不能挡营业）
      const serverSide = e instanceof ApiError && (e.status >= 500 || e.status === 404);
      if (!aborted && !unreachable(e) && !serverSide) throw e; // 中身の問題・401: 台帳に書かない
      // 500 番台・404 はネットではなくサーバー側（画面の言い方だけ違う・後の処理は同じ）
      return provisional(deps, d, sheets, aborted ? 'timeout' : serverSide ? 'server' : 'unreachable');
    } finally {
      clearTimeout(timer);
    }
  }
  return provisional(deps, d, sheets, 'offline');
}

async function provisional(deps: OpenDeps, d: Draft, sheets: number, why: ProvisionalWhy): Promise<Opened> {
  const [id, rows, mark] = await Promise.all([deps.deviceId(), deps.book.readLedger(), deps.book.readPull().catch(() => ({ keepNos: [] as string[] }))]);
  // 前日までの伝票を外した時に残した仮番（rollOff.ts）も数える → 外した後も同じ仮番を出さない
  const nos = provisionalKeys(nextProvisional(id, [...rows, ...(mark.keepNos ?? []).map((k) => ({ 仮番: k }))]), sheets);
  const draft = { ...d, slipNo: undefined, provisionalNo: nos[0] };
  const idMissing = d.customerId != null && !!deps.idMissing?.(d.customerId);
  await deps.book.appendRows(draftToRows(draft, nos, deps.date, { idMissing }));
  return { kind: 'provisional', draft, nos, why };
}

/** 今書いた行（台帳の末尾）を、送れた伝票として書き戻すための形 */
function pendingOf(d: Draft, nos: SlipKey[], start: number, date: string): PendingSlip {
  const sizes = continuationSizes(d.lines.filter(isSlipLine).length);
  let at = start;
  const sheetRows = (sizes.length ? sizes : [1]).map((n) => Array.from({ length: n }, () => at++));
  return { slipNo: nos[0], slipNos: nos, rowIdx: sheetRows.flat(), sheetRows, clientId: d.clientId, date, draft: { ...d, lines: d.lines.filter(isSlipLine) } };
}
