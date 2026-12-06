import { describe, expect, it } from 'vitest';
import css from './index.css?raw';

/**
 * 🔴 受付端末（OCR）では文字を選ばせない・長押しの選字メニューを出さない（大王 2026-10-10 動画）。
 * 署名中に掌が右上の「English」を長押しし、選択の取っ手（淡い青）と選字メニュー（コピー・調べる…）が出た。
 * 署名欄だけを止めても、頁頭・同意文・釦は止まらない —— 器（`.counter-shell`）の全体で止める。
 * ⚠️ 入力欄（電話・氏名の打ち直し）だけはカーソルと選択が要るので戻す。
 */
function rule(selectorPattern: RegExp): string {
  const m = css.match(new RegExp(`${selectorPattern.source}\\s*\\{([^}]*)\\}`));
  return m ? m[1] : '';
}

describe('受付端末の器は文字の選択・長押しメニュー・二度押し拡大を止める', () => {
  it('.counter-shell とその中の全要素', () => {
    const body = rule(/\.counter-shell,\s*\.counter-shell \*/);
    expect(body).toMatch(/-webkit-user-select:\s*none/);
    expect(body).toMatch(/(^|[^-])user-select:\s*none/);
    expect(body).toMatch(/-webkit-touch-callout:\s*none/);
    expect(body).toMatch(/-webkit-tap-highlight-color:\s*transparent/);
  });
  it('入力欄だけは選べる', () => {
    const body = rule(/\.counter-shell input,\s*\.counter-shell textarea,\s*\.counter-shell \[contenteditable="true"\]/);
    expect(body).toMatch(/-webkit-user-select:\s*text/);
    expect(body).toMatch(/-webkit-touch-callout:\s*default/);
  });
  it('掌の二度押しで頁が拡大しない（touch-action: manipulation）', () => {
    expect(rule(/\.counter-shell/)).toMatch(/touch-action:\s*manipulation/);
  });
});
