/**
 * 伝票台帳の金額の式（面板が開かなくても Excel 単体で算出できるように）。
 *
 * 式は小さな木（Expr）で一度だけ定義し、そこから
 *   - Excel に書く文字列（構造化参照 `[@総重量]`）と
 *   - テスト用の評価（Excel の ROUND/INT と同じ丸め）
 * の両方を作る。文字列と評価が別々に書かれてずれることはない。
 * 口径は `frontend/src/utils/calculation.ts`（= 後端 SlipTaxCalculator）と同じ。対照テストは formulas.test.ts。
 *
 * 浮動小数の誤差取り: calculation.ts は toPrecision(12) で 2 進誤差を落としてから丸める。
 * 式では内側の ROUND(…, 6〜8) が同じ役をする（業務の桁: 重量 0.01kg・単価 円・金額 1 億未満）。
 */
export type Expr =
  | { k: 'num'; v: number }
  | { k: 'ref'; col: string }
  | { k: 'bin'; op: '+' | '-' | '*' | '/' | '<=' | '<>'; a: Expr; b: Expr }
  | { k: 'fn'; name: 'ROUND' | 'INT' | 'MAX' | 'IF' | 'N'; args: Expr[] }
  | { k: 'sumBy'; value: string; key: string }
  /** 文字の列がちょうどその値か（真=1・偽=0） */
  | { k: 'is'; col: string; text: string };

import { DEFAULT_TAX_RATE } from '@calc';

const num = (v: number): Expr => ({ k: 'num', v });
const ref = (col: string): Expr => ({ k: 'ref', col });
const bin = (op: '+' | '-' | '*' | '/' | '<=' | '<>', a: Expr, b: Expr): Expr => ({ k: 'bin', op, a, b });
const fn = (name: 'ROUND' | 'INT' | 'MAX' | 'IF' | 'N', ...args: Expr[]): Expr => ({ k: 'fn', name, args });

/** 列名（伝票台帳の見出しそのもの）。順番も表の列順 */
export const LEDGER_COLUMNS = [
  '伝票番号', 'clientId', '日付', '区分', '支払', '車号', '顧客入力', '顧客ID', '顧客',
  '品名', '総重量', '皮重', 'ダスト率入力', 'ダスト率', '重量引', '単価入力', '単価',
  'ダスト引', '正味', '金額', '伝票合計', '消費税',
  '系統金額', '系統合計', 'version', '状態', '最後エラー', '単価時点', '備考', '税率',
  // 仮番で開いた伝票の仮番（同期して伝票番号が正式に変わっても残す・provisional.ts）
  '仮番',
  // 断網中に「印刷成功」「出納帳へ記入」を押した時刻（来網後の補発で後端へ・ledgerConfirm.ts）
  '印刷時刻', '記入時刻',
  // Web・別の Excel で変わったとき、いつ・どこで・何が（webPull.ts・大王 11-18 草稿第 3 版）
  '最後の変更',
  // 断網で証件の写しの無い個人に開いた伝票の印（「未登録」。11-17 裁定・来網後 Web で写しを登録する）。後から足した列なので最後
  '証件',
  // 送った時・系統から来た時の人が書く欄の指紋（sentSnapshot.ts）。隠し列。送った後に Excel で直したかを見る（drift.ts・大王 11-24）
  '送った中身',
] as const;

/** 表の名前（式の中で使う。日本語名は Excel の版によって通らないことがあるので ASCII） */
export const T_LEDGER = 'tblLedger';
export const T_CUSTOMERS = 'tblCustomers';
export const T_PRODUCTS = 'tblProducts';
/** 販売税率は後から足した列なので最後。1 行 = 車号 × 客（伝票で使った別の車号も・roster.ts） */
export const CUSTOMER_COLUMNS = ['車号', 'お客様', 'ID', '地域', '販売税率', '証件'] as const;
/** 売値は後から足した列なので最後（前からある工作簿へ列を足しても位置がずれない） */
export const PRODUCT_COLUMNS = ['品名', '単価', 'ダスト率', 'ID', '取得時刻', '売値'] as const;
export type LedgerColumn = (typeof LEDGER_COLUMNS)[number];

/** ダスト引 = Round(基礎重量 × ダスト率 / 100, 2)。率 0 以下は 0（calcDustDeduction） */
export const DUST: Expr = fn('IF', bin('<=', fn('N', ref('ダスト率')), num(0)), num(0),
  fn('ROUND', fn('ROUND', bin('/', bin('*', bin('-', ref('総重量'), ref('皮重')), ref('ダスト率')), num(100)), num(8)), num(2)));

/** 正味 = max(0, Round(総 − 皮 − ダスト引 − 重量引, 2))（calcNetWeight） */
export const NET: Expr = fn('MAX', num(0),
  fn('ROUND', fn('ROUND', bin('-', bin('-', bin('-', ref('総重量'), ref('皮重')), ref('ダスト引')), fn('N', ref('重量引'))), num(8)), num(2)));

/** 金額 = floor(正味 × 単価)。買取はさらに行ごとに 5 円切下（calcItemAmount(..., true)・Web/後端と同じ）、販売はしない */
const FLOORED: Expr = fn('INT', fn('ROUND', bin('*', ref('正味'), ref('単価')), num(6)));

/** 区分の文字（台帳に人が書いても分かる日本語） */
export const KIND_PURCHASE = '買取';
export const KIND_SALE = '販売';
const IS_SALE: Expr = { k: 'is', col: '区分', text: KIND_SALE };
const LINE_SUM: Expr = { k: 'sumBy', value: '金額', key: '伝票番号' };
export const AMOUNT: Expr = fn('IF', IS_SALE, FLOORED, bin('*', fn('INT', fn('ROUND', bin('/', FLOORED, num(5)), num(6))), num(5)));
/**
 * 販売の税率 = 台帳の「税率」列（客の販売税率。サーバーの customers.sales_tax_rate）。
 * 空・負・100 超は会社既定（calculation.ts の normalizeRate ＝ 後端 SlipTaxCalculator.resolveRate と同じ域）。0 は 0。
 * 文字が入っていても Excel では「文字 > 数」なので既定に落ちる。
 */
const RATE: Expr = fn('IF', { k: 'is', col: '税率', text: '' }, num(DEFAULT_TAX_RATE),
  fn('IF', bin('<=', num(0), ref('税率')), fn('IF', bin('<=', ref('税率'), num(100)), ref('税率'), num(DEFAULT_TAX_RATE)), num(DEFAULT_TAX_RATE)));
/** 販売の外税 = Round(税抜合計 × 税率 / 100)（calcSaleTax・丸めは伝票につき 1 回） */
const SALE_TAX: Expr = fn('ROUND', fn('ROUND', bin('/', bin('*', LINE_SUM, RATE), num(100)), num(6)), num(0));

/**
 * 伝票合計（calcSlipTotals）
 *   買取: 明細金額の和を 5 円向下取整（税込）
 *   販売: 明細金額の和（税抜）＋ 外税
 */
export const SLIP_TOTAL: Expr = fn('IF', IS_SALE,
  bin('+', LINE_SUM, SALE_TAX),
  bin('*', fn('INT', fn('ROUND', bin('/', LINE_SUM, num(5)), num(6))), num(5)));

/** 消費税: 買取は内税 Round(合計 × 10 / 110)（calcTax）、販売は外税 */
export const TAX: Expr = fn('IF', IS_SALE,
  SALE_TAX,
  fn('ROUND', fn('ROUND', bin('/', bin('*', ref('伝票合計'), num(10)), num(110)), num(6)), num(0)));

export interface RenderStyle { ref: (col: string) => string; col: (col: string) => string }
export const TABLE_STYLE: RenderStyle = { ref: (c) => `[@${c}]`, col: (c) => `[${c}]` };

export function render(e: Expr, s: RenderStyle = TABLE_STYLE): string {
  switch (e.k) {
    case 'num': return String(e.v);
    case 'ref': return s.ref(e.col);
    case 'bin': return `(${render(e.a, s)}${e.op}${render(e.b, s)})`;
    case 'fn': return `${e.name}(${e.args.map((a) => render(a, s)).join(',')})`;
    case 'sumBy': return `SUMIFS(${s.col(e.value)},${s.col(e.key)},${s.ref(e.key)})`;
    case 'is': return `(${s.ref(e.col)}="${e.text}")`;
  }
}

/** Excel の ROUND（0 から遠い方へ・15 桁で 2 進誤差を落とす） */
export function excelRound(x: number, d: number): number {
  const f = 10 ** d;
  const m = Number((Math.abs(x) * f).toPrecision(15));
  const r = (Math.sign(x) * Math.floor(m + 0.5)) / f;
  return r === 0 ? 0 : r; // Excel に -0 は無い
}

export interface Env { get: (col: string) => number | string | null | undefined; sumBy: (value: string, key: string) => number }

const toNum = (v: unknown) => (typeof v === 'number' ? v : v == null || v === '' ? 0 : Number(v));

export function evaluate(e: Expr, env: Env): number {
  switch (e.k) {
    case 'num': return e.v;
    case 'ref': return toNum(env.get(e.col));
    case 'sumBy': return env.sumBy(e.value, e.key);
    case 'is': return (env.get(e.col) ?? '') === e.text ? 1 : 0;
    case 'bin': {
      const a = evaluate(e.a, env), b = evaluate(e.b, env);
      switch (e.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '<=': return a <= b ? 1 : 0;
        case '<>': return a !== b ? 1 : 0;
      }
    }
    // eslint-disable-next-line no-fallthrough
    case 'fn': {
      const v = (i: number) => evaluate(e.args[i], env);
      switch (e.name) {
        case 'ROUND': return excelRound(v(0), v(1));
        case 'INT': return Math.floor(v(0));
        case 'MAX': return Math.max(...e.args.map((_, i) => v(i)));
        case 'IF': return v(0) ? v(1) : v(2);
        case 'N': return v(0);
      }
    }
  }
  throw new Error('unreachable');
}

/* ---------- 参照の式（金額に関わらない・Excel 専用。値は文字列で書く） ---------- */

/**
 * 顧客 = 入力があれば入力。無ければ車号で _顧客 から —— ただし 1 人に決まるときだけ。
 * 同じ車号に複数の客（本番で活きた客の 67% が撞号）なら名前を出さず「※n人該当」と書く（補発もしない）。
 */
export const F_CUSTOMER = `=IF([@顧客入力]<>"",[@顧客入力],IF([@車号]="","",LET(n,COUNTIF(${T_CUSTOMERS}[車号],[@車号]),IF(n=1,XLOOKUP([@車号],${T_CUSTOMERS}[車号],${T_CUSTOMERS}[お客様]),IF(n=0,"","※"&n&"人該当・名前を入れて")))))`;
/** ダスト率 = 入力があれば入力、無ければ品名で _品目 から */
export const F_DUST_RATE = `=IF([@ダスト率入力]<>"",[@ダスト率入力],IFERROR(XLOOKUP([@品名],${T_PRODUCTS}[品名],${T_PRODUCTS}[ダスト率]),0))`;
/** 単価 = 入力があれば入力、無ければ品名で _品目 から（販売は売値・売値が空なら 0 → 送る前に要確認で止める） */
export const F_PRICE = `=IF([@単価入力]<>"",[@単価入力],IFERROR(XLOOKUP([@品名],${T_PRODUCTS}[品名],IF([@区分]="${KIND_SALE}",${T_PRODUCTS}[売値],${T_PRODUCTS}[単価])),0))`;
/**
 * 単価時点 = 品目表から引いた単価が「いつの値段か」＝品目を最後に取った時刻（_端末 B9・「11月24日 01:23」の字）。
 * #1690 線上実測: 前は品目表の「取得時刻」を引いていたが、Excel がその字を日時の数に変えて「単価は46350.0576388889時点」と出た。
 * B9 は文字の書式で書く（writeCacheAt）。品名が品目に無い・まだ取っていない（B9 が空）なら出さない
 */
export const F_PRICE_AT = `=IF(OR([@品名]="",[@単価入力]<>""),"",IF(OR('_端末'!$B$9="",COUNTIF(${T_PRODUCTS}[品名],[@品名])=0),"","単価は"&'_端末'!$B$9&"時点"))`;
/** 端末のシート（端末ID・発行した場所と PC・端末記号）。旧 _予約番号 の B1:C2 から移す（excelBook.ts） */
export const S_DEVICE = '_端末';
/** 端末記号（provisional.ts deviceMark）を面板が書くセル。手書きの仮番の式が読む */
export const DEVICE_MARK_CELL = `'${S_DEVICE}'!$B$3`;
/**
 * 次の手書き仮番（大王 11-18: 面板が開けず台帳に手で書くとき）。provisional.ts nextHandKey と同じ答え。
 * 伝票番号と仮番の両列から、この端末・今日の「仮-記号-H年月日-」の最大の連番の次。面板を一度も開いていない工作簿は記号が空
 */
export const F_NEXT_HAND = `=IF(${DEVICE_MARK_CELL}="","（面板を一度開いてください）",LET(p,"仮-"&${DEVICE_MARK_CELL}&"-H"&TEXT(TODAY(),"yymmdd")&"-",v,VSTACK(${T_LEDGER}[伝票番号],${T_LEDGER}[仮番])&"",n,MAX(0,IFERROR(IF(LEFT(v,LEN(p))=p,--MID(v,LEN(p)+1,9),0),0)),p&TEXT(n+1,"00")))`;
export const NEXT_HAND_LABEL = '次の手書き仮番（面板が開けないとき・この伝票の全行に同じ番号）';

/**
 * 手書きの伝票が 7 行を超えたときの注意（台帳 A2・大王 11-20）。面板なら続き伝票に自動で分けるが、手書きでは分からない。
 * 今日この端末でいちばん新しい手書き仮番（伝票番号の列だけ＝まだ送っていない手書き）の行数を数え、
 * 7 行ちょうどなら「次の行からは次の番号」、8 行以上なら「8 行目からは次の番号に」。provisional.ts handOverflowNote と同じ答え
 */
export const F_HAND_OVERFLOW = `=IF(${DEVICE_MARK_CELL}="","",LET(p,"仮-"&${DEVICE_MARK_CELL}&"-H"&TEXT(TODAY(),"yymmdd")&"-",v,${T_LEDGER}[伝票番号]&"",n,MAX(0,IFERROR(IF(LEFT(v,LEN(p))=p,--MID(v,LEN(p)+1,9),0),0)),w,VSTACK(${T_LEDGER}[伝票番号],${T_LEDGER}[仮番])&"",m,MAX(0,IFERROR(IF(LEFT(w,LEN(p))=p,--MID(w,LEN(p)+1,9),0),0)),k,p&TEXT(n,"00"),c,IF(n=0,0,SUM(--(v=k))),nx,p&TEXT(m+1,"00"),IF(c>7,"⚠ "&k&" が "&c&" 行。1 枚は 7 行まで：8 行目からは番号を "&nx&" に",IF(c=7,k&" は 7 行目まで入りました。次の行からは "&nx,""))))`;

/** 断網用の控え（名簿・品目）をいつ取ったか。面板が取り直すたびに _端末 へ書く（excelBook.ts）。人が読む字（例 11月20日 21:05） */
export const CACHE_AT_CELLS = { customers: 'B8', products: 'B9' } as const;
const cacheAt = (c: string) => `'${S_DEVICE}'!$${c[0]}$${c.slice(1)}`;
/** 台帳 D2: 控えの更新時刻。1 度も取っていない工作簿は「網のある所で一度開いて」（新しい PC は空のまま・大王 11-20） */
export const F_CACHE_AT = `=IF(AND(${cacheAt(CACHE_AT_CELLS.customers)}="",${cacheAt(CACHE_AT_CELLS.products)}=""),"断網用の控え（名簿・品目）：まだありません → 網のある所で一度「開単」を開いてください","断網用の控え：名簿 "&IF(${cacheAt(CACHE_AT_CELLS.customers)}="","なし",${cacheAt(CACHE_AT_CELLS.customers)})&" ／ 品目 "&IF(${cacheAt(CACHE_AT_CELLS.products)}="","なし",${cacheAt(CACHE_AT_CELLS.products)})&" 更新")`;

/** 'YYYY/MM/DD HH:mm' または 'MM/DD HH:mm' → '11月20日 21:05'（読めなければそのまま） */
export function cacheStamp(at: string): string {
  const m = /^(?:\d{4}\/)?(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})/.exec(at.trim());
  return m ? `${Number(m[1])}月${Number(m[2])}日 ${m[3].padStart(2, '0')}:${m[4]}` : at;
}

/** 台帳の品名の ▼（_品目 から選ぶ・大王 11-20）。止めずに注意だけ（一覧が空の工作簿でも手で書けるように・「営業を止めない」） */
export const PRODUCT_LIST_SOURCE = `=INDIRECT("${T_PRODUCTS}[品名]")`;
export const PRODUCT_LIST_ALERT = { title: '品目にない名前', message: '品目の一覧にない名前です。単価が出ません（0 円）。▼ から選び直すか、「はい」で入れて単価入力に手で単価を。' } as const;

/** 列 → 新しい行に書く式（値の列は undefined） */
export function ledgerFormulas(): Partial<Record<LedgerColumn, string>> {
  return {
    顧客: F_CUSTOMER,
    ダスト率: F_DUST_RATE,
    単価: F_PRICE,
    ダスト引: '=' + render(DUST),
    正味: '=' + render(NET),
    金額: '=' + render(AMOUNT),
    伝票合計: '=' + render(SLIP_TOTAL),
    消費税: '=' + render(TAX),
    単価時点: F_PRICE_AT,
  };
}

/** 台帳の 1 行目に入っている式（列 → 式）と今の式を比べ、書き直しが要る列。列を足していない工作簿でも式の変更を届けるため */
export function staleFormulaColumns(current: Partial<Record<string, unknown>>): LedgerColumn[] {
  const want = ledgerFormulas();
  return (Object.keys(want) as LedgerColumn[]).filter((c) => String(current[c] ?? '').toUpperCase() !== want[c]!.toUpperCase());
}
