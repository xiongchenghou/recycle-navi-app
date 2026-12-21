// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { translate, type TranslateParams, type TranslationKey } from '../../i18n';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { resolveRailCheckout, railWeighing, type RailCheckoutInput } from '../../utils/railCheckout';
import RailCheckout, { type RailLockedTool } from './RailCheckout';
import RailSlipWeighing from './RailSlipWeighing';

// 新しい配置の右栏・結算区（大王 2026-11-19 Q1「方案一」・Q2「甲」）。5 段は全状態で必ず在り、中身だけ替わる（111）。
// 回頭路の行は 2026-11-25 に畳んだ（大王 問答卡「放状态行最右边」）: 編集に戻す／強制印刷は状態行の右端・取消は「更多 ▾」の一番下
const t = (key: TranslationKey, params?: TranslateParams) => translate('ja-JP', key, params);
const NO_LOCK = { primary: null, editReturn: false, voidTransaction: false } as const;

function input(over: Partial<RailCheckoutInput> = {}): RailCheckoutInput {
  return {
    visualState: 'ready', isSale: false, paymentMethod: 'CASH', totalAmount: 55000, taxAmount: 5000, taxRate: 10,
    bundleTotal: 55000,
    breakdown: { bundleTotal: null, stamp: 200, gomi: null, result: { kind: 'cash', amount: 54800 } },
    box: { kind: 'give', amount: 54800, plain: false },
    beforeDeduction: null, amountOverflow: false, locked: NO_LOCK,
    exit: { kind: 'create', label: '新規伝票を作成' },
    executeLabel: '保存して印刷', offerForcePrint: false, overrideHint: null, saveDisabledReason: null,
    executeSummary: '実行: 保存・印刷',
    ...over,
  };
}

function draw(over: Partial<RailCheckoutInput> = {}, handlers: Partial<Record<'onMain' | 'onEditReturn' | 'onRateToggle', () => void>> = {},
  tools: RailLockedTool[] = []) {
  const view = resolveRailCheckout(input(over), t);
  render(
    <RailCheckout
      view={view}
      executeSlot={<div className="entry-form__execute" data-testid="exec-slot"><button type="button">保存して印刷</button></div>}
      onMain={handlers.onMain ?? vi.fn()}
      editTools={<><button type="button" data-testid="tool-save">保存</button><button type="button" data-testid="tool-field">外場へ回す</button></>}
      lockedTools={tools}
      honnin={<button type="button" data-testid="tool-honnin">本人確認書</button>}
      onEditReturn={handlers.onEditReturn ?? vi.fn()}
      forceSlot={<button type="button" data-testid="force-slot">署名なしで強制印刷</button>}
      onRateToggle={handlers.onRateToggle ?? vi.fn()}
    >
      <span data-testid="kept-mounted" />
    </RailCheckout>,
  );
  return view;
}

const SEGMENTS = ['rail-status', 'rail-money', 'rail-hint', 'rail-main', 'rail-tools'];
const STATES = ['empty', 'partial', 'drafted', 'ready', 'saved', 'modified', 'printed', 'confirmed', 'saleUnconfirmed', 'saleConfirmed', 'void'] as const;

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('RailCheckout: 5 段の骨架', () => {
  it('どの状態でも 5 段が同じ順で在る（出入りで下を動かさない・111）', () => {
    for (const s of STATES) {
      draw({ visualState: s, isSale: s.startsWith('sale') });
      const root = screen.getByTestId('rail-checkout');
      const order = [...root.children].map(c => c.getAttribute('data-testid')).filter(Boolean);
      expect(order, s).toEqual([...SEGMENTS, 'kept-mounted']);
      expect(within(screen.getByTestId('rail-money')).getAllByRole('row'), s).toHaveLength(4);
      cleanup();
    }
  });

  it('状態行は 区分→支払方法→状態→右端の席 の順で、席はどの状態でも在る（111）', () => {
    for (const s of STATES) {
      draw({ visualState: s, isSale: s.startsWith('sale') });
      const kids = [...screen.getByTestId('rail-status').children];
      expect(kids.map(c => c.className.split(' ')[0]), s).toEqual(['rail-co__kind', 'rail-co__pay', 'rail-co__state', 'rail-co__action']);
      cleanup();
    }
  });

  it('画面に出さない部品（仮条の参考など）も載ったまま', () => {
    draw();
    expect(screen.getByTestId('kept-mounted')).toBeTruthy();
  });
});

describe('RailCheckout: 編集中', () => {
  it('主の釦の席は今の「保存して印刷 ▾」の塊・道具は編集の釦・状態行の右端は空', () => {
    draw({ visualState: 'ready' });
    expect(within(screen.getByTestId('rail-main')).getByTestId('exec-slot')).toBeTruthy();
    expect(screen.getByTestId('tool-save')).toBeTruthy();
    expect(screen.getByTestId('tool-field')).toBeTruthy();
    expect(screen.queryByTestId('tool-honnin')).toBeNull();
    expect(screen.getByTestId('rail-action').childElementCount).toBe(0);
    expect(screen.queryByTestId('force-slot')).toBeNull();
    expect(screen.queryByText(t('slip.rail.action.edit'))).toBeNull();
  });

  it('印刷が止められているときだけ、状態行の右端に「署名なしで強制印刷」の席', () => {
    draw({ visualState: 'saved', offerForcePrint: true });
    expect(within(screen.getByTestId('rail-action')).getByTestId('force-slot')).toBeTruthy();
  });

  it('買取の大きい数はお渡しする現金・告げる額は表の 1 行目', () => {
    draw({ visualState: 'ready' });
    expect(screen.getByTestId('slip-handover-amount').textContent).toBe('¥54,800');
    expect(screen.getByTestId('slip-total-big').textContent).toContain('¥55,000');
  });

  it('販売の大きい数は伝票合計・税率の切替は押せる', () => {
    const onRateToggle = vi.fn();
    draw({ visualState: 'ready', isSale: true, totalAmount: 330000, taxAmount: 30000, box: { kind: 'none' }, breakdown: null }, { onRateToggle });
    expect(screen.getByTestId('slip-total-big').textContent).toBe('¥330,000');
    const rate = within(screen.getByTestId('rail-money')).getByRole('button');
    expect(rate.hasAttribute('disabled')).toBe(false);
    fireEvent.click(rate);
    expect(onRateToggle).toHaveBeenCalledTimes(1);
  });
});

describe('RailCheckout: 鎖定後', () => {
  const tools = (onPrint = vi.fn()): RailLockedTool[] => [
    { key: 'print', label: '印刷', count: 1, onClick: onPrint },
    { key: 'email', label: 'Mail', count: 0, onClick: vi.fn() },
  ];

  it('印刷済: 主の釦＝出納帳へ記入・状態行の右端＝編集に戻す・道具に回数の字（0 回は灰）', () => {
    const onMain = vi.fn(); const onEditReturn = vi.fn(); const onPrint = vi.fn();
    draw({ visualState: 'printed', locked: { primary: 'payment', editReturn: true, voidTransaction: false } }, { onMain, onEditReturn }, tools(onPrint));
    const main = within(screen.getByTestId('rail-main')).getByRole('button');
    expect(main.textContent).not.toBe('');
    expect(screen.queryByTestId('exec-slot')).toBeNull();
    fireEvent.click(main);
    expect(onMain).toHaveBeenCalledTimes(1);
    const back = within(screen.getByTestId('rail-action')).getByRole('button');
    expect(back.textContent).toBe(t('slip.rail.action.edit'));
    expect(back.getAttribute('title')).toBe(t('slip.action.backToEdit'));
    expect(back.querySelector('svg')).toBeNull();
    fireEvent.click(back);
    expect(onEditReturn).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('rail-tool-print').textContent).toContain('1 回');
    expect(screen.getByTestId('rail-tool-email').querySelector('small')?.hasAttribute('data-zero')).toBe(true);
    fireEvent.click(screen.getByTestId('rail-tool-print'));
    expect(onPrint).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('tool-honnin')).toBeTruthy();
    expect(screen.queryByTestId('force-slot')).toBeNull();
  });

  it('記入済: 状態行の右端は空・取消は右栏に出さない（「更多 ▾」へ）・主の釦＝出口', () => {
    draw({ visualState: 'confirmed', locked: { primary: null, editReturn: false, voidTransaction: true } }, {}, tools());
    expect(within(screen.getByTestId('rail-main')).getByRole('button').textContent).toBe('新規伝票を作成');
    expect(screen.queryByText(t('slip.action.voidTransaction'))).toBeNull();
    expect(screen.getByTestId('rail-action').childElementCount).toBe(0);
  });

  it('作廃: 道具は破線の説明だけ（印刷・送信の釦を出さない）・主の釦は白地', () => {
    draw({ visualState: 'void', locked: { primary: null, editReturn: false, voidTransaction: false } }, {}, tools());
    expect(screen.getByTestId('rail-tools').textContent).toBe(t('slip.rail.tools.voidNote'));
    expect(screen.queryByTestId('rail-tool-print')).toBeNull();
    expect(within(screen.getByTestId('rail-main')).getByRole('button').hasAttribute('data-ghost')).toBe(true);
  });

  it('販売の鎖定後は税率を切り替えられない', () => {
    draw({ visualState: 'saleUnconfirmed', isSale: true, box: { kind: 'none' }, breakdown: null,
      locked: { primary: 'saleRecord', editReturn: true, voidTransaction: false } }, {}, tools());
    const rate = within(screen.getByTestId('rail-money')).getAllByRole('button')[0];
    expect(rate.hasAttribute('disabled')).toBe(true);
  });
});

describe('RailSlipWeighing（甲: 鎖定した伝票の計量表・実時の読み値は出さない）', () => {
  it('総重量・皮重・引き・正味と来源を出す', () => {
    const w = railWeighing([
      { productName: '鉄', grossWeight: '12480', emptyWeight: '7350', dustDeduction: '130', weightDeduction: '', netWeight: '5000', unit: 'kg', scale: { gross: 'truck', tare: 'truck' } },
    ]);
    render(<RailSlipWeighing weighing={w} />);
    const card = screen.getByTestId('rail-slip-weighing');
    expect(card.textContent).toContain('12,480.0 kg');
    expect(card.textContent).toContain('7,350.0 kg');
    expect(card.textContent).toContain('−130.0 kg');
    expect(screen.getByTestId('rail-slip-weighing-net').textContent).toContain('5,000.0');
    expect(card.textContent).toContain('大秤から 2 回 · 手入力 0 回');
    expect(card.textContent).toContain('品目 1 行');
  });

  it('rest: 札は「計量終了」・「もう一度量る ⇧F9」を押すと onWake・鎖定の注記は出さない', () => {
    const w = railWeighing([{ productName: '鉄', grossWeight: '100', emptyWeight: '20', netWeight: '80', unit: 'kg' }]);
    const onWake = vi.fn();
    render(<RailSlipWeighing weighing={w} mode="rest" onWake={onWake} />);
    const card = screen.getByTestId('rail-slip-weighing');
    expect(card.getAttribute('data-mode')).toBe('rest');
    expect(card.textContent).toContain(t('slip.rail.weigh.restChip'));
    expect(card.textContent).not.toContain(t('slip.rail.weigh.note'));
    fireEvent.click(screen.getByTestId('rail-scale-wake'));
    expect(onWake).toHaveBeenCalledTimes(1);
  });

  it('locked では「もう一度量る」を出さない', () => {
    const w = railWeighing([{ productName: '鉄', grossWeight: '100', netWeight: '100', unit: 'kg' }]);
    render(<RailSlipWeighing weighing={w} />);
    expect(screen.queryByTestId('rail-scale-wake')).toBeNull();
  });

  it('行の印が無い（開き直した）伝票では回数を言わない', () => {
    const w = railWeighing([{ productName: '鉄', grossWeight: '100', netWeight: '100', unit: 'kg' }]);
    render(<RailSlipWeighing weighing={w} />);
    expect(screen.getByTestId('rail-slip-weighing').textContent).not.toContain('大秤から');
  });
});

describe('RailCheckout: 客が署名に入った合図（大王 2026-12-21）', () => {
  const money = () => screen.getByTestId('rail-money');
  const label = () => money().querySelector('.rail-co__money-label > span')!.textContent;
  it('見出しの字だけ替わり、行の数も大きな数も同じ', () => {
    draw(); const rows = money().querySelectorAll('tr').length; const big = screen.getByTestId('slip-handover-amount').textContent;
    expect(money().dataset.prep).toBeUndefined(); cleanup();
    draw({ prep: 'ready' });
    expect(label()).toBe('先に用意できます'); expect(money().dataset.prep).toBe('ready');
    expect(money().querySelectorAll('tr')).toHaveLength(rows); expect(screen.getByTestId('slip-handover-amount').textContent).toBe(big);
    cleanup(); draw({ prep: 'changed' });
    expect(label()).toBe('金額が変わりました'); expect(money().dataset.prep).toBe('changed');
  });
  it('続き伝票の束では、束の額だと分かる字にする', () => {
    draw({ prep: 'ready', bundleTotal: 90000 });
    expect(label()).toBe('先に用意できます（束の合計）');
  });
  it('記入済・作廃・客から頂く・現金なしでは、合図が来ても塗らない', () => {
    for (const over of [{ visualState: 'confirmed' }, { visualState: 'void' }, { box: { kind: 'collect', amount: 500 } }, { box: { kind: 'none' }, paymentMethod: 'MONTHLY' }] as const) {
      draw({ prep: 'ready', ...over } as never);
      expect(money().dataset.prep).toBeUndefined(); expect(label()).not.toBe('先に用意できます'); cleanup();
    }
  });
});
