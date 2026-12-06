// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { useLayoutStore } from '../stores/useLayoutStore';
import { emptySlipFormItem } from '../types';
import type { PaymentMethod } from '../utils/payables';
import { newSplitPlan, wholeOf, type SlipSplitPlan } from '../utils/slipSplit';
import SlipSplitBoard from './SlipSplitBoard';
import './ui/selectFieldTesting';

const row = (o: object) => ({ ...emptySlipFormItem(), productName: '鉄', grossWeight: '100', unitPrice: '10', ...o });

function mount(base: ReturnType<typeof row>[], gomiTotal = 0, originalPayment: PaymentMethod = 'CASH') {
  const onConfirm = vi.fn<(plan: SlipSplitPlan) => void>();
  const view = render(<SlipSplitBoard base={base} initialPlan={newSplitPlan(base)} applyFiveYenRounding gomiTotal={gomiTotal} originalPayment={originalPayment}
    header="No.1・1234" resplit={false} onConfirm={onConfirm} onRevert={vi.fn()} onClose={vi.fn()} />);
  return { view, onConfirm };
}
const type = (keys: string[]) => keys.forEach(key => fireEvent.keyDown(window, { key }));

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('SlipSplitBoard（分け台）', () => {
  it('🔴 上限を超えた正味は決定させず赤で言う・何も移していない間は確定できない', () => {
    const { view, onConfirm } = mount([row({ grossWeight: '1000', dustRate: '5', unitPrice: '50' })]);
    expect((view.getByTestId('slip-split-confirm') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.getByTestId('slip-split-cell-0-1'));
    type(['9', '6', '0', 'Enter']);
    expect(view.getByRole('alert').textContent).toBe('最大 950 kg までです');
    type(['Backspace', 'Backspace', 'Backspace', '3', '8', '0', 'Enter']);
    expect(view.getByTestId('slip-split-cell-0-1').textContent).toContain('380 kg');
    expect(view.getByTestId('slip-split-cell-0-1').textContent).toContain('総 400');
    expect(view.getByTestId('slip-split-cell-0-0').textContent).toContain('570 kg');
    expect(view.getByTestId('slip-split-diff').textContent).toContain('差 ¥0');
    fireEvent.click(view.getByTestId('slip-split-confirm'));
    expect(onConfirm.mock.calls[0][0].moves[0]).toEqual([380]);
  });

  it('「全部」で丸ごと動き、1 枚目が空なら確定できない', () => {
    const { view, onConfirm } = mount([row({ grossWeight: '1000' }), row({ productName: '銅', grossWeight: '50', unitPrice: '1000' })]);
    fireEvent.click(view.getByTestId('slip-split-cell-1-1'));
    fireEvent.click(view.getByText('全部'));
    fireEvent.click(view.getByTestId('slip-split-pad-ok'));
    fireEvent.click(view.getByTestId('slip-split-confirm'));
    expect(wholeOf(onConfirm.mock.calls[0][0], 1)).toBe(1);
    expect(view.getByTestId('slip-split-total-1').textContent).toContain('1/7 行');
  });

  it('固定の重量引は伝票 1 に付き、2 枚目にも行があれば「ここへ移す」・ゴミ代は伝票 1', () => {
    const { view } = mount([row({ grossWeight: '1000', weightDeduction: '10', unitPrice: '1' })], 600);
    expect(view.queryByText('ここへ移す')).toBeNull();
    fireEvent.click(view.getByTestId('slip-split-cell-0-1'));
    type(['5', '0', '0', 'Enter']);
    fireEvent.click(view.getByText('ここへ移す'));
    expect(view.getByTestId('slip-split-cell-0-1').textContent).toContain('総 510');
    expect(view.getByTestId('slip-split-gomi').textContent).toContain('−¥600');
  });

  it('🔴 PR-B1: 2 枚目を「別の方」にすると支払を選べ・ゴミ代を移せ・印紙は名義ごと（4 万＋4 万でも印紙なし）', () => {
    const { view, onConfirm } = mount([row({ productName: '銅A', grossWeight: '40', unitPrice: '1000' }), row({ productName: '銅B', grossWeight: '40', unitPrice: '1000' })], 500);
    fireEvent.click(view.getByTestId('slip-split-cell-1-1'));
    fireEvent.click(view.getByText('全部'));
    fireEvent.click(view.getByTestId('slip-split-pad-ok'));
    // 同じお客様: 支払は元と同じ・ゴミ代は移せない・合算 8 万で印紙 1 回
    expect(view.getByTestId('slip-split-payment-1').querySelector('[role="combobox"]')).toBeNull();
    expect(view.getByTestId('slip-split-gomi-1').textContent).toBe('');
    expect(view.getByTestId('slip-split-stamp').textContent).toContain('合計 ¥80,000 → 印紙 ¥200 を 1 回');
    fireEvent.click(view.getByTestId('slip-split-party-1-OTHER_PERSONAL'));
    expect(view.getByTestId('slip-split-stamp').textContent).toBe('印紙・台帳：元のお客様（伝票 1）合計 ¥40,000 → 印紙なし ／ 別の方（伝票 2）合計 ¥40,000 → 印紙なし');
    fireEvent.change(view.getByTestId('slip-split-payment-1').querySelector('[role="combobox"]')!, { target: { value: 'MONTHLY' } });
    fireEvent.click(view.getByTestId('slip-split-gomi-1').querySelector('button')!);
    expect(view.getByTestId('slip-split-gomi-1').textContent).toContain('−¥500');
    fireEvent.click(view.getByTestId('slip-split-confirm'));
    expect(onConfirm.mock.calls[0][0]).toMatchObject({ parties: ['SAME', 'OTHER_PERSONAL'], payments: [null, 'MONTHLY'], gomiAt: 1 });
  });

  describe('🔴 裁定 167: 印紙の案内は現金だけ・分け台のどこにも振込／月結の印紙を出さない', () => {
    const copper = (name: string) => row({ productName: name, grossWeight: '40', unitPrice: '1000' });
    const moveAll = (view: ReturnType<typeof mount>['view']) => {
      fireEvent.click(view.getByTestId('slip-split-cell-1-1'));
      fireEvent.click(view.getByText('全部'));
      fireEvent.click(view.getByTestId('slip-split-pad-ok'));
    };

    it.each(['TRANSFER', 'MONTHLY', 'PAY_LATER'] as const)('%s は 5 万以上でも印紙の字が 1 つも出ない', method => {
      const { view } = mount([copper('銅A'), copper('銅B')], 0, method);
      moveAll(view);
      expect(view.getByTestId('slip-split-stamp').textContent).toBe('台帳：元のお客様（伝票 1・2）合計 ¥80,000');
      expect(view.baseElement.textContent).not.toContain('印紙');
    });

    it('現金は今までと 1 字も変わらない（未満は「印紙なし」・以上は 1 回）', () => {
      const { view } = mount([copper('銅A'), copper('銅B')], 0, 'CASH');
      expect(view.getByTestId('slip-split-stamp').textContent).toBe('印紙・台帳：元のお客様（伝票 1）合計 ¥80,000 → 印紙 ¥200 を 1 回');
      fireEvent.click(view.getByTestId('slip-split-cell-1-1'));
      fireEvent.click(view.getByText('全部'));
      fireEvent.click(view.getByTestId('slip-split-pad-ok'));
      fireEvent.click(view.getByTestId('slip-split-party-1-OTHER_PERSONAL'));
      expect(view.getByTestId('slip-split-stamp').textContent).toBe('印紙・台帳：元のお客様（伝票 1）合計 ¥40,000 → 印紙なし ／ 別の方（伝票 2）合計 ¥40,000 → 印紙なし');
    });

    it('現金と振込が混ざれば、現金の名義にだけ印紙を書き、振込の名義には書かない', () => {
      const { view } = mount([copper('銅A'), copper('銅B')], 0, 'CASH');
      moveAll(view);
      fireEvent.click(view.getByTestId('slip-split-party-1-OTHER_PERSONAL'));
      fireEvent.change(view.getByTestId('slip-split-payment-1').querySelector('[role="combobox"]')!, { target: { value: 'TRANSFER' } });
      expect(view.getByTestId('slip-split-stamp').textContent).toBe('印紙・台帳：元のお客様（伝票 1）合計 ¥40,000 → 印紙なし ／ 別の方（伝票 2）合計 ¥40,000');
    });

    it('裁定 111: 案内の行は 2 行分の高さを常に取る（支払を切り替えて字が減っても分け台が跳ねない）', () => {
      const { view } = mount([copper('銅A'), copper('銅B')], 0, 'CASH');
      moveAll(view);
      fireEvent.click(view.getByTestId('slip-split-party-1-OTHER_PERSONAL'));
      const line = () => view.getByTestId('slip-split-stamp');
      expect(line().className).toContain('min-h-10');
      fireEvent.change(view.getByTestId('slip-split-payment-1').querySelector('[role="combobox"]')!, { target: { value: 'MONTHLY' } });
      expect(line().className).toContain('min-h-10');
    });
  });

  it('1 枚目の名義は押せない（元のお客様のまま）', () => {
    const { view } = mount([row({})]);
    expect((view.getByTestId('slip-split-party-0-SAME') as HTMLButtonElement).disabled).toBe(true);
    expect(view.queryByTestId('slip-split-party-0-OTHER_PERSONAL')).toBeNull();
  });
});

// jsdom は寸法を測れないので「高さと幅を中身に預けていない」形を釘付けにする。実測は PR に記録（2・3 枚で列 x・表の高さ・弾窓の高さが不変）
describe('分け台は名義を切り替えても動かない（裁定 111・A 審の指摘）', () => {
  const classOf = (el: Element) => el.getAttribute('class') ?? '';

  it('🔴 表は固定レイアウト：案内の字で列が広がらない', () => {
    const { view } = mount([row({})]);
    expect(classOf(view.getByRole('table'))).toContain('table-fixed');
  });

  it('🔴 案内は名義が変わっても同じ箱のまま 2 行分を取る・支払は字でも選択でも同じ高さ', () => {
    const { view } = mount([row({})]);
    const hintClass = () => classOf(view.getByTestId('slip-split-party-hint-1'));
    const same = hintClass();
    expect(same).toMatch(/\bh-8\b/);
    expect(same).toContain('line-clamp-2');
    expect(same).toMatch(/\bleading-4\b/);

    expect(classOf(view.getByTestId('slip-split-payment-text-1'))).toMatch(/\bh-7\b/);
    fireEvent.click(view.getByTestId('slip-split-party-1-OTHER_PERSONAL'));
    expect(hintClass()).toBe(same);
    expect(classOf(view.getByTestId('slip-split-payment-1').querySelector('[role="combobox"]')!)).toMatch(/\bh-7\b/);
  });

  it('🔴 3 枚の狭い列でも名義の釦は列の中に収まる（はみ出さず省略＋title）', () => {
    const { view } = mount([row({})]);
    const b = view.getByTestId('slip-split-party-1-SAME');
    expect(classOf(b)).toContain('min-w-0');
    expect(classOf(b)).toContain('truncate');
    expect(b.getAttribute('title')).toBe('同じお客様');
  });

  it('🔴 小計の消費税の行は 2 行分を常に取る：枚を足しても下の行が押し下がらない', () => {
    const { view } = mount([row({})]);
    const detail = view.getByTestId('slip-split-total-0').querySelector('div:last-child')!;
    expect(classOf(detail)).toMatch(/\bh-8\b/);
    expect(classOf(detail)).toContain('line-clamp-2');
  });
});
