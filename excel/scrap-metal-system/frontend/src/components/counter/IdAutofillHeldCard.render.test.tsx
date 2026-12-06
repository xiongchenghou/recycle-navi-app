// @vitest-environment jsdom
//
// 護欄で止めたカードの描画（裁定 190〔仮番〕・D 草稿 D7WEytMs3HNqniUWw8dpyU）。判定は utils/idAutofillHeld.test.ts。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import IdAutofillHeldCard from './IdAutofillHeldCard';
import type { CounterAutofillHeld } from '../../api/counter';
import { useLayoutStore } from '../../stores/useLayoutStore';

const api = vi.hoisted(() => ({ apply: vi.fn(), keep: vi.fn(), idThumbs: vi.fn() }));
vi.mock('../../api/counter', () => ({ applyCounterAutofill: api.apply, keepCounterAutofill: api.keep }));
vi.mock('../../api/customers', () => ({ customerApi: { idThumbs: api.idThumbs } }));

const one: CounterAutofillHeld = {
  reason: 'BIRTH_CONFLICT', customerId: 47148,
  current: { name: '検証門 一郎', address: '架空区 1-2-3', birthDate: '1958-03-02' },
  document: { name: '検証門 一郎', address: '架空区 1-2-3', birthDate: '1991-07-11' },
  documentReadAt: null, candidates: [], moreCandidates: 0,
};
const many: CounterAutofillHeld = {
  ...one, reason: 'SAME_PLATE_SURNAME', moreCandidates: 2,
  candidates: [
    { customerId: 47148, name: '検証門', plateNo: '7403', lastVisit: '2026-09-20', birthDate: null, hasIdImage: false },
    { customerId: 38120, name: '検証門 誠', plateNo: '7403', lastVisit: '2026-08-11', birthDate: '1958-03-02', hasIdImage: true },
    { customerId: 29007, name: '検証門 花', plateNo: '7403', lastVisit: null, birthDate: '1962-11-30', hasIdImage: true },
  ],
};

function show(held: CounterAutofillHeld, over: Partial<Parameters<typeof IdAutofillHeldCard>[0]> = {}) {
  const props = { sessionId: 's1', slipId: 9, held, folded: false, onFoldedChange: vi.fn(), onApplied: vi.fn(), onKept: vi.fn(), ...over };
  return { props, ...render(<IdAutofillHeldCard {...props} />) };
}

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.apply.mockReset(); api.keep.mockReset(); api.idThumbs.mockReset();
  api.apply.mockResolvedValue([]); api.keep.mockResolvedValue(undefined);
  api.idThumbs.mockResolvedValue({ data: [{ customerId: 38120, documentId: 1, thumbMime: 'image/jpeg', thumbBase64: 'QUJD' }] });
});
afterEach(cleanup);

describe('IdAutofillHeldCard', () => {
  it('①②: 違う欄だけに「違う」。押さなければ何も呼ばない', () => {
    show(one);
    expect(screen.getByTestId('autofill-held-reason').textContent).toBe('生年月日が違います（ご家族の可能性も）');
    expect(within(screen.getByTestId('autofill-held-current')).getAllByText('違う')).toHaveLength(1);
    expect(screen.getByText('検証門 一郎 に')).toBeTruthy();
    expect(screen.getByText('検証門 一郎 のまま')).toBeTruthy();
    expect(api.apply).not.toHaveBeenCalled();
    expect(api.keep).not.toHaveBeenCalled();
  });

  it('「証明書に合わせる」は押した時の今の登録を楽観錠に渡す', async () => {
    const { props } = show(one);
    fireEvent.click(screen.getByTestId('autofill-held-apply'));
    await waitFor(() => expect(props.onApplied).toHaveBeenCalled());
    expect(api.apply).toHaveBeenCalledWith('s1', { slipId: 9, customerId: 47148, expected: one.current, expectedDocument: one.document });
  });

  it('🔴 合わせられなければカードを残し、予約の 1 行へ理由を出す', async () => {
    api.apply.mockRejectedValue(new Error('409'));
    const { props } = show(one);
    expect(screen.getByTestId('autofill-held-error').textContent).toBe('');
    fireEvent.click(screen.getByTestId('autofill-held-apply'));
    await waitFor(() => expect(screen.getByTestId('autofill-held-error').textContent).toContain('合わせられませんでした'));
    expect(props.onApplied).not.toHaveBeenCalled();
    expect(screen.getByTestId('autofill-held')).toBeTruthy();
  });

  it('🔴「今の登録のまま」は後端に覚えさせて閉じる。通信に失敗しても閉じる（登録は変わっていない）', async () => {
    const { props } = show(one);
    fireEvent.click(screen.getByTestId('autofill-held-keep'));
    await waitFor(() => expect(props.onKept).toHaveBeenCalled());
    expect(api.keep).toHaveBeenCalledWith('s1', { slipId: 9, customerId: 47148 });
    cleanup();
    api.keep.mockRejectedValue(new Error('500'));
    const failing = show(one);
    fireEvent.click(screen.getByTestId('autofill-held-keep'));
    await waitFor(() => expect(failing.props.onKept).toHaveBeenCalled());
  });

  it('たたむと小さな札だけになり、押すと戻る。札の間は押せる釦が無い', () => {
    const { props } = show(one, { folded: true });
    expect(screen.queryByTestId('autofill-held')).toBeNull();
    fireEvent.click(screen.getByTestId('autofill-held-folded'));
    expect(props.onFoldedChange).toHaveBeenCalledWith(false);
    cleanup();
    const open = show(one);
    fireEvent.click(screen.getByTestId('autofill-held-fold'));
    expect(open.props.onFoldedChange).toHaveBeenCalledWith(true);
  });

  it('③: 件数は写しのある登録だけ。今の客は押せて「証明書なし」、他は見るだけ', async () => {
    show(many);
    expect(screen.getByText('同じ車号・同じ姓で証明書のある登録が 4 件あります')).toBeTruthy();
    const current = screen.getByTestId('autofill-held-candidate-47148');
    expect(within(current).getByText('この伝票')).toBeTruthy();
    expect(within(current).getByTestId('autofill-held-no-image')).toBeTruthy();
    expect(within(current).getByTestId('autofill-held-apply')).toBeTruthy();
    const other = screen.getByTestId('autofill-held-candidate-38120');
    expect(within(other).getByText('見るだけ')).toBeTruthy();
    expect(within(other).queryByRole('button')).toBeNull();
    expect(within(other).getByText('生年月日 1958/03/02')).toBeTruthy();
    expect(within(other).getByText('車号 7403・前回 08/11')).toBeTruthy();
    expect(screen.getByTestId('autofill-held-more').textContent).toBe('ほか 2 件');
    await waitFor(() => expect(screen.getByTestId('autofill-held-thumb-38120')).toBeTruthy());
  });

  it('🔴 小図は写しのある候補だけを 1 回だけ聞く（描き直しで監査を増やさない）', async () => {
    const { rerender, props } = show(many);
    await waitFor(() => expect(screen.getByTestId('autofill-held-thumb-38120')).toBeTruthy());
    rerender(<IdAutofillHeldCard {...props} held={{ ...many }} />);
    rerender(<IdAutofillHeldCard {...props} held={{ ...many }} folded />);
    rerender(<IdAutofillHeldCard {...props} held={{ ...many }} />);
    expect(api.idThumbs).toHaveBeenCalledTimes(1);
    expect(api.idThumbs.mock.calls[0][0]).toEqual([38120, 29007]);
  });

  it('①②のカードは小図を聞かない', () => {
    show(one);
    expect(api.idThumbs).not.toHaveBeenCalled();
  });
});
