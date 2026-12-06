import type { HistoryChange, HistoryEvent, HistoryRealloc, ReallocShare } from '../api/salesRecords';
import type { LedgerPayment } from './saleLedger';
import { auditSentenceKey } from './saleLedger';

/**
 * 売鉄記録の抽屉「この仕切の経緯」（第 3 便 C+E）の並びと文。判断はここだけ（JSX は並べるだけ・並行窓口の作法 ⑦）。
 *
 * 後端の経緯（計量・印刷・直した所・確定・仕切書の合計・税理士資料の版）に、画面が既に持っている入金を混ぜ、古い順に並べる。
 * 入金は日付しか無い（通帳の日）ので、その日の<b>終わり</b>へ置く —— 記録した時刻ではなく金が入った日が事実。
 */
export interface HistoryLine {
  /** 並べる鍵（JST の壁時計 yyyy-MM-ddTHH:mm…） */
  sortKey: string;
  /** 画面の時刻（日付だけの出来事は HH:mm を出さない） */
  when: string;
  key: string;
  vars: Record<string, string | number>;
  /** 直した所 1 か所ずつ */
  details: { key: string; vars: Record<string, string | number> }[];
  by: string | null;
}

export interface HistoryFormat {
  kg: (v: number) => string;
  price: (v: number) => string;
  yen: (v: number) => string;
  /** 同じ品名が 2 行以上あるときの「品名（2 行目）」 */
  lineName: (name: string, line: number) => string;
}

const dateOnlyKey = (date: string) => `${date}T23:59:59.999`;

/** 「11/10 16:05」・日付だけなら「11/10」（年をまたぐ経緯は年も出す） */
function whenOf(at: string, dateOnly: boolean, withYear: boolean): string {
  const d = at.slice(0, 10).split('-');
  const md = `${Number(d[1])}/${Number(d[2])}`;
  const day = withYear ? `${d[0]}/${md}` : md;
  return dateOnly ? day : `${day} ${at.slice(11, 16)}`;
}

function detailOf(c: HistoryChange, f: HistoryFormat): { key: string; vars: Record<string, string | number> } {
  const name = c.line != null ? f.lineName(c.name, c.line) : c.name;
  const n = (v: number | null | undefined) => Number(v ?? 0);
  switch (c.kind) {
    case 'removed': case 'added':
      return { key: `saleLedger.hist.${c.kind}`, vars: { name, kg: f.kg(n(c.kg)) } };
    case 'split':
      return { key: 'saleLedger.hist.split', vars: { name, parent: c.parent ?? '—', kg: f.kg(n(c.kg)) } };
    case 'rename':
      return { key: 'saleLedger.hist.rename', vars: { name, from: c.fromName ?? '—' } };
    case 'taxMode':
      // 単価の数字は同じで合計だけ変わる切り替え。変えた後の区分で文を選ぶ（区分の語を文へ差し込まない・3 語の語順が違う）
      return { key: c.mode === 'INCL' ? 'saleLedger.hist.taxModeIncl' : 'saleLedger.hist.taxModeExcl', vars: { name } };
    case 'price':
      return { key: 'saleLedger.hist.price', vars: { name, from: f.price(n(c.from)), to: f.price(n(c.to)) } };
    default:
      return { key: `saleLedger.hist.${c.kind}`, vars: { name, from: f.kg(n(c.from)), to: f.kg(n(c.to)) } };
  }
}

/** 「配分を直した」1 件。額が読めなければ、直した事実だけを伝票番号で言う（取消の行と同じ扱い） */
function reallocLine(at: string, no: number, r: HistoryRealloc | null, by: string | null, f: HistoryFormat): Omit<HistoryLine, 'when'> & { dateOnly: boolean } {
  if (!r || !Array.isArray(r.before) || !Array.isArray(r.after) || r.amount == null) {
    return { sortKey: at, dateOnly: false, key: 'saleLedger.audit.paymentReallocNoYen', vars: { no }, details: [], by };
  }
  const side = (which: 'Before' | 'After') => (s: ReallocShare): HistoryLine['details'][number] => {
    const fee = Number(s.fee ?? 0);
    const base = { no: s.slipNo ?? s.slipId ?? '—', yen: f.yen(Number(s.amount)) };
    return fee > 0 ? { key: `saleLedger.hist.realloc${which}Fee`, vars: { ...base, fee: f.yen(fee) } } : { key: `saleLedger.hist.realloc${which}`, vars: base };
  };
  const d = (r.paymentDate ?? '').split('-');
  const date = d.length === 3 ? `${Number(d[1])}/${Number(d[2])}` : '—';
  return {
    sortKey: at, dateOnly: false, key: 'saleLedger.audit.paymentRealloc',
    vars: { date, yen: f.yen(Number(r.amount)), method: r.method ?? 'OTHER' },
    details: [...r.before.map(side('Before')), ...r.after.map(side('After'))], by,
  };
}

export function historyLines(events: HistoryEvent[], extra: { payments: LedgerPayment[] },
                             f: HistoryFormat): HistoryLine[] {
  type Raw = Omit<HistoryLine, 'when'> & { dateOnly: boolean };
  const raw: Raw[] = [];
  for (const e of events) {
    if (!e.at) continue;
    if (e.kind === 'statement') {
      raw.push({ sortKey: e.at, dateOnly: false, key: 'saleLedger.hist.statement', vars: { yen: f.yen(Number(e.total)) }, details: [], by: e.by ?? null });
    } else if (e.kind === 'taxReport') {
      const [y, m] = e.yearMonth.split('-');
      raw.push({ sortKey: e.at, dateOnly: false, key: 'saleLedger.hist.taxReport', vars: { year: y, month: Number(m), version: e.version }, details: [], by: e.by ?? null });
    } else if (e.kind === 'original') {
      raw.push({ sortKey: e.at, dateOnly: false, key: 'saleLedger.hist.original', vars: { count: Number(e.count) }, details: [], by: e.by ?? null });
    } else if (e.kind === 'originalRetired') {
      // 理由は必ず入っている（後端と DB が空を断る）が、旧い形の応答でも文を壊さない
      raw.push({ sortKey: e.at, dateOnly: false, key: e.replaced ? 'saleLedger.hist.originalReplaced' : 'saleLedger.hist.originalRetired',
        vars: { reason: (e.reason ?? '').trim() || '—' }, details: [], by: e.by ?? null });
    } else if (e.kind === 'document') {
      raw.push({ sortKey: e.at, dateOnly: false, key: 'saleLedger.hist.document', vars: { version: Number(e.version) }, details: [], by: e.by ?? null });
    } else if (e.kind === 'correct') {
      const no = e.slipNo ?? e.slipId;
      const details = e.known ? e.changes.map(c => detailOf(c, f)) : [];
      const key = !e.known ? 'saleLedger.hist.correctUnknown' : details.length === 0 ? 'saleLedger.hist.correctReverted' : 'saleLedger.hist.correct';
      raw.push({ sortKey: e.at, dateOnly: false, key, vars: { no }, details, by: e.by ?? null });
    } else if (e.action === 'SALE_PAYMENT_FEE') {
      // 少なく入った差額を振込手数料として締めた（261③）: 誰・いつは監査、額は監査の new_data（入金を取り消した後も残る）。額が読めない行だけ額を言わない
      const no = e.slipNo ?? e.slipId;
      const fee = Number(e.fee ?? 0);
      raw.push({ sortKey: e.at, dateOnly: false, key: fee > 0 ? 'saleLedger.audit.paymentFee' : 'saleLedger.audit.paymentFeeNoYen',
        vars: fee > 0 ? { no, yen: f.yen(fee) } : { no }, details: [], by: e.by ?? null });
    } else if (e.action === 'SALE_PAYMENT_REALLOC') {
      // 配分を直した（線主 11-16）: どの入金を・前の充て先 → 後の充て先。後端が 1 回の直しを 1 件に畳んで、前と後を new_data で渡す
      raw.push(reallocLine(e.at, e.slipNo ?? e.slipId, e.realloc ?? null, e.by ?? null, f));
    } else {
      const key = auditSentenceKey(e.action);
      const no = e.slipNo ?? e.slipId;
      raw.push({ sortKey: e.at, dateOnly: false, key: key ?? 'saleLedger.hist.other', vars: { no, action: e.action }, details: [], by: e.by ?? null });
    }
  }
  for (const p of extra.payments) {
    const part = Number(p.allocated) !== Number(p.amount);
    raw.push({
      sortKey: dateOnlyKey(p.paymentDate), dateOnly: true,
      key: part ? 'saleLedger.hist.paymentPart' : 'saleLedger.hist.payment',
      vars: { yen: f.yen(Number(p.amount)), part: f.yen(Number(p.allocated)), method: p.method ?? 'OTHER' },
      // 振込手数料として締めた（261③）は監査の 1 行（誰・いつ・額）が言うので、ここには重ねない
      details: [],
      by: p.operatorName ?? null,
    });
  }
  raw.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
  const years = new Set(raw.map(r => r.sortKey.slice(0, 4)));
  return raw.map(({ dateOnly, ...r }) => ({ ...r, when: whenOf(r.sortKey, dateOnly, years.size > 1) }));
}
