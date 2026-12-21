import { describe, expect, it } from 'vitest';
import {
  ID_HEADER, LEDGER_START, buildRows, excelDate, fillMerged, findHeader, normHeader, failureOf, summarize, readNumber,
  type Header,
} from './saleLedger';

/** 表頭（店の xlsm と同じ並び・A:N）。会社名・車号は仮 */
const HEAD = ['日付', '品名', '空車重量', '総重量', '重量', 'ダスト引き', '正味重量', '単価(税抜き)', '単価(税込み)', '金額計', '会社名', '車両番号', '列1', ''];
/** 2026-11-05 の Excel 日付の通し番号（1900 年方式） */
const D1105 = 46331;

function sheet(rows: unknown[][]) {
  return [['売鉄記録', '', '', '', '', '', '', '', '', '', '', '', '', ''], HEAD, ...rows];
}
function header(values: unknown[][]): Header {
  const h = findHeader(values);
  if (!('cols' in h)) throw new Error('表頭が無い');
  return h;
}

describe('表頭', () => {
  it('全角の括弧・空白の揺れを同じ名前に', () => {
    expect(normHeader(' 単価（税抜き） ')).toBe('単価(税抜き)');
    expect(normHeader('単価 (税込み)')).toBe('単価(税込み)');
  });
  it('上の方の行から表頭の行を探し、名前で列を引く（列の順に頼らない）', () => {
    const h = header(sheet([]));
    expect(h.row).toBe(1);
    expect(h.cols.date).toBe(0);
    expect(h.cols.companyName).toBe(10);
    expect(h.cols.unitPriceExTax).toBe(7);
    expect(Object.keys(h.cols)).toHaveLength(12); // 列1 は送らない
  });
  it('要る列が無ければ名前を挙げて返す（送らない）', () => {
    expect(findHeader([['日付', '品名', '会社名']])).toEqual({ missing: ['正味重量', '単価(税抜き)'] });
  });
});

describe('日付', () => {
  it('Excel の通し番号 → YYYY-MM-DD', () => {
    expect(excelDate(D1105)).toBe('2026-11-05');
    expect(excelDate(D1105 + 0.75)).toBe('2026-11-05'); // 時刻つき
  });
  it('文字の日付（年まであるものだけ）', () => {
    expect(excelDate('2026/11/5')).toBe('2026-11-05');
    expect(excelDate('2026-11-05')).toBe('2026-11-05');
    expect(excelDate('2026年11月5日')).toBe('2026-11-05');
    expect(excelDate('11/5')).toBeNull(); // 年が無い＝読めない（補わない）
    expect(excelDate('2026/13/40')).toBeNull();
    expect(excelDate('')).toBeNull();
  });
});

describe('数', () => {
  it('数はそのまま・丸めない。空は null。読めない文字は null と元の文字', () => {
    expect(readNumber(15230.5, '15,230.5')).toEqual({ n: 15230.5 });
    expect(readNumber('', '')).toEqual({ n: null });
    expect(readNumber('15,230', '15,230')).toEqual({ n: 15230 }); // 文字の書式の数
    expect(readNumber('15,23O', '15,23O')).toEqual({ n: null, raw: '15,23O' });
    expect(readNumber('#VALUE!', '#VALUE!')).toEqual({ n: null, raw: '#VALUE!' });
    expect(readNumber(0, '0')).toEqual({ n: 0 }); // 0 と空は別
  });
});

describe('合併セル', () => {
  it('合併の範囲は左上の値で埋める（会社名を 3 行で 1 つ書いた形）', () => {
    const v = [['A', 'x'], ['', 'y'], ['', 'z']];
    expect(fillMerged(v, [{ row: 0, col: 0, rowCount: 3, colCount: 1 }])).toEqual([['A', 'x'], ['A', 'y'], ['A', 'z']]);
  });
  describe('L:M をまたぐ合併 14 か所: 会社名は入り、車番には入らない', () => {
    const line = (l: string, m: string, n: string) => [D1105, '鉄くず', 1000, 3000, 2000, 20, 1980, 50, 55, 99000, '', l, m, n];
    const sent = (values: unknown[][], areas: Parameters<typeof fillMerged>[1]) => {
      const v = fillMerged(values, areas);
      const r = buildRows({ values: v, texts: v.map((l) => l.map(String)), header: header(v), ids: v.map((_, i) => `id${i}`), firstRow: 1, newId: () => 'x' });
      return r.rows.map((x) => [x.companyName, x.plateNo ?? null]);
    };
    const spots = Array.from({ length: 14 }, (_, i) => i);

    it('店のブックの形（L＝会社名・M＝車両番号・同じ行の横の合併）', () => {
      const head = [...HEAD.slice(0, 10), '列1', '会社名', '車両番号', ''];
      // 合併の行と普通の行を 1 行おきに
      const body = spots.flatMap((i) => [line(`仮商事${i}`, '', ''), line('仮金属', `41${i}`, '')]);
      const areas = spots.map((i) => ({ row: 1 + i * 2, col: 11, rowCount: 1, colCount: 2 }));
      expect(sent([head, ...body], areas)).toEqual(spots.flatMap((i) => [[`仮商事${i}`, null], ['仮金属', `41${i}`]]));
    });
    it('別の形（M は空・N＝車両番号・2 行にまたがる合併）', () => {
      const head = [...HEAD.slice(0, 10), '列1', '会社名', '', '車両番号'];
      const body = spots.flatMap((i) => [line(`仮商事${i}`, '', `52${i}`), line('', '', `53${i}`)]);
      const areas = spots.map((i) => ({ row: 1 + i * 2, col: 11, rowCount: 2, colCount: 2 }));
      expect(sent([head, ...body], areas)).toEqual(spots.flatMap((i) => [[`仮商事${i}`, `52${i}`], [`仮商事${i}`, `53${i}`]]));
    });
  });
  it('表の外にはみ出した範囲は無視', () => {
    expect(fillMerged([['A']], [{ row: 0, col: 0, rowCount: 5, colCount: 3 }])).toEqual([['A']]);
  });
});

describe('行を組む', () => {
  const row = (d: unknown, company = '仮商事', product = '鉄くず') =>
    [d, product, 1000, 3000, 2000, 20, 1980, 50, 55, 99000, company, '品川 100 あ 12-34', 'メモ', ''];
  let n = 0;
  const newId = () => `new-${++n}`;
  const texts = (v: unknown[][]) => v.map((l) => l.map((c) => String(c)));

  it('起点より前の行は送らない・空の行は番号を振らない・scope.to は読めた最大の日付', () => {
    n = 0;
    const values = sheet([
      row(D1105 - 30),          // 10/06 → 送らない
      row(D1105),               // 11/05
      ['', '', '', '', '', '', '', '', '', 0, '', '', '', ''], // 式の 0 だけ＝空
      row(D1105 + 3),           // 11/08
    ]);
    const r = buildRows({ values, texts: texts(values), header: header(values), ids: ['', '', 'a', 'b', '', 'c'], firstRow: 1, newId });
    expect(r.rows.map((x) => x.clientId)).toEqual(['b', 'c']);
    expect(r.rows[0]).toMatchObject({ excelRow: 4, date: '2026-11-05', companyName: '仮商事', netWeight: 1980, unitPriceExTax: 50, amount: 99000 });
    expect(r.rows[0]).not.toHaveProperty('alignment');
    expect(r.rows[0]).not.toHaveProperty('rawText');
    expect(r.scope).toEqual({ from: LEDGER_START, to: '2026-11-08' });
    expect(r.idWrites).toEqual([]);
    expect(r.old).toBe(1);
  });

  it('番号の無い行・重なった番号（行のコピー）は新しい番号を振って書き戻す（最初の行は元のまま）', () => {
    n = 0;
    const values = sheet([row(D1105), row(D1105), row(D1105)]);
    const r = buildRows({ values, texts: texts(values), header: header(values), ids: ['', '', '', 'dup', 'dup'], firstRow: 1, newId });
    expect(r.rows.map((x) => x.clientId)).toEqual(['new-1', 'dup', 'new-2']);
    expect(r.idWrites).toEqual([{ index: 2, id: 'new-1' }, { index: 4, id: 'new-2' }]);
  });

  it('日付の読めない行も送る（後端が DATE_UNREADABLE で返す）・元の文字は rawText に', () => {
    n = 0;
    const values = sheet([row('11月5日')]);
    const r = buildRows({ values, texts: texts(values), header: header(values), ids: ['', '', 'a'], firstRow: 1, newId });
    expect(r.rows[0]).toMatchObject({ clientId: 'a', date: '11月5日', rawText: { date: '11月5日' } });
    expect(r.scope).toEqual({ from: LEDGER_START, to: LEDGER_START }); // 読めた日付が無い → 起点の日だけ
  });

  it('読めない数は null と rawText（字段名で）', () => {
    n = 0;
    const bad = row(D1105); bad[3] = '15,23O';
    const values = sheet([bad]);
    const r = buildRows({ values, texts: texts(values), header: header(values), ids: ['', '', 'a'], firstRow: 1, newId });
    expect(r.rows[0]).toMatchObject({ grossWeight: null, rawText: { grossWeight: '15,23O' } });
  });

  it('表頭より上と表頭の行は送らない', () => {
    n = 0;
    const values = sheet([]);
    const r = buildRows({ values, texts: texts(values), header: header(values), ids: ['', ID_HEADER], firstRow: 1, newId });
    expect(r.rows).toEqual([]);
  });
});

describe('結果の言い方', () => {
  const rows = new Map([['a', 412], ['b', 415], ['c', 420], ['d', 430]]);
  const zero = { accepted: 0, unchanged: 0, changed: 0, added: 0, suspectDeleted: 0, ignoredBlank: 0 };
  it('要確認が無ければ緑・変わった行（CHANGED）は要確認に数えない', () => {
    const s = summarize({ snapshotId: 's', counts: { accepted: 318, unchanged: 311, changed: 2, added: 3, suspectDeleted: 0, ignoredBlank: 2 }, rejected: [], groups: [], review: [{ clientId: 'd', reason: 'CHANGED' }] }, rows);
    expect(s.kind).toBe('ok');
    expect(s.review).toEqual([]);
  });
  it('要確認・消えた行・送れなかった行に行番号と理由', () => {
    const s = summarize({
      snapshotId: 's', counts: { accepted: 318, unchanged: 311, changed: 2, added: 3, suspectDeleted: 1, ignoredBlank: 0 },
      rejected: [{ clientId: 'c', reason: 'DATE_UNREADABLE' }],
      groups: [],
      review: [{ clientId: 'a', reason: 'IDENTITY_CHANGED' }, { clientId: 'b', reason: 'CONTENT_MISMATCH' }],
    }, rows);
    expect(s.kind).toBe('review');
    expect(s.review).toEqual([
      { excelRow: 412, text: '412 行 日付・会社・品名が変わった' },
      { excelRow: 415, text: '415 行 並びがずれたかも' },
    ]);
    expect(s.deleted).toBe(1);
    expect(s.reviewCount).toBe(3);
    expect(s.rejected).toEqual([{ excelRow: 420, text: '420 行 日付が読めません' }]);
  });
  it('送れなかった行だけでも緑にしない', () => {
    const s = summarize({ snapshotId: 's', counts: zero, rejected: [{ clientId: null, reason: 'NO_CLIENT_ID' }], groups: [], review: [] }, rows);
    expect(s.kind).toBe('review');
    expect(s.rejected).toEqual([{ excelRow: undefined, text: '行の番号がありません' }]);
  });
  it('写し（WORKBOOK_COPY）は何も処理していない', () => {
    const s = summarize({ snapshotId: 's', counts: zero, rejected: [], groups: [], review: [{ clientId: null, reason: 'WORKBOOK_COPY' }] }, rows);
    expect(s.kind).toBe('copy');
  });
});

describe('送れなかったとき', () => {
  it('401/403 はログイン・409 は待って自動でもう一度・5xx と通信失敗は同じ番号でもう一度・400 は送らない', () => {
    expect(failureOf({ status: 401 })).toBe('login');
    expect(failureOf({ status: 403 })).toBe('login');
    expect(failureOf({ status: 409 })).toBe('busy');
    expect(failureOf({ status: 502 })).toBe('net');
    expect(failureOf(new TypeError('Failed to fetch'))).toBe('net');
    expect(failureOf({ status: 400 })).toBe('bad');
  });
});
