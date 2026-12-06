// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrintCueStore } from '../stores/usePrintCueStore';
import { usePrintCue } from './usePrintCue';

const chime = vi.hoisted(() => vi.fn(() => 'played'));
vi.mock('../utils/arrivalChime', () => ({ playPrintReadyChime: chime }));

const session = (confirmed: boolean) => ({
  id: 's1', mode: 'SALE', status: 'IN_PROGRESS',
  details: confirmed ? { rev: 'r1', total: 100, confirmedRev: 'r1', confirmedTotal: 100 } : { rev: 'r1', total: 100 },
}) as never;
const input = (tabId: string, confirmed: boolean) => ({
  tabId, slipType: 'SALE', session: session(confirmed), currentRevision: 'r1',
  printed: false, managementOnly: false, autoPrint: false,
});

describe('usePrintCue の鳴らし方（大王 2026-10-13 方案 B）', () => {
  beforeEach(() => { usePrintCueStore.setState({ byTab: {}, chimed: new Set() }); chime.mockClear(); });

  it('🔴 同じ受付を 2 枚の SlipForm が同時に見ていても、確認へ変わった瞬間は 1 回だけ鳴る（claimChime の去重）', () => {
    const a = renderHook((p: { confirmed: boolean }) => usePrintCue(input('t1', p.confirmed)), { initialProps: { confirmed: false } });
    const b = renderHook((p: { confirmed: boolean }) => usePrintCue(input('t2', p.confirmed)), { initialProps: { confirmed: false } });
    a.rerender({ confirmed: true });
    b.rerender({ confirmed: true });
    expect(a.result.current.cue.kind).toBe('waiting');
    expect(b.result.current.cue.kind).toBe('waiting');
    expect(chime).toHaveBeenCalledTimes(1);
  });

  it('前提: 1 枚だけなら未確認→確認で 1 回鳴る（上の 1 回が「鳴らない」で通っていないことの対照）', () => {
    const a = renderHook((p: { confirmed: boolean }) => usePrintCue(input('t1', p.confirmed)), { initialProps: { confirmed: false } });
    expect(chime).not.toHaveBeenCalled();
    a.rerender({ confirmed: true });
    expect(chime).toHaveBeenCalledTimes(1);
  });
});
