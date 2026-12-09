// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, waitFor, cleanup } from '@testing-library/react';
import DemoBadge from './DemoBadge';
import { resetDemoModeCacheForTest } from '../../hooks/useDemoMode';

function mockStatus(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })));
}

describe('「デモ環境」の札', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals(); resetDemoModeCacheForTest(); });

  it('デモ環境では右上に浮かび（fixed）、押せない（流れを動かさない・111）', async () => {
    mockStatus({ demoMode: true });
    const { findByTestId } = render(<DemoBadge />);
    const badge = await findByTestId('demo-badge');
    expect(badge.className).toContain('fixed');
    expect(badge.className).toContain('pointer-events-none');
    expect(badge.textContent).toMatch(/デモ環境|演示环境|Demo/);
  });

  it('本番（demoMode:false）では何も描かない', async () => {
    mockStatus({ demoMode: false });
    const { queryByTestId } = render(<DemoBadge />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    await Promise.resolve();
    expect(queryByTestId('demo-badge')).toBeNull();
  });

  it('公開口が落ちても本番扱い（札を出さない）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const { queryByTestId } = render(<DemoBadge />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    expect(queryByTestId('demo-badge')).toBeNull();
  });
});
