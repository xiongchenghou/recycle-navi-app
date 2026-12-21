// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { CashPrep } from '../utils/counterCashPrep';
import CashHandOverZone from './CashHandOverZone';

/** 今までの下の帯（狭い窓）でも、客が署名に入った合図は同じ格の見出しだけで出す（大王 2026-12-21） */
const draw = (prep: CashPrep | null, bundleTotal = 5000) => {
  const view = render(<CashHandOverZone totalAmount={5000} bundleTotal={bundleTotal} breakdown={null}
    box={{ kind: 'give', amount: bundleTotal, plain: true }} paymentMethod="CASH" prep={prep} />);
  const box = screen.getByTestId('slip-handover');
  return { view, box, label: box.querySelector('.entry-form__give-label')!.textContent, text: box.textContent, nodes: view.container.querySelectorAll('*').length };
};
beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
afterEach(cleanup);

describe('CashHandOverZone: 署名に入った合図', () => {
  it('合図が無ければ今までの見出し。出ても要素は 1 つも増えない', () => {
    const off = draw(null); expect(off.label).toContain('お渡しする現金'); expect(off.box.dataset.prep).toBeUndefined(); cleanup();
    const on = draw('ready'); expect(on.label).toBe('先に用意できます'); expect(on.text).toContain('¥5,000'); expect(on.box.dataset.prep).toBe('ready');
    expect(on.nodes).toBe(off.nodes); cleanup();
    expect(draw('changed').label).toBe('金額が変わりました');
  });
  it('続き伝票の束では束の額だと言う', () => { expect(draw('ready', 9000).label).toBe('先に用意できます（束の合計）'); });
});
