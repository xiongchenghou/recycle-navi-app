// @vitest-environment jsdom
//
// 10-22 DT3 実機：Chrome の自動翻訳が外場の画面を英語へ機械翻訳した（日→day・中→middle・未接続→Missed・接続→Receive）。
// 外場は自前で 4 言語を持つ —— ブラウザに訳させない（translate="no"）。最初の描画の前（index.html）から名乗る。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, renderHook } from '@testing-library/react';
import { useFieldHtmlLang } from './fieldLangStore';

afterEach(cleanup);

/** index.html の先頭のスクリプトを、指定の path と保存値で走らせて <html> の属性を読む */
function bootHtml(pathname: string, store: Record<string, string>) {
  const html = readFileSync(resolve(__dirname, '../../index.html'), 'utf8');
  const src = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
  const attrs: Record<string, string> = {};
  const documentElement = { set lang(v: string) { attrs.lang = v; }, setAttribute: (k: string, v: string) => { attrs[k] = v; } };
  runInNewContext(src, { localStorage: { getItem: (k: string) => store[k] ?? null }, location: { pathname }, document: { documentElement }, JSON });
  return attrs;
}

describe('外場の画面はブラウザに訳させない', () => {
  it('/field は最初から translate="no" と外場の言語（既定 ja）を名乗る', () => {
    expect(bootHtml('/field', {})).toMatchObject({ lang: 'ja', translate: 'no' });
    expect(bootHtml('/field', { 'field-lang': 'vi' })).toMatchObject({ lang: 'vi', translate: 'no' });
    expect(bootHtml('/field/', { 'field-lang': 'zh' })).toMatchObject({ lang: 'zh-CN', translate: 'no' });
  });

  it('PC の画面（/field-work を含む）は今まで通り：翻訳を止めず PC の言語', () => {
    expect(bootHtml('/field-work', { 'field-lang': 'vi' })).toEqual({ lang: 'zh-CN' });
    expect(bootHtml('/new-slip', {})).toEqual({ lang: 'zh-CN' });
  });

  it('外場の画面が出ている間も translate="no"', () => {
    document.documentElement.removeAttribute('translate');
    renderHook(() => useFieldHtmlLang('en'));
    expect(document.documentElement.getAttribute('translate')).toBe('no');
  });
});
