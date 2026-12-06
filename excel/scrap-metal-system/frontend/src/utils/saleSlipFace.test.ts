import { describe, it, expect } from 'vitest';
import { saleSlipFace } from './saleSlipFace';
import {
  SALE_RECORD_CONFIRMED_LABEL,
  SALE_RECORD_UNCONFIRMED_LABEL,
} from './slipStatusLabels';

/**
 * 売り伝票の状態バッジ（V48）。
 *
 * <p><b>この一族が守っているのは 1 つだけ</b>: 入金していない売りを
 * 「現金済」と呼ばないこと。売りの支払方法は後端が常に CASH に固定するので、
 * 既存の「PRINTED かつ CASH → 現金済（緑）」へ落ちると必ずそうなる。</p>
 */
describe('saleSlipFace — 売りは支払ではなく計上で呼ぶ', () => {
  it('印刷しただけ（未計上）は「印刷済・未計上」', () => {
    const face = saleSlipFace('SALE', 'PRINTED', null);
    expect(face).toEqual({ label: SALE_RECORD_UNCONFIRMED_LABEL, tone: 'indigo' });
  });

  it('計上済みは「計上済」', () => {
    const face = saleSlipFace('SALE', 'PRINTED', '2026-08-18T10:00:00');
    expect(face).toEqual({ label: SALE_RECORD_CONFIRMED_LABEL, tone: 'green' });
  });

  /**
   * <b>このファイルで一番大事な 1 本。</b>
   *
   * <p>売りの支払方法は常に CASH。この判定を消すと、下流の
   * 「PRINTED かつ CASH → 現金済」へ落ちて、<b>まだ入金していない売りが
   * 緑の「現金済」になる</b>（2026-08-11 実測で挙がっていた独立欠陥）。</p>
   */
  it('未計上の売りが「現金済」と呼ばれる余地を残さない', () => {
    for (const status of ['PRINTED', 'LEDGER_CONFIRMED']) {
      const face = saleSlipFace('SALE', status, null);
      expect(face, `status=${status} で判定が抜けている`).not.toBeNull();
      expect(face!.label).not.toContain('現金');
      expect(face!.label).not.toContain('済み');
      expect(face!.tone, '未計上なのに完了色（緑）になっている').toBe('indigo');
    }
  });

  it('仕入は口を出さない（既存の判定へ落とす）', () => {
    expect(saleSlipFace('PURCHASE', 'PRINTED', null)).toBeNull();
    expect(saleSlipFace(null, 'PRINTED', null)).toBeNull();
    expect(saleSlipFace(undefined, 'PRINTED', null)).toBeNull();
  });

  it('作廃・保存済は売りでも既存の判定へ落とす（売り買いで同じ顔でよい）', () => {
    expect(saleSlipFace('SALE', 'VOID', '2026-08-18T10:00:00')).toBeNull();
    expect(saleSlipFace('SALE', 'SAVED', null)).toBeNull();
  });

  it('計上済と未計上は別の色（一覧で拾えないと補計上の導線が死ぬ）', () => {
    const done = saleSlipFace('SALE', 'PRINTED', '2026-08-18T10:00:00')!;
    const todo = saleSlipFace('SALE', 'PRINTED', null)!;
    expect(done.tone).not.toBe(todo.tone);
    expect(done.label).not.toBe(todo.label);
  });
});
