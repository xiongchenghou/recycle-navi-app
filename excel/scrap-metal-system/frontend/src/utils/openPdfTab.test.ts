// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./downloadBlob', () => ({ downloadBlob: vi.fn() }));
import { downloadBlob } from './downloadBlob';
import { deliverPdf, openPdfInTab, reservePdfTab } from './openPdfTab';

/** 取引履歴の「PDF」が黙って落とすだけだった（大王 2026-11-11「失效的」）の再発を止める */
describe('openPdfTab', () => {
  let tab: { opener: unknown; closed: boolean; close: ReturnType<typeof vi.fn>; location: { href: string }; document: Document };
  let open: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    tab = { opener: window, closed: false, close: vi.fn(), location: { href: '' }, document: document.implementation.createHTMLDocument('') };
    open = vi.fn(() => tab);
    vi.stubGlobal('open', open);
    URL.createObjectURL = vi.fn(() => 'blob:pdf');
    URL.revokeObjectURL = vi.fn();
    vi.mocked(downloadBlob).mockClear();
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('takes the tab before the first await, without noopener, and cuts opener afterwards', async () => {
    let resolve!: (v: { data: unknown }) => void;
    const p = openPdfInTab(() => new Promise((r) => { resolve = r; }), 'a.pdf');
    // まだ読み込み中 —— この時点でもうタブを取っている（await の後だと弾窓止めに阻まれる）
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('', '_blank'); // 'noopener' を付けると必ず null が返る
    expect(tab.opener).toBeNull();
    resolve({ data: new Uint8Array([1]) });
    await expect(p).resolves.toBe('opened');
    expect(tab.location.href).toBe('blob:pdf');
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it('downloads when the tab was blocked or closed by the user', () => {
    expect(deliverPdf(null, new Uint8Array([1]), 'a.pdf')).toBe('downloaded');
    tab.closed = true;
    expect(deliverPdf(tab as unknown as Window, new Uint8Array([1]), 'b.pdf')).toBe('downloaded');
    expect(downloadBlob).toHaveBeenCalledTimes(2);
    expect(tab.location.href).toBe('');
  });

  it('closes the reserved tab and rethrows when loading fails (no empty tab left)', async () => {
    await expect(openPdfInTab(() => Promise.reject(new Error('x')), 'a.pdf')).rejects.toThrow('x');
    expect(tab.close).toHaveBeenCalledTimes(1);
  });

  it('shows the loading text in the reserved tab', () => {
    reservePdfTab('読み込み中');
    expect(tab.document.body.textContent).toBe('読み込み中');
  });
});
