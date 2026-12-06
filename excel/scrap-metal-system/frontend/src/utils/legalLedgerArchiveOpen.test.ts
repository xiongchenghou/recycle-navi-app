// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../api/legalLedger', () => ({
  legalLedgerApi: {
    archivedPdf: vi.fn(async () => ({
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46]),            // "%PDF"
      headers: { 'content-disposition': 'inline; filename="legal-ledger-archive-2.pdf"' },
    })),
  },
}));

import { openArchivedLegalLedger } from './printPdf';

/**
 * 保管した紙の取り出し口（便4・裁定 18）。
 *
 * 🔴 大王の実機報告 2026-09-18:「生成的怎么是横着的」。
 *    保管してある実体は A4 横（842×595・/Rotate 無し）なのに、印刷ダイアログを経由して
 *    保存すると macOS が「縦ページ ＋ /Rotate 90」に包み直し、/Rotate を見ない閲覧器では
 *    横倒しになる。取り出し口は<b>実体をそのまま渡す</b>こと。
 */
describe('保管した台帳の取り出し', () => {
  const opened: string[] = [];
  let printCalls = 0;

  beforeEach(() => {
    opened.length = 0;
    printCalls = 0;
    URL.createObjectURL = vi.fn(() => 'blob:test-url');
    URL.revokeObjectURL = vi.fn();
    // 押した瞬間に空のタブを取り、読み終えてから location へ流す（utils/openPdfTab.ts）。どちらの形で渡しても数える
    vi.spyOn(window, 'open').mockImplementation(((url?: string) => {
      if (url) opened.push(String(url));
      return { closed: false, opener: {}, document: document.implementation.createHTMLDocument(''),
        location: { set href(v: string) { opened.push(v); } }, close() {}, focus() {} } as unknown as Window;
    }) as typeof window.open);
    vi.spyOn(window, 'print').mockImplementation(() => { printCalls += 1; });
  });
  afterEach(() => vi.restoreAllMocks());

  it('実体を別タブで開く（印刷ダイアログを通さない）', async () => {
    expect(await openArchivedLegalLedger(2)).toBe('opened');
    expect(opened).toEqual(['blob:test-url']);
  });

  it('🔴 印刷を呼ばない —— 呼ぶと macOS が縦ページ＋回転に包み直す', async () => {
    await openArchivedLegalLedger(2);
    expect(printCalls).toBe(0);
    // 印刷経路は iframe を作る。作っていないことも見る（print の spy をすり抜ける形の防止）
    expect(document.querySelectorAll('iframe').length).toBe(0);
  });

  /* 🔴 仕様どおりの window.open で確かめる（2026-11-11）。`noopener` を付けると<b>開けても null</b> を返す。
     上の偽物は常に窓を返していたので、「開いたのに落としもする」二重の動きを見逃していた */
  it('🔴 本物の window.open の仕様（noopener なら null）でも、開いたら落とさない', async () => {
    const shown: string[] = [];
    vi.spyOn(window, 'open').mockImplementation(((url?: string, _t?: string, features?: string) => {
      const fake = { closed: false, opener: {}, document: document.implementation.createHTMLDocument(''),
        location: { set href(v: string) { shown.push(v); } }, close() {} };
      if (url) shown.push(String(url));
      return features?.includes('noopener') ? null : (fake as unknown as Window);
    }) as typeof window.open);
    const clicks: string[] = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'a') el.addEventListener('click', () => clicks.push((el as HTMLAnchorElement).download));
      return el;
    }) as typeof document.createElement);

    expect(await openArchivedLegalLedger(2)).toBe('opened');
    expect(shown).toEqual(['blob:test-url']);
    expect(clicks).toEqual([]);
  });

  /* 🔴 実機で踏んだ道（2026-09-18）。弾窓止めの端末で「開けませんでした」だけ言って
     終わると、法定台帳の控えを求められた人がそこで詰む。落として渡す。 */
  it('弾窓止めに阻まれたら、そのまま落とす（印刷へは倒さない）', async () => {
    vi.spyOn(window, 'open').mockImplementation((() => null) as typeof window.open);
    const clicks: string[] = [];
    const realCreate = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
      const el = realCreate(tag);
      if (tag === 'a') el.addEventListener('click', () => clicks.push((el as HTMLAnchorElement).download));
      return el;
    }) as typeof document.createElement);

    expect(await openArchivedLegalLedger(2)).toBe('downloaded');
    expect(clicks).toEqual(['legal-ledger-archive-2.pdf']);
    expect(printCalls).toBe(0);
  });
});
