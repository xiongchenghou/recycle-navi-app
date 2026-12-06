import { describe, expect, it } from 'vitest';
import slipFormSource from './SlipForm.tsx?raw';
import dropdownSource from './CustomerSearchDropdown.tsx?raw';

/**
 * Q-21（大王 2026-10-07）「この司機で署名へ」の接線。どれも壊れても例外が出ず、
 * 「司機を選んだのに iPad では会社だけ」になるだけなので、文字で釘を打つ。
 */
describe('候補行で選んだ司機を OCR へ渡す接線', () => {
  it('選択の意図（intent.contact）を受け、選んだ客の司機だけを控える', () => {
    expect(slipFormSource).toContain('driverPickRef.current = intent?.contact && intent.contact.customerId === candidate.id');
  });
  it('🔴 受付を出すとき、控えた司機を（同じ客・法人のときだけ）渡す', () => {
    expect(slipFormSource).toContain('pick && pick.customerId === current?.customerId && customer.corporate ? pick.contact : null');
  });
  it('🔴 受付を出した後も司機を持ち続ける（明細送信の送り手が載せ直す）', () => {
    expect(slipFormSource).toContain('if (sameCustomer && contact) pickedContactRef.current = contact;');
  });
  it('候補一覧は車号が食い違っても司機を落とさない（10-12 から三択を挟まず直接選ぶ）', () => {
    expect(dropdownSource).toContain('contact ? { preserveVehicleDetails: true, contact } : { preserveVehicleDetails: true }');
  });
});
