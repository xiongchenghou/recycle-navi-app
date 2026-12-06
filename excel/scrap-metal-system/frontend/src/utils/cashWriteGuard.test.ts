import { describe, it, expect } from 'vitest';
import {
  resolveCashWriteTarget,
  CASH_WRITE_BLOCK_RANGE,
  CASH_WRITE_BLOCK_NO_DATE,
  type CashDateState,
} from './cashWriteGuard';

// M6: 期間モード（今月/先月/今年）のまま書き込むと、日付が期間の初日に落ちる事故の回帰テスト。
// 「期間初日を書き込み先として返さない」ことが本体で、
// 「単日モードでは従来通り書ける（訂正運用を止めない）」ことが対の条件。

/**
 * 期間モード（今月/先月/今年）のまま書き込むと、日付が期間の初日に落ちていた。
 * 朝は「今日」で開き、途中で「今月」を押すと内部の日付が 1 日に変わり、一日中戻らない。
 * その状態で費用を足すと 1 日に記録され、精算確定を押すと 1 日の点検記録を上書きしていた。
 */
describe('resolveCashWriteTarget — 書き込み先の日付を決める', () => {
  it('今日を表示中なら、その日に書ける', () => {
      const t = resolveCashWriteTarget({ mode: 'single', date: '2026-08-15', dateTo: '' });
      expect(t.allowed).toBe(true);
      expect(t.date).toBe('2026-08-15');
      expect(t.block).toBeNull();
    });

  it('昨日など過去日の単日表示でも書ける（伝票訂正の運用を止めない）', () => {
      const t = resolveCashWriteTarget({ mode: 'single', date: '2026-07-31', dateTo: '' });
      expect(t.allowed).toBe(true);
      expect(t.date).toBe('2026-07-31');
      expect(t.block).toBeNull();
    });

  it('「今月」表示中は書けない。期間初日(8/1)を書き込み先として返さない', () => {
      // 8/15 に「今月」を押した状態 = date が 8/1 に化けている
      const t = resolveCashWriteTarget({ mode: 'range', date: '2026-08-01', dateTo: '2026-08-15' });
      expect(t.allowed).toBe(false);
      expect(t.date).toBeNull();
      expect(t.date).not.toBe('2026-08-01');
    });

  it('「先月」表示中は書けない。7月初日に落ちて提出済み月報を書き換えない', () => {
      const t = resolveCashWriteTarget({ mode: 'range', date: '2026-07-01', dateTo: '2026-07-31' });
      expect(t.allowed).toBe(false);
      expect(t.date).toBeNull();
    });

  it('「今年」表示中も書けない', () => {
      const t = resolveCashWriteTarget({ mode: 'range', date: '2026-01-01', dateTo: '2026-08-15' });
      expect(t.allowed).toBe(false);
      expect(t.date).toBeNull();
    });

  it('ブロック時は理由と期間ラベルを返す（黙って無効にしないため）', () => {
      const t = resolveCashWriteTarget({ mode: 'range', date: '2026-08-01', dateTo: '2026-08-15' });
      expect(t.block?.reason).toBe(CASH_WRITE_BLOCK_RANGE);
      expect(t.block?.rangeLabel).toBe('2026-08-01 〜 2026-08-15');
    });

  it('終了日が未選択の期間モードでも書けない', () => {
      const t = resolveCashWriteTarget({ mode: 'range', date: '2026-08-01', dateTo: '' });
      expect(t.allowed).toBe(false);
      expect(t.block?.rangeLabel).toContain('終了日未選択');
    });

  it('日付を空にした単日モードでは書けない（空文字を日付として送らない）', () => {
      const t = resolveCashWriteTarget({ mode: 'single', date: '', dateTo: '' });
      expect(t.allowed).toBe(false);
      expect(t.date).toBeNull();
      expect(t.block?.reason).toBe(CASH_WRITE_BLOCK_NO_DATE);
    });

  it('単日→期間→「今日に戻す」で、書き込み先が今日に復帰する', () => {
      const today = '2026-08-15';

      // 朝: 単日（今日）で開く
      let s: CashDateState = { mode: 'single', date: today, dateTo: '' };
      expect(resolveCashWriteTarget(s).date).toBe(today);

      // 途中で「今月」を押す = 内部の date が 8/1 に落ちる。従来はここで費用が 8/1 に付いていた
      s = { mode: 'range', date: '2026-08-01', dateTo: today };
      const blocked = resolveCashWriteTarget(s);
      expect(blocked.allowed).toBe(false);
      expect(blocked.date).toBeNull();

      // 「今日に戻す」を押す
      s = { mode: 'single', date: today, dateTo: '' };
      expect(resolveCashWriteTarget(s)).toEqual({ allowed: true, date: today, block: null });
    });
});
