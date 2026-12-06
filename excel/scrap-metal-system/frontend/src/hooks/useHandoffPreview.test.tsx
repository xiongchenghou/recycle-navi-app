// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HandoffPreview } from '../utils/counterHandoffRoute';

const api = vi.hoisted(() => ({ preview: vi.fn() }));
vi.mock('../api/counter', () => ({ getCounterHandoffPreview: api.preview }));
import { useHandoffPreview } from './useHandoffPreview';

const answer = (over: Partial<HandoffPreview> = {}): HandoffPreview =>
  ({ customerId: 41, testMode: false, eligible: false, reason: 'MASTER_PROFILE_INCOMPLETE', phonePresent: false, ...over });

beforeEach(() => vi.resetAllMocks());

describe('useHandoffPreview（「OCR へ渡す」の道の予告・裁定349〔仮番〕）', () => {
  it('選んだ客の答えを読む', async () => {
    api.preview.mockResolvedValueOnce(answer());
    const { result } = renderHook(() => useHandoffPreview(41, false, false, 0));
    await waitFor(() => expect(result.current).toEqual(answer()));
    expect(api.preview).toHaveBeenCalledWith(41, false, expect.anything());
  });

  it('🔴 主档の住所・電話を直したら（revision が進む）読み直す —— 「住所なし」「電話なし」の札を残さない（A c349 nit）', async () => {
    api.preview.mockResolvedValueOnce(answer());
    const { result, rerender } = renderHook(({ rev }) => useHandoffPreview(41, false, false, rev), { initialProps: { rev: 0 } });
    await waitFor(() => expect(result.current?.reason).toBe('MASTER_PROFILE_INCOMPLETE'));
    api.preview.mockResolvedValueOnce(answer({ eligible: true, reason: null, phonePresent: true }));
    rerender({ rev: 1 });
    await waitFor(() => expect(result.current?.eligible).toBe(true));
    expect(result.current?.phonePresent).toBe(true);
    expect(api.preview).toHaveBeenCalledTimes(2);
  });

  it('客なし・受付中は読まない／失敗は null（釦は今までの字・止めない）', async () => {
    renderHook(() => useHandoffPreview(null, false, false, 0));
    renderHook(() => useHandoffPreview(41, false, true, 0));
    expect(api.preview).not.toHaveBeenCalled();
    api.preview.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useHandoffPreview(41, false, false, 0));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(result.current).toBeNull();
  });
});
