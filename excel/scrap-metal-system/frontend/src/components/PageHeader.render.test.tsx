// @vitest-environment jsdom
import { afterEach, describe, it, expect } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PageHeader from './PageHeader';
import cssSrc from '../styles/system-design.css?raw';

/**
 * 手機の見出し 1 行化（2026-11-19 大王 問答卡・草稿 GAGaCo2wTVo8HTGne1nugU）。
 * jsdom は media query を解かないので、ここで守るのは「構造と浮き層」と「CSS の口径」。高さは実機幅で実測済み（56px）。
 */
const LONG = '法が記録を要求している取引のうち、記録がまだ無いものを数える。';

function renderHeader(props: Partial<Parameters<typeof PageHeader>[0]> = {}) {
  return render(
    <MemoryRouter initialEntries={['/legal-ledger']}>
      <PageHeader title="法定台帳" {...props} />
      <div data-testid="below">本文</div>
    </MemoryRouter>,
  );
}

describe('PageHeader 手機 1 行', () => {
  afterEach(cleanup);
  it('長い説明は ⓘ に入り、押すと浮き層で全文（文字は削らない）・外を押すと閉じる', () => {
    renderHeader({ subtitle: LONG });
    const btn = (document.querySelector('.system-page-header__info') as HTMLElement);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.system-page-header__info-layer')).toBeNull();
    fireEvent.click(btn);
    const layer = document.querySelector('.system-page-header__info-layer');
    expect(layer?.textContent).toBe(LONG);
    // 浮き層は見出し行の中の absolute＝下の本文の前に兄弟として挟まらない（裁定 111）
    expect(layer?.className).toContain('absolute');
    expect(screen.getByTestId('below').previousElementSibling?.className).toContain('system-page-header');
    fireEvent.pointerDown(screen.getByTestId('below'));
    expect(document.querySelector('.system-page-header__info-layer')).toBeNull();
  });

  it('短い副題は ⓘ を出さずそのまま 1 行で添える', () => {
    renderHeader({ subtitle: '2026-11-19' });
    expect(document.querySelector('.system-page-header__info')).toBeNull();
    expect(screen.getByText('2026-11-19').className).toContain('max-md:truncate');
  });

  it('PC は 1px も変えない: 見出しの塊は md:contents・ⓘ と浮き層は md:hidden・図標は手機だけ隠す', () => {
    renderHeader({ subtitle: LONG });
    const heading = document.querySelector('.system-page-header__heading');
    expect(heading?.className.split(' ')).toContain('md:contents');
    expect((document.querySelector('.system-page-header__info') as HTMLElement).className.split(' ')).toContain('md:hidden');
    const icon = document.querySelector('.system-page-header__icon');
    expect(icon?.className.split(' ')).toContain('max-md:hidden');
  });

  it('手機（max-width:767px）の CSS は副題・操作に flex-basis:100% を与えない（＝1 行ずつ落とさない）', () => {
    const blocks = [...cssSrc.matchAll(/@media\s*\(max-width:\s*767px\)\s*(?:,[^{]*)?\{([\s\S]*?)\n\}/g)].map((m) => m[1]);
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect(b).not.toMatch(/system-page-header__(subtitle|actions)\s*\{[^}]*flex-basis:\s*100%/);
    }
    // 操作の無い見出しも縮める（長い英語の題で横にはみ出さない・Codex 指摘 #1747）
    expect(cssSrc).toMatch(/__heading:not\(:has\(~ \.system-page-header__actions\)\) \{ flex: 0 1 auto; min-width: 0;/);
    // 触屏の平板（768 以上）は従来どおり
    expect(cssSrc).toMatch(/@media \(min-width: 768px\) and \(pointer: coarse\) \{[\s\S]*?system-page-header__actions \{ flex-basis: 100%/);
  });
});
