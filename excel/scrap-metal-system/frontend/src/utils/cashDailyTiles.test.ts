import { describe, expect, it } from 'vitest';
import type { CashReconcile, CashReconcileRow } from '../types/cashDaily';
import {
  MISSING_CHIP, TILE_TARGET, clueAction, countCashMissing, countedShown, countedTileSub, diffTileSub, diffTileTone, initTileSub, slimBarVisible, spentTileParts,
  tileAction, tileClues, tileTopAmount, topTileSub,
} from './cashDailyTiles';
import { LEDGER_NO_FILTER, buildLedgerRows, filterLedgerRows } from './cashLedgerTable';

const slip = (slipId: number, paymentMethod: string | undefined, ledgerId?: number): CashReconcileRow => ({
  slipId, slipNo: 100000 + slipId, customerName: `客${slipId}`, slipAmount: 10_000, paymentMethod, slipDate: '2026-10-20', ledgerId, note: '',
});
/** 突合の結果。missing は後端と同じく支払方法を持たない（slipRows の側にだけある） */
const reconcile = (slips: CashReconcileRow[]): CashReconcile => ({
  date: '2026-10-20', ledgerSide: { count: 0, amount: 0, cashAmount: 0 }, slipSide: { count: slips.length, amount: 0 },
  missing: slips.filter(s => s.ledgerId === undefined).map(s => ({ ...s, paymentMethod: undefined })),
  extra: [], mismatch: [], edited: [], crossDay: [], slipRows: slips, ledgerRows: [],
});

describe('現金日結 v4 算式の磁貼（大王 2026-10-20「照 v4 做」）', () => {
  it('押すと飛ぶ先: ③ は明細の表（id は画面の塊と同じ）。①② は小窓・④ 差額は決算台なので飛ぶ先を持たない（PR3: ④ の塊は畳んだ）', () => {
    expect(TILE_TARGET).toEqual({ spent: 'cash-spent-detail' });
  });

  it('🔴 PR3: ④・差額は押すと全画面の決算台が開く。未記入の数に依らない（画面へは飛ばない）', () => {
    for (const tile of ['counted', 'diff'] as const) {
      expect(tileAction(tile, 0)).toEqual({ kind: 'dialog', dialog: 'settle' });
      expect(tileAction(tile, 2)).toEqual({ kind: 'dialog', dialog: 'settle' });
    }
  });

  it('🔴 PR2: ①② は押すと入力の小窓が開く（画面の塊①②は畳んだ）。未記入の数に依らない', () => {
    expect(tileAction('init', 0)).toEqual({ kind: 'dialog', dialog: 'init' });
    expect(tileAction('top', 0)).toEqual({ kind: 'dialog', dialog: 'top' });
    expect(tileAction('init', 3)).toEqual({ kind: 'dialog', dialog: 'init' });
    expect(tileAction('top', 3)).toEqual({ kind: 'dialog', dialog: 'top' });
  });

  it('「ⓘ 説明」の手がかり: ①② は小窓、出納帳は表へ飛ぶだけ（絞らない）', () => {
    expect(clueAction('init')).toEqual({ kind: 'dialog', dialog: 'init' });
    expect(clueAction('top')).toEqual({ kind: 'dialog', dialog: 'top' });
    expect(clueAction('ledger')).toEqual({ kind: 'jump', id: 'cash-reconcile-anchor', ledgerChip: null });
  });

  describe('① の下の一行', () => {
    const base = { countsTotal: 302200, legacy: null, carriedFrom: null, saving: false, setAt: null, setBy: null };
    it('面額なしの旧データが一番強い（塊の注記と同じ順）', () => {
      expect(initTileSub({ ...base, legacy: 300000, carriedFrom: '2026-10-19', countsTotal: 0 })).toEqual({ kind: 'legacy' });
    });
    it('前の決算の残りを入れた日は「10/19 の残り」', () => {
      expect(initTileSub({ ...base, carriedFrom: '2026-10-19' })).toEqual({ kind: 'carried', date: '10/19' });
    });
    it('枚数が 0 なら「まだ入れていない」。保存中は言わない', () => {
      expect(initTileSub({ ...base, countsTotal: 0 })).toEqual({ kind: 'empty' });
      expect(initTileSub({ ...base, countsTotal: 0, saving: true })).toEqual({ kind: 'none' });
    });
    it('人が入れた日は「時刻 人」。時刻か人のどちらかが無ければ何も言わない（推測しない）', () => {
      expect(initTileSub({ ...base, setAt: '2026-10-20T08:12:30', setBy: '田中' })).toEqual({ kind: 'set', time: '08:12', by: '田中' });
      expect(initTileSub({ ...base, setAt: '2026-10-20T08:12:30', setBy: null })).toEqual({ kind: 'none' });
      expect(initTileSub({ ...base, setAt: null, setBy: '田中' })).toEqual({ kind: 'none' });
    });
  });

  describe('② の下の一行', () => {
    it('記録も額も無ければ「今日はまだ」', () => {
      expect(topTileSub([], 0)).toEqual({ kind: 'none' });
    });
    it('🔴 額があるのに記録の行が無い（明細の無い旧い分）なら「まだ」と言わない', () => {
      expect(topTileSub([], 50000)).toEqual({ kind: 'lump' });
      expect(topTileSub([], -3000)).toEqual({ kind: 'lump' });
    });
    it('件数と、いちばん遅い記録の時刻・種類（並び順に依らない）', () => {
      expect(topTileSub([
        { time: '13:40', kind: 'OUT' },
        { time: '2026-10-20T09:05:00', kind: 'IN' },
        { time: '11:00', kind: 'EXCHANGE' },
      ], 20000)).toEqual({ kind: 'some', count: 3, time: '13:40', recKind: 'OUT' });
    });
    it('種類を返さない古いサーバの記録は種類なし。同じ時刻なら後の記録', () => {
      expect(topTileSub([{ time: '10:00', kind: 'IN' }, { time: '10:00' }], 0)).toEqual({ kind: 'some', count: 2, time: '10:00', recKind: null });
    });
  });

  describe('③ を押したときの飛ぶ先', () => {
    it('🔴 現金の未記入の伝票があれば出納帳の表へ、「未記入」で絞って飛ぶ（明細の表は記入済みの行しか持たず、補記のボタンも無い）', () => {
      expect(tileAction('spent', 1)).toEqual({ kind: 'jump', id: 'cash-reconcile-anchor', ledgerChip: 'miss' });
      expect(tileAction('spent', 3)).toEqual({ kind: 'jump', id: 'cash-reconcile-anchor', ledgerChip: 'miss' });
    });
    it('未記入が無ければ一張一行の明細。④ 差額は未記入の数に依らず決算台（絞り込みはしない）', () => {
      expect(tileAction('spent', 0)).toEqual({ kind: 'jump', id: 'cash-spent-detail', ledgerChip: null });
      for (const tile of ['counted', 'diff'] as const) {
        expect(tileAction(tile, 2)).toEqual({ kind: 'dialog', dialog: 'settle' });
      }
    });
  });

  describe('③ の「未記入」の数（現金の伝票だけ）', () => {
    it('🔴 後払い（PAY_LATER）の未記入は数えない —— お支払いのときに出納帳へ入るのが正常で、③ の橙の警告にしない', () => {
      expect(countCashMissing(reconcile([slip(1, 'PAY_LATER')]))).toBe(0);
      expect(spentTileParts(0, 0, countCashMissing(reconcile([slip(1, 'PAY_LATER')])))).toEqual([{ key: 'count', n: 0, warn: false }]);
    });
    it('現金の未記入は数える（橙）。月結・振込も現金の日結に入らないので数えない', () => {
      const rec = reconcile([slip(1, 'CASH'), slip(2, 'PAY_LATER'), slip(3, 'MONTHLY'), slip(4, 'TRANSFER'), slip(5, 'CASH', 9005)]);
      expect(countCashMissing(rec)).toBe(1);
      expect(spentTileParts(4, 0, countCashMissing(rec))).toEqual([{ key: 'count', n: 4, warn: false }, { key: 'missing', n: 1, warn: true }]);
    });
    it('🔴 #1020 査読: 数えた件数と、飛んだ先（「未記入」で絞った出納帳の表）に並ぶ行が同じ —— 後払い・月結・振込は飛んだ先にも並ばない', () => {
      const rec = reconcile([slip(1, 'CASH'), slip(2, 'PAY_LATER'), slip(3, 'MONTHLY'), slip(4, 'TRANSFER'), slip(5, 'CASH', 9005), slip(6, undefined)]);
      const jump = tileAction('spent', countCashMissing(rec));
      expect(jump).toEqual({ kind: 'jump', id: 'cash-reconcile-anchor', ledgerChip: MISSING_CHIP });
      const shown = filterLedgerRows(buildLedgerRows(rec, null), { ...LEDGER_NO_FILTER, chip: MISSING_CHIP });
      expect(shown.map(r => r.slipId)).toEqual([1, 6]);
      expect(shown).toHaveLength(countCashMissing(rec));
    });
    it('支払方法を返さない古いサーバの伝票は現金（出納帳の表と同じ読み方）。突合がまだ無ければ 0', () => {
      expect(countCashMissing(reconcile([slip(1, undefined), slip(2, 'CASH')]))).toBe(2);
      expect(countCashMissing(null)).toBe(0);
    });
  });

  describe('③ の下の一行', () => {
    it('件数はいつも。要確認・未記入は 1 以上のときだけ、橙で', () => {
      expect(spentTileParts(3, 0, 0)).toEqual([{ key: 'count', n: 3, warn: false }]);
      expect(spentTileParts(5, 1, 2)).toEqual([
        { key: 'count', n: 5, warn: false }, { key: 'suspects', n: 1, warn: true }, { key: 'missing', n: 2, warn: true },
      ]);
      expect(spentTileParts(0, 0, 1)).toEqual([{ key: 'count', n: 0, warn: false }, { key: 'missing', n: 1, warn: true }]);
    });
  });

  describe('④', () => {
    const todo = { kind: 'todo', total: 200, count: 1 } as const;
    const done = { kind: 'done', total: 200, count: 1 } as const;
    const settled = { kind: 'settled', total: 200, count: 1 } as const;
    it('数えた額は ¥1 以上で初めて「数えた」（決算の門 settlePrecheck と同じ線）', () => {
      expect(countedShown(0)).toBe(false);
      expect(countedShown(-5)).toBe(false);
      expect(countedShown(1)).toBe(true);
    });
    it('数える前: 印紙代が残っていれば先に取り出すよう促す。無ければ「まだ」', () => {
      expect(countedTileSub(0, todo, false)).toBe('stampFirst');
      expect(countedTileSub(0, done, false)).toBe('notYet');
      expect(countedTileSub(0, { kind: 'none' }, false)).toBe('notYet');
      expect(countedTileSub(0, { kind: 'off' }, false)).toBe('notYet');
    });
    it('数えた後: 取り出した記録がある日だけ「印紙代も取り出した」。決算済みの日は記録の有無で決める', () => {
      expect(countedTileSub(264280, done, false)).toBe('doneStamp');
      expect(countedTileSub(264280, todo, false)).toBe('done');
      expect(countedTileSub(264280, settled, true)).toBe('doneStamp');
      expect(countedTileSub(264280, settled, false)).toBe('done');
      expect(countedTileSub(264480, { kind: 'off' }, false)).toBe('done');
    });
  });

  describe('差額の磁貼', () => {
    it('色: 数える前は灰、0 は緑、それ以外は赤', () => {
      expect(diffTileTone(0, -264480)).toBe('wait');
      expect(diffTileTone(264480, 0)).toBe('ok');
      expect(diffTileTone(264380, -100)).toBe('bad');
      expect(diffTileTone(272380, 7900)).toBe('bad');
    });
    it('決算前の一行: 数える前／合っている／足りない／多い', () => {
      const p = { settled: null, changesAfter: 0 };
      expect(diffTileSub({ ...p, countedTotal: 0, difference: -264480 })).toEqual({ kind: 'wait' });
      expect(diffTileSub({ ...p, countedTotal: 264480, difference: 0 })).toEqual({ kind: 'ok' });
      expect(diffTileSub({ ...p, countedTotal: 264380, difference: -100 })).toEqual({ kind: 'short' });
      expect(diffTileSub({ ...p, countedTotal: 264580, difference: 100 })).toEqual({ kind: 'over' });
    });
    it('決算済み: 「時刻 人 が決算」。決算の後に直された日は「決算したときの差額」を出す', () => {
      const settled = { closedAt: '2026-10-20T18:30:12', closedBy: '見本係', difference: -100 };
      expect(diffTileSub({ countedTotal: 264380, difference: -100, settled, changesAfter: 0 })).toEqual({ kind: 'settled', time: '18:30', by: '見本係' });
      expect(diffTileSub({ countedTotal: 264380, difference: 7900, settled, changesAfter: 1 })).toEqual({ kind: 'changedAfter', settledDifference: -100 });
    });
  });

  describe('② の額と手がかり', () => {
    it('② は取り出しが多い日だけ負号を付ける（絶対値で「¥5,000」と出すと入れたように読める）', () => {
      expect(tileTopAmount(50000)).toBe('¥50,000');
      expect(tileTopAmount(0)).toBe('¥0');
      expect(tileTopAmount(-5000)).toBe('−¥5,000');
    });
    it('手がかり（ⓘ 説明の中）は数え終わってから。数える前の「−あるはずの全額」は差額ではない', () => {
      expect(tileClues(0, -264480)).toEqual([]);
      expect(tileClues(264380, -100)).toEqual(['top', 'ledger', 'init']);
      expect(tileClues(264480, 0)).toEqual([]);
    });
  });

  describe('下へ送ったときの 44px の細い算式条', () => {
    it('磁貼が上へ抜けきったときだけ出す。見えている間・まだ下にある間は出さない', () => {
      expect(slimBarVisible({ isIntersecting: false, top: -300 }, 0)).toBe(true);
      expect(slimBarVisible({ isIntersecting: true, top: -10 }, 0)).toBe(false);
      expect(slimBarVisible({ isIntersecting: false, top: 900 }, 0)).toBe(false);
    });
    it('スクロールの枠が画面の途中から始まるとき（上に固定の見出し）は枠の上端で比べる', () => {
      expect(slimBarVisible({ isIntersecting: false, top: 40 }, 56)).toBe(true);
      expect(slimBarVisible({ isIntersecting: false, top: 60 }, 56)).toBe(false);
    });
  });
});
