import { describe, it, expect } from 'vitest';
import {
  slipTypeFace,
  canCorrectSlipType,
  oppositeSlipType,
  describeSlipTypeCorrection,
  planBatchCorrection,
  correctWithPaymentSwitch,
  SLIP_TYPE_FILTER_OPTIONS,
} from './slipTypeCorrection';
import type { Slip } from '../types';

const slip = (over: Partial<Slip> = {}): Slip =>
  ({
    id: 1,
    slipNo: 50456,
    transactionDate: '2026-08-12T15:12:00',
    customerName: 'リバー（株）',
    totalAmount: 286440,
    taxAmount: 26040,
    slipType: 'PURCHASE',
    status: 'PRINTED',
    paymentMethod: 'CASH',
    items: [{ amount: 286440 }],
    ...over,
  }) as Slip;

describe('slipTypeFace — 区分の顔', () => {
  it('SALE は売鉄', () => {
    expect(slipTypeFace('SALE')).toEqual({ label: '売鉄', tone: 'sale' });
  });

  it('PURCHASE は仕入', () => {
    expect(slipTypeFace('PURCHASE')).toEqual({ label: '仕入', tone: 'purchase' });
  });

  it('未指定・null は仕入に倒す（V3 以前の伝票は slip_type が NULL）', () => {
    // 全システムが COALESCE(slip_type,'PURCHASE') で読んでいる。
    // ここだけ「不明」を作ると画面と帳簿が食い違う。
    expect(slipTypeFace(undefined).label).toBe('仕入');
    expect(slipTypeFace(null).label).toBe('仕入');
    expect(slipTypeFace('').label).toBe('仕入');
  });
});

describe('SLIP_TYPE_FILTER_OPTIONS', () => {
  it('全取引・仕入・売鉄・要確認の 4 つ', () => {
    expect(SLIP_TYPE_FILTER_OPTIONS.map((o) => o.value)).toEqual(['', 'PURCHASE', 'SALE', 'SUSPECT']);
  });
});

describe('canCorrectSlipType — 訂正してよいか', () => {
  it('ADMIN 以外は不可', () => {
    expect(canCorrectSlipType(slip(), 'OPERATOR').allowed).toBe(false);
    expect(canCorrectSlipType(slip(), null).allowed).toBe(false);
    expect(canCorrectSlipType(slip(), undefined).allowed).toBe(false);
  });

  it('印刷済みは通す — Excel 同期の伝票は全部これなので、閉じると機能が成立しない', () => {
    expect(canCorrectSlipType(slip({ status: 'PRINTED' }), 'ADMIN').allowed).toBe(true);
  });

  it('保存済みも通す', () => {
    expect(canCorrectSlipType(slip({ status: 'SAVED' }), 'ADMIN').allowed).toBe(true);
  });

  it('記帳済みは不可（買掛金と在庫が立っている）', () => {
    const v = canCorrectSlipType(slip({ status: 'LEDGER_CONFIRMED' }), 'ADMIN');
    expect(v.allowed).toBe(false);
    expect(v.reason).toContain('出納帳の記録を取り消して');
  });

  it('作廃済みは不可', () => {
    const v = canCorrectSlipType(slip({ status: 'VOID' }), 'ADMIN');
    expect(v.allowed).toBe(false);
    expect(v.reason).toContain('復元');
  });

  it('🔴 印刷済みの月結・振込を売鉄へ → 通すが「現金へ一緒に直す」印を付ける（大王 2026-10-13「一步改好」）', () => {
    // 以前はボタンごと消えて「なぜ直せないのか」が画面から分からなかった（出納帳の卖单 51870・100232）
    expect(canCorrectSlipType(slip({ paymentMethod: 'MONTHLY' }), 'ADMIN', 'SALE'))
      .toEqual({ allowed: true, switchPaymentToCash: 'MONTHLY' });
    expect(canCorrectSlipType(slip({ paymentMethod: 'TRANSFER' }), 'ADMIN'))
      .toEqual({ allowed: true, switchPaymentToCash: 'TRANSFER' });
    expect(canCorrectSlipType(slip({ paymentMethod: 'CASH' }), 'ADMIN', 'SALE')).toEqual({ allowed: true });
  });

  it('後日払い・未印刷の月結は一緒に直せない（支払区分の変更が効かない経路）→ 理由付きで不可', () => {
    // 後日払いは紙に「未払」を刷ってあり、後端は支払区分で変えない。未印刷は印刷済みへ落とす口しか無い
    const later = canCorrectSlipType(slip({ paymentMethod: 'PAY_LATER' }), 'ADMIN', 'SALE');
    expect(later.allowed).toBe(false);
    expect(later.reason).toContain('支払方法');
    expect(canCorrectSlipType(slip({ paymentMethod: 'MONTHLY', status: 'SAVED' }), 'ADMIN', 'SALE').allowed).toBe(false);
  });

  it('一括訂正は「現金へ一緒に直す」伝票を対象に入れず、理由を出す（後端の一括は支払方法を変えない）', () => {
    const plan = planBatchCorrection([slip({ id: 1 }), slip({ id: 2, paymentMethod: 'TRANSFER' })], 'ADMIN', 'SALE');
    expect(plan.targets.map((s) => s.id)).toEqual([1]);
    expect(plan.blocked.map((b) => b.slip.id)).toEqual([2]);
    expect(plan.blocked[0].reason).toContain('1 枚ずつ');
  });

  it('月結でも仕入へ戻す向きは通す', () => {
    const s = slip({ slipType: 'SALE', paymentMethod: 'MONTHLY' });
    expect(canCorrectSlipType(s, 'ADMIN', 'PURCHASE').allowed).toBe(true);
  });

  it('同じ区分への訂正は不可', () => {
    expect(canCorrectSlipType(slip({ slipType: 'PURCHASE' }), 'ADMIN', 'PURCHASE').allowed).toBe(false);
    expect(canCorrectSlipType(slip({ slipType: 'SALE' }), 'ADMIN', 'SALE').allowed).toBe(false);
  });

  it('slipType 未指定の伝票は仕入扱いなので、売鉄への訂正は通る', () => {
    expect(canCorrectSlipType(slip({ slipType: undefined }), 'ADMIN', 'SALE').allowed).toBe(true);
    expect(canCorrectSlipType(slip({ slipType: undefined }), 'ADMIN', 'PURCHASE').allowed).toBe(false);
  });
});

describe('oppositeSlipType', () => {
  it('仕入の逆は売鉄、売鉄の逆は仕入、未指定は仕入とみなして売鉄', () => {
    expect(oppositeSlipType('PURCHASE')).toBe('SALE');
    expect(oppositeSlipType('SALE')).toBe('PURCHASE');
    expect(oppositeSlipType(undefined)).toBe('SALE');
    expect(oppositeSlipType(null)).toBe('SALE');
  });
});

describe('describeSlipTypeCorrection — 確認ダイアログ本文', () => {
  it('仕入→売鉄: 明細和を税抜と見なした新しい合計を、前後の並びで出す', () => {
    // 大王の裁定 2026-09-02: 区分を訂正したら税の口径も変わるので金額も動く。
    // 「いくらから いくらへ」を押す前に見せないと、印刷済みの紙との差に気づけない。
    const text = describeSlipTypeCorrection(slip(), 'SALE');
    expect(text).toContain('¥286,440');
    expect(text).toContain('¥315,084');
    expect(text).not.toContain('金額は変わりません');
  });

  it('売鉄→仕入: 明細和がそのまま税込になる（外税ぶんが落ちる）', () => {
    const sale = slip({ slipType: 'SALE', totalAmount: 315084, taxAmount: 28644, taxRate: 10 });
    const text = describeSlipTypeCorrection(sale, 'PURCHASE');
    expect(text).toContain('¥315,084');
    expect(text).toContain('¥286,440');
  });

  it('税率を明示する — 顧客別税率の伝票で予告が外れたと分かるように', () => {
    expect(describeSlipTypeCorrection(slip(), 'SALE')).toContain('10%');
  });

  it('明細が無ければ具体額を約束しない（一覧が明細を積んでいない経路への保険）', () => {
    const noItems = slip({ items: [] });
    const text = describeSlipTypeCorrection(noItems, 'SALE');
    expect(text).toContain('再計算');
    expect(text).not.toContain('¥315,084');
  });

  it('伝票日を出す（提出済みの月を訂正すると税理士の数字が遡って動く）', () => {
    expect(describeSlipTypeCorrection(slip(), 'SALE')).toContain('2026-08-12');
  });

  it('売鉄へ訂正すると売掛金に載ると伝える', () => {
    expect(describeSlipTypeCorrection(slip(), 'SALE')).toContain('売掛金');
    expect(describeSlipTypeCorrection(slip(), 'SALE')).toContain('回収待ち');
  });

  it('仕入へ戻すと売掛金から外れると伝える', () => {
    const text = describeSlipTypeCorrection(slip({ slipType: 'SALE' }), 'PURCHASE');
    expect(text).toContain('売掛金から取り除かれ');
    expect(text).toContain('「売鉄」から「仕入」へ');
  });

  it('金額・顧客名が欠けても落ちない', () => {
    const bare = { slipNo: 1, transactionDate: '', customerName: '', totalAmount: 0 } as Slip;
    expect(() => describeSlipTypeCorrection(bare, 'SALE')).not.toThrow();
  });
});

describe('planBatchCorrection — 一括の下見', () => {
  it('通る分と落ちる分を理由つきで分ける', () => {
    const ok = slip({ id: 1, status: 'PRINTED' });
    const ledger = slip({ id: 2, status: 'LEDGER_CONFIRMED' });
    const voided = slip({ id: 3, status: 'VOID' });

    const plan = planBatchCorrection([ok, ledger, voided], 'ADMIN', 'SALE');

    expect(plan.targets.map((s) => s.id)).toEqual([1]);
    expect(plan.blocked.map((b) => b.slip.id)).toEqual([2, 3]);
    expect(plan.blocked[0].reason).toContain('出納帳');
    expect(plan.enabled).toBe(true);
  });

  it('通る伝票が 1 枚も無ければ押せない', () => {
    const plan = planBatchCorrection([slip({ status: 'VOID' })], 'ADMIN', 'SALE');
    expect(plan.enabled).toBe(false);
    expect(plan.targets).toHaveLength(0);
  });

  it('ADMIN 以外は全部落ちる', () => {
    const plan = planBatchCorrection([slip(), slip({ id: 2 })], 'OPERATOR', 'SALE');
    expect(plan.enabled).toBe(false);
    expect(plan.blocked).toHaveLength(2);
  });

  it('既に売鉄の伝票は対象から外れる（同じ区分への訂正は無意味）', () => {
    const already = slip({ id: 9, slipType: 'SALE' });
    const plan = planBatchCorrection([already, slip({ id: 1 })], 'ADMIN', 'SALE');
    expect(plan.targets.map((s) => s.id)).toEqual([1]);
    expect(plan.blocked[0].reason).toContain('既に売鉄');
  });

  it('空の選択は押せない', () => {
    expect(planBatchCorrection([], 'ADMIN', 'SALE').enabled).toBe(false);
  });
});

describe('correctWithPaymentSwitch（月結・振込の売鉄訂正: 現金へ → 訂正、失敗なら支払方法を戻す）', () => {
  const deps = (over: Partial<Parameters<typeof correctWithPaymentSwitch>[0]> = {}) => {
    const calls: string[] = [];
    const d = {
      switchFrom: 'TRANSFER' as const,
      version: 3,
      setPayment: async (pt: string) => { calls.push(`pay:${pt}`); },
      reload: async () => ({ paymentMethod: 'CASH', version: 4 }),
      correct: async (v: number | undefined) => { calls.push(`correct:${v}`); return 'ok'; },
      ...over,
    };
    return { d, calls };
  };

  it('切り替えなしは訂正だけ', async () => {
    const { d, calls } = deps({ switchFrom: undefined });
    expect(await correctWithPaymentSwitch(d)).toEqual({ kind: 'ok', result: 'ok' });
    expect(calls).toEqual(['correct:3']);
  });

  it('現金へ直して読み直した版数で訂正する', async () => {
    const { d, calls } = deps();
    expect(await correctWithPaymentSwitch(d)).toEqual({ kind: 'ok', result: 'ok' });
    expect(calls).toEqual(['pay:CASH', 'correct:4']);
  });

  it('現金へ直せなければ訂正しない', async () => {
    const { d, calls } = deps({ reload: async () => ({ paymentMethod: 'TRANSFER', version: 4 }) });
    expect((await correctWithPaymentSwitch(d)).kind).toBe('switchFailed');
    expect(calls).toEqual(['pay:CASH']);
  });

  it('訂正が後端に拒まれたら支払方法を元へ戻す（現金のまま買取に残すと日結の現金が狂う）', async () => {
    const err = new Error('拆单成员');
    const { d, calls } = deps({ correct: async () => { calls.push('correct'); throw err; } });
    const out = await correctWithPaymentSwitch(d);
    expect(out).toEqual({ kind: 'reverted', error: err });
    expect(calls).toEqual(['pay:CASH', 'correct', 'pay:TRANSFER']);
  });

  it('戻すのにも失敗したら、現金のまま残ったことを返す', async () => {
    const err = new Error('拆单成员');
    const { d } = deps({
      correct: async () => { throw err; },
      setPayment: async (pt: string) => { if (pt !== 'CASH') throw new Error('net'); },
    });
    const out = await correctWithPaymentSwitch(d);
    expect(out.kind).toBe('revertFailed');
  });

  it('現金へは直ったが読み直しで落ちたら、訂正せず元へ戻す（状態不明のまま現金で残さない）', async () => {
    const { d, calls } = deps({ reload: async () => { throw new Error('net'); } });
    expect((await correctWithPaymentSwitch(d)).kind).toBe('switchFailed');
    expect(calls).toEqual(['pay:CASH', 'pay:TRANSFER']);
  });

  it('読み直しで落ち、戻すのにも失敗したら revertFailed', async () => {
    const { d } = deps({
      reload: async () => { throw new Error('net'); },
      setPayment: async (pt: string) => { if (pt !== 'CASH') throw new Error('net'); },
    });
    expect((await correctWithPaymentSwitch(d)).kind).toBe('revertFailed');
  });

  it('切り替えなしで訂正が失敗したら failed（支払方法には触らない）', async () => {
    const err = new Error('x');
    const { d, calls } = deps({ switchFrom: undefined, correct: async () => { throw err; } });
    expect(await correctWithPaymentSwitch(d)).toEqual({ kind: 'failed', error: err });
    expect(calls).toEqual([]);
  });
});
