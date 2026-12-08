/**
 * 本物の工作簿（Office.js）。.xlsx のまま・宏なし —— 面板が開かなくても台帳・印刷は式だけで動く。
 *
 *   伝票台帳  表 tblLedger（1 行 = 明細 1 行）。A1 に「次の手書き仮番」（面板が開けないとき・formulas.ts F_NEXT_HAND）
 *   印刷      B1 に伝票番号 → FILTER/XLOOKUP で台帳からその伝票を紙面に並べる
 *   _顧客     表 tblCustomers（車号 → お客様）     _品目 表 tblProducts（品名 → 単価・ダスト率・取得時刻）
 *   _端末     B1 端末 ID（この工作簿 = 1 台）・B2:C2 発行した場所と PC・B3 端末記号（仮番の記号）。
 *             B5 拉回の游標・B6 最後に取れた時刻（webPull / pull.ts）・B8 名簿／B9 品目を取った時刻（台帳 D2 が読む）
 *             旧 _予約番号（号池・大王 11-18 撤去）の B1:C2 から 1 度だけ移す。旧シートは消さない（人の目で見られるように）
 *
 * 書き込みは 1 回の Excel.run・できるだけ 1 回の sync にまとめる。
 */
import type { Book, CustomerCache, ProductCache, PullMark } from './book';
import type { Here } from './deviceIdentity';
import type { SlipKey } from './provisional';
import { once } from './once';
import { replaceTableRows, watchTable } from './tableWrite';
import { PRINT_GROUP_CELLS, PRINT_KEY_CELL, PRINT_STATE_CELLS, PROVISIONAL_PAPER_CELL, printGroupFormulas, printKeyFormula, printStateFormulas, provisionalPaperFormula } from './printSheet';
import {
  CACHE_AT_CELLS, CUSTOMER_COLUMNS, F_CACHE_AT, F_HAND_OVERFLOW, F_NEXT_HAND, LEDGER_COLUMNS, NEXT_HAND_LABEL, PRODUCT_COLUMNS,
  PRODUCT_LIST_ALERT, PRODUCT_LIST_SOURCE, S_DEVICE, T_CUSTOMERS, T_LEDGER, T_PRODUCTS, cacheStamp, ledgerFormulas, staleFormulaColumns,
  type LedgerColumn,
} from './formulas';
import { deviceMark } from './provisional';
import { ID_MISSING, type Row, type RowChange } from './ledger';
import { PAYMENT_LABEL, SLIP_TYPE_LABEL } from './model';

const S_LEDGER = '伝票台帳';
const S_PRINT = '印刷';
const S_CUST = '_顧客';
const S_PROD = '_品目';
/** 号池の頃の端末シート（端末ID を _端末 へ移すためだけに読む） */
const S_OLD_NOS = '_予約番号';
const RED = '#f8d7d3';
/** 状態の色: 要確認 赤・要選択 黄（どちらを残すか選ぶまで）・作廃 灰。他は無色 */
const STATE_FILL: Record<string, string> = { 要確認: RED, 要選択: '#fff1b8', 作廃: '#e4e4e4' };
/** 最後の変更（Web・別の Excel で変わった）の字色 */
const PURPLE = '#6b3fa0';
/** Web で替わった行の底（草稿 v3「紫色底・当日だけ」）。状態・系統金額・系統合計は自分の色（状態の色・赤）を持つので塗らない */
const WEB_FILL = '#e2d2f6'; // 11-18 実機: #efe6fb は表の青い縞と見分けにくかった
const OWN_FILL = new Set<LedgerColumn>(['状態', '系統金額', '系統合計']);
function paintWeb(body: Excel.Range, idx: number) {
  LEDGER_COLUMNS.forEach((c, j) => { if (!OWN_FILL.has(c)) body.getCell(idx, j).format.fill.color = WEB_FILL; });
}
/**
 * 状態の欄の直接の塗りを消す。色・作廃の取消線は条件付き書式が状態の値を見て付ける（stateStyles）。
 * #1690 線上実測③: 行へ直接付けていた取消線が、Excel が下に足した行へ写して手書きの新しい行まで取消線になった
 */
function paintState(body: Excel.Range, idx: number, _state: string) {
  body.getCell(idx, LEDGER_COLUMNS.indexOf('状態')).format.fill.clear();
}

/** 列の番号（0 始まり）→ 列の字（A・Z・AA） */
export function colLetter(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
const VOID_FONT = '#8a8a8a';
/** 条件付き書式の規則（top = 台帳の表の 1 行目のシートの行番号。式は相対で、下の行は自分の行の状態を見る） */
export function stateRules(top: number) {
  const z = `$${colLetter(LEDGER_COLUMNS.indexOf('状態'))}${top}`;
  return {
    row: { formula: `=${z}="作廃"`, strikethrough: true, color: VOID_FONT },
    cell: Object.entries(STATE_FILL).map(([st, fill]) => ({ formula: `=${z}="${st}"`, fill })),
  };
}
/**
 * 隠し列「送った中身」（sentSnapshot.ts）を隠す。_端末 B15 の印で 1 回だけ（人が出して見ても次に開いたとき隠し直さない）。
 * 列そのものは addMissingColumns が前の簿へ足す
 */
const SENT_COL_VER = 'h1';
async function hideSentColumn(ctx: Excel.RequestContext, t: Excel.Table) {
  const mark = ctx.workbook.worksheets.getItem(S_DEVICE).getRange('A15:B15');
  mark.load('values');
  await ctx.sync();
  if (String(mark.values[0][1] ?? '') === SENT_COL_VER) return;
  t.columns.getItem('送った中身').getRange().columnHidden = true;
  mark.numberFormat = [['@', '@']];
  mark.values = [['送った中身を隠した', SENT_COL_VER]];
  await ctx.sync();
}

/** 状態の見た目の版（_端末 B13）。変えたら上げる＝前の簿でも 1 回だけ入れ直す */
const STATE_STYLE_VER = 'cf1';
async function stateStyles(ctx: Excel.RequestContext, t: Excel.Table) {
  const mark = ctx.workbook.worksheets.getItem(S_DEVICE).getRange('A13:B13');
  mark.load('values');
  const body = t.getDataBodyRange();
  body.load('rowIndex');
  await ctx.sync();
  if (String(mark.values[0][1] ?? '') === STATE_STYLE_VER) return;
  const r = stateRules(body.rowIndex + 1);
  // 前の版が行へ直接付けた取消線・灰色の字・状態の欄の塗りを外す（作廃の行には下の規則がまた付ける）
  body.format.font.strikethrough = false;
  body.format.font.color = '#000000';
  t.columns.getItem('最後の変更').getDataBodyRange().format.font.color = PURPLE;
  const st = t.columns.getItem('状態').getDataBodyRange();
  st.format.fill.clear();
  body.conditionalFormats.clearAll();
  st.conditionalFormats.clearAll();
  const row = body.conditionalFormats.add(Excel.ConditionalFormatType.custom);
  row.custom.rule.formula = r.row.formula;
  row.custom.format.font.strikethrough = true;
  row.custom.format.font.color = r.row.color;
  for (const c of r.cell) {
    const f = st.conditionalFormats.add(Excel.ConditionalFormatType.custom);
    f.custom.rule.formula = c.formula;
    f.custom.format.fill.color = c.fill;
  }
  mark.numberFormat = [['@', '@']];
  mark.values = [['状態の見た目', STATE_STYLE_VER]];
  await ctx.sync();
}

const FORMULAS = ledgerFormulas();

function ledgerValues(r: Row): (string | number)[] {
  return LEDGER_COLUMNS.map((c) => FORMULAS[c] ?? (r[c] ?? ''));
}

let ready = false;
/** 台帳が変わったときに呼ぶ（main の手書き探し・handWatch.ts） */
let ledgerListener: (() => void) | undefined;
/**
 * 表の変更を見る（ExcelApi 1.7）: 名簿・品目は人が手で直したら覚えを捨てる（tableWrite.ts watchTable・#1690 後④）、
 * 台帳は手書きの伝票を早く見つける。古い Excel で事件が使えなくても開単は止めない（手書きは 30 秒ごとの見回りで拾う）
 */
async function watchTables(ctx: Excel.RequestContext) {
  try {
    await watchTable(ctx, T_CUSTOMERS);
    await watchTable(ctx, T_PRODUCTS);
    ctx.workbook.tables.getItem(T_LEDGER).onChanged.add(async () => { ledgerListener?.(); });
    await ctx.sync();
  } catch { /* 事件が使えない Excel */ }
}

async function ensure(ctx: Excel.RequestContext) {
  if (ready) return;
  const wb = ctx.workbook;
  const names = [S_LEDGER, S_PRINT, S_CUST, S_PROD, S_DEVICE, S_OLD_NOS];
  const sheets = names.map((n) => wb.worksheets.getItemOrNullObject(n));
  const tables = [T_LEDGER, T_CUSTOMERS, T_PRODUCTS].map((n) => wb.tables.getItemOrNullObject(n));
  await ctx.sync();
  // 作ったシートは覚えて使い回す（sheets[i] は作る前の NullObject のまま → 2 回目の ws(i) が同じ名前でもう一度 add して落ちた・11-18 新しいブック）
  const made: Excel.Worksheet[] = [];
  const ws = (i: number) => (made[i] ??= sheets[i].isNullObject ? wb.worksheets.add(names[i]) : sheets[i]);
  const mkTable = (sheet: Excel.Worksheet, at: string, name: string, cols: readonly string[], first: (string | number)[]) => {
    const r = sheet.getRange(at).getResizedRange(0, cols.length - 1);
    r.values = [cols as string[]];
    const t = sheet.tables.add(r, true);
    t.name = name;
    t.rows.add(undefined, [first]);
    return t;
  };
  if (tables[1].isNullObject) {
    const s = ws(2);
    const t = mkTable(s, 'A1', T_CUSTOMERS, CUSTOMER_COLUMNS, CUSTOMER_COLUMNS.map(() => ''));
    t.columns.getItem('車号').getRange().numberFormat = [['@']];
  } else await addMissingColumns(ctx, T_CUSTOMERS, CUSTOMER_COLUMNS);
  if (tables[2].isNullObject) mkTable(ws(3), 'A1', T_PRODUCTS, PRODUCT_COLUMNS, PRODUCT_COLUMNS.map(() => ''));
  else await addMissingColumns(ctx, T_PRODUCTS, PRODUCT_COLUMNS);
  if (sheets[4].isNullObject) {
    // 前の版の工作簿: 端末ID・場所・PC を _予約番号 から移す（コピー判定 deviceIdentity.ts が続けて効くように）
    const old = sheets[5].isNullObject ? undefined : sheets[5].getRange('B1:C2');
    old?.load('values');
    await ctx.sync();
    const s = ws(4);
    s.getRange('A1:A3').values = [['端末ID'], ['発行した場所・PC'], ['端末記号（仮番）']];
    if (old) {
      s.getRange('B1:C2').values = old.values;
      const id = String(old.values[0][0] ?? '').trim();
      if (id) s.getRange('B3').values = [[deviceMark(id)]];
    }
  }
  if (tables[0].isNullObject) {
    const s = ws(0);
    const t = mkTable(s, 'A3', T_LEDGER, LEDGER_COLUMNS, ledgerValues({}));
    t.columns.getItem('車号').getRange().numberFormat = [['@']];
    t.columns.getItem('日付').getDataBodyRange().numberFormat = [['yyyy/m/d']];
    dropdowns(t);
    stampColumns(t);
    s.freezePanes.freezeRows(3);
    s.activate();
  }
  else if (await addMissingColumns(ctx, T_LEDGER, LEDGER_COLUMNS)) {
    const t = ctx.workbook.tables.getItem(T_LEDGER);
    dropdowns(t);
    stampColumns(t);
    await refreshFormulas(ctx, t);
  }
  else await refreshIfStale(ctx, ctx.workbook.tables.getItem(T_LEDGER));
  // 式は台帳の表と _端末 を指す → 両方ができてから（先に入れると Excel が InvalidArgument で拒む・11-17 実機）。
  // 前の版の「次の番号」（号池）もここで置き換わる
  const head = ws(0).getRange('A1:B1');
  head.formulas = [[NEXT_HAND_LABEL, F_NEXT_HAND]];
  head.format.font.bold = true;
  // 開単が開かないときの出口（大王 11-19 草稿）。毎回書き直す（古い文言を残さない）。正式版と本機版で出口が違う
  const hint = ws(0).getRange('D1');
  hint.values = [[entryHint(HOSTED)]];
  hint.format.font.color = '#9a3412';
  hint.format.font.bold = true;
  // 断網の手書きを助ける 2 つ（大王 11-20）: A2 手書きが 7 行を超えたら次の仮番へ・D2 断網用の控えをいつ取ったか
  const over = ws(0).getRange('A2');
  over.formulas = [[F_HAND_OVERFLOW]];
  over.format.font.color = '#b91c1c';
  over.format.font.bold = true;
  const cached = ws(0).getRange('D2');
  cached.formulas = [[F_CACHE_AT]];
  cached.format.font.color = '#6b7280';
  productDropdown(ctx.workbook.tables.getItem(T_LEDGER));
  await stateStyles(ctx, ctx.workbook.tables.getItem(T_LEDGER));
  await hideSentColumn(ctx, ctx.workbook.tables.getItem(T_LEDGER));
  await watchTables(ctx);
  if (sheets[1].isNullObject) buildPrint(ws(1));
  else await upgradePrint(ctx, ws(1));
  await ctx.sync();
  ready = true;
}

/** 台帳 1 行目の出口（D1）。面板も大窓も出ないときに人が読む唯一の場所。本機版（外出 Mac・本機小服務）用 */
export const ENTRY_HINT = '開単できないとき：スタート →「Excel パネル修復」→ Excel を開き直す ／ 近道 Ctrl+Alt+Shift+K';
/**
 * 正式版（網上）の出口。断網・配信元に届かないと Excel 自身が「必要なリソースをダウンロードできませんでした」を出し、
 * 我々の画面は 1 行も動かない（11-20 jinwa-pc 実測）→ その言葉を見たら表に直接、と書いておく
 */
export const ENTRY_HINT_HOSTED = '開単が開かない・「リソースをダウンロードできません」と出たとき：この表に直接入力（番号は B1 の仮番・品名は ▼）→「印刷」シート B1 に番号';
/** 正式版の構築（VITE_HOSTED=1・scripts/hosted.mjs）か */
const HOSTED: boolean = import.meta.env.VITE_HOSTED === '1';
export function entryHint(hosted: boolean): string {
  return hosted ? ENTRY_HINT_HOSTED : ENTRY_HINT;
}

/** 品名の ▼（_品目 から）。前からある工作簿にも毎回かける。違う名前は注意だけで止めない（一覧が空でも手で書ける） */
function productDropdown(t: Excel.Table) {
  const dv = t.columns.getItem('品名').getDataBodyRange().dataValidation;
  dv.clear();
  dv.rule = { list: { inCellDropDown: true, source: PRODUCT_LIST_SOURCE } };
  dv.errorAlert = { showAlert: true, style: Excel.DataValidationAlertStyle.warning, title: PRODUCT_LIST_ALERT.title, message: PRODUCT_LIST_ALERT.message };
}

/** 断網用の控えを取った時刻を _端末 へ（台帳 D2 の式が読む） */
function writeCacheAt(ctx: Excel.RequestContext, which: keyof typeof CACHE_AT_CELLS, label: string, at: string) {
  const cell = CACHE_AT_CELLS[which];
  const r = ctx.workbook.worksheets.getItem(S_DEVICE).getRange(`A${cell.slice(1)}:${cell}`);
  r.numberFormat = [['@', '@']];
  r.values = [[label, cacheStamp(at)]];
}

/**
 * 式の書き方の版（_端末 B14）。上げる＝前の簿でも 1 回だけ全部の式の列を入れ直す。
 * f1（#1690 後・Mac 実測 11-24）: 前の版は行ごとの配列で書いていた → セルは新しい式でも Excel が覚えている「列の式」は古いまま、
 * 手で足した行は古い式になった（単価は46349.58…時点）。1 行目が新しい式でも列の式が古い簿があるので、版で 1 回入れ直す
 */
const FORMULA_FILL_VER = 'f1';

/**
 * 列を足した工作簿では、前からある行の式が古い（例: 販売の外税が 10% 固定だった頃の式）→ 式の列を今の式で書き直す。
 * 式の列は人が値を書く列ではない（値の列には触らない）。
 * 列の範囲へ 1 つの式を一度に入れる: Excel の「列の式」（計算列）も入れ替わり、下に足す行が今の式になる（Mac Excel 実測）。
 * 行ごとの 2 次元配列で入れるとセルだけ変わって列の式は古いまま残る
 */
async function refreshFormulas(ctx: Excel.RequestContext, t: Excel.Table) {
  const body = t.getDataBodyRange();
  body.load('rowCount');
  await ctx.sync();
  if (body.rowCount) {
    for (const [c, f] of Object.entries(FORMULAS)) {
      // Office.js は 1 つの値を範囲の全セルへ入れる（型は 2 次元配列しか書いていない）
      (t.columns.getItem(c).getDataBodyRange() as unknown as { formulas: string }).formulas = f!;
    }
  }
  const mark = ctx.workbook.worksheets.getItem(S_DEVICE).getRange('A14:B14');
  mark.numberFormat = [['@', '@']];
  mark.values = [['式の書き方', FORMULA_FILL_VER]];
}

/**
 * 列は揃っていても式だけ古い工作簿（例: 買取の行 5 円切下を足す前に作った台帳）→ 1 行目の式を見て、違えば書き直す。
 * 式の書き方の版（_端末 B14）が今と違う簿も書き直す（1 行目は新しくても列の式が古い・FORMULA_FILL_VER）
 */
async function refreshIfStale(ctx: Excel.RequestContext, t: Excel.Table) {
  const head = t.getHeaderRowRange();
  const body = t.getDataBodyRange();
  const mark = ctx.workbook.worksheets.getItem(S_DEVICE).getRange('A14:B14');
  head.load('values');
  body.load('rowCount');
  mark.load('values');
  await ctx.sync();
  if (!body.rowCount) return;
  if (String(mark.values[0][1] ?? '') !== FORMULA_FILL_VER) return refreshFormulas(ctx, t);
  const first = body.getRow(0);
  first.load('formulas');
  await ctx.sync();
  const names = head.values[0].map(String);
  const current = Object.fromEntries(names.map((n, i) => [n, first.formulas[0][i]]));
  if (staleFormulaColumns(current).length) await refreshFormulas(ctx, t);
}

/** 手で書くときに選べるように（空欄＝買取・現金） */
/** 印刷時刻・記入時刻: 日時の書式と幅（既定の幅だと ##### で読めない） */
function stampColumns(t: Excel.Table) {
  for (const c of ['印刷時刻', '記入時刻']) {
    t.columns.getItem(c).getDataBodyRange().numberFormat = [['yyyy/m/d h:mm']];
    t.columns.getItem(c).getRange().format.columnWidth = 110;
  }
  // 日付も既定の幅では「2026/11/19」が ######## になった（11-19 jinwa-pc）
  t.columns.getItem('日付').getRange().format.columnWidth = 80;
}

function dropdowns(t: Excel.Table) {
  const list = (col: string, source: string) => {
    const dv = t.columns.getItem(col).getDataBodyRange().dataValidation;
    dv.clear();
    dv.rule = { list: { inCellDropDown: true, source } };
  };
  list('区分', `${SLIP_TYPE_LABEL.PURCHASE},${SLIP_TYPE_LABEL.SALE}`);
  list('支払', Object.values(PAYMENT_LABEL).join(','));
}

/**
 * 後から足した列（台帳の 区分・支払・備考、品目の 売値）が無い工作簿へ、足りない列を正しい位置に差し込む。
 * 並びが入れ替わっている表は直さずに止める（列の位置で読み書きしているので、黙って続けると値がずれる）。足したら true
 */
async function addMissingColumns(ctx: Excel.RequestContext, name: string, cols: readonly string[]): Promise<boolean> {
  const t = ctx.workbook.tables.getItem(name);
  const head = t.getHeaderRowRange();
  head.load('values');
  await ctx.sync();
  const cur = (head.values[0] as unknown[]).map(String);
  const same = () => cur.length === cols.length && cur.every((h, i) => h === cols[i]);
  if (same()) return false;
  for (const [i, c] of cols.entries()) {
    if (cur.includes(c)) continue;
    t.columns.add(i, undefined, c);
    cur.splice(i, 0, c);
  }
  if (!same()) throw new Error(`表 ${name} の列の並びが違います（${cols.join('・')} の順に戻してください）`);
  await ctx.sync();
  return true;
}

/** 印刷: Web の伝票と同じ並び（お客様・日付・明細・合計・内税）。紙の細部は Web の PDF と同一ではない */
function buildPrint(s: Excel.Worksheet) {
  writePrintBody(s);
  writePrintHead(s);
  s.getRange('A8:G8').values = [['品名', '総重量', '皮重', 'ダスト引', '正味', '単価', '金額']];
  s.getRange('A3:A6').format.font.bold = true;
  s.getRange('A8:G8').format.font.bold = true;
  s.getRange('A8:G8').format.fill.color = '#2f3a34';
  s.getRange('A8:G8').format.font.color = '#ffffff';
  s.getRange('F9:G24').numberFormat = Array(16).fill(['#,##0', '#,##0']);
  s.getRange('G25:G26').numberFormat = [['¥#,##0'], ['¥#,##0']];
  s.getRange('F25:G25').format.font.bold = true;
  s.getRange('B1').format.fill.color = '#fff7d6';
  writePrintGroup(s);
  writeProvisionalLine(s);
  printPage(s);
}

/**
 * 紙の版面。11-19 jinwa-pc: A4 縦で 単価 と 金額 の間で 2 枚に割れた・字が小さかった。
 * A4 横・1 枚に収める（横 1・縦 1）・字 12pt（見出し 18pt）・列を広げる。前からある工作簿も upgradePrint から
 */
export const PRINT_AREA = 'A3:G29';
function printPage(s: Excel.Worksheet) {
  s.getRange(PRINT_AREA).format.font.size = 12;
  s.getRange('A3').format.font.size = 18;
  s.getRange(PRINT_STATE_CELLS.void).format.font.size = 20;
  s.getRange('A:A').format.columnWidth = 150;
  s.getRange('B:G').format.columnWidth = 85;
  s.pageLayout.setPrintArea(PRINT_AREA);
  // 向き・縮小は ExcelApi 1.9 から（古い Excel では印刷範囲だけ。開単は止めない）
  if (Office.context.requirements?.isSetSupported?.('ExcelApi', '1.9')) {
    s.pageLayout.paperSize = Excel.PaperType.a4;
    s.pageLayout.orientation = Excel.PageOrientation.landscape;
    s.pageLayout.zoom = { horizontalFitToPages: 1, verticalFitToPages: 1 };
    s.pageLayout.centerHorizontally = true;
  }
}

/**
 * 紙の中身の式。番号は B1 を直接引かず PRINT_KEY_CELL（I2: B1 を台帳の伝票番号に直した値・紙の仮番でも引ける）を引く。
 * 「次の手書き仮番」は 2 行目（1 行目の C1 は B1 の ▼ に隠れる）。前からある工作簿も upgradePrint から書き直す
 */
function writePrintBody(s: Excel.Worksheet) {
  const L = T_LEDGER;
  const K = `$${PRINT_KEY_CELL[0]}$${PRINT_KEY_CELL.slice(1)}`;
  const pick = (c: string) => `=FILTER(${L}[${c}],${L}[伝票番号]=${K},"")`;
  const one = (c: string) => `=IFERROR(XLOOKUP(${K},${L}[伝票番号],${L}[${c}]),"")`;
  s.getRange('A1').values = [['伝票番号']];
  s.getRange('A2:B2').formulas = [['次の手書き仮番', F_NEXT_HAND]];
  s.getRange('H2:I2').formulas = [['台帳の番号', printKeyFormula(L)]];
  s.getRange('H2').format.font.color = '#6b7280';
  s.getRange('A3:B6').formulas = [
    [`=IF(${one('区分').slice(1)}="${SLIP_TYPE_LABEL.SALE}","売上伝票","仕切書（仕入）")`, ''],
    ['日付', ''],
    ['お客様', `=IF(${one('顧客').slice(1)}="","",${one('顧客').slice(1)}&" 様")`],
    ['車号', ''],
  ];
  s.getRange('A9:G9').formulas = [[pick('品名'), pick('総重量'), pick('皮重'), pick('ダスト引'), pick('正味'), pick('単価'), pick('金額')]];
  s.getRange('E25:G27').formulas = [
    ['', '合計', one('伝票合計')],
    ['', `=IF(${one('区分').slice(1)}="${SLIP_TYPE_LABEL.SALE}","消費税（外税）","内消費税")`, one('消費税')],
    ['', '', `=TEXTJOIN("・",TRUE,UNIQUE(FILTER(${L}[単価時点],(${L}[伝票番号]=${K})*(${L}[単価時点]<>""),"")))`],
  ];
  // 「単価は…時点」も右端の G 列: 右へ溢れると印刷で切れる → 右揃え（G28 の※未同期と同じ）
  s.getRange('G27').format.horizontalAlignment = 'Right';
}

/** 日付と車号と重量の書式と「※未同期」。日付は文字にして右へ溢れさせる（数値のままだと列幅 70 で ##### になる）。空の車号は 0 でなく空。
 *  ※未同期は伝票が見つかったときだけ（同期後は番号が正式番号に替わるので、仮番で引くと空の紙に未同期と出ていた） */
function writePrintHead(s: Excel.Worksheet) {
  const L = T_LEDGER;
  const rows: [string, string][] = [
    ['日付', `=IFERROR(TEXT(XLOOKUP($I$2,${L}[伝票番号],${L}[日付]),"yyyy/m/d"),"")`],
    ['車号', `=IFERROR(XLOOKUP($I$2,${L}[伝票番号],${L}[車号])&"","")`],
  ];
  s.getRange('A4:B4').formulas = [rows[0]];
  s.getRange('A6:B6').formulas = [rows[1]];
  s.getRange('B4:B6').format.horizontalAlignment = 'Left';
  // 続き伝票の 2・3 枚目は B1 の ▼ で選ぶ（長い仮番を手で打つと打ち間違える）。一覧は印刷範囲の外の I1 から横へ。
  // 手で打った別の番号も拒まない（警告を出さない）
  const f = printGroupFormulas(L);
  s.getRange('H1:I1').formulas = [['この組の枚', f.list]];
  s.getRange('H1').format.font.color = '#6b7280';
  const dv = s.getRange('B1').dataValidation;
  dv.clear();
  dv.rule = { list: { inCellDropDown: true, source: '=$I$1#' } };
  dv.errorAlert = { showAlert: false, style: 'Information', title: '', message: '' };
  s.getRange('B9:E24').numberFormat = Array(16).fill(Array(4).fill('#,##0.0#')); // 「#,##0.##」だと 20 が「20.」になる
  writePrintState(s);
}

/** 作廃の「作廃」・※未同期／要選択・Web の変更（印刷範囲の外）。printSheet.ts printStateFormulas */
function writePrintState(s: Excel.Worksheet) {
  const f = printStateFormulas(T_LEDGER);
  const c = PRINT_STATE_CELLS;
  s.getRange(c.state).formulas = [[f.state]];
  // 右端の G 列から右へ溢れると印刷範囲（A〜G）の外で切れた（「※未同期（系統」・11-19 jinwa-pc）→ 右揃えで左の空き列へ溢れさせる
  s.getRange(c.state).format.horizontalAlignment = 'Right';
  const v = s.getRange(c.void);
  v.formulas = [[f.void]];
  v.format.font.color = '#c62828';
  v.format.font.bold = true;
  v.format.font.size = 20;
  v.format.horizontalAlignment = 'Center';
  s.getRange(c.webLabel).values = [['Web の変更']];
  s.getRange(c.webLabel).format.font.color = '#6b7280';
  s.getRange(c.web).formulas = [[f.web]];
  s.getRange(c.web).format.font.color = PURPLE;
  s.getRange(c.web).format.font.bold = true;
}

/** 仮番の伝票だけ、紙に「仮番 仮-…（正式番号は後日）」の 1 行（printSheet.ts） */
function writeProvisionalLine(s: Excel.Worksheet) {
  const c = s.getRange(PROVISIONAL_PAPER_CELL);
  c.formulas = [[provisionalPaperFormula(T_LEDGER)]];
  c.format.font.bold = true;
}

/** 続き伝票の「n/N」と組の合計（printSheet.ts） */
function writePrintGroup(s: Excel.Worksheet) {
  const f = printGroupFormulas(T_LEDGER);
  s.getRange(PRINT_GROUP_CELLS.mark).formulas = [[f.mark]];
  s.getRange(PRINT_GROUP_CELLS.mark).format.horizontalAlignment = 'Right';
  s.getRange(PRINT_GROUP_CELLS.mark).format.font.bold = true;
  s.getRange(PRINT_GROUP_CELLS.total).formulas = [[f.total]];
  s.getRange(PRINT_GROUP_CELLS.total).format.horizontalAlignment = 'Right';
  s.getRange(PRINT_GROUP_CELLS.total).format.font.bold = true;
}

/** 前からある工作簿: 紙の式・n/N・版面（A4 横・1 枚）を今の形に書き直す（起動に 1 回） */
async function upgradePrint(_ctx: Excel.RequestContext, s: Excel.Worksheet) {
  s.getRange('C1:D1').clear('Contents'); // 前の版の「次の手書き仮番」（B1 の ▼ に隠れていた）→ 2 行目へ
  // 紙の式はすべて仮番でも引ける版（I2）に書き直す。前の版の式は B1 を直接引いていた
  writePrintBody(s);
  writeProvisionalLine(s);
  writePrintHead(s); // 前の版の ##### と 0 を直す
  writePrintGroup(s);
  printPage(s); // 前の版は A4 縦・列 70 で 2 枚に割れた → 毎回版面を今の形に
}

// 下ごしらえは 1 回だけ（同時に走ると同じ表を 2 回作って落ちる）
const setup = once(() => Excel.run(async (ctx) => {
  await ensure(ctx);
  // 前の版で列だけ足された台帳も 印刷時刻・記入時刻 を日時の書式と幅に（##### で読めなかった）。起動に 1 回だけ
  stampColumns(ctx.workbook.tables.getItem(T_LEDGER));
  await ctx.sync();
}));

async function run<T>(f: (ctx: Excel.RequestContext) => Promise<T>): Promise<T> {
  await setup();
  return Excel.run(async (ctx) => { await ensure(ctx); return f(ctx); });
}

function tableValues(t: Excel.Table) {
  const body = t.getDataBodyRange();
  body.load('values');
  return body;
}

/** 表の中身を差し替え（同じなら書かない・変わった行だけ・書く間は再計算を止める。tableWrite.ts・11-23 Mac 名簿 9007 行で固まる件） */
const replaceRows = replaceTableRows;

export class ExcelBook implements Book {
  onLedgerChanged(cb: () => void) { ledgerListener = cb; }

  async readLedger(): Promise<Row[]> {
    return run(async (ctx) => {
      const body = tableValues(ctx.workbook.tables.getItem(T_LEDGER));
      await ctx.sync();
      return body.values.map((v) => Object.fromEntries(LEDGER_COLUMNS.map((c, i) => [c, v[i]])) as Row);
    });
  }

  async appendRows(rows: Row[]) {
    if (!rows.length) return;
    await run(async (ctx) => {
      const t = ctx.workbook.tables.getItem(T_LEDGER);
      const body = tableValues(t);
      await ctx.sync();
      // 作った直後の空の 1 行目があればそこから使う
      const startBlank = body.values.length === 1 && body.values[0].every((x, i) => FORMULAS[LEDGER_COLUMNS[i]] || x === '');
      const vals = rows.map(ledgerValues);
      if (startBlank) {
        t.getDataBodyRange().getRow(0).formulas = [vals[0]];
        if (vals.length > 1) t.rows.add(undefined, vals.slice(1));
      } else {
        t.rows.add(undefined, vals);
      }
      await ctx.sync();
    });
  }

  /** 保存に失敗したファイル（その時の URL）。同じファイルでは自動保存をもう試さない */
  private saveFailedAt?: string;

  /**
   * 工作簿を上書き保存。保存できなかったら false（例外は呼び手 autoSave が受ける）。
   * 11-18 Mac 実機: 一度も保存していないブックで save すると「ダウンロード」フォルダへのアクセス許可の窓が出て、
   *  取消すと Excel が「自動回復を実行できません」。開単のたびに窓が出ないよう、保存先の無いブック・一度失敗した
   *  ファイルでは保存を呼ばず赤い帯だけ（大王が ⌘S で保存先を決めれば URL が変わり、また自動で保存する）。
   */
  async saveFile() {
    const url = String(Office.context.document?.url ?? '');
    if (!/[\\/]/.test(url) || this.saveFailedAt === url) return false;
    const ok = await this.saveNow().catch(() => false);
    if (!ok) this.saveFailedAt = url;
    return ok;
  }

  private async saveNow() {
    return Excel.run(async (ctx) => {
      ctx.workbook.save(Excel.SaveBehavior.save);
      await ctx.sync();
      try {
        ctx.workbook.load('isDirty');
        await ctx.sync();
        return !ctx.workbook.isDirty;
      } catch {
        return true; // isDirty が読めない古い Excel: save が通ったので保存できたとみなす
      }
    });
  }

  async applyChanges(ch: RowChange[]) {
    if (!ch.length) return;
    await run(async (ctx) => {
      const body = ctx.workbook.tables.getItem(T_LEDGER).getDataBodyRange();
      for (const c of ch) {
        for (const [k, v] of Object.entries(c.set)) {
          const j = LEDGER_COLUMNS.indexOf(k as LedgerColumn);
          if (j >= 0) body.getCell(c.idx, j).values = [[v ?? '']];
        }
        if (c.clearRed) for (const k of ['系統金額', '系統合計'] as LedgerColumn[]) body.getCell(c.idx, LEDGER_COLUMNS.indexOf(k)).format.fill.clear();
        for (const k of c.red ?? []) body.getCell(c.idx, LEDGER_COLUMNS.indexOf(k)).format.fill.color = RED;
        if (c.set.状態) paintState(body, c.idx, String(c.set.状態));
        if (c.set.最後の変更) { body.getCell(c.idx, LEDGER_COLUMNS.indexOf('最後の変更')).format.font.color = PURPLE; paintWeb(body, c.idx); }
      }
      await ctx.sync();
    });
  }

  /**
   * 1 枚の伝票の行を系統の中身で差し替え（Web で直された・拉回）。
   * 新しい行を先頭の旧行の位置へ入れてから旧行を後ろから消す（表が一瞬でも 0 行にならないように）
   */
  async replaceSlipRows(idx: number[], rows: Row[]) {
    if (!idx.length || !rows.length) return;
    await run(async (ctx) => {
      const t = ctx.workbook.tables.getItem(T_LEDGER);
      const at = Math.min(...idx);
      t.rows.add(at, rows.map(ledgerValues));
      for (const i of [...idx].sort((a, b) => b - a)) t.rows.getItemAt(i >= at ? i + rows.length : i).delete();
      await ctx.sync();
      const body = t.getDataBodyRange();
      for (let j = 0; j < rows.length; j++) {
        paintState(body, at + j, String(rows[j].状態 ?? ''));
        if (rows[j].最後の変更) { body.getCell(at + j, LEDGER_COLUMNS.indexOf('最後の変更')).format.font.color = PURPLE; paintWeb(body, at + j); }
      }
      await ctx.sync();
    });
  }

  /** 日が替わったら紫の底を消す（字の紫と「最後の変更」の文は残す）。塗る列だけ消すので状態の色・赤は消えない */
  async clearWebFill() {
    await run(async (ctx) => {
      const t = ctx.workbook.tables.getItem(T_LEDGER);
      for (const c of LEDGER_COLUMNS) if (!OWN_FILL.has(c)) t.columns.getItem(c).getDataBodyRange().format.fill.clear();
      await ctx.sync();
    });
  }

  async activeLedgerRow(): Promise<number | undefined> {
    return run(async (ctx) => {
      const body = ctx.workbook.tables.getItem(T_LEDGER).getDataBodyRange();
      body.load('rowIndex,rowCount');
      body.worksheet.load('name');
      const a = ctx.workbook.getActiveCell();
      a.load('rowIndex');
      a.worksheet.load('name');
      await ctx.sync();
      if (a.worksheet.name !== body.worksheet.name) return undefined;
      const i = a.rowIndex - body.rowIndex;
      return i >= 0 && i < body.rowCount ? i : undefined;
    });
  }

  /** 拉回の游標・時刻（_端末 B5:B6）・サーバーの日付と外した仮番（B10:B11・rollOff.ts）。書くのはこの面板だけ → 読んだ・書いた値を覚え、5 秒ごとに Excel を呼ばない（印刷画面の間も触らない） */
  private pullMark?: PullMark;

  async readPull(): Promise<PullMark> {
    if (this.pullMark) return { ...this.pullMark };
    return run(async (ctx) => {
      const s = ctx.workbook.worksheets.getItem(S_DEVICE);
      const r = s.getRange('B5:B6');
      const d = s.getRange('B10:B11');
      r.load('values');
      d.load('values');
      await ctx.sync();
      const v = (i: number) => String(r.values[i][0] ?? '').trim() || undefined;
      const day = String(d.values[0][0] ?? '').trim();
      const keep = String(d.values[1][0] ?? '').trim();
      this.pullMark = { cursor: v(0), okAt: v(1), serverDay: /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined, keepNos: keep ? keep.split(/\s+/) : [] };
      return { ...this.pullMark };
    });
  }

  async writePull(p: PullMark) {
    await run(async (ctx) => {
      const s = ctx.workbook.worksheets.getItem(S_DEVICE);
      s.getRange('B5:B6').numberFormat = [['@'], ['@']]; // 游標・時刻を数字・時刻に化けさせない
      s.getRange('A5:B6').values = [['Web 拉回の游標', p.cursor ?? ''], ['最後に取れた', p.okAt ?? '']];
      s.getRange('A10:B11').numberFormat = [['@', '@'], ['@', '@']];
      s.getRange('A10:B11').values = [['サーバーの日付', p.serverDay ?? ''], ['外した仮番', (p.keepNos ?? []).join(' ')]];
      await ctx.sync();
      this.pullMark = { cursor: p.cursor || undefined, okAt: p.okAt || undefined, serverDay: p.serverDay || undefined, keepNos: [...(p.keepNos ?? [])] };
    });
  }

  /**
   * 前日までの伝票の行を消す（rollOff.ts）。続いた行はまとめて 1 回で・下から・消す間は再計算を止める。
   * 全部消すときは 1 行目を空の行に戻して残す（表に行が 0 だと開単の書き込みが狂う・appendRows の startBlank）
   */
  async removeRows(idx: number[], log: string) {
    if (!idx.length) return;
    await run(async (ctx) => {
      const s = ctx.workbook.worksheets.getItem(S_DEVICE);
      s.getRange('A12:B12').numberFormat = [['@', '@']];
      s.getRange('A12:B12').values = [['前日までを外した', log]];
      await ctx.sync(); // 記録を先に残す（消すのが途中で落ちても何を消したか分かる）
      const t = ctx.workbook.tables.getItem(T_LEDGER);
      const body = t.getDataBodyRange();
      body.load('rowCount');
      await ctx.sync();
      const sorted = [...new Set(idx)].filter((i) => i >= 0 && i < body.rowCount).sort((a, b) => a - b);
      const all = sorted.length === body.rowCount;
      const runs: Array<[number, number]> = [];
      for (const i of all ? sorted.slice(1) : sorted) {
        const last = runs[runs.length - 1];
        if (last && last[1] === i - 1) last[1] = i; else runs.push([i, i]);
      }
      ctx.application.suspendApiCalculationUntilNextSync?.();
      for (const [a, b] of runs.reverse()) body.getRow(a).getResizedRange(b - a, 0).delete('Up');
      if (all) {
        const first = t.getDataBodyRange().getRow(0);
        first.formulas = [ledgerValues({} as Row)];
        first.format.fill.clear();
      }
      await ctx.sync();
    });
  }

  async readDevice() {
    return run(async (ctx) => {
      // B1 端末ID / B2 発行した場所・C2 発行した PC
      const id = ctx.workbook.worksheets.getItem(S_DEVICE).getRange('B1:C2');
      id.load('values');
      await ctx.sync();
      const cell = (r: number, c: number) => String(id.values[r][c] ?? '').trim() || undefined;
      return { deviceId: cell(0, 0), place: cell(1, 0), machine: cell(1, 1) };
    });
  }

  async writeDevice(deviceId: string, at?: Here) {
    await run(async (ctx) => {
      const s = ctx.workbook.worksheets.getItem(S_DEVICE);
      s.getRange('B1').values = [[deviceId]];
      s.getRange('B3').values = [[deviceMark(deviceId)]];
      if (at) s.getRange('B2:C2').values = [[at.place, at.machine]];
      await ctx.sync();
    });
  }

  async readCustomers(): Promise<CustomerCache[]> {
    return run(async (ctx) => {
      const body = tableValues(ctx.workbook.tables.getItem(T_CUSTOMERS));
      await ctx.sync();
      return body.values.filter((v) => v[1] !== '').map((v) => ({
        plateNo: String(v[0]), name: String(v[1]), id: Number(v[2]), region: String(v[3] ?? ''),
        salesTaxRate: v[4] === '' || v[4] == null ? null : Number(v[4]),
        idMissing: String(v[5] ?? '') === ID_MISSING || undefined,
      }));
    });
  }

  async writeCustomers(list: CustomerCache[], at: string) {
    await run(async (ctx) => {
      await replaceRows(ctx, T_CUSTOMERS, list.map((c) => [c.plateNo, c.name, c.id, c.region ?? '', c.salesTaxRate ?? '', c.idMissing ? ID_MISSING : '']), CUSTOMER_COLUMNS.length);
      writeCacheAt(ctx, 'customers', '名簿を取った時刻', at);
      await ctx.sync();
    });
  }

  async readProducts(): Promise<ProductCache[]> {
    return run(async (ctx) => {
      const body = tableValues(ctx.workbook.tables.getItem(T_PRODUCTS));
      await ctx.sync();
      return body.values.filter((v) => v[0] !== '').map((v) => ({ name: String(v[0]), unitPrice: Number(v[1]) || 0, dustRate: Number(v[2]) || 0, id: Number(v[3]), salePrice: v[5] === '' || v[5] == null ? null : Number(v[5]) }));
    });
  }

  async writeProducts(list: ProductCache[], at: string) {
    await run(async (ctx) => {
      await replaceRows(ctx, T_PRODUCTS, list.map((p) => [p.name, p.unitPrice, p.dustRate, p.id, at, p.salePrice ?? '']), PRODUCT_COLUMNS.length, undefined, [PRODUCT_COLUMNS.indexOf('取得時刻')]);
      writeCacheAt(ctx, 'products', '品目を取った時刻', at);
      await ctx.sync();
    });
  }

  async showPrint(slipNo: SlipKey) {
    await run(async (ctx) => {
      const s = ctx.workbook.worksheets.getItem(S_PRINT);
      s.getRange('B1').values = [[slipNo]];
      s.activate();
      await ctx.sync();
    });
  }
}

