/**
 * saleLedgerBook（Excel I/O）を、Mac Excel 16.118 で実測した癖をまねた偽の Excel で試す（2026-12-21・PR #52）:
 *   - 結合の address は左上の 1 セルだけ返る（L2:M3 でも「売鉄記録!L2」）。rowCount/columnCount と cellCount は正しい
 *   - テーブルのすぐ右の列へ書くと、テーブルがその列まで広がる
 *   - 隠した列をテーブルから外そうとすると FilteredRangeConflict（列を出してからなら通る）
 *   - シートを写すと写しが前に出て、隠すと隣のシートが前に出る
 *   - 書けないファイルは、1 回目の save だけ例外。2 回目からは「成功」・isDirty=false と返るのに、元のファイルには書かれていない
 *   - 読み取り専用で開いた本（ActiveX のある本は必ず）の save は例外にならず、別の場所の新しいファイルに書かれ、場所もそちらに変わる
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ID_HEADER, SALE_SHEET } from './saleLedger';

type Box = { r: number; c: number; rc: number; cc: number };
const colNo = (s: string) => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const letter = (c: number) => String.fromCharCode(65 + c);
const a1 = (b: Box) => `${letter(b.c)}${b.r + 1}:${letter(b.c + b.cc - 1)}${b.r + b.rc}`;
function box(a: string): Box {
  const w = /^([A-Z]+):([A-Z]+)$/.exec(a);
  if (w) return { r: 0, c: colNo(w[1]), rc: 1e6, cc: colNo(w[2]) - colNo(w[1]) + 1 };
  const m = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(a)!;
  const r = Number(m[2]) - 1; const c = colNo(m[1]);
  return { r, c, rc: (m[4] ? Number(m[4]) : r + 1) - r, cc: (m[3] ? colNo(m[3]) : c) - c + 1 };
}

class Sheet {
  merges: Box[] = []; tables: { name: string; b: Box }[] = []; vis = 'Visible'; hiddenCols: string[] = [];
  constructor(public name: string, public cells: unknown[][], public book: Book) {}
}
class Book {
  sheets: Sheet[] = []; active = ''; savedActive: string | undefined; props = new Map<string, string>();
  /** 結合の返し方を変える（読めない場合の試し） */
  mergeAreas = (all: Box[]) => all; resizeWorks = true;
  /** 保存できるか・まだ保存していない変更があるか */
  saveWorks = true; staysDirty = false; failNext = ''; dirty = false; saves = 0;
  /** 読み取り専用で開いた・いまの場所・保存すると行ってしまう別の場所 */
  readOnly = false; url = '/tmp/売鉄.xlsx'; savesTo = '';
  /** 番号を足すと元の表が変わる（試し） */
  breaksOnId = false;
}

function fake(book: Book) {
  const range = (s: Sheet, b: Box): any => ({
    load() {}, select() {},
    rowIndex: b.r, columnIndex: b.c, rowCount: b.rc, columnCount: b.cc,
    get address() { return `${s.name}!${a1(b)}`; },
    get values() { return Array.from({ length: b.rc }, (_, i) => Array.from({ length: b.cc }, (_x, j) => s.cells[b.r + i]?.[b.c + j] ?? '')); },
    get formulas() { return this.values; },
    get text() { return this.values.map((l: unknown[]) => l.map(String)); },
    set numberFormat(_v: unknown) {},
    get columnHidden() { return s.hiddenCols.includes(letter(b.c)); },
    set columnHidden(v: boolean) { s.hiddenCols = s.hiddenCols.filter((x) => x !== letter(b.c)).concat(v ? [letter(b.c)] : []); },
    set values(v: unknown[][]) {
      book.dirty = true;
      if (book.breaksOnId) s.cells[1][3] = 999;
      const blank = !s.cells.some((l) => String(l[b.c] ?? '') !== '');
      v.forEach((l, i) => l.forEach((x, j) => { (s.cells[b.r + i] ??= [])[b.c + j] = x; }));
      for (const t of s.tables) if (blank && b.c === t.b.c + t.b.cc && b.r >= t.b.r && b.r < t.b.r + t.b.rc) t.b = { ...t.b, cc: t.b.cc + 1 };
    },
    getMergedAreasOrNullObject() {
      const all = s.merges.filter((m) => m.r >= b.r && m.r < b.r + b.rc && m.c >= b.c && m.c < b.c + b.cc);
      const got = book.mergeAreas(all);
      return {
        load() {}, isNullObject: !all.length, cellCount: all.reduce((n, m) => n + m.rc * m.cc, 0),
        areas: { items: got.map((m) => ({ address: `${s.name}!${letter(m.c)}${m.r + 1}`, rowIndex: m.r, columnIndex: m.c, rowCount: m.rc, columnCount: m.cc })) },
      };
    },
  });
  const sheet = (s: Sheet): any => ({
    load() {}, isNullObject: false,
    get name() { return s.name; }, set name(n: string) { if (book.active === s.name) book.active = n; s.name = n; },
    set visibility(v: string) { s.vis = v; if (v === 'Hidden' && book.active === s.name) book.active = book.sheets.filter((x) => x.vis === 'Visible').at(-1)!.name; },
    activate() { book.active = s.name; },
    delete() { book.sheets = book.sheets.filter((x) => x !== s); if (book.active === s.name) book.active = book.sheets.at(-1)!.name; },
    copy() { const n = new Sheet(`${s.name} (2)`, s.cells.map((l) => l.slice()), book); book.sheets.push(n); book.active = n.name; return sheet(n); },
    getRange: (a: string) => range(s, box(a)),
    getUsedRange: () => range(s, { r: 0, c: 0, rc: s.cells.length, cc: 14 }),
    tables: {
      load() {},
      get items() { return s.tables.map((t) => ({ name: t.name, getRange: () => range(s, t.b), resize: (a: string) => {
        const to = box(a);
        for (let c = to.c + to.cc; c < t.b.c + t.b.cc; c++) if (s.hiddenCols.includes(letter(c))) throw new Error('FilteredRangeConflict');
        if (book.resizeWorks) t.b = to;
      } })); },
    },
  });
  const ctx: any = {
    sync: () => { if (book.failNext) { const code = book.failNext; book.failNext = ''; return Promise.reject({ code, message: 'x' }); } return Promise.resolve(); },
    workbook: {
      load() {}, name: '売鉄.xlsx', get isDirty() { return book.dirty; }, get readOnly() { return book.readOnly; },
      save() { book.saves++; if (book.savesTo) { book.url = book.savesTo; book.readOnly = false; } if (book.saveWorks) { book.savedActive = book.active; book.dirty = false; } else if (!book.staysDirty) { if (book.saves === 1) book.failNext = 'GeneralException'; book.dirty = false; } },
      worksheets: {
        getItem: (n: string) => sheet(book.sheets.find((s) => s.name === n)!),
        getItemOrNullObject: (n: string) => ({ isNullObject: !book.sheets.some((s) => s.name === n) }),
        getActiveWorksheet: () => sheet(book.sheets.find((s) => s.name === book.active)!),
      },
      properties: { custom: {
        getItemOrNullObject: (k: string) => ({ load() {}, isNullObject: !book.props.has(k), value: book.props.get(k) }),
        add: (k: string, v: string) => { book.props.set(k, v); },
      } },
    },
  };
  vi.stubGlobal('Excel', { run: (f: (c: any) => unknown) => f(ctx), WorksheetPositionType: { end: 'End' }, SheetVisibility: { hidden: 'Hidden' }, SaveBehavior: { save: 'Save' } });
  vi.stubGlobal('Office', { context: { requirements: { isSetSupported: () => true }, document: {
    url: book.url, // 開いた時のまま変わらない
    getFilePropertiesAsync(cb: (r: unknown) => void) { cb({ status: 'succeeded', value: { url: this.url && book.url } }); },
  } } });
}

const HEAD = ['日付', '品名', '空車重量', '総重量', '重量', 'ダスト引き', '正味重量', '単価(税抜き)', '単価(税込み)', '金額計', '列1', '会社名', '', '車両番号'];
const row = (company: string, plate: string) => ['2026/11/22', '新断', 100, 300, 200, 10, 190, 50, 55, 10450, '', company, '', plate];
/** 1 行目 表頭（L1:M1 結合）・2-3 行目 会社名を結合・4 行目 普通 */
function make(tableTo = 'K4') {
  const b = new Book();
  const s = new Sheet(SALE_SHEET, [HEAD.slice(), row('ダミー資源', '4149'), row('', '2471'), row('架空金属', '9')], b);
  s.merges = [box('L2:M3'), box('L1:M1')];
  s.tables = [{ name: 'テーブル5', b: box(`A1:${tableTo}`) }];
  b.sheets = [s, new Sheet('集計', [['x']], b)];
  b.active = SALE_SHEET;
  fake(b);
  return { b, s };
}
let n = 0;
// 「閉じてください」の後は送らせない印がモジュールに残る。Excel を開き直したのと同じに、毎回読み込み直す
let mod: typeof import('./saleLedgerBook');
beforeEach(async () => { vi.resetModules(); mod = await import('./saleLedgerBook'); });
const send = () => mod.readForSend(() => `id-${++n}`, () => undefined);
afterEach(() => vi.unstubAllGlobals());

describe('結合した会社名（契約 §6）', () => {
  it('address が左上しか返らなくても、結合の 2 行目に会社名が入る', async () => {
    make();
    const r = await send();
    expect(r.built.rows.map((x) => [x.excelRow, x.companyName])).toEqual([[2, 'ダミー資源'], [3, 'ダミー資源'], [4, '架空金属']]);
  });
  it.each([
    ['大きさが左上だけ', (all: Box[]) => all.map((m) => ({ ...m, rc: 1, cc: 1 }))],
    ['一部だけ返る', (all: Box[]) => all.slice(1)],
    ['中身が空で返る', () => []],
    ['大きさが無い', (all: Box[]) => all.map((m) => ({ ...m, rc: undefined as unknown as number }))],
  ])('結合を読み切れない（%s）ときは、何も書かずに止める', async (_n, f) => {
    const { b, s } = make();
    b.mergeAreas = f;
    await expect(send()).rejects.toThrow(/結合したセル/);
    await expect(send()).rejects.toBeInstanceOf(mod.NotSent);
    expect(b.sheets).toHaveLength(2);
    expect(s.cells[0][14]).toBeUndefined();
    expect(b.savedActive).toBeUndefined();
  });
  it('結合が無い表は、そのまま送れる', async () => {
    const { s } = make();
    s.merges = [];
    expect((await send()).built.rows.map((x) => x.companyName)).toEqual(['ダミー資源', null, '架空金属']);
  });
});

describe('番号の列はテーブルの外', () => {
  it.each(['N4', 'K4'])('テーブルが A1:%s: 準備の前後で範囲が同じ・番号は O 列に残る', async (to) => {
    const { s } = make(to);
    await send();
    expect(a1(s.tables[0].b)).toBe(`A1:${to}`);
    expect(s.cells[0][14]).toBe(ID_HEADER);
    expect(s.cells.slice(1).every((l) => String(l[14]).startsWith('id-'))).toBe(true);
    expect(s.hiddenCols).toContain('O');
  });
  it('範囲を戻せなければ、保存せずに止める', async () => {
    const { b } = make('N4');
    b.resizeWorks = false;
    await expect(send()).rejects.toThrow(/保存していません/);
    await expect(send()).rejects.toThrow(/保存していません/); // もう一度押しても、壊れたまま保存・送信しない
    expect(b.saves).toBe(0);
  });
});

describe('準備の後も、見ていたシートのまま', () => {
  it.each([SALE_SHEET, '集計'])('%s を見ていたら、そのまま・保存したときの前のシートも同じ', async (name) => {
    const { b } = make();
    b.active = name;
    await send();
    expect(b.active).toBe(name);
    expect(b.savedActive).toBe(name);
  });
});

describe('番号がファイルに残るまで送らない（Codex P1・2026-12-21）', () => {
  it.each([['保存が例外（Mac 実測）', false], ['例外は出ないが未保存のまま', true]])('保存に失敗したら（%s）、もう一度押しても送らない。2 回目の「成功」は当てにならない', async (_n, stays) => {
    const { b } = make();
    b.saveWorks = false;
    b.staysDirty = stays;
    await expect(send()).rejects.toThrow(/名前を付けて保存/);
    await expect(send()).rejects.toThrow(/名前を付けて保存/);
    expect(b.savedActive).toBeUndefined();
  });
  it('保存の時だけセル編集中だったら、もう一度押せば保存してから同じ番号で送る', async () => {
    const { b, s } = make();
    const wb = (globalThis as any).Office.context.document;
    Object.defineProperty(wb, 'url', { configurable: true, get: () => { Object.defineProperty(wb, 'url', { value: '/tmp/売鉄.xlsx' }); b.failNext = 'InvalidOperationInCellEditMode'; return '/tmp/売鉄.xlsx'; } });
    await expect(send()).rejects.toMatchObject({ code: 'InvalidOperationInCellEditMode' });
    b.saves = 0; b.savedActive = undefined; // 1 回目の save は Excel に届いていない
    const r = await send();
    expect(b.saves).toBe(1);
    expect(r.built.rows.map((x) => x.clientId)).toEqual(s.cells.slice(1).map((l) => l[14]));
  });
  it('まだ名前の無いファイルは、名前を付けて保存すれば同じ窓のまま送れる', async () => {
    const { b } = make();
    const doc = (globalThis as any).Office.context.document;
    doc.url = '';
    await expect(send()).rejects.toThrow(/まだ保存されていない/);
    doc.url = '/tmp/売鉄.xlsx';
    await send();
    expect(b.saves).toBe(1);
  });
  it('変更の無いブックは保存し直さない', async () => {
    const { b } = make();
    await send();
    await send();
    expect(b.saves).toBe(1);
  });
  it('番号を足して元の表が変わったら、もう一度押しても保存・送信しない', async () => {
    const { b } = make();
    b.breaksOnId = true;
    await expect(send()).rejects.toThrow(/元の表が変わりました/);
    await expect(send()).rejects.toThrow(/元の表が変わりました/);
    expect(b.saves).toBe(0);
  });
});

describe('別の場所に保存されたら送らない（2026-12-21 実測）', () => {
  const COPY = '/Users/me/Library/Containers/com.microsoft.Excel/Data/Documents/売鉄.xlsx';
  it('読み取り専用で開いた本は、何も書かず・保存せずに止める。手で保存した後も、開き直すまで送らない', async () => {
    const { b, s } = make();
    const cells = JSON.stringify(s.cells);
    b.readOnly = true; b.savesTo = COPY;
    await expect(send()).rejects.toThrow(/読み取り専用.*Windows の Excel で元のブック/);
    expect([b.saves, b.sheets.length, b.props.size, JSON.stringify(s.cells), b.dirty]).toEqual([0, 2, 0, cells, false]);
    b.readOnly = false; b.url = COPY;
    await expect(send()).rejects.toThrow(/読み取り専用/);
    expect(b.saves).toBe(0);
  });
  it('準備の済んだ本でも、読み取り専用で新しい行があれば書かずに止める。書くものが無ければ送れる', async () => {
    const { b, s } = make();
    await send();
    b.readOnly = true; b.savesTo = COPY;
    expect((await send()).built.rows).toHaveLength(3);
    s.cells.push(row('架空商会', '1'));
    await expect(send()).rejects.toThrow(/読み取り専用/);
    expect(s.cells[4][14]).toBeUndefined();
    expect(b.saves).toBe(1);
  });
  it('読み取り専用と分からないまま別の場所に保存されたら、送らず、場所と「使わないで」を出す。もう一度押しても送らない', async () => {
    const { b } = make();
    b.savesTo = COPY;
    const e = await send().catch((x) => x);
    expect(e).toBeInstanceOf(mod.NotSent);
    for (const w of ['送っていません', COPY, '使わないでください', 'Windows の Excel で元のブック']) expect(e.message).toContain(w);
    await expect(send()).rejects.toThrow(/別の場所に保存/);
    expect(b.saves).toBe(1);
  });
  it.each([
    ['同じ', '/Users/me/売鉄.xlsx', '/Users/me/売鉄.xlsx'],
    ['Mac file: と %', '/Users/me/売鉄 1.xlsx', 'file:///Users/me/%E5%A3%B2%E9%89%84%201.xlsx'],
    ['Mac file://localhost', '/Users/me/a.xlsx', 'file://localhost/Users/me/a.xlsx'],
    ['Mac 濁点の分け方', '/Users/me/データ.xlsx', '/Users/me/データ.xlsx'.normalize('NFD')],
    ['Windows 逆斜線と file:', 'C:\\売鉄\\台帳.xlsm', 'file:///C:/%E5%A3%B2%E9%89%84/%E5%8F%B0%E5%B8%B3.xlsm'],
    ['Windows 大文字小文字', 'C:\\Data\\A.xlsm', 'c:\\data\\a.XLSM'],
    ['Windows 共有フォルダー', '\\\\srv\\share\\a.xlsm', 'file://srv/share/a.xlsm'],
    ['名前に % がある', 'C:\\a\\100%.xlsm', 'C:/a/100%.xlsm'],
    ['OneDrive https の %', 'https://x-my.sharepoint.com/personal/u/Documents/%E5%A3%B2.xlsm', 'https://x-my.sharepoint.com/personal/u/Documents/売.xlsm?web=1'],
    ['OneDrive フォルダー → https', 'C:\\Users\\me\\OneDrive\\売.xlsm', 'https://d.docs.live.net/abc/%E5%A3%B2.xlsm'],
  ])('同じ場所の書き方違いは止めない: %s', async (_n, from, to) => {
    const { b } = make();
    b.url = from; b.savesTo = to;
    expect((await send()).built.rows).toHaveLength(3);
  });
  it.each([
    ['同じ名前・別のフォルダー', 'C:\\売鉄\\台帳.xlsm', 'C:\\Users\\me\\Documents\\台帳.xlsm'],
    ['同じフォルダー・別の名前', '/a/台帳.xlsm', '/a/台帳 (1).xlsm'],
    ['https から手元へ', 'https://d.docs.live.net/abc/a.xlsm', '/Users/me/Documents/a.xlsm'],
    ['https の別の名前', '/a/a.xlsm', 'https://d.docs.live.net/abc/b.xlsm'],
  ])('別の場所は止める: %s', async (_n, from, to) => {
    const { b } = make();
    b.url = from; b.savesTo = to;
    await expect(send()).rejects.toThrow(/別の場所に保存/);
  });
  it.each([['例外', () => { throw new Error('x'); }], ['失敗', (cb: (r: unknown) => void) => cb({ status: 'failed' })]])('場所を聞けない Excel（%s）では document.url で比べ、普通の保存を止めない', async (_n, f) => {
    make();
    (globalThis as any).Office.context.document.getFilePropertiesAsync = f;
    expect((await send()).built.rows).toHaveLength(3);
  });
});

describe('ブックの種類が分かるまで始めない（Codex P2・2026-12-21）', () => {
  it('セル編集中で読めない間は理由を出して待ち、読めてから決める', async () => {
    make();
    const run = (globalThis as any).Excel.run;
    let fails = 2;
    (globalThis as any).Excel.run = (f: unknown) => (fails-- > 0 ? Promise.reject({ code: 'InvalidOperationInCellEditMode' }) : run(f));
    const said: string[] = [];
    expect(await mod.waitSaleBook((why) => said.push(why), 0)).toBe(true);
    expect(said).toEqual(['セルを編集中です（Enter で確定すると始まります）', 'セルを編集中です（Enter で確定すると始まります）']);
  });
  it('伝票台帳があれば開単のブック', async () => {
    const { b } = make();
    b.sheets.push(new Sheet('伝票台帳', [['x']], b));
    expect(await mod.waitSaleBook(() => undefined, 0)).toBe(false);
  });
});
