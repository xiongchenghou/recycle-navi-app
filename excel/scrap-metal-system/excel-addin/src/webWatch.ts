/**
 * 大窓で開いている伝票を Web が変えたとき（草稿 v3 ①③・大王 11-18「照这版做」）。5 秒ごとの拉回のあと面板から届く。
 *  - 直している標签・まだ打っていない: 黙って Web の版に入れ替える（標签に紫の点）
 *  - 直している標签・打ちかけ: 打った値は替えない。黄色い帯＋違う欄の下に「Web では ○○」（保存すると後端が 409 → どちらの版か聞く）
 *  - 作廃: 赤い帯・直せない・印刷できない（打った内容は新しい伝票にコピーできる）
 *  - 完了（出納帳へ記入済）: 説明の帯・見るだけ（直すときは Web で）
 * 保存済の標签（直しでない）は作廃・完了だけ知らせる（中身の直しは台帳の行に入る）
 */
import { isSlipLine, type Draft, type Line } from './model';
import { reopenDraft } from './reopen';
import type { WebItem, WebSlip } from './webPull';

export type WebMarkKind = 'reloaded' | 'changed' | 'void' | 'done';
export interface WebMark {
  kind: WebMarkKind; at: string; text: string;
  /** '行:欄' → 「Web では ○○」（欄は dialog の Col: product/gross/tare/dust/deduction/price） */
  cells: Record<string, string>;
}

/** 打ったかどうかを見る鍵（開いた時の鍵と比べる）。空行・画面の並べ替えでは変わらない */
export function editKey(d: Draft): string {
  return JSON.stringify([d.customerId ?? null, d.customerName, d.plateNo, d.slipType, d.paymentMethod, d.remarks ?? '', d.taxRate ?? null,
    d.lines.filter(isSlipLine).map((l) => [l.productId ?? null, l.productName, l.gross, l.tare, l.dustRate, l.weightDeduction, l.unitPrice])]);
}

const n = (v: unknown) => (v == null || v === '' ? 0 : Number(v));
const fmt = (v: number) => v.toLocaleString('ja-JP');
const COLS: Array<[string, (l: Line) => unknown, (it: WebItem) => unknown, (v: number | string) => string]> = [
  ['product', (l) => l.productName, (it) => it.productName ?? '', (v) => String(v || '—')],
  ['gross', (l) => l.gross, (it) => n(it.grossWeight), (v) => fmt(Number(v))],
  ['tare', (l) => l.tare, (it) => n(it.emptyWeight), (v) => fmt(Number(v))],
  ['dust', (l) => l.dustRate, (it) => n(it.dustRate), (v) => fmt(Number(v))],
  ['deduction', (l) => l.weightDeduction, (it) => n(it.weightDeduction), (v) => fmt(Number(v))],
  ['price', (l) => l.unitPrice, (it) => n(it.unitPrice), (v) => `¥${fmt(Number(v))}`],
];

function cellHints(d: Draft, s: WebSlip, who: string): Record<string, string> {
  const out: Record<string, string> = {};
  const items = s.items ?? [];
  d.lines.forEach((l, i) => {
    const it = items[i];
    if (!it || !isSlipLine(l)) return;
    for (const [c, mine, theirs, show] of COLS) {
      const a = mine(l), b = theirs(it);
      if (String(a ?? '') !== String(b ?? '')) out[`${i}:${c}`] = `${who} では ${show(b as number | string)}`;
    }
  });
  return out;
}

function headHints(d: Draft, s: WebSlip): string[] {
  const out: string[] = [];
  if ((s.customerName ?? '') !== d.customerName) out.push(`お客様 ${s.customerName || '—'}`);
  if ((s.plateNo ?? '') !== d.plateNo) out.push(`車号 ${s.plateNo || '—'}`);
  if ((s.remarks ?? '') !== (d.remarks ?? '')) out.push(`備考 ${s.remarks || '—'}`);
  const mine = d.lines.filter(isSlipLine).length, theirs = (s.items ?? []).length;
  if (mine !== theirs) out.push(`${theirs} 行`);
  return out;
}

/**
 * 標签の下書き d（開いた時の鍵 orig）に、Web の今の伝票 s が届いた。at＝HH:mm、who＝「Web」「別の Excel」。
 * 関係ない・何もしない: undefined。draft があれば標签をそれに入れ替える
 */
export function watchSlip(d: Draft, orig: string, s: WebSlip, at: string, who: string, by?: string): { draft?: Draft; mark: WebMark } | undefined {
  const no = d.edit?.slipNo ?? d.slipNo;
  if (no == null || no !== s.slipNo) return undefined;
  if (s.status === 'VOID') {
    return { mark: { kind: 'void', at, cells: {}, text: `${by ? `この伝票は ${who} で作廃されました（${by}）。` : `この伝票は ${at} に ${who} で作廃されました。`}直すことも印刷もできません。` } };
  }
  if (s.status === 'LEDGER_CONFIRMED') {
    return { mark: { kind: 'done', at, cells: {}, text: `${by ? `この伝票は完了しています（${who} で出納帳へ記入済・${by}）。` : `この伝票は完了しています（${at} ${who} で出納帳へ記入済）。`}見るだけです。直すときは Web で。` } };
  }
  const e = d.edit;
  if (!e || d.slipNo != null || s.version <= e.baseVersion) return undefined; // 保存済・送った後・自分の直しが戻った
  if (editKey(d) === orig) {
    return { draft: reopenDraft(s, d.clientId), mark: { kind: 'reloaded', at, cells: {}, text: by ? `${who} の変更を読み込みました（${by}）` : `${at} ${who} の変更を読み込みました` } };
  }
  const head = headHints(d, s);
  return {
    mark: {
      kind: 'changed', at, cells: cellHints(d, s, who),
      text: (by ? `${who} で直されました（${by}）。打った内容はそのままです。` : `${at} ${who} で直されました（打った内容はそのままです）。`) + `${head.length ? `${who} では ${head.join('・')}。` : ''}`
        + `違う欄の下に「${who} では」を出しています。保存すると、どちらの版を使うか聞きます。`,
    },
  };
}

/** 面板が覚えておく、拉回で届いた伝票（番号ごとに最新）。大窓を開き直したとき戻した標签に流し直す */
export interface SeenWeb { slip: WebSlip; who: string; by?: string; at: string }
export const WEB_MEMO_MAX = 100;

export function rememberWeb(memo: SeenWeb[], fresh: Array<{ slip: WebSlip; who: string; by?: string }>, at: string): SeenWeb[] {
  const ok = (Array.isArray(memo) ? memo : []).filter((x) => x && x.slip && typeof x.slip.slipNo === 'number');
  const no = new Set(fresh.map((f) => f.slip.slipNo));
  return [...ok.filter((x) => !no.has(x.slip.slipNo)), ...fresh.map((f) => ({ slip: f.slip, who: f.who, by: f.by, at }))].slice(-WEB_MEMO_MAX);
}

/** 標签の下書きに当たる分を、届いた時刻ごとに（channel の 'web' 便り 1 通＝時刻 1 つ） */
export function replayFor(memo: SeenWeb[], drafts: Draft[]): Array<{ at: string; slips: Array<{ slip: WebSlip; who: string; by?: string }> }> {
  const nos = new Set(drafts.map((d) => d.edit?.slipNo ?? d.slipNo).filter((n): n is number => typeof n === 'number'));
  const out: Array<{ at: string; slips: Array<{ slip: WebSlip; who: string; by?: string }> }> = [];
  for (const x of memo) {
    if (!nos.has(x.slip.slipNo)) continue;
    let g = out.find((o) => o.at === x.at);
    if (!g) out.push(g = { at: x.at, slips: [] });
    g.slips.push({ slip: x.slip, who: x.who, by: x.by });
  }
  return out;
}
