/**
 * 本人確認書「探して選ぶ」（大王 2026-11-21 問答卡・D 稿 MgrHVjdQsfAcT9xKsnFztZ）の<b>判断</b>。
 *
 * <p>画面（`components/legalLedger/HonninSearchSection.tsx`）は並べるだけ。
 * 「検索箱に打った字は何か」「後端へ何を送るか」「どれを選べるか」「何本のファイルに分けるか」はここで決める
 * （判断を JSX に埋めると誰も守れない —— `.claude/rules/frontend.md`）。</p>
 *
 * <p>契約の正本は後端 `HonninKakuninSearchService`／`HonninKakuninSearchController`。
 * 探すのは<b>台帳に記録した当時の内容</b>（`slip_legal_ledger`）で、顧客マスタの今の値ではない。
 * 証明書の番号は応答に含まれない（探す条件にだけ使う）。</p>
 */
import { toHalfWidthNum } from './toHalfWidth';
import { PLATE_REGIONS } from './plateValidation';

// ───────── 契約 ─────────

export type SearchReason = 'TEST' | 'DELETED' | 'VOID' | 'SALE' | 'UNPRINTED';
export type SearchParty = 'INDIVIDUAL' | 'CORPORATE';
export type SearchPrinted = 'NEVER' | 'DONE';

/** 後端 `Criteria`。空の欄は送らない */
export interface SearchCriteria {
  from?: string;
  to?: string;
  noFrom?: number;
  noTo?: number;
  name?: string;
  phone?: string;
  birth?: string;
  docNo?: string;
  docKind?: string;
  party?: SearchParty;
  printed?: SearchPrinted;
  noImage?: boolean;
  customerId?: number;
  slipIds?: number[];
  /** 車番（1〜4 桁の数字） */
  plateNo?: string;
  /** 車牌詳情（地名・分類番号・かな）。台帳に記録した当時の車牌と比べる */
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
}

export interface SearchRow {
  /** 台帳の行の id（常に在る・表の key） */
  rowId: number;
  /** 伝票を完全に消した行では null（台帳は残る・理由は DELETED） */
  slipId: number | null;
  slipNo: number;
  transactedOn?: string;
  transactedAt?: string;
  name?: string;
  kind?: string;
  /** 実際に来た人の名前（証明書・受付での申告）。名義と同じなら無い */
  visitor?: string;
  phone?: string;
  birth?: string;
  docType?: string;
  hasImage: boolean;
  amount: number;
  items?: string;
  /** 無い = 出せる */
  reason?: SearchReason;
  lastPrintedAt?: string;
  lastPrintedBy?: string;
  personKey?: string;
  /** 台帳に記録した車牌「相模 502 さ 4753」（無ければ無い） */
  plate?: string;
}

export interface SearchPerson {
  key: string;
  name?: string;
  birth?: string;
  phone?: string;
  /** この人の出せる本人確認書ぜんぶ（今回の条件に当たらなかった分も含む） */
  count: number;
  /** 今回の条件に当たった分 */
  matched: number;
  slipIds: number[];
  /** いちばん新しい車牌と、それ以外に使った車牌の数 */
  plate?: string;
  otherPlates: number;
  /** 最後の取引日（YYYY-MM-DD） */
  lastOn?: string;
  corporate: boolean;
}

export interface SearchExcluded {
  test: number;
  deleted: number;
  voided: number;
  sale: number;
  unprinted: number;
}

export interface SearchResult {
  rows: SearchRow[];
  total: number;
  eligible: number;
  excluded: SearchExcluded;
  truncated: boolean;
  people: SearchPerson[];
  peopleOmitted: boolean;
  fields: string[];
}

/** 後端 `HonninKakuninBulkService.MAX_SELECTED` と同じ（1 ファイルに入れる上限） */
export const SEARCH_FILE_MAX = 60;
/** 後端 `HonninKakuninBulkService.MAX_PARTS` と同じ */
export const SEARCH_MAX_PARTS = 200;

/** 後端 `JapaneseIdTextParser.docTypeOf` が書く名前（台帳の `id_doc_type` と完全一致で絞る） */
export const DOC_KINDS = [
  { value: '運転免許証', key: 'license' },
  { value: 'マイナンバーカード', key: 'myNumber' },
  { value: '在留カード', key: 'residence' },
  { value: 'パスポート', key: 'passport' },
  { value: 'その他', key: 'other' },
] as const;

// ───────── 検索箱：打った字は何か ─────────

export type QueryKind = 'plate' | 'slipNo' | 'range' | 'phone' | 'birth' | 'docNo' | 'name';

/** 全角の数字・英字・記号を半角へ寄せ、前後の空白を落とす */
function half(s: string): string {
  return toHalfWidthNum(s)
    .replace(/[Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[／]/g, '/')
    .replace(/[（]/g, '(').replace(/[）]/g, ')')
    .replace(/[ー−‐―]/g, '-')
    .trim();
}

const RANGE = /^(\d{1,9})\s*[-~〜～]\s*(\d{1,9})$/;

/** 「10000-15000」→ [10000, 15000]。読めなければ null */
export function parseSlipRange(text: string): [number, number] | null {
  const m = RANGE.exec(half(text));
  if (!m) return null;
  return [Number(m[1]), Number(m[2])];
}

/** 電話: ハイフン・括弧・空白を落として 0 で始まる 10〜11 桁（後端 `SlipSearchConditions.normalizePhone` と同じ桁数） */
export function parsePhone(text: string): string | null {
  const t = half(text);
  if (!/^[\d\-()\s+]+$/.test(t)) return null;
  const digits = t.replace(/\D/g, '');
  return /^0\d{9,10}$/.test(digits) ? digits : null;
}

const ERAS: Record<string, { start: number; max: number }> = {
  M: { start: 1867, max: 45 },
  T: { start: 1911, max: 15 },
  S: { start: 1925, max: 64 },
  H: { start: 1988, max: 31 },
  R: { start: 2018, max: 99 },
};
/** 元号の漢字 → 頭文字（組の配列にしてある: 鍵に漢字を書くと表記規約の守衛が「画面の日本語の半角コロン」と読む） */
const ERA_KANJI: [string, string][] = [['明治', 'M'], ['大正', 'T'], ['昭和', 'S'], ['平成', 'H'], ['令和', 'R']];

/** 「元年」の元・年月の区切り・末尾の日（正規表現は字の並びなので 1 行に日本語と括弧が並ばないよう外へ出す） */
const YEAR_ONE = new RegExp('元年');
const YMD_SEP = new RegExp('[年月]', 'g');
const DAY_END = new RegExp('日$');

function ymd(y: number, m: number, d: number, today: Date): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  if (y < 1868 || date.getTime() > today.getTime()) return null;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${y}-${p(m)}-${p(d)}`;
}

/**
 * 生年月日。和暦（`S45.3.2`・`昭和45年3月2日`・`s45/3/2`）と西暦（`1970/3/2`・`1970-03-02`・`19700302`）。
 * 返すのは `YYYY-MM-DD`。日付として在り得ない・未来は null。
 */
export function parseBirth(text: string, today: Date = new Date()): string | null {
  let t = half(text).replace(/\s+/g, '');
  if (t === '') return null;
  for (const [k, v] of ERA_KANJI) t = t.replace(k, v);
  t = t.replace(YEAR_ONE, '1年').replace(YMD_SEP, '.').replace(DAY_END, '');
  const era = /^([MTSHRmtshr])(\d{1,2})[./-](\d{1,2})[./-](\d{1,2})$/.exec(t);
  if (era) {
    const e = ERAS[era[1].toUpperCase()];
    const n = Number(era[2]);
    if (n < 1 || n > e.max) return null;
    return ymd(e.start + n, Number(era[3]), Number(era[4]), today);
  }
  const west = /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(t);
  if (west) return ymd(Number(west[1]), Number(west[2]), Number(west[3]), today);
  const packed = /^(19|20)(\d{2})(\d{2})(\d{2})$/.exec(t);
  if (packed) return ymd(Number(packed[1] + packed[2]), Number(packed[3]), Number(packed[4]), today);
  return null;
}

/** 証明書の番号: 英数字だけにして 4〜20 字（後端は NFKC・大文字・英数字以外を落として比べる） */
export function parseDocNo(text: string): string | null {
  const n = half(text).toUpperCase().replace(/[^0-9A-Z]/g, '');
  return n.length >= 4 && n.length <= 20 && /\d/.test(n) ? n : null;
}

export interface PlateParts {
  region?: string;
  cls?: string;
  kana?: string;
  no?: string;
}

/** カタカナ → ひらがな（車牌のかなはひらがなで記録している） */
function toHiragana(s: string): string {
  return s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

/** 車番の表記「47-53」「・・47」「0047」も数字だけにする。1〜4 桁でなければ null */
export function parsePlateNo(text: string): string | null {
  const t = half(text).replace(/[\s・.]/g, '');
  if (!/^\d{1,2}-?\d{1,2}$|^\d{1,4}$/.test(t)) return null;
  return t.replace(/-/g, '');
}

const PLATE_FULL = /^([^\d\sぁ-んァ-ヶ-]+)?([0-9A-Z]{1,3})?([ぁ-んァ-ヶ])?(\d{1,2}-?\d{1,2}|\d{1,4})?$/;
const PLATE_REST = /^([0-9A-Z]{1,3})?([ぁ-んァ-ヶ])?(\d{1,2}-?\d{1,2}|\d{1,4})?$/;

/** 仮名を含む地名（なにわ・つくば・袖ヶ浦 等）。上の字の組では地名とかなの境目が分からないので名簿で先に切る（長い順） */
const KANA_REGIONS = PLATE_REGIONS.flatMap(a => a.regions)
  .filter(r => /[ぁ-んァ-ヶ]/.test(r))
  .sort((a, b) => b.length - a.length);

function splitPlate(t: string): [string | undefined, string | undefined, string | undefined, string | undefined] | null {
  // 袖ヶ浦は大きい「ケ」で打たれることもある（plateValidation の注記）
  const kanaRegion = KANA_REGIONS.find(r => t.startsWith(r) || t.startsWith(r.replace('ヶ', 'ケ')));
  if (kanaRegion) {
    const m = PLATE_REST.exec(t.slice(kanaRegion.length));
    return m ? [kanaRegion, m[1], m[2], m[3]] : null;
  }
  const m = PLATE_FULL.exec(t);
  return m ? [m[1], m[2], m[3], m[4]] : null;
}

/**
 * 車牌。`4753`（車番だけ）・`相模 502 さ 4753`・`相模502サ47-53`（区切りは空白でも無くても）。
 * `withNo` が false なら車番の無い「地名・分類番号・かな」だけでもよい（詳しい条件の「車牌詳情」欄）。
 * 地名だけ・かなの無い車番付き（`杉山4753` は名前かもしれない）は車牌と読まない。
 */
export function parsePlate(text: string, withNo = true): PlateParts | null {
  const t = half(text).toUpperCase().replace(/[\s・]/g, '');
  if (t === '') return null;
  if (withNo) {
    const no = parsePlateNo(t);
    if (no !== null) return { no };
  }
  const m = splitPlate(t);
  if (!m) return null;
  const [region, cls, kana, no] = m;
  if (withNo && !no) return null;
  // 車番が在ればかなが要る（詳しい条件の欄でも。「4753」を分類番号 475・車番 3 と読まない）
  if (no && !kana) return null;
  if (!cls && !kana) return null;
  const out: PlateParts = {};
  if (region) out.region = region;
  if (cls) out.cls = cls;
  if (kana) out.kana = toHiragana(kana);
  if (no) out.no = no.replace(/-/g, '');
  return out;
}

function parseSlipNo(text: string): number | null {
  const t = half(text);
  return /^\d{1,9}$/.test(t) && !/^0/.test(t) ? Number(t) : null;
}

function isNameLike(text: string): boolean {
  const t = half(text);
  return t !== '' && /[^\d\s\-./()~〜～]/.test(t);
}

/**
 * 打った字として読める種類を、<b>既定に採る順</b>に並べて返す（先頭が既定・残りは小札で選び直せる）。
 * 順: 範囲 → 電話 → 生年月日 → 12 桁（免許証）→ 車牌 → 伝票番号 → 証明書の番号 → 氏名。
 * 1〜4 桁の数字は車番を先に（車番は 0〜9999・伝票番号は 5 桁以上。大王 2026-12-03 問答卡 A）。
 */
export function queryKinds(text: string, today: Date = new Date()): QueryKind[] {
  const t = half(text);
  if (t === '') return [];
  const out: QueryKind[] = [];
  if (parseSlipRange(t)) out.push('range');
  if (parsePhone(t)) out.push('phone');
  if (parseBirth(t, today)) out.push('birth');
  const doc = parseDocNo(t);
  const twelve = /^\d{12}$/.test(t);
  if (twelve) out.push('docNo');
  if (parsePlate(t)) out.push('plate');
  if (parseSlipNo(t) !== null) out.push('slipNo');
  if (doc && !twelve) out.push('docNo');
  if (isNameLike(t)) out.push('name');
  return out;
}

// ───────── 詳しい条件 ─────────

export interface DetailFilters {
  from: string;
  to: string;
  noFrom: string;
  noTo: string;
  name: string;
  phone: string;
  birth: string;
  docNo: string;
  /** 車番 */
  plateNo: string;
  /** 車牌詳情（地名・分類番号・かな） */
  plate: string;
  docKind: string;
  party: '' | SearchParty;
  printed: '' | SearchPrinted;
  noImage: boolean;
}

export const EMPTY_DETAIL: DetailFilters = {
  from: '', to: '', noFrom: '', noTo: '', name: '', phone: '', birth: '', docNo: '',
  plateNo: '', plate: '', docKind: '', party: '', printed: '', noImage: false,
};

/** 詳しい条件で何か入っているか（「＋ 詳しい条件（N）」の N） */
export function detailCount(d: DetailFilters): number {
  return [d.from || d.to, d.noFrom || d.noTo, d.name, d.phone, d.birth, d.docNo, d.plateNo, d.plate, d.docKind, d.party, d.printed, d.noImage]
    .filter(Boolean).length;
}

/**
 * 名前として探せる語が 1 つでも在るか。「株式会社」「(株)」だけは後端の比較用の鍵が空になり探せない
 * （`NameSearchKey.tokens` と同じ規則: NFKC → 空白で分ける → 「・」と法人の語を落とす）。
 */
function hasNameToken(name: string): boolean {
  return name.normalize('NFKC').split(/\s+/).some(w =>
    ['・', '株式会社', '有限会社', '(株)', '(有)'].reduce((s, x) => s.split(x).join(''), w) !== '');
}

export type CriteriaProblem =
  | 'empty' | 'filterOnly' | 'badRange' | 'badPhone' | 'badBirth' | 'badDocNo' | 'badSlipNo' | 'badPlate' | 'badName' | 'dateOrder';

/**
 * 検索箱（とその読み方）と詳しい条件から、後端へ送る条件を組む。
 * 検索箱の値は、詳しい条件の同じ欄が空のときだけ入れる（両方あれば詳しい条件が勝つ）。
 */
export function buildCriteria(
  query: string, kind: QueryKind | null, d: DetailFilters, today: Date = new Date(),
): { criteria: SearchCriteria } | { problem: CriteriaProblem } {
  const c: SearchCriteria = {};
  const q = half(query);

  if (d.from) c.from = d.from;
  if (d.to) c.to = d.to;
  if (c.from && c.to && c.to < c.from) return { problem: 'dateOrder' };
  if (d.noFrom.trim() || d.noTo.trim()) {
    const a = d.noFrom.trim() ? parseSlipNo(d.noFrom) : null;
    const b = d.noTo.trim() ? parseSlipNo(d.noTo) : null;
    if ((d.noFrom.trim() && a === null) || (d.noTo.trim() && b === null)) return { problem: 'badSlipNo' };
    if (a !== null && b !== null && b < a) return { problem: 'badRange' };
    if (a !== null) c.noFrom = a;
    if (b !== null) c.noTo = b;
  }
  if (d.name.trim()) {
    if (!hasNameToken(d.name)) return { problem: 'badName' };
    c.name = d.name.trim();
  }
  if (d.phone.trim()) {
    const p = parsePhone(d.phone);
    if (!p) return { problem: 'badPhone' };
    c.phone = p;
  }
  if (d.birth.trim()) {
    const b = parseBirth(d.birth, today);
    if (!b) return { problem: 'badBirth' };
    c.birth = b;
  }
  if (d.docNo.trim()) {
    const n = parseDocNo(d.docNo);
    if (!n) return { problem: 'badDocNo' };
    c.docNo = n;
  }
  if (d.plateNo.trim()) {
    const n = parsePlateNo(d.plateNo);
    if (n === null) return { problem: 'badPlate' };
    c.plateNo = n;
  }
  if (d.plate.trim()) {
    const p = parsePlate(d.plate, false);
    if (!p) return { problem: 'badPlate' };
    applyPlate(c, p);
  }
  if (d.docKind) c.docKind = d.docKind;
  if (d.party) c.party = d.party;
  if (d.printed) c.printed = d.printed;
  if (d.noImage) c.noImage = true;

  if (q !== '' && kind) {
    switch (kind) {
      case 'range': {
        const r = parseSlipRange(q);
        if (!r) return { problem: 'badRange' };
        if (r[1] < r[0]) return { problem: 'badRange' };
        if (c.noFrom === undefined && c.noTo === undefined) { c.noFrom = r[0]; c.noTo = r[1]; }
        break;
      }
      case 'slipNo': {
        const n = parseSlipNo(q);
        if (n === null) return { problem: 'badSlipNo' };
        if (c.noFrom === undefined && c.noTo === undefined) { c.noFrom = n; c.noTo = n; }
        break;
      }
      case 'phone': {
        const p = parsePhone(q);
        if (!p) return { problem: 'badPhone' };
        c.phone ??= p;
        break;
      }
      case 'birth': {
        const b = parseBirth(q, today);
        if (!b) return { problem: 'badBirth' };
        c.birth ??= b;
        break;
      }
      case 'docNo': {
        const n = parseDocNo(q);
        if (!n) return { problem: 'badDocNo' };
        c.docNo ??= n;
        break;
      }
      case 'name':
        if (c.name) break;
        if (!hasNameToken(query)) return { problem: 'badName' };
        c.name = query.trim();
        break;
      case 'plate': {
        const p = parsePlate(q);
        if (!p) return { problem: 'badPlate' };
        applyPlate(c, p);
        break;
      }
    }
  }

  const keys = Object.keys(c) as (keyof SearchCriteria)[];
  if (keys.length === 0) return { problem: 'empty' };
  // 絞るだけの条件（後端 HonninKakuninSearchService.search と同じ）では探さない —— 全件を舐めない
  const filterOnly: (keyof SearchCriteria)[] = ['docKind', 'party', 'printed', 'noImage'];
  if (keys.every(k => filterOnly.includes(k))) return { problem: 'filterOnly' };
  return { criteria: c };
}

/** 車牌の部分を条件へ。詳しい条件で入れた部分は上書きしない */
function applyPlate(c: SearchCriteria, p: PlateParts): void {
  if (p.no) c.plateNo ??= p.no;
  if (p.region) c.plateRegion ??= p.region;
  if (p.cls) c.plateClass ??= p.cls;
  if (p.kana) c.plateKana ??= p.kana;
}

// ───────── 結果：選ぶ ─────────

export function isSelectable(row: Pick<SearchRow, 'reason' | 'slipId'>): row is SearchRow & { slipId: number } {
  return !row.reason && row.slipId != null;
}

/** 出せる行の id（表の並びのまま） */
export function selectableIds(rows: readonly SearchRow[]): number[] {
  return rows.filter(isSelectable).map(r => r.slipId as number);
}

/** 1 行の勾を入れ替える。出せない行は入らない */
export function toggleOne(selected: ReadonlySet<number>, row: SearchRow): Set<number> {
  const next = new Set(selected);
  if (row.slipId == null) return next;
  if (next.has(row.slipId)) next.delete(row.slipId);
  else if (isSelectable(row)) next.add(row.slipId);
  return next;
}

/**
 * 選んだ伝票を、伝票番号の順に {@link SEARCH_FILE_MAX} 件ずつのファイルへ分ける。
 * 表の並び（取引日時の新しい順）ではなく伝票番号順 —— 紙の束の順と、後端がファイルの中で並べる順を揃える。
 */
export function fileParts(rows: readonly SearchRow[], selected: ReadonlySet<number>): number[][] {
  const ids = rows.filter(isSelectable).filter(r => selected.has(r.slipId))
    .sort((a, b) => a.slipNo - b.slipNo || a.slipId - b.slipId)
    .map(r => r.slipId);
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i += SEARCH_FILE_MAX) out.push(ids.slice(i, i + SEARCH_FILE_MAX));
  return out;
}

export type ActionBlock = 'none' | 'running' | 'tooManyParts' | 'printTooMany';

/** 主釦（ダウンロード・印刷）を押せないときの理由。null = 押せる */
export function actionBlock(args: { selected: number; running: boolean; print: boolean }): ActionBlock | null {
  if (args.selected === 0) return 'none';
  if (args.running) return 'running';
  if (Math.ceil(args.selected / SEARCH_FILE_MAX) > SEARCH_MAX_PARTS) return 'tooManyParts';
  // 印刷は 1 つの PDF を開いて刷る。60 件を超えるとファイルが分かれ、印刷画面が何枚も開いてしまう
  if (args.print && args.selected > SEARCH_FILE_MAX) return 'printTooMany';
  return null;
}

/**
 * 釦の下の 1 行で言うこと（進み具合を出していないとき）。
 * split = 何本に分けて落とすか（このとき印刷は押せない）／ tooManyParts = 多すぎて落とせない。
 */
export function selectionHint(args: { selected: number; parts: number; running: boolean }):
  { kind: 'split'; parts: number } | { kind: 'tooManyParts' } | null {
  const dl = actionBlock({ selected: args.selected, running: args.running, print: false });
  if (dl === 'tooManyParts') return { kind: 'tooManyParts' };
  if (dl !== null) return null;
  if (args.parts > 1) return { kind: 'split', parts: args.parts };
  return null;
}

// ───────── 表示 ─────────

export const SEARCH_EXCLUDED_ORDER = ['voided', 'unprinted', 'sale', 'deleted', 'test'] as const;
export type SearchExcludedKind = typeof SEARCH_EXCLUDED_ORDER[number];

export function searchExcludedParts(e: SearchExcluded | null | undefined): { kind: SearchExcludedKind; count: number }[] {
  if (!e) return [];
  return SEARCH_EXCLUDED_ORDER.map(kind => ({ kind, count: e[kind] ?? 0 })).filter(p => p.count > 0);
}

/** `1970-03-02` → `S45.3.2`（和暦の頭文字。紙と同じく昭和・平成…の区切りは改元日） */
export function warekiShort(date: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!m) return '';
  const y = Number(m[1]);
  const md = Number(m[2]) * 100 + Number(m[3]);
  const after = (yy: number, mmdd: number) => y > yy || (y === yy && md >= mmdd);
  const era = after(2019, 501) ? ['R', 2018] : after(1989, 108) ? ['H', 1988] : after(1926, 1225) ? ['S', 1925]
    : after(1912, 730) ? ['T', 1911] : ['M', 1867];
  return `${era[0]}${y - (era[1] as number)}.${Number(m[2])}.${Number(m[3])}`;
}

/** `2026-11-02T17:40:12` → `2026/11/02 17:40` */
export function rowTime(row: Pick<SearchRow, 'transactedAt' | 'transactedOn'>): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}:\d{2}))?/.exec(row.transactedAt ?? row.transactedOn ?? '');
  if (!m) return '';
  return m[4] ? `${m[1]}/${m[2]}/${m[3]} ${m[4]}` : `${m[1]}/${m[2]}/${m[3]}`;
}

/** 選んだ分の後端ファイル名が届かなかったとき（後端と同じ形） */
export function selectFileName(slipNos: readonly number[], part: number, parts: number, format: 'PDF' | 'ZIP'): string {
  const min = slipNos.length ? Math.min(...slipNos) : 0;
  const max = slipNos.length ? Math.max(...slipNos) : 0;
  const tail = parts > 1 ? `_${part}of${parts}` : '';
  return `本人確認書_No.${min}-${max}_${slipNos.length}件${tail}.${format === 'PDF' ? 'pdf' : 'zip'}`;
}

/** 入口の URL（取引履歴・顧客管理から来る）。読めない値は無視する */
export function entryFromParams(params: URLSearchParams): { slipNo: number } | { customerId: number } | null {
  const slip = params.get('honninSlip');
  if (slip && /^\d{1,9}$/.test(slip) && Number(slip) > 0) return { slipNo: Number(slip) };
  const cust = params.get('honninCustomer');
  if (cust && /^\d{1,12}$/.test(cust) && Number(cust) > 0) return { customerId: Number(cust) };
  return null;
}

/** 取引履歴・顧客管理から本人確認書を開く URL */
export function honninEntryPath(entry: { slipNo: number } | { customerId: number }): string {
  return 'slipNo' in entry
    ? `/legal-ledger?honninSlip=${entry.slipNo}`
    : `/legal-ledger?honninCustomer=${entry.customerId}`;
}

/**
 * 取引履歴の伝票詳細・顧客詳細に「この人の本人確認書」を出すか（大王 2026-11-21 問答卡「这次一起加」）。
 * 行き先の法定台帳は ADMIN だけの頁なので、操作員に出すと押しても門で弾かれる釦になる。
 * 伝票は番号、顧客は id が無ければ探しようがないので出さない。
 */
export function honninEntryFor(
  role: string | null | undefined,
  target: { slipNo?: number | null } | { customerId?: number | null },
): { slipNo: number } | { customerId: number } | null {
  if (role !== 'ADMIN') return null;
  if ('slipNo' in target) return target.slipNo != null && target.slipNo > 0 ? { slipNo: target.slipNo } : null;
  if ('customerId' in target) return target.customerId != null && target.customerId > 0 ? { customerId: target.customerId } : null;
  return null;
}

const nameKey = (s: string) => s.normalize('NFKC').replace(/\s/g, '');

/**
 * 人の一覧を 2 段に分ける（大王 2026-12-16 問答卡 A）。探した字（例「山口」）と名前が全く同じで生年月日も無い人は
 * 名前では見分けられないので `nameOnly` へ分け、画面は車牌を見出しにする。会社は名前で見分けられるので `named`。
 */
export function splitPeople(people: SearchPerson[], searchedName: string | undefined):
  { named: SearchPerson[]; nameOnly: SearchPerson[] } {
  const key = nameKey(searchedName ?? '');
  const vague = (p: SearchPerson) => !p.corporate && !p.birth && (!p.name || (key !== '' && nameKey(p.name) === key));
  return { named: people.filter(p => !vague(p)), nameOnly: people.filter(vague) };
}

// ───────── 人を選んだときに出す伝票 ─────────

/** 取引日時の新しい順（後端は古い順で返す。画面は「いちばん最近の取引」から読む） */
export function newestFirst(rows: readonly SearchRow[]): SearchRow[] {
  const at = (r: SearchRow) => r.transactedAt ?? r.transactedOn ?? '';
  return [...rows].sort((a, b) => at(b).localeCompare(at(a)) || b.slipNo - a.slipNo || b.rowId - a.rowId);
}

/** その人の出せる伝票が、手元の行だけでは足りないか（探した条件に当たらなかった分が在る） */
export function needsPersonFetch(rows: readonly SearchRow[], p: SearchPerson): boolean {
  const have = new Set(selectableIds(rows));
  return p.slipIds.some(id => !have.has(id));
}

/**
 * その人の伝票。出せる分は `slipIds` だけが根拠（名前では選ばない＝同じ名前の別人を混ぜない）。
 * 作廃などの出せない分は、探した結果のうち同じ人の札（`personKey`）が付いた物を灰色で添える。
 */
export function personRows(base: readonly SearchRow[], p: SearchPerson, fetched?: readonly SearchRow[]): SearchRow[] {
  const ids = new Set(p.slipIds);
  const ok = (fetched ?? base).filter(r => isSelectable(r) && ids.has(r.slipId));
  const off = base.filter(r => !isSelectable(r) && r.personKey === p.key);
  return newestFirst([...ok, ...off]);
}

/** 落とした後に「落とした記録」の列だけを新しくする。行そのもの（人の札・並び）は入れ替えない */
export function withPrinted(rows: SearchRow[], fresh: readonly SearchRow[]): SearchRow[] {
  const by = new Map(fresh.map(r => [r.rowId, r]));
  return rows.map(r => {
    const f = by.get(r.rowId);
    return f ? { ...r, lastPrintedAt: f.lastPrintedAt, lastPrintedBy: f.lastPrintedBy } : r;
  });
}

const PERSON_KEYS: readonly (keyof SearchCriteria)[] =
  ['name', 'phone', 'birth', 'docNo', 'plateNo', 'plateRegion', 'plateClass', 'plateKana'];

/**
 * 探した直後に、人を自動で開いてよいか。<b>1 人に決まったときだけ</b> —— 2 人以上なら必ず人に選んでもらう（別人を混ぜない）。
 * 伝票番号 1 つで探した → その人を開き、<b>探した 1 枚だけ</b>勾を入れる。
 * 人の条件（氏名・電話・生年月日・証明書・車牌）だけで探した → その人を開き、全部に勾を入れる。
 * 期間などで絞った → 開かない（絞った範囲の外の伝票を勝手に足さない）。
 */
export function autoOpen(c: SearchCriteria, r: SearchResult): { person: SearchPerson; selected: number[] } | null {
  if (r.people.length !== 1 || r.peopleOmitted || r.truncated) return null;
  const person = r.people[0];
  const keys = (Object.keys(c) as (keyof SearchCriteria)[]).filter(k => c[k] !== undefined && c[k] !== '' && c[k] !== false);
  if (keys.length === 2 && c.noFrom !== undefined && c.noFrom === c.noTo) {
    return { person, selected: selectableIds(r.rows).filter(id => person.slipIds.includes(id)) };
  }
  if (keys.length > 0 && keys.every(k => PERSON_KEYS.includes(k))) return { person, selected: [...person.slipIds] };
  return null;
}
