import { describe, expect, it } from 'vitest';
import css from '../styles/entry-compact.css?raw';
import slipFormSrc from './SlipForm.tsx?raw';

/**
 * 客人確認の区（D v4・Q-20261008-09）の「固定高」の契約。実寸は実ブラウザでしか測れない（jsdom は layout しない）ので、
 * ここは「契約を担う宣言が消えていない」ことだけを守る。実測の手順と数値は PR に残してある。
 */
describe('客人確認の区: 高さを固定する宣言（状態が変わっても客カードを伸ばさない）', () => {
  it('区は 2 行（上の細い行〔更多〕26px ＋ 主釦＝入力欄の高さ）の 1 列 grid で、主釦は 2 行目に固定', () => {
    expect(css).toMatch(/\.entry-form \.entry-zone-c\s*\{[^}]*grid-template-rows:\s*26px var\(--slip-cust-input-h\)/);
    expect(css).toMatch(/\.entry-zone-c__main\s*\{[^}]*grid-row:\s*2/);
  });
  it('区の幅は 375px（11-24 大王 問答卡 A 黄金比 410→375・旧 10-26 300→410）、主釦（可変）＋「更多 ▾」84px の 1 行。「更多」は使える項が無ければ隠す', () => {
    expect(css).toMatch(/\.entry-form \.entry-zone-c\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) 84px[^}]*width:\s*375px/);
    expect(css).toContain("entry-zone-more[data-empty='true']");
    expect(slipFormSrc).toContain('onStatusText={setZoneHint}');   // 状態の言葉は hover と toast だけ
  });
  it('受付中の 3 釦は全字（10-26）: 暂停・取消は字の幅（min 64px）、「iPad 画面」が残りを取る —— 等分に戻すと英語「Watch iPad」が切れる', () => {
    const rule = (sel: string) => css.match(new RegExp(`\\.entry-form \\.${sel}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    const btn = rule('entry-zone-c__trio-btn');
    const main = rule('entry-zone-c__trio-btn--main');
    const cell = rule('entry-zone-c__trio-cell');
    expect(btn.length).toBeGreaterThan(50);   // 規則を拾えていること（空振りで緑にしない）
    expect(btn).toMatch(/flex:\s*0 0 auto/);
    expect(Number(btn.match(/min-width:\s*(\d+)px/)?.[1] ?? 0)).toBeGreaterThanOrEqual(64);
    expect(cell).toMatch(/flex:\s*0 0 auto/);   // 取消は cell に包まれる（cell が等分だと取消だけ等分に戻る）
    expect(main).toMatch(/flex:\s*1 1 0/);
  });
  it('🔴 PC の区に見出しも状態の文字枠も置かない（大王 2026-10-08 最終指示）', () => {
    expect(css).not.toContain('.entry-zone-c__status');
    expect(css).not.toContain('.entry-zone-c__hint');
    expect(slipFormSrc).not.toContain('entry-zone-c__status');
    expect(slipFormSrc).not.toContain('entry-zone-hint');
    expect(slipFormSrc).not.toContain("t('counterHandoff.zoneLabel')");
    // 状態は主釦そのものが担う
    expect(slipFormSrc).toContain('<IpadJumpMainButton');
  });
  it('操作釦の置き場（更多）は PC で position:absolute の popover（行を増やさない）', () => {
    expect(css).toMatch(/\.entry-zone-more__panel\s*\{[^}]*display:\s*none;\s*position:\s*absolute/);
  });
  it('車牌詳細の見出し行も 26px 固定（ご職業の選択欄で 1px 伸びていた）', () => {
    expect(css).toMatch(/\.entry-form__plate-detail > label\s*\{[^}]*height:\s*26px/);
  });
  it('受付の帯は PC では区の中・手機では従来の場所の 1 変数（同じ要素を 2 か所に書かない）', () => {
    expect(slipFormSrc).toContain('const counterStripNode');
    expect(slipFormSrc).toContain('{isMobile ? null : counterStripNode}');
    expect(slipFormSrc).toContain('{isMobile ? counterStripNode : null}');
  });
});
