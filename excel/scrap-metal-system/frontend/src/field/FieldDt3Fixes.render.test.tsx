// @vitest-environment jsdom
//
// DT3 実機（Chrome 横置き 1200×600・cmp）で見つけた 3 件（2.2・2026-10-21 大王立会い）
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { FieldRemarkSheet } from './FieldSheets';
import { FIELD_COPY } from './fieldCopy';
import { useFieldHtmlLang } from './fieldLangStore';

afterEach(cleanup);

describe('備考: 鍵盤が「決定」を覆っても決められる', () => {
  it('入力欄で Enter（鍵盤の確定）を押すと打った字で決定する', () => {
    const onDone = vi.fn();
    render(<FieldRemarkSheet value="" remarks={[]} copy={FIELD_COPY.ja} onDone={onDone} />);
    const input = screen.getByPlaceholderText(FIELD_COPY.ja.remarkPlaceholder);
    fireEvent.change(input, { target: { value: '午後に追加あり' } });
    fireEvent.submit(input.closest('form')!);
    expect(onDone).toHaveBeenCalledWith('午後に追加あり');
    expect(input.getAttribute('enterkeyhint')).toBe('done');
  });

  it('キャンセルは送信しない（元の値のまま閉じる）', () => {
    const onDone = vi.fn();
    render(<FieldRemarkSheet value="前の値" remarks={[]} copy={FIELD_COPY.ja} onDone={onDone} />);
    fireEvent.change(screen.getByPlaceholderText(FIELD_COPY.ja.remarkPlaceholder), { target: { value: 'x' } });
    fireEvent.click(screen.getByText(FIELD_COPY.ja.cancel));
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledWith('前の値');
  });
});

describe('<html lang> は外場の言語に従う', () => {
  it('日本語の画面は ja を名乗る（PC 側の zh-CN のままにしない）', () => {
    document.documentElement.lang = 'zh-CN';
    const { rerender } = renderHook(({ l }) => useFieldHtmlLang(l), { initialProps: { l: 'ja' as const } as { l: 'ja' | 'en' } });
    expect(document.documentElement.lang).toBe('ja');
    rerender({ l: 'en' });
    expect(document.documentElement.lang).toBe('en');
  });
});

describe('cmp（1200×600）の数字鍵盤と地名の段は縮められる', () => {
  const css = readFileSync(resolve(__dirname, 'field.css'), 'utf8');
  it('鍵盤の行は minmax(0,1fr)（1fr のままだと 4 段目が「完了／次へ」の下へ潜る）', () => {
    expect(css).toMatch(/\.fm-wpad \.kk\{[^}]*grid-auto-rows:minmax\(0,1fr\)/);
    expect(css).toMatch(/\.fm-app\.cmp \.fm-wpad \.kk button\{[^}]*min-height:0/);
  });
  it('地名の 7 段も minmax(0,1fr)＋cmp で min-height:0（「わからない・とばす」が四国・九州を覆った）', () => {
    expect(css).toMatch(/\.fm-areas\{[^}]*grid-template-rows:repeat\(7,minmax\(0,1fr\)\)/);
    expect(css).toMatch(/\.fm-app\.cmp \.fm-areas button\{min-height:0\}/);
  });
  it('🔴 DT3 実寸 1200×719：鍵盤は上まで伸ばす（戻し中も・鍵盤は左なので右の案内と重ならない）・kg の格は 1 行（10-23 実機で鍵 34px・格が皮重へはみ出した）', () => {
    expect(css).toMatch(/\.fm-app:not\(\.cmp\):not\(\.sht\) \.fm-wpad\{top:78px\}/);
    // 🔴 戻し中（案内あり）も上げる。案内で上げない条件が残ると、戻し中だけ鍵が 34px に潰れる（#1051 A RETURN）
    expect(css).not.toMatch(/:not\(:has\(\.fm-veh \.fm-alert\)\) \.fm-wpad/);
    expect(css).toMatch(/\.fm-wpad \.sg button\{height:52px;/);
    expect(css).toMatch(/\.fm-wpad \.ac \.ok\{height:64px;/);
    expect(css).toMatch(/\.fm-table td \.dustv\.kgonly\{[^}]*white-space:nowrap/);
  });
  it('🔴 鍵盤を開いても明細は縮めない・字も変えない（鍵盤は左の品名の列の上に浮かぶ・大王 10-23）', () => {
    expect(css).not.toMatch(/\.kpo[^{]*\.fm-(items|rem|table)/);
    expect(css).toMatch(/\.fm-wpad\{position:absolute;left:12px;/);
  });
});
