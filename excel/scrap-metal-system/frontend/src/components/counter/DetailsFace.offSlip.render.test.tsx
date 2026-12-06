// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { DetailsFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { counterDetailsRevision, parseCounterDisplay, sanitizeQuickCounterDisplayJson } from '../../utils/counterTablet';
import { counterOffSlipLine } from '../../utils/counterStampLine';
import { offSlipHandOver } from '../../utils/offSlipCharges';
import type { OffSlipChargeLine } from '../../types';
import page from '../../pages/CounterTabletPage.tsx?raw';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

const noop = () => {};
const ITEMS = [{ productName: '上銅', netWeight: '100 kg', unitPrice: '¥582.84', amount: '¥58,284' }];
const garbage: OffSlipChargeLine = { chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity: 12.5, unitPrice: 20, defaultPrice: 20 };
const tires: OffSlipChargeLine = { chargeTypeId: 2, name: 'タイヤ', unitKind: 'PIECE', unitLabel: '本', quantity: 2, unitPrice: 350, defaultPrice: 300 };
const CHARGES = [garbage, tires];
const line = (paymentMethod: string, total = 58284, stamp = true, charges: OffSlipChargeLine[] = CHARGES) =>
  counterOffSlipLine(offSlipHandOver({ slipType: 'PURCHASE', slipStatus: 'SAVED', paymentMethod, offSlipCharges: charges }),
    charges, total, stamp);

/** 裁定 138〔仮番〕・D 草稿 SRLjKLm638AWxJNFJjtcA9 ③: iPad の明細に別収費用（紙・合計には入らない） */
describe('counterOffSlipLine — PC が iPad へ送る別収費用の字', () => {
  it('🔴 現金: 58,284 − 印紙 200 − 950 = ¥57,134 を送る', () => {
    expect(line('CASH')).toEqual({ offSlipTotal: '¥950', offSlipDetail: 'ゴミ 12.5kg・タイヤ 2本', offSlipPay: '¥57,134' });
  });
  it('現金以外: お支払額は送らず「現金で」の印', () => {
    expect(line('TRANSFER', 58284, false)).toEqual({ offSlipTotal: '¥950', offSlipDetail: 'ゴミ 12.5kg・タイヤ 2本', offSlipInCash: true });
  });
  it('引いて負になれば「頂く額」（負号なし）', () => {
    expect(line('CASH', 500, false)).toEqual(expect.objectContaining({ offSlipCollectNet: '¥450' }));
  });
  it('別収費用が無い・販売なら何も送らない（印も今までと同じ）', () => {
    expect(line('CASH', 58284, true, [])).toBeUndefined();
    expect(counterOffSlipLine(offSlipHandOver({ slipType: 'SALE', paymentMethod: 'CASH', offSlipCharges: CHARGES }), CHARGES, 58284, false)).toBeUndefined();
    const items = [{ productName: '上銅', netWeight: '100', unitPrice: '582.84', amount: 58284, unit: 'kg' }];
    expect(counterDetailsRevision(items, 58284, '', undefined, undefined, undefined, undefined, undefined))
      .toBe(counterDetailsRevision(items, 58284, ''));
    expect(counterDetailsRevision(items, 58284, '', undefined, undefined, undefined, undefined, line('CASH')))
      .not.toBe(counterDetailsRevision(items, 58284, ''));
  });
});

describe('明細のご確認: 別収費用（収据式・D 草稿 Kcd9tBU3NRDpPAVZWJpvXU 方案 A）', () => {
  it('🔴 現金: 税込額計を大きく → 印紙税 → ゴミ代 → 現金でお渡しする額 ¥57,134・左下に裁定 72 の一文', () => {
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH"
      stampLine={{ stampDuty: '¥200', actualPayment: '¥58,084' }} offSlip={line('CASH')} />);
    expect(screen.queryByTestId('counter-details-off-slip')).toBeNull();
    expect(screen.getByTestId('counter-details-pay-label').textContent).toBe('税込額計');
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥58,284');
    expect(screen.getByTestId('counter-details-receipt-stamp').textContent).toBe('印紙税−¥200');
    expect(screen.getByTestId('counter-details-receipt-gomi').textContent).toBe('ゴミ代ゴミ 12.5kg・タイヤ 2本−¥950');
    expect(screen.getByTestId('counter-details-receipt').textContent).toContain('現金でお渡しする額');
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toBe('¥57,134');
    expect(screen.getByTestId('counter-details-stamp').textContent)
      .toBe('印紙代 ¥200・ゴミ代 ¥950 を差し引き、実際のお支払額は ¥57,134 です');
    expect(screen.getByTestId('counter-details-receipt').textContent).not.toMatch(/→|・ゴミ −/);
  });

  it('振込: 引かずに合計のまま —— 額は二度書かず「差し引きなし・この額をお振込します」・ゴミ代は負号なし「本日 現金でいただきます」', () => {
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="TRANSFER" offSlip={line('TRANSFER', 58284, false)} />);
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥58,284');
    expect(screen.getByTestId('counter-details-receipt-gomi').textContent).toBe('ゴミ代本日 現金でいただきます¥950');
    expect(screen.getByTestId('counter-details-pay-same').textContent).toBe('差し引きなし・この額をお振込します');
    expect(screen.queryByTestId('counter-details-actual-payment')).toBeNull();
    expect(screen.queryByTestId('counter-details-stamp')).toBeNull();
  });

  it('月結: 渡す額の行を出さない（今日は金が動かない）', () => {
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="MONTHLY" offSlip={line('MONTHLY', 58284, false)} />);
    expect(screen.getByTestId('counter-details-receipt-gomi').textContent).toContain('本日 現金でいただきます');
    expect(screen.queryByTestId('counter-details-actual-payment')).toBeNull();
  });

  it('負になったら「お客様からいただく額」（負号なし）', () => {
    render(<DetailsFace items={ITEMS} total="¥500" onConfirm={noop} onBack={noop} paymentMethod="CASH" offSlip={line('CASH', 500, false)} />);
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥500');
    expect(screen.getByTestId('counter-details-receipt').textContent).toContain('お客様からいただく額');
    expect(screen.getByTestId('counter-details-actual-payment').textContent).toBe('¥450');
    expect(screen.getByTestId('counter-details-stamp').textContent).toBe('ゴミ代 ¥950 を差し引くと、お客様から ¥450 いただきます');
  });

  it('中文・英文も草稿どおり', () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="TRANSFER" offSlip={line('TRANSFER', 58284, false)} />);
    expect(screen.getByTestId('counter-details-receipt-gomi').textContent).toBe('垃圾处理费今天请付现金¥950');
    expect(screen.getByTestId('counter-details-pay-same').textContent).toBe('没有扣除，这个金额转账给您');
    cleanup();
    useLayoutStore.setState({ locale: 'en-US' });
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH" offSlip={line('CASH', 58284, false)} />);
    expect(screen.getByTestId('counter-details-receipt').textContent).toContain('Cash you receive');
    expect(screen.getByTestId('counter-details-stamp').textContent).toBe('After deducting the ¥950 disposal fee, you will receive ¥57,334');
  });

  it('無ければ今までと同じ画面', () => {
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} />);
    expect(screen.queryByTestId('counter-details-receipt-gomi')).toBeNull();
    expect(screen.queryByTestId('counter-details-receipt-stamp')).toBeNull();
    expect(screen.getByTestId('counter-details-total').textContent).toBe('¥58,284');
  });

  it('iPad の白名単（普通・法人快速）が鍵を通し、頁が DetailsFace へ渡す', () => {
    const json = JSON.stringify({ total: '¥58,284', ...line('CASH') });
    const d = parseCounterDisplay(json);
    expect(d).toMatchObject({ offSlipTotal: '¥950', offSlipDetail: 'ゴミ 12.5kg・タイヤ 2本', offSlipPay: '¥57,134' });
    expect(parseCounterDisplay(JSON.stringify({ total: '¥1', offSlipTotal: '¥950', offSlipInCash: true })).offSlipInCash).toBe(true);
    const quick = sanitizeQuickCounterDisplayJson(json);
    expect(quick && JSON.parse(quick)).toMatchObject({ offSlipTotal: '¥950', offSlipPay: '¥57,134' });
    expect(page).toContain('offSlip={detailsOffSlip}');
    expect(page).toContain('paymentMethod={display.paymentMethod}');
  });
});

/** 合計区を 140px へ（D 草稿 4shEoneNmoK4CUJzeJKNCD v1・大王 10-30）: 7 品目が出る高さを表へ回す */
describe('明細のご確認: 合計区 140px', () => {
  it('🔴 印紙税とゴミ代は 1 行の小字に並ぶ（縦に積まない）', () => {
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH"
      stampLine={{ stampDuty: '¥200', actualPayment: '¥58,084' }} offSlip={line('CASH')} />);
    const stamp = screen.getByTestId('counter-details-receipt-stamp');
    expect(stamp.parentElement).toBe(screen.getByTestId('counter-details-receipt-gomi').parentElement);
    expect(stamp.parentElement?.className).toContain('flex');
    expect(stamp.parentElement?.className).not.toContain('flex-col');
  });
  it('🔴 差し引きなしの現金は額を二度書かず一行の小字（3 言語）', () => {
    const same = () => screen.getByTestId('counter-details-pay-same').textContent;
    const r = render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH" />);
    expect(same()).toBe('差し引きなし・この額を現金でお渡しします');
    expect(screen.queryByTestId('counter-details-actual-payment')).toBeNull();
    expect(screen.queryByTestId('counter-details-stamp')).toBeNull();
    r.unmount();
    useLayoutStore.setState({ locale: 'en-US' });
    const r2 = render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH" />);
    expect(same()).toBe('No deductions — you receive this amount in cash');
    r2.unmount();
    useLayoutStore.setState({ locale: 'zh-CN' });
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH" />);
    expect(same()).toBe('没有扣除，这个金额以现金交给您');
  });
  it('頂く額（collect）は橙赤', () => {
    render(<DetailsFace items={ITEMS} total="¥500" onConfirm={noop} onBack={noop} paymentMethod="CASH" offSlip={line('CASH', 500, false)} />);
    expect(screen.getByTestId('counter-details-receipt').textContent).toContain('お客様からいただく額');
    expect(screen.getByTestId('counter-details-actual-payment').className).toContain('text-[#c93400]');
  });
  it('重量計と内消費税は 1 行', () => {
    render(<DetailsFace items={ITEMS} total="¥58,284" onConfirm={noop} onBack={noop} paymentMethod="CASH"
      summary={{ slipType: 'PURCHASE', weightTotal: '100 kg', taxRate: '10', taxAmount: '¥5,298' }} />);
    expect(screen.getByTestId('counter-details-summary').className).toContain('flex');
    expect(screen.getByTestId('counter-details-summary').className).not.toContain('grid');
  });
});
