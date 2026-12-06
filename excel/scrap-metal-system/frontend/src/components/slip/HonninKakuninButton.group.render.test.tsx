// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const pdf = vi.fn(async (id: number) => ({ data: new Blob([String(id)]) }));
const printPdfBlob = vi.fn(async () => {});
vi.mock('../../api/honninKakunin', () => ({ honninKakuninApi: { pdf: (id: number) => pdf(id) } }));
vi.mock('../../utils/printPdf', () => ({ printPdfBlob: (...a: unknown[]) => printPdfBlob(...(a as [])) }));

import HonninKakuninButton from './HonninKakuninButton';

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN' } as never);
  pdf.mockClear(); printPdfBlob.mockClear();
});
afterEach(cleanup);

describe('本人確認書: 続き伝票の束', () => {
  it('1 回押せば各枚の本人確認書を紙の順に刷る（釦は 1 つ）', async () => {
    render(<HonninKakuninButton slipId={87} slipNo={100045} visualState="confirmed"
      group={[{ id: 87, no: 100045 }, { id: 89, no: 100046 }]} />);
    expect(screen.getAllByTestId('slip-honnin-kakunin')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('slip-honnin-kakunin'));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(2));
    expect(pdf.mock.calls.map(c => c[0])).toEqual([87, 89]);
    expect(printPdfBlob.mock.calls.map(c => (c as unknown[])[1])).toEqual(['本人確認書_100045', '本人確認書_100046']);
  });

  it('陽性対照: 束が無ければ 1 枚だけ', async () => {
    render(<HonninKakuninButton slipId={87} slipNo={100045} visualState="confirmed" />);
    fireEvent.click(screen.getByTestId('slip-honnin-kakunin'));
    await waitFor(() => expect(pdf).toHaveBeenCalledTimes(1));
  });
});
