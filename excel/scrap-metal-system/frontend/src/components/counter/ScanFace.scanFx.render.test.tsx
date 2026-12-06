// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScanFace } from './CounterFaces';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { CARD_GUIDE_RATIO } from '../../utils/counterIdDocumentCapture';

/**
 * 読み取り中の演出（大王 2026-10-17「就这个，交去做」・D 草稿 v2）。
 * 段の判断は純関数（`scanFx`）が持つ —— ここは「その段で何が描かれるか」だけを留める。
 */

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  // 枠は実寸から大きさを決める（`scanFrameSize`）。測れないと枠ごと描かれない
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 900, height: 500, top: 0, left: 0, right: 900, bottom: 500, x: 0, y: 0,
    toJSON: () => ({}),
  } as DOMRect);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const base = { phase: 'IDLE' as const, camera: 'READY' as const, testMode: false, onRead: () => {} };

describe('読み取り中', () => {
  it('窓・四隅・往復する光が出て、見出しは「そのままお待ちください」・札は「読み取り中…」', () => {
    render(<ScanFace {...base} phase="READING" />);
    const fx = screen.getByTestId('counter-scan-fx');
    expect(fx.dataset.fx).toBe('SCANNING');
    expect(fx.style.width).toBe(`${CARD_GUIDE_RATIO * 100}%`);
    expect(fx.querySelectorAll('.counter-scan-cn')).toHaveLength(4);
    expect(screen.getByTestId('counter-scan-sweep')).toBeTruthy();
    expect(screen.getByText('そのままお待ちください')).toBeTruthy();
    expect(screen.getByTestId('counter-scan-message').textContent).toContain('読み取り中…');
    expect(screen.getByTestId('counter-scan-spinner')).toBeTruthy();
    expect(screen.queryByTestId('counter-scan-check')).toBeNull();
  });

  it('破線は透かすだけで寸法は変えない（四隅が同じ場所を指す）', () => {
    render(<ScanFace {...base} phase="READING" />);
    const guide = screen.getByTestId('counter-card-guide');
    expect(guide.className).toContain('opacity-0');
    expect(guide.style.width).toBe(`${CARD_GUIDE_RATIO * 100}%`);
  });

  it('演出は手勢を食べない（枠はカメラを開き直す受け皿）', () => {
    render(<ScanFace {...base} phase="READING" />);
    expect(screen.getByTestId('counter-scan-fx').className).toContain('pointer-events-none');
  });
});

describe('読めた（約 1.2 秒）', () => {
  it('✓ を描き、四隅は緑の段、札と見出しは「読み取りました」。光はもう走らない', () => {
    render(<ScanFace {...base} phase="READING" readOk />);
    expect(screen.getByTestId('counter-scan-fx').dataset.fx).toBe('READ_OK');
    expect(screen.getByTestId('counter-scan-check')).toBeTruthy();
    expect(screen.queryByTestId('counter-scan-sweep')).toBeNull();
    expect(screen.queryByTestId('counter-scan-spinner')).toBeNull();
    const plate = screen.getByTestId('counter-scan-message');
    expect(plate.textContent).toBe('✓読み取りました');
    expect(plate.className).toContain('counter-scan-ok-plate');
    expect(screen.getAllByText('読み取りました').length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText('そのままお待ちください')).toBeNull();
  });
});

describe('🔴 ✓ も光も出さない便', () => {
  it('読めなかった（置き直し）は ✓ を出さず、見出しは元のまま', () => {
    render(<ScanFace {...base} phase="RETRY" />);
    expect(screen.queryByTestId('counter-scan-fx')).toBeNull();
    expect(screen.queryByTestId('counter-scan-check')).toBeNull();
    expect(screen.getByText('証明書を左の台に置いてください')).toBeTruthy();
    expect(screen.getByTestId('counter-card-guide').className).not.toContain('opacity-0');
  });

  it('置くのを待つ頁には何も重ねない', () => {
    render(<ScanFace {...base} />);
    expect(screen.queryByTestId('counter-scan-fx')).toBeNull();
  });

  it('カメラが動いていない便では読み取り中でも光を走らせない', () => {
    render(<ScanFace {...base} phase="READING" camera="UNAVAILABLE" />);
    expect(screen.queryByTestId('counter-scan-fx')).toBeNull();
  });
});
