import { describe, it, expect } from 'vitest';
import {
  LEDGER_COLUMNS,
  visibleLedgerColumns,
  ledgerColSpan,
  isRunningTotalMeaningful,
  ledgerRunningCellValue,
  formatLedgerTitle,
} from './cashLedgerColumns';

/**
 * 出納帳テーブルの列構成の契約。
 *
 * このページには描画テストが無いので、ここで守れるのは「意図した並び」だけ。
 * JSX の並びがこれとずれていれば画面は壊れるが、それはこのテストでは捕まらない
 * （cashLedgerColumns.ts の冒頭に同じ断りを書いてある）。
 */
describe('出納帳テーブルの列構成', () => {
  describe('崩してはいけない並び', () => {
    it('支払の直後は必ず金額 — その行が当日の清算に入るかを決める列なので、金額から離さない', () => {
      const ids = LEDGER_COLUMNS.map((c) => c.id);
      const payIdx = ids.indexOf('paymentMethod');
      const amountIdx = ids.indexOf('amount');
      expect(payIdx).toBeGreaterThanOrEqual(0);
      expect(amountIdx).toBe(payIdx + 1);
    });

    it('現金累計は必ず存在する — 最終行が式の帯の「− 現金伝票」と一致することが締めの検算', () => {
      expect(LEDGER_COLUMNS.some((c) => c.id === 'runningTotal')).toBe(true);
    });

    it('現金累計は金額の直後 — 足した元と結果を並べて読む', () => {
      const ids = LEDGER_COLUMNS.map((c) => c.id);
      expect(ids.indexOf('runningTotal')).toBe(ids.indexOf('amount') + 1);
    });

    it('列 ID に重複が無い', () => {
      const ids = LEDGER_COLUMNS.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
    });
  });

  describe('幅', () => {
    it('幅を指定しない列は顧客名だけ — 残り幅を吸う列が 2 つあると配分が読めなくなる', () => {
      const flexible = LEDGER_COLUMNS.filter((c) => !c.width);
      expect(flexible.map((c) => c.id)).toEqual(['customerName']);
    });

    it('単日の固定幅合計は 728px — 1440・サイドバー展開の 1184px に対し顧客名へ 456px 残る', () => {
      const px = (w?: string) => (w ? Number(w.replace('w-', '')) * 4 : 0);
      const total = visibleLedgerColumns(false).reduce((s, c) => s + px(c.width), 0);
      expect(total).toBe(728);
    });

    it('期間表示は日付 96px が増えて 824px', () => {
      const px = (w?: string) => (w ? Number(w.replace('w-', '')) * 4 : 0);
      const total = visibleLedgerColumns(true).reduce((s, c) => s + px(c.width), 0);
      expect(total).toBe(824);
    });
  });

  describe('表示モードによる出し分け', () => {
    it('日付は期間表示のときだけ出る', () => {
      expect(visibleLedgerColumns(false).some((c) => c.id === 'entryDate')).toBe(false);
      expect(visibleLedgerColumns(true).some((c) => c.id === 'entryDate')).toBe(true);
    });

    it('colSpan は単日 9 / 期間 10 — 日付グループ見出しが跨ぐ数', () => {
      expect(ledgerColSpan(false)).toBe(9);
      expect(ledgerColSpan(true)).toBe(10);
    });

    it('狭い画面で隠れる列も colSpan には数える（display:none で DOM には在る）', () => {
      const hidden = LEDGER_COLUMNS.filter((c) => c.hideBelow);
      expect(hidden.map((c) => c.id)).toEqual(['operatorName']);
      expect(ledgerColSpan(false)).toBe(visibleLedgerColumns(false).length);
    });
  });

  describe('現金累計が意味を持つ並び', () => {
    it('確認時刻は昇順・降順どちらでも意味がある（値は同じ時間軸で計算済み。基準点が変わるだけ）', () => {
      expect(isRunningTotalMeaningful('confirmedAt', 'asc')).toBe(true);
      expect(isRunningTotalMeaningful('confirmedAt', 'desc')).toBe(true);
    });

    it('金額順・顧客名順などでは向きに関係なく増減がばらばらになる（時間軸ではないため）', () => {
      for (const key of ['amount', 'customerName', 'slipNo', 'plateNo', 'paymentMethod', 'operatorName']) {
        expect(isRunningTotalMeaningful(key, 'asc')).toBe(false);
        expect(isRunningTotalMeaningful(key, 'desc')).toBe(false);
      }
    });
  });
});

describe('formatLedgerTitle — 表の見出しに日付を出す', () => {
  it('単日は「年月日(曜)」まで出す（全画面にすると他に日付が無くなるため）', () => {
    // 2026-08-08 は土曜（Python の datetime で確認済み — 思い込みで書かない）
    expect(formatLedgerTitle('2026-08-08')).toBe('出納帳 2026年8月8日(土)');
  });

  it('from と to が同じ日なら単日と同じ表記', () => {
    expect(formatLedgerTitle('2026-08-08', '2026-08-08')).toBe('出納帳 2026年8月8日(土)');
  });

  it('同じ年の期間は右側の年を省く', () => {
    expect(formatLedgerTitle('2026-08-01', '2026-08-08')).toBe('出納帳 8/1〜8/8');
  });

  it('年をまたぐ期間は両側に年を出す（省くとどちらの年か読めない）', () => {
    expect(formatLedgerTitle('2025-12-28', '2026-01-05')).toBe('出納帳 2025/12/28〜2026/1/5');
  });

  // 範囲モードへ切り替えた直後、dateTo が空になる瞬間がある
  it('dateTo が空文字なら「開いたまま」を示す', () => {
    expect(formatLedgerTitle('2026-08-01', '')).toBe('出納帳 2026/8/1〜');
  });

  it.each([
    ['未指定', undefined],
    ['null', null],
    ['空文字', ''],
    ['壊れた文字列', 'きのう'],
    ['区切りが違う', '2026/08/08'],
    ['存在しない日', '2026-02-31'],
  ])('from が %s なら日付を名乗らない（嘘の日付を出すよりは無いほうがまし）', (_label, raw) => {
    expect(formatLedgerTitle(raw as string | null | undefined)).toBe('出納帳');
  });

  it('曜日は自前配列（Node の ICU 版で (金) と 金 が揺れるため）— 7 日連続で確認', () => {
    const expected = ['(土)', '(日)', '(月)', '(火)', '(水)', '(木)', '(金)'];
    for (let i = 0; i < 7; i++) {
      const d = String(1 + i).padStart(2, '0');
      expect(formatLedgerTitle(`2026-08-${d}`)).toContain(expected[i]);
    }
  });
});

/* ========================================================================
 *  並び替え（B-3/B-4）
 * ===================================================================== */

import {
  parseLedgerSort,
  serializeLedgerSort,
  resolveLedgerSort,
  sortLedger,
  filterLedger,
  LEDGER_DEFAULT_SORT,
  LEDGER_SORT_STORAGE_KEY,
} from './cashLedgerColumns';
import type { CashLedgerEntry } from '../types';

const entry = (over: Partial<CashLedgerEntry>): CashLedgerEntry =>
  ({
    id: 1,
    slipNo: 90001,
    customerName: '甲',
    plateNo: '1234',
    paymentMethod: 'CASH',
    amount: 1000,
    entryDate: '2026-08-01',
    confirmedAt: '2026-08-01T09:00:00',
    operatorName: 'A',
    ...over,
  }) as CashLedgerEntry;

describe('parseLedgerSort — 壊れた記憶は黙って既定へ', () => {
  it('正常値はそのまま返す（roundtrip）', () => {
    const v = { key: 'amount', dir: 'desc' } as const;
    expect(parseLedgerSort(serializeLedgerSort(v))).toEqual(v);
  });

  it.each([
    ['null', null],
    ['空文字', ''],
    ['壊れJSON', '{key:'],
    ['未知キー', '{"key":"hacker","dir":"asc"}'],
    ['未知dir', '{"key":"amount","dir":"sideways"}'],
    ['配列', '[1,2]'],
    ['数値', '42'],
    ['dir欠落', '{"key":"amount"}'],
    ['key欠落', '{"dir":"asc"}'],
    ['keyが数値', '{"key":7,"dir":"asc"}'],
  ])('%s → 既定（例外を投げない）', (_label, raw) => {
    expect(parseLedgerSort(raw)).toEqual(LEDGER_DEFAULT_SORT);
  });

  it('記憶キーは v1 — 形を変えるときは版を上げて旧値を黙って捨てる', () => {
    expect(LEDGER_SORT_STORAGE_KEY).toBe('cash-ledger-sort-v1');
  });
});

describe('resolveLedgerSort — 単日モードの entryDate は表示だけ既定へ落とす', () => {
  it('単日 + entryDate → 既定（矢印もクリック対象も無い状態で固まらせない）', () => {
    expect(resolveLedgerSort({ key: 'entryDate', dir: 'desc' }, false)).toEqual(LEDGER_DEFAULT_SORT);
  });

  it('範囲 + entryDate → 記憶した並びのまま', () => {
    expect(resolveLedgerSort({ key: 'entryDate', dir: 'desc' }, true)).toEqual({
      key: 'entryDate',
      dir: 'desc',
    });
  });

  it('entryDate 以外のキーはモードに関係なく素通し', () => {
    expect(resolveLedgerSort({ key: 'amount', dir: 'desc' }, false)).toEqual({
      key: 'amount',
      dir: 'desc',
    });
  });
});

describe('sortLedger — entryDate（日付順）', () => {
  const rows = [
    entry({ id: 1, entryDate: '2026-08-03', confirmedAt: '2026-08-03T10:00:00' }),
    entry({ id: 2, entryDate: '2026-08-01', confirmedAt: '2026-08-01T15:00:00' }),
    entry({ id: 3, entryDate: '2026-08-01', confirmedAt: '2026-08-01T09:00:00' }),
    entry({ id: 4, entryDate: '2026-08-02', confirmedAt: '2026-08-02T12:00:00' }),
  ];

  it('昇順: 日付順、同日内は時刻の昇順（タイブレーカ必須 — 入力順で揺らさない）', () => {
    expect(sortLedger(rows, 'entryDate', 'asc').map((e) => e.id)).toEqual([3, 2, 4, 1]);
  });

  it('降順: 日も同じ日の中の時刻も dir に追従する（大王の裁定 2026-08-21・既定desc化に合わせて改定。'
    + 'グループの並びだけ新しい順で中身が古い順のままという非対称を避ける）', () => {
    expect(sortLedger(rows, 'entryDate', 'desc').map((e) => e.id)).toEqual([1, 4, 2, 3]);
  });

  it('元配列を破壊しない', () => {
    const before = rows.map((e) => e.id);
    sortLedger(rows, 'entryDate', 'desc');
    expect(rows.map((e) => e.id)).toEqual(before);
  });
});

describe('sortLedger — confirmedAt（時刻順、既定キー）', () => {
  const rows = [
    entry({ id: 1, confirmedAt: '2026-08-01T09:00:00' }),
    entry({ id: 2, confirmedAt: '2026-08-02T15:00:00' }),
    entry({ id: 3, confirmedAt: '2026-08-01T20:00:00' }),
  ];

  it('昇順: 日をまたいでもグローバルな時系列で並ぶ', () => {
    expect(sortLedger(rows, 'confirmedAt', 'asc').map((e) => e.id)).toEqual([1, 3, 2]);
  });

  it('降順: 最新が最上段（既定の並び）', () => {
    expect(sortLedger(rows, 'confirmedAt', 'desc').map((e) => e.id)).toEqual([2, 3, 1]);
  });
});

describe('filterLedger — 伝票No・顧客名・車号で絞る', () => {
  const rows = [
    entry({ id: 1, slipNo: 90001, customerName: '富山繫', plateNo: '1188' }),
    entry({ id: 2, slipNo: 90002, customerName: '東光金属', plateNo: '9979' }),
  ];
  it('顧客名の部分一致', () => {
    expect(filterLedger(rows, '東光').map((e) => e.id)).toEqual([2]);
  });
  it('空白だけの検索は全件', () => {
    expect(filterLedger(rows, '  ')).toHaveLength(2);
  });
  it('品目は既定では探さない（/cash/old の表は今までどおり）・includeItems で探す（/ledger 改版）', () => {
    const withItems = [
      entry({ id: 3, slipNo: 90003, customerName: '山田', plateNo: '0001', itemSummary: '銅線、真鍮' }),
      entry({ id: 4, slipNo: 90004, customerName: '佐藤', plateNo: '0002', itemSummary: 'アルミ缶' }),
    ];
    expect(filterLedger(withItems, '真鍮')).toEqual([]);
    expect(filterLedger(withItems, '真鍮', { includeItems: true }).map((e) => e.id)).toEqual([3]);
  });
});

describe('ledgerRunningCellValue — 差引残高のマス（裁定 179）', () => {
  it('時刻順の現金行は数を出す', () => {
    expect(ledgerRunningCellValue(-12000, true)).toBe(-12000);
  });
  it('非現金の行（累計 null）は「—」', () => {
    expect(ledgerRunningCellValue(null, true)).toBeNull();
    expect(ledgerRunningCellValue(undefined, true)).toBeNull();
  });
  it('金額順・検索中（読めない並び）は現金行でも「—」', () => {
    expect(ledgerRunningCellValue(-12000, false)).toBeNull();
  });
});

describe('isRunningTotalMeaningful — 累計が読める条件', () => {
  it('entryDate は昇順・降順どちらも時系列なので読める（同日内タイブレーカが時刻だから）', () => {
    expect(isRunningTotalMeaningful('entryDate', 'asc')).toBe(true);
    expect(isRunningTotalMeaningful('entryDate', 'desc')).toBe(true);
  });
  it('検索中は時刻順でも淡くする — 累計は絞る前の全行から作る「その日の事実」', () => {
    expect(isRunningTotalMeaningful('confirmedAt', 'asc', true)).toBe(false);
    expect(isRunningTotalMeaningful('confirmedAt', 'desc', true)).toBe(false);
  });
  it('検索していなければ従来どおり', () => {
    expect(isRunningTotalMeaningful('confirmedAt', 'asc', false)).toBe(true);
    expect(isRunningTotalMeaningful('confirmedAt', 'desc', false)).toBe(true);
  });
});

describe('LEDGER_DEFAULT_SORT — 既定は時刻降順（最新が最上段）', () => {
  it('契約テスト: 黙って既定が変わらないようにする（大王の裁定 2026-08-21）', () => {
    expect(LEDGER_DEFAULT_SORT).toEqual({ key: 'confirmedAt', dir: 'desc' });
  });
});

