/**
 * 「売鉄記録」のある工作簿を読む・隠し列に行の番号を書く（裁定 307・大王 11-21「加；动营业中的文件，加之前先备份；只加列，原列和公式不动」）。
 *
 * 原の列（A:N）とその式には一字も書かない。書くのは
 *   - 初回だけ: 売鉄記録の写しを隠しシートに作り、元と一字一字比べてから、O 列の表頭に ID_HEADER を書いて O 列を隠す
 *   - 毎回: O 列（隠し）に番号の無い行の番号・文書属性に本の ID（無いときだけ）
 * 番号の列はテーブルの外に置く（すぐ右へ書くと Excel がテーブルを広げるので、書いた後に元の範囲へ戻す）。準備の後は見ていたシートへ戻す。
 * 番号を書いたらすぐ保存する。保存できなければ送らない（保存せずに閉じられると、次は全部の行が新しい番号になり、
 * 前に送った行が全部「消えた」扱いになる）。
 */
import { ID_HEADER, SALE_SHEET, buildRows, fillMerged, findHeader, mergedAreas, type Built } from './saleLedger';

/** 送れない理由（面板がそのまま出す） */
export class NotSent extends Error {}

const S_LEDGER = '伝票台帳';
const LAST_COL = 'N';
const ID_COL = 'O';
const PROP_ID = 'recycleNaviSaleBookId';
const PROP_AT = 'recycleNaviSaleBookIdAt';

const supported = (v: string) => {
  try { return !!Office.context.requirements?.isSetSupported?.('ExcelApi', v); } catch { return false; }
};

const cellEditing = (e: unknown) => (e as { code?: string } | null)?.code === 'InvalidOperationInCellEditMode';

/** Excel の例外 → 店員向けの言い方（セル編集中は押し直せば通る） */
export function excelReason(e: unknown): string {
  if (cellEditing(e)) return 'セルを編集中です（Enter で確定してから押してください）';
  return `Excel を読めませんでした: ${(e as Error)?.message ?? e}`;
}

/**
 * このブックは売鉄記録のブックか（売鉄記録があり、開単の伝票台帳が無い）。
 * 読めない間（セル編集中など）は理由を onWait で出して待つ。読めないのを「違う」と見なすと、売鉄のブックに開単の台帳を作ってしまう
 */
export async function waitSaleBook(onWait: (why: string) => void, everyMs = 1000): Promise<boolean> {
  for (;;) {
    try {
      return await Excel.run(async (ctx) => {
        const s = ctx.workbook.worksheets.getItemOrNullObject(SALE_SHEET);
        const l = ctx.workbook.worksheets.getItemOrNullObject(S_LEDGER);
        await ctx.sync();
        return !s.isNullObject && l.isNullObject;
      });
    } catch (e) {
      onWait(cellEditing(e) ? 'セルを編集中です（Enter で確定すると始まります）' : excelReason(e));
      await new Promise((r) => setTimeout(r, everyMs));
    }
  }
}

/**
 * いまのファイルの場所。document.url は面板を開いた時のまま変わらないことがあるので、Excel に聞き直す。聞けないときだけ document.url。
 */
function bookUrl(): Promise<string> {
  const doc = Office.context.document;
  const fallback = () => String(doc?.url ?? '');
  return new Promise((ok) => {
    const t = setTimeout(() => ok(fallback()), 3000);
    const done = (u?: string) => { clearTimeout(t); ok(u || fallback()); };
    try { doc.getFilePropertiesAsync((r) => done(r?.value?.url)); } catch { done(); }
  });
}

/** 画面に出す場所（file: と %E3… をほどく） */
export function showPlace(url: string): string {
  let s = url.trim();
  if (/^(file|https?):/i.test(s)) {
    if (/^http/i.test(s)) s = s.replace(/[?#].*$/, '');
    try { s = decodeURIComponent(s); } catch { /* % をそのまま使った名前 */ }
  }
  return s.replace(/^file:\/\/(localhost)?(?=\/)/i, '').replace(/^file:(?=\/\/)/i, '').replace(/^\/(?=[A-Za-z]:[\\/])/, '');
}

/**
 * 保存の前後で同じファイルか。書き方の違い（file:・逆斜線・%・大文字小文字・濁点の分け方）は同じと見る。
 * PC の OneDrive フォルダーから開くと、途中で https の場所に変わることがある。同じ名前なら同じファイル（逆向きは別の場所への保存）
 */
export function samePlace(before: string, after: string): boolean {
  const key = (u: string) => showPlace(u).normalize('NFC').replace(/\\/g, '/').toLowerCase();
  const a = key(before); const b = key(after);
  if (a === b) return true;
  const web = (k: string) => /^https?:/.test(k);
  const name = (k: string) => k.slice(k.lastIndexOf('/') + 1);
  return !web(a) && web(b) && name(a) === name(b);
}

/** 文書属性の本の ID（まだ無ければ空）。「前回」を出すためだけ */
export async function readBookId(): Promise<string> {
  try {
    return await Excel.run(async (ctx) => {
      const p = ctx.workbook.properties.custom.getItemOrNullObject(PROP_ID);
      p.load('value');
      await ctx.sync();
      return p.isNullObject ? '' : String(p.value ?? '');
    });
  } catch {
    return '';
  }
}

export interface Read {
  built: Built;
  workbookId: string;
  workbookIdWrittenAt?: string;
  workbookName?: string;
  /** 初回の準備をしたか（写し・隠し列） */
  prepared: boolean;
  /** 今回書いた番号の数 */
  wroteIds: number;
}

const READ_ONLY = '読み取り専用で開いているブックです。何も書かず、送っていません。このブックは保存せずに閉じ、'
  + 'Windows の Excel で元のブックを開いて送ってください（ほかの人が開いているときは、閉じてもらってから開き直してください）';

/** 番号を書いたが、まだ保存を試せていない（セル編集中・名前の無いファイル）。押し直しで保存から続ける */
let unsaved = false;

/** このブックを開き直すまで送れない理由（番号を書いた後の確かめ・保存の失敗）。押し直しで確かめを飛ばして保存・送信しない */
let mustClose = '';

/**
 * 表を最後まで読み、要れば準備と番号の書き込みをし、保存まで済ませる。読み切れない・準備できない・保存できないときは NotSent。
 * onStep: 初回の準備中の表示（「コピーをくらべています」）
 */
export async function readForSend(newId: () => string, onStep: (s: string) => void): Promise<Read> {
  if (!supported('1.13')) throw new NotSent('この Excel が古く、表を最後まで読めません（Microsoft 365 の Excel で開いてください）');
  if (mustClose) throw new NotSent(mustClose);
  const stop = (why: string) => { mustClose = why; return new NotSent(why); };
  return Excel.run(async (ctx) => {
    const ws = ctx.workbook.worksheets.getItem(SALE_SHEET);
    const used = ws.getUsedRange(true);
    used.load('rowIndex,rowCount');
    await ctx.sync();
    const last = used.rowIndex + used.rowCount; // 1 始まりの最後の行
    const body = ws.getRange(`A1:${LAST_COL}${last}`);
    body.load('values,text');
    const idCol = ws.getRange(`${ID_COL}1:${ID_COL}${last}`);
    idCol.load('values');
    const merged = body.getMergedAreasOrNullObject();
    merged.load('cellCount,areas/items/rowIndex,areas/items/columnIndex,areas/items/rowCount,areas/items/columnCount');
    const tables = ws.tables;
    tables.load('items/name');
    const active = ctx.workbook.worksheets.getActiveWorksheet();
    active.load('name');
    const props = ctx.workbook.properties.custom;
    const pid = props.getItemOrNullObject(PROP_ID);
    const pat = props.getItemOrNullObject(PROP_AT);
    pid.load('value'); pat.load('value');
    ctx.workbook.load('name,readOnly');
    await ctx.sync();

    // 読み切れない結合を「結合なし」と見なすと、会社名の抜けた行が黙って送られる
    const areas = merged.isNullObject ? [] : mergedAreas(merged.cellCount, merged.areas.items);
    if (!areas) throw new NotSent('結合したセルを読み切れませんでした。会社名が抜けたまま送ることになるので止めました');
    const values = fillMerged(body.values as unknown[][], areas);
    const texts = fillMerged(body.text as string[][], areas);
    if (values.length !== last) throw new NotSent('表を最後まで読めませんでした。途中まで送ると、読めなかった行が「消えた」と扱われるので止めました');
    const header = findHeader(values);
    if (!('cols' in header)) throw new NotSent(`売鉄記録の表頭が見つかりません（${header.missing.join('・')}）`);
    const ids = (idCol.values as unknown[][]).map((l) => String(l[0] ?? ''));

    const tableRanges = async () => {
      const rs = tables.items.map((t) => { const r = t.getRange(); r.load('address'); return r; });
      await ctx.sync();
      return rs.map((r) => r.address.replace(/^.*!/, ''));
    };
    const tablesBefore = await tableRanges();

    // 読み取り専用のまま保存すると、Mac は断りなく別の場所へ書き、元のファイルには番号が残らない（2026-12-21 実測。ActiveX のある本は必ずこの開き方になり、
    // 別の場所の方はボタンが消える）。書く前に止める。その後に手で保存した写しへ書かないよう、開き直すまで。書くものが無ければそのまま送れる
    const writable = () => { if (ctx.workbook.readOnly) throw stop(READ_ONLY); };

    let prepared = false;
    let before = '';
    if (ids[header.row] !== ID_HEADER) {
      if (ids.some((v) => v.trim() !== '')) throw new NotSent(`右端（${ID_COL} 列）に何か入っています。${ID_COL} 列を空けてから押してください`);
      writable();
      if (!supported('1.10')) throw new NotSent('この Excel が古く、コピーが作れません');
      onStep('コピーをくらべています');
      const now = new Date();
      const p = (n: number) => String(n).padStart(2, '0');
      const copy = ws.copy(Excel.WorksheetPositionType.end);
      copy.name = `売鉄記録_控え_${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}${p(now.getHours())}${p(now.getMinutes())}`;
      const a = ws.getRange(`A1:${LAST_COL}${last}`); a.load('formulas');
      const b = copy.getRange(`A1:${LAST_COL}${last}`); b.load('formulas');
      await ctx.sync();
      before = JSON.stringify(a.formulas);
      if (before !== JSON.stringify(b.formulas)) {
        copy.delete();
        ctx.workbook.worksheets.getItem(active.name).activate();
        await ctx.sync();
        throw new NotSent('コピーが元と合いません。売鉄記録には何も書いていません');
      }
      copy.visibility = Excel.SheetVisibility.hidden;
      // 写すと写しが前に出て、隠すと隣のシートが前に出る。見ていたシートへ戻す（選んでいた所はシートごとに残る）
      ctx.workbook.worksheets.getItem(active.name).activate();
      onStep('番号の列を足しています');
      const h = ws.getRange(`${ID_COL}${header.row + 1}`);
      h.numberFormat = [['@']];
      h.values = [[ID_HEADER]];
      ws.getRange(`${ID_COL}:${ID_COL}`).columnHidden = true;
      ids[header.row] = ID_HEADER;
      prepared = true;
    }

    const built = buildRows({ values, texts, header, ids, firstRow: 1, newId });
    if (built.idWrites.length || pid.isNullObject || !String(pid.value ?? '')) writable();
    for (const w of built.idWrites) {
      const c = ws.getRange(`${ID_COL}${w.index + 1}`);
      c.numberFormat = [['@']];
      c.values = [[w.id]];
    }
    let workbookId = pid.isNullObject ? '' : String(pid.value ?? '');
    let writtenAt = pat.isNullObject ? undefined : String(pat.value ?? '') || undefined;
    const newBook = !workbookId;
    if (newBook) {
      workbookId = newId();
      writtenAt = new Date().toISOString();
      props.add(PROP_ID, workbookId);
      props.add(PROP_AT, writtenAt);
    }
    if (prepared || built.idWrites.length || newBook) {
      unsaved = true;
      mustClose = '番号の列を足している途中で止まりました。保存していません。Excel を保存せずに閉じてください';
      await ctx.sync().catch((e) => {
        if (cellEditing(e)) mustClose = ''; // 何も書かれていない
        throw e;
      });
      const grown = (await tableRanges()).map((a, i) => a !== tablesBefore[i]);
      if (grown.some(Boolean)) {
        // 隠した列はテーブルから外せない（FilteredRangeConflict・Mac 実測）。いったん出し、外してから元の隠し方へ戻す
        const col = ws.getRange(`${ID_COL}:${ID_COL}`); col.load('columnHidden');
        await ctx.sync();
        const hidden = col.columnHidden;
        col.columnHidden = false;
        tables.items.forEach((t, i) => { if (grown[i]) t.resize(tablesBefore[i]); });
        col.columnHidden = hidden;
        const same = await tableRanges().then((now) => now.every((a, i) => a === tablesBefore[i]), () => false);
        if (!same) throw stop('番号の列が表（テーブル）の中に入ってしまいました。保存していません。Excel を保存せずに閉じてください');
      }
      if (prepared) {
        // 足した後も A:N は一字も変わっていないこと（変わっていたら保存せず止める・写しは残す）
        const after = ws.getRange(`A1:${LAST_COL}${last}`); after.load('formulas');
        await ctx.sync();
        if (JSON.stringify(after.formulas) !== before) throw stop('番号の列を足したら元の表が変わりました。保存していません。Excel を保存せずに閉じてください');
      }
      mustClose = '';
    }
    if (unsaved) {
      // 番号がファイルに残ってから送る（上の説明）
      const url = await bookUrl();
      if (!/[\\/]/.test(url)) throw new NotSent('まだ保存されていないファイルです。名前を付けて保存してから押してください');
      // 書けないファイルでは、1 回目の save だけ例外になり、2 回目からは元のファイルに書かれていないのに成功と返る（isDirty も false）。
      // しかも錠が外れると元のファイルが消える（どちらも Mac 実測。消えるのは手で ⌘S しても同じ）。
      // だから一度でも失敗したら、開き直すまで送らない
      const failed = () => stop('ファイルに保存できませんでした。閉じる前に「名前を付けて保存」で残してください（そのまま閉じるとブックが消えることがあります）。残したファイルを開き直してから押してください');
      ctx.workbook.save(Excel.SaveBehavior.save);
      await ctx.sync().catch((e) => { throw cellEditing(e) ? e : failed(); });
      ctx.workbook.load('isDirty');
      await ctx.sync().catch(() => undefined);
      if (ctx.workbook.isDirty) throw failed();
      const now = await bookUrl();
      if (!samePlace(url, now)) {
        throw stop(`元のファイルではなく、別の場所に保存されました。送っていません。\n保存された場所: ${showPlace(now)}\n`
          + 'このファイルはボタンなどが欠けていることがあるので、使わないでください。このブックを閉じ、Windows の Excel で元のブックを開いて送ってください');
      }
      unsaved = false;
    }
    return { built, workbookId, workbookIdWrittenAt: writtenAt, workbookName: ctx.workbook.name, prepared, wroteIds: built.idWrites.length };
  });
}

/** その行へ光標を移す（「行へ」） */
export async function goRow(row: number) {
  await Excel.run(async (ctx) => {
    const ws = ctx.workbook.worksheets.getItem(SALE_SHEET);
    ws.activate();
    ws.getRange(`A${row}:${LAST_COL}${row}`).select();
    await ctx.sync();
  });
}
