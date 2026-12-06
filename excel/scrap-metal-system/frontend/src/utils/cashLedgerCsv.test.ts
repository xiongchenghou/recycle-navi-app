import { describe, it, expect } from 'vitest';
import { ledgerToCsv, ledgerCsvFileName, formatCsvDateTime, LEDGER_CSV_HEADERS, ledgerDaySummary, ledgerDaySummaryToCsv, ledgerCsvDateCells } from './cashLedgerCsv';
import type { LedgerBundle } from '../api/cashManagement';
import type { CashLedgerEntry } from '../types';

function entry(patch: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-06-07',
    slipId: 100,
    slipNo: 45871,
    customerName: '福井',
    plateNo: '1111',
    amount: 67500,
    operatorName: '塚田 龍偉',
    // ⚠️ 実データは ISO + マイクロ秒（後端の LocalDateTime のまま）。
    // 作り物を「きれいな形」で書いていたせいで、本番の形を最初に見落とした
    confirmedAt: '2026-06-07T08:14:27.032451',
    daySeq: 1,
    itemSummary: 'アルミサッシ',
    paymentMethod: 'CASH',
    ...patch,
  };
}

describe('ledgerToCsv — 列見出し', () => {
  // 大王が Excel 側で作った関数や並べ替えがこの文言に依存しうる
  it('見出しは逐字で固定（気軽に変えない）', () => {
    expect(LEDGER_CSV_HEADERS.join(',')).toBe(
      // ⚠️ 2026-09-17 に末尾へ「調整」を 1 列足した（扣税・裁定 49-3）。
      //    足すのは<b>末尾だけ</b> —— 間へ挿すと、大王が Excel 側で作った関数や
      //    並べ替えが黙ってずれる。
      // ⚠️ 2026-09-27 に末尾へ「登録番号」を足した（大王「法人客户一定要带上登録番号」）。同じく末尾だけ
      // ⚠️ 2026-10-12 に末尾へ取引の 5 列（大王「一次交易分好几单…csv却看不出来」）。同じく末尾だけ
      // ⚠️ 2026-11-10 に先頭の「日付」を「年,月,日」の 3 列へ（大王「年，月，日，各占一列，便利统计」・旧 Excel 出納帳と同じ形）
      '年,月,日,当日,伝票No,摘要,車号,支払,支払状況,借方金額,貸方金額,差引残高,担当者,記帳日時,調整,登録番号,取引まとめ,取引の枚数,取引合計,印紙代,実支払額'
    );
  });

  // ⚠️ この describe には「当日」列の**値**を見る主張が 1 本も無く、
  //    値をフラットな通し番号に変えても門禁が全部緑のまま通った（2026-08-14 実測で発覚）。
  //    見出しだけ固定して中身を見ない、が一番危ない形。
  it('「当日」列は日付ごとに 1 から振り直す（画面の日付グループと 1 行ずつ一致）', () => {
    // 範囲表示では画面が日付グループごとに番号を振り直す。フラットに通し番号を振ると
    // 「2026-08-11 の 5 件目」のような**その日には存在しない番号**が出る。
    const rows = [
      entry({ id: 1, entryDate: '2026-08-14', slipNo: 90032 }),
      entry({ id: 2, entryDate: '2026-08-14', slipNo: 90031 }),
      entry({ id: 3, entryDate: '2026-08-11', slipNo: 90026 }),
      entry({ id: 4, entryDate: '2026-08-11', slipNo: 90027 }),
      entry({ id: 5, entryDate: '2026-08-14', slipNo: 90033 }),
    ];
    const cols = ledgerToCsv(rows, () => null)
      .replace('\ufeff', '')
      .trimEnd()
      .split('\r\n')
      .slice(1)
      .map((l) => l.split(',').slice(0, 5));

    expect(cols).toEqual([
      ['8', '8', '14', '1', '90032'],
      ['8', '8', '14', '2', '90031'],
      ['8', '8', '11', '1', '90026'], // ← 日付が変われば 1 に戻る
      ['8', '8', '11', '2', '90027'],
      ['8', '8', '14', '3', '90033'], // ← 元の日付の続きから
    ]);
  });

  it('単日なら素直に 1..N（後端の daySeq は使わない — あれは伝票の連番で欠番が出る）', () => {
    const rows = [
      entry({ id: 1, slipNo: 1, daySeq: 3 }),
      entry({ id: 2, slipNo: 2, daySeq: 7 }),
      entry({ id: 3, slipNo: 3, daySeq: 9 }),
    ];
    const nos = ledgerToCsv(rows, () => null)
      .replace('\ufeff', '')
      .trimEnd()
      .split('\r\n')
      .slice(1)
      .map((l) => l.split(',')[3]);
    expect(nos).toEqual(['1', '2', '3']);
  });

  it('1行目が見出し、以降 1行 = 1伝票', () => {
    const csv = ledgerToCsv([entry(), entry({ id: 2, slipNo: 45872 })], () => null);
    const lines = csv.replace('﻿', '').trimEnd().split('\r\n');
    expect(lines[0]).toBe(LEDGER_CSV_HEADERS.join(','));
    expect(lines).toHaveLength(3);
  });
});

describe('ledgerToCsv — Excel で開いたときに壊れないこと', () => {
  it('BOM 付き UTF-8（無いと Excel が日本語を化けさせる）', () => {
    expect(ledgerToCsv([entry()], () => null).startsWith('﻿')).toBe(true);
  });

  it('改行は CRLF、末尾にも改行を置く', () => {
    const csv = ledgerToCsv([entry()], () => null);
    expect(csv.endsWith('\r\n')).toBe(true);
    expect(csv.includes('\n\n')).toBe(false);
    // LF 単独が混ざっていないこと
    expect(csv.replace(/\r\n/g, '').includes('\n')).toBe(false);
  });

  // 品名に「、」は入るが「,」も将来入りうる。引用しないと列がずれる
  it('カンマを含む値は引用符で囲む', () => {
    const csv = ledgerToCsv([entry({ customerName: '田中,工業' })], () => null);
    expect(csv).toContain('"田中,工業 アルミサッシ 仕入"');
  });

  it('二重引用符は二重にしてエスケープする（RFC4180）', () => {
    const csv = ledgerToCsv([entry({ customerName: '山田"商店"' })], () => null);
    expect(csv).toContain('"山田""商店"" アルミサッシ 仕入"');
  });

  it('改行を含む値も引用する（備考由来で混入しうる）', () => {
    const csv = ledgerToCsv([entry({ operatorName: '塚田\n龍偉' })], () => null);
    expect(csv).toContain('"塚田\n龍偉"');
  });

  it('CR 単独も引用の対象（見落とすと列がずれる）', () => {
    const csv = ledgerToCsv([entry({ plateNo: '11\r11' })], () => null);
    expect(csv).toContain('"11\r11"');
  });
});

describe('ledgerToCsv — 中身', () => {
  it('摘要は顧客名 + 品目 + 仕入（画面と同じ形）', () => {
    const csv = ledgerToCsv([entry({ customerName: '田中工業', itemSummary: '雑線B、F線' })], () => null);
    expect(csv).toContain('田中工業 雑線B、F線 仕入');
  });

  it('登録番号は末尾の列: 法人は番号・個人は空欄（摘要は変えない）', () => {
    const csv = ledgerToCsv([
      entry({ customerName: '株式会社クールズ', invoiceRegistration: 'T1234567890123' }),
      entry({ customerName: '山田太郎', invoiceRegistration: null }),
    ], () => null);
    const rows = csv.replace('﻿', '').trimEnd().split('\r\n').slice(1).map((l) => l.split(','));
    expect(rows[0][15]).toBe('T1234567890123');
    expect(rows[0][5]).not.toContain('T1234567890123');
    expect(rows[1][15]).toBe('');
    expect(rows[1]).toHaveLength(LEDGER_CSV_HEADERS.length);
  });

  it('現金は支払状況を空にする（渡した瞬間に完了しているので状態が無い）', () => {
    const csv = ledgerToCsv([entry({ paymentMethod: 'CASH' })], () => null);
    const row = csv.replace('﻿', '').trimEnd().split('\r\n')[1].split(',');
    expect(row[7]).toBe('現金');
    expect(row[8]).toBe('');
  });

  it('月結の未払は支払状況に出る', () => {
    const csv = ledgerToCsv(
      [entry({ paymentMethod: 'MONTHLY', payableStatus: 'UNPAID' })],
      () => null
    );
    const row = csv.replace('﻿', '').trimEnd().split('\r\n')[1].split(',');
    expect(row[7]).toBe('月結');
    expect(row[8]).toBe('未払');
  });

  it('借方は常に空（仕入では構造的に発生しないが、列は帳簿どおり残す）', () => {
    const csv = ledgerToCsv([entry()], () => null);
    const row = csv.replace('﻿', '').trimEnd().split('\r\n')[1].split(',');
    expect(row[9]).toBe('');
    expect(row[10]).toBe('67500');
  });

  // 画面と CSV で残高を別々に数えると、必ずどこかで食い違う
  it('差引残高は呼び出し側（＝画面と同じ計算）から受け取る', () => {
    const csv = ledgerToCsv([entry({ id: 7 })], (e) => (e.id === 7 ? -67500 : null));
    expect(csv).toContain(',-67500,');
  });

  it('残高が無い行（非対象・検索中など）は空欄にする', () => {
    const csv = ledgerToCsv([entry()], () => null);
    const row = csv.replace('﻿', '').trimEnd().split('\r\n')[1].split(',');
    expect(row[11]).toBe('');
  });

  // entryDate(帳簿の日) と confirmedAt(記帳した瞬間) は食い違う。
  // 6/7 の帳簿を 8/4 に記帳できるので、両方を別の列で持つ
  it('帳簿日と記帳日時を両方出す（並べ替えても行が自立するように）', () => {
    const csv = ledgerToCsv([entry({ entryDate: '2026-06-07', confirmedAt: '2026-08-04T19:01:32.123456' })], () => null);
    const row = csv.replace('﻿', '').trimEnd().split('\r\n')[1].split(',');
    expect(row.slice(0, 3)).toEqual(['8', '6', '7']);
    expect(row[13]).toBe('2026-08-04 19:01:32');
  });

  describe('ledgerCsvDateCells — 帳簿の日を年（令和）・月・日の 3 欄へ', () => {
    it('2026-09-01 → 8,9,1（旧 Excel 出納帳と同じ・月日に 0 を付けない）', () => {
      expect(ledgerCsvDateCells('2026-09-01')).toEqual(['8', '9', '1']);
      expect(ledgerCsvDateCells('2026-12-31')).toEqual(['8', '12', '31']);
    });
    it('令和元年の境（2019-05-01 → 1・2019-04-30 は令和でないので原文のまま）', () => {
      expect(ledgerCsvDateCells('2019-05-01')).toEqual(['1', '5', '1']);
      expect(ledgerCsvDateCells('2019-04-30')).toEqual(['2019-04-30', '', '']);
    });
    it('空・読めない値は捨てずに年の欄へ（列はずらさない）', () => {
      expect(ledgerCsvDateCells(null)).toEqual(['', '', '']);
      expect(ledgerCsvDateCells('きのう')).toEqual(['きのう', '', '']);
    });
  });

  describe('formatCsvDateTime — Excel が日時として読める形にする', () => {
    it('ISO + マイクロ秒を「日付 時刻」へ（本番データはこの形）', () => {
      expect(formatCsvDateTime('2026-06-07T08:14:27.032451')).toBe('2026-06-07 08:14:27');
    });

    it('すでに空白区切りならそのまま', () => {
      expect(formatCsvDateTime('2026-06-07 08:14:27')).toBe('2026-06-07 08:14:27');
    });

    // 同じ分に複数記帳される日があるので、秒を切ると順序が消える
    it('秒は残す', () => {
      expect(formatCsvDateTime('2026-06-07T08:14:27')).toContain(':27');
    });

    it('空は空', () => {
      expect(formatCsvDateTime(null)).toBe('');
      expect(formatCsvDateTime('')).toBe('');
    });

    it('読めない値は捨てずにそのまま返す（黙って消すより目に見えるほうがよい）', () => {
      expect(formatCsvDateTime('きのう')).toBe('きのう');
    });
  });

  it('明細が空の行でも摘要は「仕入」で埋まる（無地の行を作らない）', () => {
    const csv = ledgerToCsv([entry({ itemSummary: null })], () => null);
    expect(csv).toContain('福井 仕入');
  });

  it('0件でも見出しだけの正しい CSV になる', () => {
    const csv = ledgerToCsv([], () => null);
    expect(csv).toBe('﻿' + LEDGER_CSV_HEADERS.join(',') + '\r\n');
  });
});

describe('ledgerCsvFileName', () => {
  it('単日は 1 つの日付', () => {
    expect(ledgerCsvFileName('2026-08-08')).toBe('出納帳_2026-08-08.csv');
    expect(ledgerCsvFileName('2026-08-08', null)).toBe('出納帳_2026-08-08.csv');
  });

  it('from と to が同じなら単日扱い', () => {
    expect(ledgerCsvFileName('2026-08-08', '2026-08-08')).toBe('出納帳_2026-08-08.csv');
  });

  it('期間は両端を書く', () => {
    expect(ledgerCsvFileName('2026-08-01', '2026-08-31')).toBe('出納帳_2026-08-01_2026-08-31.csv');
  });
});


describe('🔴 1 回の取引と印紙代（大王 2026-10-12 草稿 8KscRGhP7uAtguVQ8jX5qw）', () => {
  // 拆单 2 枚（3 万＋2.5 万＝5.5 万・頭に ¥200）、単独の現金 6 万（¥200）、月結 9 万（印紙 0）
  const rows = [
    entry({ id: 1, slipNo: 101, amount: 30000 }), entry({ id: 2, slipNo: 102, amount: 25000 }),
    entry({ id: 3, slipNo: 103, amount: 60000 }), entry({ id: 4, slipNo: 104, amount: 90000 }),
  ];
  const b = (ledgerId: number, headSlipId: number, size: number, total: number, stamp: number, pay = 'CASH'): [number, LedgerBundle] =>
    [ledgerId, { ledgerId, slipId: ledgerId * 10, paymentMethod: pay, headSlipId, bundleSize: size, bundleTotal: total, stampDeduction: stamp }];
  const bundles = new Map([b(1, 10, 2, 55000, 200), b(2, 10, 2, 55000, 0), b(3, 30, 1, 60000, 200), b(4, 40, 1, 90000, 0, 'MONTHLY')]);

  it('同じ取引の伝票は同じ「取引まとめ」、印紙代は頭の行だけ、実支払額＝貸方−印紙', () => {
    const lines = ledgerToCsv(rows, () => null, bundles).trim().split('\r\n').slice(1).map(l => l.split(',').slice(-5));
    expect(lines).toEqual([
      ['T01', '2', '55000', '200', '29800'],
      ['T01', '2', '55000', '0', '25000'],
      ['T02', '1', '60000', '200', '59800'],
      ['T03', '1', '90000', '0', '90000'],
    ]);
  });

  it('取引が取れなかった行は 5 列とも空欄（推測で埋めない）', () => {
    const last = ledgerToCsv([rows[0]], () => null).trim().split('\r\n')[1].split(',').slice(-5);
    expect(last).toEqual(['', '', '', '', '']);
  });

  it('当日の締め: 取引 3 回・伝票 4 枚・印紙 2 回 ¥400・現金の実支払額は月結を除く', () => {
    const sum = ledgerDaySummary(rows, bundles);
    expect(sum).toEqual({ transactions: 3, slips: 4, credit: 205000, stampCount: 2, stampTotal: 400, cashActual: 114600, missing: 0 });
    const csv = ledgerDaySummaryToCsv(sum, '2026-10-12');
    expect(csv).toContain('印紙代の回数,2');
    expect(csv).toContain('印紙代合計,400');
    expect(csv).toContain('実支払額合計（現金）,114600');
  });
});
