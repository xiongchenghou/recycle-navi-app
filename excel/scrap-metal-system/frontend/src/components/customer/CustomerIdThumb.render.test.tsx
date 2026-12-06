// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { customerCellIdThumb } from '../../utils/counterStrip';
import SlipFormSource from '../SlipForm.tsx?raw';
import StripSource from './CounterSessionStrip.tsx?raw';
import { codeOnly } from '../../utils/testing/sourceGuards';

vi.mock('../../hooks/useCounterIdThumb', () => ({
  useCounterIdThumb: (id: number | null) => (id == null ? null : `data:image/png;base64,ID${id}`),
}));
const idIntake = vi.hoisted(() => vi.fn());
vi.mock('../../api/slips', () => ({ slipApi: { idIntake } }));

import CustomerIdThumb from './CustomerIdThumb';
import { useSlipIdIntake } from '../../hooks/useSlipIdIntake';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); idIntake.mockReset(); });
afterEach(() => cleanup());

/** 顧客名の格の証件の小図（大王 2026-09-27 草稿 push-details ④・受付条から移した） */
describe('どの写しを出すか', () => {
  it('受付中は受付の答え（写し／証明書なし）・受付が無ければ伝票の凍結した写し・どちらも無ければ出さない', () => {
    expect(customerCellIdThumb({ kind: 'IMAGE', intakeId: 5 }, 9)).toEqual({ kind: 'IMAGE', intakeId: 5 });
    expect(customerCellIdThumb({ kind: 'NONE' }, 9)).toEqual({ kind: 'NONE' });
    expect(customerCellIdThumb(null, 9)).toEqual({ kind: 'IMAGE', intakeId: 9 });
    expect(customerCellIdThumb(null, null)).toBeNull();
  });
});

describe('小図の見え方', () => {
  it('写し → 小図・押すと拡大（閲覧は記録されます）', () => {
    render(<CustomerIdThumb thumb={{ kind: 'IMAGE', intakeId: 7 }} />);
    fireEvent.click(screen.getByTestId('customer-id-thumb'));
    expect(screen.getByTestId('customer-id-large').getAttribute('src')).toBe('data:image/png;base64,ID7');
    expect(document.body.textContent).toContain('記録に残ります');
  });

  it('🔴 証明書なしの受付は「証明書なし」の印を残す（受付条から移しても消さない）', () => {
    render(<CustomerIdThumb thumb={{ kind: 'NONE' }} />);
    expect(screen.getByTestId('customer-id-none').textContent).toContain('証明書なし');
  });

  it('何も無ければ空の枠も出さない', () => {
    const { container } = render(<CustomerIdThumb thumb={null} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('伝票の写しの預かり id', () => {
  const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); }); };

  it('200 なら id・204 なら null・refreshKey が変われば取り直す・別の伝票の答えは返さない', async () => {
    idIntake.mockResolvedValueOnce({ status: 204, data: '' });
    const { result, rerender } = renderHook(({ id, key }) => useSlipIdIntake(id, key), { initialProps: { id: 1 as number | null, key: 'a' } });
    await flush();
    expect(result.current).toBeNull();
    idIntake.mockResolvedValueOnce({ status: 200, data: { intakeId: 42 } });
    rerender({ id: 1, key: 'b' });
    await flush();
    expect(result.current).toBe(42);
    idIntake.mockReturnValueOnce(new Promise(() => {}));
    rerender({ id: 2, key: 'b' });
    expect(result.current).toBeNull();
  });
});

describe('配線', () => {
  it('🔴 受付中は counterIdThumb で決める（session.intakeId を直に読まない・前の客の証明書を出さない）', () => {
    const code = codeOnly(SlipFormSource);
    // いま開いている伝票も渡す —— 別の伝票に結び付いた受付（「新規」の後の前の客）を出さない（A の査読 #416）
    expect(code).toMatch(/customerCellIdThumb\(\s*counterSession \? counterIdThumb\(counterLiveSession, counterSession\.id, tab\?\.savedSlipId \?\? null\) : null, slipIdIntake\)/);
    expect(code).toContain('<CustomerIdThumb thumb={customerThumb} sessionId={confirmedReceiptForPrint?.id} onUseName={isLocked ? undefined : name => { applyIdNameToSlip(updateFields, tabId, name); }} />');
    // 證件訂正の失効検知には intakeId を使う。小図の選択式だけを守り、無関係な効果を巻き込まない。
    const start = code.indexOf('const customerThumb =');
    const end = code.indexOf('const activeCounterSessionIdRef', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(code.slice(start, end)).not.toMatch(/counterLiveSession\??\.intakeId/);
  });

  it('🔴 「別の人」: 親は API → 伝票タブの客解除 → 受付の読み直し を通す（客を外さず選択頁だけ出す形にしない）', () => {
    const code = codeOnly(SlipFormSource);
    expect(code).toContain('onUndoAutoRecognition={undoAutoRecognition}');
    const start = code.indexOf('const undoAutoRecognition = async');
    const end = code.indexOf('const customerDetachFields', start);
    expect(start).toBeGreaterThan(-1);
    const body = code.slice(start, end);
    expect(body).toContain('undoCounterAutoRecognition(session.id');
    expect(body).toMatch(/expectedCustomerId: target\.customerId/);
    expect(body).toContain('customerId: undefined, ...customerDetachFields()');
    // 🔴 解くのは「いまの伝票 tab の客＝取り消した客」のときだけ。操作員がもう別の客へ選び直していたら、その客を巻き込まない（A 審 P2）
    expect(body).toMatch(/if \(live\?\.customerId === target\.customerId\) updateFields\(tabId, \{ customerId: undefined, \.\.\.customerDetachFields\(\) \}\)/);
    expect(body).toContain('handleCounterSessionRead(await getCounterSession(session.id))');
  });

  it('常態の受付条には小図を重複せず、例外核対窓だけ現在の証明書画像を取得する', () => {
    const code = codeOnly(StripSource);
    expect(code).not.toMatch(/counter-strip-id-thumb|counter-strip-id-none|<CustomerIdThumb/);
    // 通常の顧客欄が唯一の小図。例外の核対窓は現在の証件画像を必要とする。
    expect(code.match(/useCounterIdThumb\(/g)).toHaveLength(1);
    expect(code).toMatch(/useCounterIdThumb\(documentReview\?\.session\.intakeId, documentImageRevision, imageFailed\)/);
    expect(code).toMatch(/reviewCurrent && documentReview && createPortal\(/);
    expect(code).toContain('invalidateCounterIdThumbCache(pendingDocument.intakeId)');
  });
});
