/**
 * 取引履歴の検索ボックスの読み取り（純関数）。
 *
 * - NFKC で全角を揃えてから、半角・全角の空白で語に分ける。語どうしは AND、同じ種類が複数あれば後ろが勝つ。
 * - 数字と区切り（`-‐ー()`）だけの語は桁数で読む: 1〜4 桁 = 車号 / 5〜9 桁 = 伝票No / 10〜11 桁 = 電話 / 12 桁以上 = 名前。
 * - `¥`・`円`・3 桁区切りのコンマが付いた数字は金額（下限＝上限）。
 * - 「仮-」で始まる語は Excel の仮番（断網中に開いた伝票）。大文字へ揃えて完全一致で探す。
 * - それ以外は顧客名。数字の語が無い入力は原文のまま渡す（名前の揃え方は後端 NameSearchKey が決める）。
 *
 * 旧実装は半角数字しか読めず（`８５７０` が名前になり 0 件）、11 桁の携帯番号を伝票Noとして送っていた。
 */
export interface ParsedHistoryQuery {
  plateNo: string;
  customerName: string;
  slipNoFrom: number | null;
  slipNoTo: number | null;
  phone: string;
  amountMin: number | null;
  amountMax: number | null;
  /** Excel の仮番（大文字・NFKC 済み）。無ければ空 */
  provisionalNo: string;
}

/** 「全期間」の始まり */
export const ALL_PERIOD_FROM = '2020-01-01';

const NUMBER_TOKEN = /^[0-9\-‐ー()]*[0-9][0-9\-‐ー()]*$/;
const AMOUNT_TOKEN = /^(?:¥[0-9][0-9,]*円?|[0-9][0-9,]*円|[0-9]{1,3}(?:,[0-9]{3})+)$/;

export type QueryTokenKind = 'name' | 'plate' | 'slip' | 'phone' | 'amount' | 'provisional';

/** 仮番の語（NFKC・大文字の後）: 「仮-」の後ろに何か在る */
const PROVISIONAL_TOKEN = /^仮-\S+$/;

/** 検索ボックスの語をひとつずつ種類に分ける（札の表示と × で外すのもこの読み） */
export function queryTokens(raw: string): { raw: string; folded: string; kind: QueryTokenKind }[] {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/).map((token) => {
    const folded = token.normalize('NFKC');
    let kind: QueryTokenKind = 'name';
    if (PROVISIONAL_TOKEN.test(folded.toUpperCase())) {
      kind = 'provisional';
    } else if (AMOUNT_TOKEN.test(folded)) {
      kind = 'amount';
    } else if (NUMBER_TOKEN.test(folded)) {
      const digits = folded.replace(/[^0-9]/g, '').length;
      if (digits <= 4) kind = 'plate';
      else if (digits <= 9) kind = 'slip';
      else if (digits <= 11) kind = 'phone';
    }
    return { raw: token, folded, kind };
  });
}

/** その種類の語だけ外す。残りは打った綴りのまま */
export function removeQueryKind(raw: string, kind: QueryTokenKind): string {
  return queryTokens(raw).filter((t) => t.kind !== kind).map((t) => t.raw).join(' ');
}

/** 伝票番号の語を金額の語へ置き換えた箱の語。ほかの語（名前・車号・電話）は残す */
export function amountSearchQuery(raw: string, value: number): string {
  return `${removeQueryKind(removeQueryKind(raw, 'slip'), 'amount')} ¥${value}`.trim();
}

export function parseHistoryQuery(raw: string): ParsedHistoryQuery {
  const out: ParsedHistoryQuery = {
    plateNo: '', customerName: '', slipNoFrom: null, slipNoTo: null, phone: '', amountMin: null, amountMax: null,
    provisionalNo: '',
  };
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return out;

  const tokens = queryTokens(trimmed);
  if (tokens.every((t) => t.kind === 'name' && !NUMBER_TOKEN.test(t.folded))) {
    return { ...out, customerName: trimmed };
  }

  const nameParts: string[] = [];
  for (const { raw: token, folded, kind } of tokens) {
    const digits = folded.replace(/[^0-9]/g, '');
    if (kind === 'amount') {
      out.amountMin = Number(digits);
      out.amountMax = Number(digits);
    } else if (kind === 'plate') {
      out.plateNo = digits;
    } else if (kind === 'slip') {
      out.slipNoFrom = parseInt(digits, 10);
      out.slipNoTo = out.slipNoFrom;
    } else if (kind === 'phone') {
      out.phone = digits;
    } else if (kind === 'provisional') {
      out.provisionalNo = folded.toUpperCase();
    } else {
      nameParts.push(token);
    }
  }
  out.customerName = nameParts.join(' ');
  return out;
}

/**
 * 問い合わせに使う 2 つの日付。開始日なし＝全部の始まり、終了日なし＝今日、逆順なら入れ替える。
 * 画面の日付欄は打っている途中の値を持つので書き換えない（年を打つ途中で入れ替わると打てなくなる）。
 */
export function effectiveDateRange(dateFrom: string, dateTo: string, today: string) {
  const from = dateFrom || ALL_PERIOD_FROM;
  const to = dateTo || today;
  return from > to ? { from: to, to: from, swapped: true } : { from, to, swapped: false };
}

export type HistoryPeriod = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'lastMonth' | 'custom';

function ymd(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 期間の種類 → 2 つの日付（「指定」は呼び出し側が持つ）。今週は日曜始まり（従来どおり） */
export function rangeForPeriod(period: Exclude<HistoryPeriod, 'custom'>, now: Date): { dateFrom: string; dateTo: string } {
  const today = ymd(now);
  const y = now.getFullYear();
  const m = now.getMonth();
  switch (period) {
    case 'today': return { dateFrom: today, dateTo: today };
    case 'yesterday': {
      const d = ymd(new Date(y, m, now.getDate() - 1));
      return { dateFrom: d, dateTo: d };
    }
    case 'week': return { dateFrom: ymd(new Date(y, m, now.getDate() - now.getDay())), dateTo: today };
    case 'month': return { dateFrom: ymd(new Date(y, m, 1)), dateTo: today };
    case 'lastMonth': return { dateFrom: ymd(new Date(y, m - 1, 1)), dateTo: ymd(new Date(y, m, 0)) };
    case 'all': return { dateFrom: ALL_PERIOD_FROM, dateTo: today };
  }
}

function validYmd(y: number, m: number, d: number): string | null {
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? ymd(dt) : null;
}

/**
 * 「指定」の日付欄で打てる形: 2026-11-04・2026/1/5・20261104・1104・11/4（全角も可）。
 * 年を省いて今日より後になるなら去年のこと。読めなければ null。
 */
export function parseLooseDate(input: string, today: string): string | null {
  const s = (input ?? '').normalize('NFKC').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/) ?? s.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})$/) ?? s.match(/^(\d{2})(\d{2})$/);
  if (!m) return null;
  const year = Number(today.slice(0, 4));
  const thisYear = validYmd(year, Number(m[1]), Number(m[2]));
  if (!thisYear) return null;
  return thisYear > today ? validYmd(year - 1, Number(m[1]), Number(m[2])) : thisYear;
}
