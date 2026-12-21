/**
 * 「売鉄を送る」（裁定 307・大王 12-08 手動ボタン・草稿 v1 AeQhgQzs）の判断だけ。Excel には触らない（saleLedgerBook.ts が読む・書く）。
 *
 * 契約は後端 PR #47 本文「接口契約（v1 定稿）」: POST /api/excel/sale-ledger/sync。
 *   - 列は表頭の名前で探す（表オブジェクトの範囲に頼らない）。公式の列は計算済みの値を送る
 *   - 数は JSON の数値・丸めない。読めないセルは null と、元の表示文字を rawText に字段名で
 *   - 送るのは起点 2026-11-01 以後の全行。scope.to は読めた最大の日付。読み切れないときは送らない
 *   - 面板は補わない・計算しない
 */

export const SALE_SHEET = '売鉄記録';
/** 売鉄記録の起点（後端 ledgerStart と同じ日・裁定 263） */
export const LEDGER_START = '2026-11-01';
/** 表の外の隠し列（行の ID）の見出し。この字が O 列の表頭にあれば「準備済み」 */
export const ID_HEADER = '_行ID（消さない）';

export type Field =
  | 'date' | 'productName' | 'emptyWeight' | 'grossWeight' | 'weight' | 'dustDeduction' | 'netWeight'
  | 'unitPriceExTax' | 'unitPriceInTax' | 'amount' | 'companyName' | 'plateNo';

/** Excel の表頭 → 送る字段（契約 §6。「列1」は送らない） */
export const HEADERS: ReadonlyArray<readonly [string, Field]> = [
  ['日付', 'date'], ['品名', 'productName'], ['空車重量', 'emptyWeight'], ['総重量', 'grossWeight'], ['重量', 'weight'],
  ['ダスト引き', 'dustDeduction'], ['正味重量', 'netWeight'], ['単価(税抜き)', 'unitPriceExTax'], ['単価(税込み)', 'unitPriceInTax'],
  ['金額計', 'amount'], ['会社名', 'companyName'], ['車両番号', 'plateNo'],
];
/** これが無い表は送らない（伝票へ当てる 2 つと、組を決める 3 つ） */
const REQUIRED: Field[] = ['date', 'productName', 'netWeight', 'unitPriceExTax', 'companyName'];
const TEXT_FIELDS = new Set<Field>(['productName', 'companyName', 'plateNo']);
const NUM_FIELDS: Field[] = ['emptyWeight', 'grossWeight', 'weight', 'dustDeduction', 'netWeight', 'unitPriceExTax', 'unitPriceInTax', 'amount'];

export interface Header { row: number; cols: Partial<Record<Field, number>> }

export interface RowIn {
  clientId: string; excelRow: number; date: string | null;
  productName: string | null; companyName: string | null; plateNo: string | null;
  emptyWeight: number | null; grossWeight: number | null; weight: number | null; dustDeduction: number | null;
  netWeight: number | null; unitPriceExTax: number | null; unitPriceInTax: number | null; amount: number | null;
  rawText?: Partial<Record<Field, string>>;
}

export interface SyncRequest {
  snapshotId: string; deviceId?: string; workbookId: string; workbookName?: string; workbookPath?: string;
  workbookIdWrittenAt?: string; sheetName?: string; scope?: { from: string; to: string }; rows: RowIn[];
}

export type Counts = Record<'accepted' | 'unchanged' | 'changed' | 'added' | 'suspectDeleted' | 'ignoredBlank', number>;
export interface SyncResult {
  snapshotId: string; counts: Counts;
  rejected: Array<{ clientId: string | null; reason: string }>;
  groups: Array<{ date: string; companyName: string; buyerId: number | null; status: string }>;
  review: Array<{ clientId: string | null; reason: string }>;
}

/** 表頭の揺れ（全角の括弧・空白）を 1 つに */
export function normHeader(s: unknown): string {
  return String(s ?? '').replace(/（/g, '(').replace(/）/g, ')').replace(/[\s　]/g, '');
}

const BY_NAME = new Map(HEADERS.map(([h, f]) => [normHeader(h), f]));
const NAME_OF = new Map(HEADERS.map(([h, f]) => [f, h]));

/** 上の 20 行から表頭の行を探す。要る列が足りなければ名前を挙げて返す */
export function findHeader(values: unknown[][], maxScan = 20): Header | { missing: string[] } {
  let best: Header | undefined;
  for (let r = 0; r < Math.min(values.length, maxScan); r++) {
    const cols: Partial<Record<Field, number>> = {};
    (values[r] ?? []).forEach((c, j) => {
      const f = BY_NAME.get(normHeader(c));
      if (f && cols[f] === undefined) cols[f] = j;
    });
    if (Object.keys(cols).length >= 3 && (!best || Object.keys(cols).length > Object.keys(best.cols).length)) best = { row: r, cols };
  }
  const missing = REQUIRED.filter((f) => best?.cols[f] === undefined).map((f) => NAME_OF.get(f)!);
  return missing.length || !best ? { missing } : best;
}

const pad = (n: number) => String(n).padStart(2, '0');
function ymd(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Excel の日付（1900 年方式の通し番号）か、年まである文字の日付 → YYYY-MM-DD。読めなければ null（補わない） */
export function excelDate(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    const t = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86_400_000);
    return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
  }
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?(?:[ T].*)?$/);
  return m ? ymd(Number(m[1]), Number(m[2]), Number(m[3])) : null;
}

/** セル → 数。数はそのまま（丸めない）・空は null・文字の数（15,230）は数に・読めなければ null と元の文字 */
export function readNumber(v: unknown, text: string): { n: number | null; raw?: string } {
  if (typeof v === 'number') return Number.isFinite(v) ? { n: v } : { n: null, raw: text };
  const s = String(v ?? '').trim();
  if (!s) return { n: null };
  const c = s.replace(/[,，\s]/g, '');
  if (/^-?\d+(\.\d+)?$/.test(c)) return { n: Number(c) };
  return { n: null, raw: text || s };
}

export interface Area { row: number; col: number; rowCount: number; colCount: number }

/**
 * Excel が返した結合の範囲 → Area。大きさの合計が cellCount と合わない・1 セルだけの結合が混じるときは null（読み切れていない＝送らない）。
 * address は使わない: Mac Excel（16.118 実測）は結合の address に左上の 1 セルしか返さない（L902:M903 でも「L902」）。
 */
export function mergedAreas(cellCount: number, items: Array<{ rowIndex: number; columnIndex: number; rowCount: number; columnCount: number }>): Area[] | null {
  const areas = items.map((r) => ({ row: r.rowIndex, col: r.columnIndex, rowCount: r.rowCount, colCount: r.columnCount }));
  if (!areas.length || !areas.every((a) => a.rowCount * a.colCount > 1)) return null;
  return areas.reduce((n, a) => n + a.rowCount * a.colCount, 0) === cellCount ? areas : null;
}

/** 合併の範囲を左上の値で埋める（会社名を何行かで 1 つ書いた形・契約 §6）。元の配列は変えない */
export function fillMerged<T>(values: T[][], areas: Area[]): T[][] {
  const out = values.map((l) => l.slice());
  for (const a of areas) {
    const top = out[a.row]?.[a.col];
    if (top === undefined) continue;
    for (let r = a.row; r < Math.min(out.length, a.row + a.rowCount); r++) {
      for (let c = a.col; c < Math.min(out[r].length, a.col + a.colCount); c++) out[r][c] = top;
    }
  }
  return out;
}

const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

export interface Built {
  rows: RowIn[];
  /** 隠し列へ書き戻す番号（index＝values の行の位置） */
  idWrites: Array<{ index: number; id: string }>;
  scope: { from: string; to: string };
  /** 起点より前で送らなかった行の数 */
  old: number;
}

/**
 * 表の値 → 送る行。values/texts は表頭を含む同じ範囲（A:N）、ids は同じ行の隠し列、firstRow は values[0] のシートの行番号。
 * 空の行（文字も数も無い・式の 0 だけ）は送らず番号も振らない。番号の無い行と、重なった番号（行のコピー）の 2 つ目以降は新しい番号。
 */
export function buildRows(input: { values: unknown[][]; texts: string[][]; header: Header; ids: string[]; firstRow: number; newId: () => string }): Built {
  const { values, texts, header, ids, firstRow, newId } = input;
  const rows: RowIn[] = [];
  const idWrites: Built['idWrites'] = [];
  const seen = new Set<string>();
  let old = 0;
  let maxDate = '';
  const cell = (i: number, f: Field) => {
    const j = header.cols[f];
    return j === undefined ? { v: undefined as unknown, t: '' } : { v: values[i]?.[j], t: String(texts[i]?.[j] ?? '') };
  };
  for (let i = header.row + 1; i < values.length; i++) {
    const blank = HEADERS.every(([, f]) => {
      const { v } = cell(i, f);
      return empty(v) || (!TEXT_FIELDS.has(f) && f !== 'date' && v === 0);
    });
    if (blank) continue;
    const d = cell(i, 'date');
    const date = excelDate(d.v);
    if (date && date < LEDGER_START) { old++; continue; }
    const raw: Partial<Record<Field, string>> = {};
    const row = { excelRow: firstRow + i } as RowIn;
    row.date = date ?? (empty(d.v) ? null : (raw.date = d.t || String(d.v)));
    for (const f of TEXT_FIELDS) {
      const { v, t } = cell(i, f);
      (row as any)[f] = empty(v) ? null : (t || String(v)).trim();
    }
    for (const f of NUM_FIELDS) {
      const { v, t } = cell(i, f);
      const r = readNumber(v, t);
      (row as any)[f] = r.n;
      if (r.raw !== undefined) raw[f] = r.raw;
    }
    if (Object.keys(raw).length) row.rawText = raw;
    let id = String(ids[i] ?? '').trim();
    if (!id || seen.has(id)) { id = newId(); idWrites.push({ index: i, id }); }
    seen.add(id);
    if (date && date > maxDate) maxDate = date;
    rows.push({ ...row, clientId: id });
  }
  return { rows, idWrites, scope: { from: LEDGER_START, to: maxDate || LEDGER_START }, old };
}

const REVIEW_TEXT: Record<string, string> = {
  IDENTITY_CHANGED: '日付・会社・品名が変わった',
  CONTENT_MISMATCH: '並びがずれたかも',
};
const REJECT_TEXT: Record<string, string> = {
  NO_CLIENT_ID: '行の番号がありません',
  DUPLICATE_CLIENT_ID: '行の番号が重なっています',
  DATE_UNREADABLE: '日付が読めません',
  OUT_OF_RANGE: '11/01 より前の日付です',
};

export interface Line { excelRow: number | undefined; text: string }
export interface Summary {
  kind: 'ok' | 'review' | 'copy';
  counts: Counts;
  review: Line[];
  /** Excel から消えた疑いの行の数（行番号は無い） */
  deleted: number;
  /** 要確認の件数（行＋消えた行） */
  reviewCount: number;
  rejected: Line[];
}

function line(row: number | undefined, text: string): Line {
  return { excelRow: row, text: row === undefined ? text : `${row} 行 ${text}` };
}

/** 後端の回執 → 面板の言い方。数は回執のまま（面板で数え直さない）。CHANGED は受け入れ済み＝要確認に数えない */
export function summarize(res: SyncResult, rowOf: Map<string, number>): Summary {
  const at = (id: string | null) => (id == null ? undefined : rowOf.get(id));
  const copy = res.review.some((r) => r.reason === 'WORKBOOK_COPY');
  const review = res.review
    .filter((r) => r.reason !== 'CHANGED' && r.reason !== 'WORKBOOK_COPY')
    .map((r) => line(at(r.clientId), REVIEW_TEXT[r.reason] ?? `確認が要ります（${r.reason}）`));
  const rejected = res.rejected.map((r) => line(at(r.clientId), REJECT_TEXT[r.reason] ?? `受け取られませんでした（${r.reason}）`));
  const deleted = res.counts.suspectDeleted ?? 0;
  const reviewCount = review.length + deleted;
  const kind = copy ? 'copy' : reviewCount || rejected.length ? 'review' : 'ok';
  return { kind, counts: res.counts, review, deleted, reviewCount, rejected };
}

/** 送れなかった理由 → すること（契約 §4）。login＝ログインし直して同じ番号で / busy＝待って同じ番号で / net＝押し直しで同じ番号で / bad＝送らない */
export function failureOf(e: unknown): 'login' | 'busy' | 'net' | 'bad' {
  const s = Number((e as { status?: unknown } | null)?.status);
  if (!Number.isFinite(s) || s === 0) return 'net';
  if (s === 401 || s === 403) return 'login';
  if (s === 409) return 'busy';
  if (s >= 500) return 'net';
  return 'bad';
}
