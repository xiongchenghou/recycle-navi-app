import { describe, it, expect } from 'vitest';
import { boostCustomers, isSalesModeWithoutPartner } from './customerBoost';
import type { Customer } from '../types';

function c(id: number, name: string, opts: Partial<Customer> = {}): Customer {
  return { id, name, plateNo: '', region: '', ...opts } as Customer;
}

describe('boostCustomers — 顧客候補の並べ替え', () => {
  const 仕入A = c(1, '田中');
  const 仕入B = c(2, '佐藤', { plateNo: '777' });
  const 売り先 = c(3, '富山繫', { isSalesPartner: true });
  const 売り先2 = c(4, '北村金属', { isSalesPartner: true, plateNo: '777' });

  it('🔴 車号で引いた結果は「この車号を最後に使った順」（サーバの順）を来店回数より優先する（大王 10-12・6988）', () => {
    const 法人 = c(10, '株式会社M', { plateNo: '1909', visitCount12m: 3, slipPlateLastUsedAt: '2026-10-12' });
    const 個人 = c(11, '金子', { plateNo: '7018', visitCount12m: 4, slipPlateLastUsedAt: '2026-10-10' });
    const 档案だけ = c(12, '档案6988', { plateNo: '6988', visitCount12m: 9 });
    const out = boostCustomers([法人, 個人, 档案だけ], { priorityPlateNo: '6988' });
    expect(out.map((x) => x.id)).toEqual([10, 11, 12]);
  });

  it('何も指定が無ければ元の配列をそのまま返す（参照ごと）', () => {
    const list = [仕入A, 売り先];
    expect(boostCustomers(list, {})).toBe(list);
  });

  it('1件以下なら並べ替えない', () => {
    const list = [仕入A];
    expect(boostCustomers(list, { salesMode: true })).toBe(list);
  });

  it('元の配列を破壊しない', () => {
    const list = [仕入A, 売り先];
    boostCustomers(list, { salesMode: true });
    expect(list[0]).toBe(仕入A);
  });

  it('販売モードでは売り先が上へ来る', () => {
    const r = boostCustomers([仕入A, 売り先], { salesMode: true });
    expect(r.map((x) => x.id)).toEqual([3, 1]);
  });

  it('salesMode=false なら売り先でも並べ替えない（既存挙動の維持）', () => {
    const r = boostCustomers([仕入A, 売り先], { salesMode: false, priorityPlateNo: '777' });
    expect(r.map((x) => x.id)).toEqual([1, 3]);
  });

  it('選択中 > 車号一致 > 売り先 の優先順位', () => {
    // 仕入B が車号一致、売り先2 も車号一致だが選択中は仕入A
    const r = boostCustomers([売り先2, 仕入B, 仕入A], {
      selectedCustomerId: 1,
      priorityPlateNo: '777',
      salesMode: true,
    });
    // 1) 選択中の仕入A、2) 車号一致同士では売り先の売り先2 が先、3) 仕入B
    expect(r.map((x) => x.id)).toEqual([1, 4, 2]);
  });

  it('車号一致は販売モードの売り先加重より強い', () => {
    // 仕入B が車号一致・売り先ではない / 売り先 は車号不一致
    const r = boostCustomers([売り先, 仕入B], { priorityPlateNo: '777', salesMode: true });
    expect(r.map((x) => x.id)).toEqual([2, 3]);
  });

  it('同順位は元の順序を保つ（安定ソート）', () => {
    const s1 = c(10, '売A', { isSalesPartner: true });
    const s2 = c(11, '売B', { isSalesPartner: true });
    const r = boostCustomers([s1, s2, 仕入A], { salesMode: true });
    expect(r.map((x) => x.id)).toEqual([10, 11, 1]);
  });

  it('isSalesPartner が undefined の顧客は仕入先扱い', () => {
    const unknown = c(20, '不明');
    const r = boostCustomers([unknown, 売り先], { salesMode: true });
    expect(r.map((x) => x.id)).toEqual([3, 20]);
  });
});

describe('boostCustomers — 直近12か月の来店回数（Phase 0, vehicle-plate-customer-matching）', () => {
  it('visitCount12m が無い候補ばかりなら opts が空でも元の配列をそのまま返す（既存挙動の維持）', () => {
    const list = [c(1, '田中'), c(2, '佐藤')];
    expect(boostCustomers(list, {})).toBe(list);
  });

  it('opts が空でも visitCount12m を持つ候補が居れば並べ替える（車号検索の結果が該当）', () => {
    const 少ない = c(1, '田中', { visitCount12m: 2 });
    const 多い = c(2, '佐藤', { visitCount12m: 32 });
    const r = boostCustomers([少ない, 多い], {});
    expect(r.map((x) => x.id)).toEqual([2, 1]);
  });

  it('同じ車号に複数客（撞号）— 車号一致で同点になった後、来店回数が多い方が上（本来の課題そのもの）', () => {
    const 佐藤A = c(1, '佐藤A', { plateNo: '1234', visitCount12m: 1 });
    const 佐藤B = c(2, '佐藤B', { plateNo: '1234', visitCount12m: 45 });
    const r = boostCustomers([佐藤A, 佐藤B], { priorityPlateNo: '1234' });
    expect(r.map((x) => x.id)).toEqual([2, 1]);
  });

  it('visitCount12m が undefined の候補は0として扱う（クラッシュしない）', () => {
    const 記録あり = c(1, '田中', { visitCount12m: 5 });
    const 記録なし = c(2, '佐藤');
    const r = boostCustomers([記録なし, 記録あり], {});
    expect(r.map((x) => x.id)).toEqual([1, 2]);
  });

  it('選択中 > 車号一致 > 売り先 > 来店回数 の優先順位（来店回数は最後の決め手）', () => {
    const 売り先少 = c(1, '富山繫', { isSalesPartner: true, plateNo: '999', visitCount12m: 3 });
    const 売り先多 = c(2, '北村金属', { isSalesPartner: true, plateNo: '999', visitCount12m: 50 });
    const 仕入先 = c(3, '田中', { plateNo: '999', visitCount12m: 999 });
    const r = boostCustomers([仕入先, 売り先少, 売り先多], { priorityPlateNo: '999', salesMode: true });
    // 売り先が仕入先より優先（来店回数がどれだけ多くても3の壁は越えない）、
    // 売り先同士では来店回数が多い方が先
    expect(r.map((x) => x.id)).toEqual([2, 1, 3]);
  });

  it('来店回数が同点なら元の順序を保つ（安定ソート）', () => {
    const a = c(1, 'A', { visitCount12m: 10 });
    const b = c(2, 'B', { visitCount12m: 10 });
    const r = boostCustomers([a, b], {});
    expect(r.map((x) => x.id)).toEqual([1, 2]);
  });
});

describe('isSalesModeWithoutPartner — 取引区分の切り忘れ検知', () => {
  it('販売モードで候補が仕入先だけなら true', () => {
    expect(isSalesModeWithoutPartner([c(1, '田中')], true)).toBe(true);
  });

  it('売り先が1件でも含まれれば false', () => {
    expect(isSalesModeWithoutPartner([c(1, '田中'), c(2, '富山繫', { isSalesPartner: true })], true)).toBe(false);
  });

  it('仕入モードなら常に false', () => {
    expect(isSalesModeWithoutPartner([c(1, '田中')], false)).toBe(false);
  });

  it('候補が空なら false（まだ検索していないだけ）', () => {
    expect(isSalesModeWithoutPartner([], true)).toBe(false);
  });
});

describe('hasSales（販売実績）も売り先として扱う（Q-20261008-04）', () => {
  const リバー = c(5, 'リバー（株）', { isSalesPartner: false, hasSales: true });
  const 仕入のみ = c(6, '田中商店', { isSalesPartner: false, hasSales: false });

  it('🔴 フラグが無くても販売実績があれば「売り先がいない」注意を出さない', () => {
    expect(isSalesModeWithoutPartner([リバー], true)).toBe(false);
    expect(isSalesModeWithoutPartner([仕入のみ], true)).toBe(true);
  });

  it('🔴 販売モードでは販売実績のある客を上へ', () => {
    const r = boostCustomers([仕入のみ, リバー], { salesMode: true });
    expect(r.map(x => x.id)).toEqual([5, 6]);
  });
});
