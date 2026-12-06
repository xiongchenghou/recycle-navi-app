// @vitest-environment jsdom
//
// 本番の /field は品名待ちの行の覚え（drafts）を端末の localStorage で渡す（#1064・A RETURN ②: 外しても誰も気づかない）
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import type { FieldDeviceProps } from './FieldDevice';

const seen: FieldDeviceProps[] = [];
vi.mock('./FieldDevice', () => ({ default: (p: FieldDeviceProps) => { seen.push(p); return null; } }));
vi.mock('./realFieldRuntime', () => ({ realFieldRuntime: () => ({ pairing: {}, port: {} }), probeFieldLockdown: () => Promise.resolve() }));

afterEach(() => { cleanup(); seen.length = 0; window.localStorage.clear(); });

describe('FieldLiveRoute', () => {
  it('開単画面へ drafts を渡し、その覚えは端末の localStorage に置かれる', async () => {
    const { default: FieldLiveRoute } = await import('./FieldLiveRoute');
    render(<FieldLiveRoute />);
    const drafts = seen[0]?.page?.drafts;
    expect(drafts).toBeDefined();
    const row = { key: 'local:1', readingId: null, lineId: null, productId: null, productName: '', gross: '125', tare: '0', dustRate: '', deduction: '' };
    drafts!.save({ 'w:A': [row] }, Date.now());
    expect(window.localStorage.getItem('field-draft-rows/1')).toContain('"gross":"125"');
    expect(drafts!.load(Date.now())['w:A'][0]).toMatchObject({ gross: '125' });
  });
});
