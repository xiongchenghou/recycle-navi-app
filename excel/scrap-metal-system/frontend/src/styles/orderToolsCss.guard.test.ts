import { describe, expect, it } from 'vitest';
import orderTabs from './order-tabs.css?raw';
import entryCompact from './entry-compact.css?raw';
import ledgerChipSource from '../components/DailyLedgerChip.tsx?raw';
import slipFormSource from '../components/SlipForm.tsx?raw';
import ocrCellSource from '../components/counter/CounterOpenBanner.tsx?raw';
import fieldCellSource from '../components/counter/FieldTerminalBanner.tsx?raw';

/**
 * 道具の胶囊（大王 2026-10-24 草稿 v11）の「動かない」約束を CSS の文字列で固定する（最高指示 111）。
 * - 販売の税込/税抜の枠は買取（空）でも 183px 取る → 買取／販売を切り替えても胶囊が横へずれない
 * - 出納帳の金額は 11ch の枠 → 伏せ字「¥ ･･･」から金額へ変わっても右の釦を押し出さない
 * - 道具は「☰」1 つに畳む（大王 2026-10-25 紧急修复）。付款の釦は縮めない（10-25 本番で縦書きに潰れた）
 */
function rule(css: string, selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, `${selector} が無い`).toBeGreaterThanOrEqual(0);
  return css.slice(at, css.indexOf('}', at));
}

describe('OCR・外場の格は ☰ の一覧の中（大王 2026-11-07 問答卡・220 の「☰ の左」を覆す）', () => {
  it('交易条に格の席は無く、☰ は右端へ寄る（席の CSS・幅の段も残さない）', () => {
    expect(slipFormSource).not.toContain('data-slot="order-status"');
    expect(slipFormSource).toContain('data-slot="order-tools"');
    expect(entryCompact).not.toContain('order-status');
    expect(rule(entryCompact, '.entry-form--compact .entry-form__order-tools')).toMatch(/margin-left:\s*auto/);
  });

  it('一覧の中では 2 つの格が一覧の幅を等分する（状態では変えない）・手機の横並びでは出さない（220 ⑤）', () => {
    expect(rule(orderTabs, '.order-tools-menu__panel > .order-tools-menu__status'))
      .toMatch(/--order-status-cell-w:\s*calc\(\(100% - 4px\) \/ 2\)/);
    expect(rule(orderTabs, ".order-tools-capsule[data-docked='false'] .order-tools-menu__status")).toMatch(/display:\s*none/);
  });

  it('一覧の中の格（約 211px）は中だけ詰める —— 日本語「OCR 未接続」「外場 未接続」がコードと並んでも「未…」に切れない（2026-11-08 実測 75px 要るのに 69px）', () => {
    // 一覧の左右の余白は 0（上下 2px は残す）。外寸を変えないので一覧の幅・高さは詰める前と同じ
    expect(rule(orderTabs, '.order-tools-menu__panel > .order-tools-menu__status')).toMatch(/padding:\s*2px 0;/);
    const code = rule(orderTabs, '.order-tools-menu__status .order-status-cell__code');
    expect(code).toMatch(/font-size:\s*14px/);
    expect(code).toMatch(/padding-inline:\s*2px/);
    expect(rule(orderTabs, '.order-tools-menu__status button:has(> .order-status-cell__label)')).toMatch(/gap:\s*3px/);
    // 状態で値を替えない（裁定 111）: 詰めた値は一覧の中で状態の属性に掛からない
    expect(orderTabs).not.toMatch(/\.order-tools-menu__status[^{]*\[data-(state|tone)/);
  });

  it('☰ の角の点は釦に重ねるだけ（場所を取らない・裁定 111）', () => {
    const dot = rule(orderTabs, '.order-tools-menu__dot');
    expect(dot).toMatch(/position:\s*absolute/);
    expect(dot).toMatch(/pointer-events:\s*none/);
    expect(rule(orderTabs, '.order-tools-menu__trigger')).toBeTruthy();
    expect(orderTabs).toMatch(/\.order-tools-menu__trigger \{ position: relative; \}/);
  });

  it('2 つの格は同じ外形の字列（どの段でも幅が揃う）で、幅は変数からしか取らない', () => {
    const slot = /const SLOT = '([^']+)'/;
    const a = ocrCellSource.match(slot)?.[1];
    expect(a).toBeTruthy();
    expect(fieldCellSource.match(slot)?.[1]).toBe(a);
    expect(a).toContain('w-[var(--order-status-cell-w,220px)]');
    expect(a).not.toContain('w-[220px]');
  });

  it('付款の問いは交易条の中で浮く（幅を取らない）—— 出た瞬間に格を押し出して 2 行にしない（裁定 111）', () => {
    const holder = rule(entryCompact, '.entry-form--compact .entry-form__trade-host .payment-default-prompt-holder');
    expect(holder).toMatch(/flex:\s*0 0 0/);
    // 素の .payment-default-prompt-holder は display: contents。ここで打ち消さないと箱が無く、問いが取引区分の上へ飛ぶ（2026-11-06 実測）
    expect(holder).toMatch(/display:\s*block/);
    expect(holder).toMatch(/position:\s*relative/);
    expect(rule(entryCompact, '.entry-form--compact .entry-form__trade-host .payment-default-prompt')).toMatch(/position:\s*absolute/);
  });
  it('問いの右に清空の席（日本語 160px＋間 22px）を取る —— 取らないと浮き層が清空を覆う（11-24 A2 指摘・1280 で 110〜138px 実測）', () => {
    const reserve = (sel: string) => Number(rule(entryCompact, sel).match(/max-width:\s*calc\(100cqw - (\d+)px\)/)?.[1] ?? 0);
    expect(reserve('.entry-form--compact .entry-form__trade-host .payment-default-prompt')).toBeGreaterThanOrEqual(690 + 182);
    expect(reserve('.entry-form--compact.entry-form--rail .entry-form__trade-host .payment-default-prompt')).toBeGreaterThanOrEqual(1022 + 182);
  });
});

describe('道具の胶囊の CSS', () => {
  it('販売の税込/税抜の枠は常に 183px', () => {
    expect(rule(entryCompact, ".entry-form--compact .entry-form__trade-slot[data-slot='whole-tax']"))
      .toMatch(/min-width:\s*var\(--entry-whole-tax-w,\s*183px\)\s*;/);
  });

  it('出納帳の金額は 11ch の枠（札の側も同じ class を付けている）', () => {
    expect(rule(orderTabs, ".order-tools-menu__panel .daily-ledger-chip__amount"))
      .toMatch(/min-width:\s*11ch\s*;/);
    expect(ledgerChipSource).toMatch(/className="daily-ledger-chip__amount"/);
  });

  it('閉じた「☰」の中身は描かない（交易条の幅を取らない）・閾値の畳み段は無い', () => {
    expect(rule(orderTabs, ".order-tools-capsule[data-docked='true'] .order-tools-menu__panel[data-open='false']"))
      .toMatch(/display:\s*none/);
    // 現金補充の面板は body へ出す（画面の真ん中・大王 2026-11-23）。☰ を閉じても隠れない —— 隠れた入力へ焦点が入る事故（A 審 #1095）は起きない
    expect(rule(orderTabs, '.cash-refill-chip__pop')).toMatch(/position:\s*fixed/);
    expect(orderTabs).not.toMatch(/order-tools-menu__panel[^{]*\.cash-refill-chip__pop/);
    // body へ出した面板は .entry-shell の変数を継がない —— 明暗の青を面板自身が持つ（Codex #1825 P2: 暗色で主釦の字が沈む）
    expect(rule(orderTabs, '.cash-refill-chip__pop')).toMatch(/--entry-shell-blue:\s*#235ac6/);
    expect(rule(orderTabs, '.dark .cash-refill-chip__pop')).toMatch(/--entry-shell-blue:\s*#8eb6ff/);
    expect(orderTabs).not.toMatch(/@container entry-trade/);
  });

  it('面板を隠す・浮かせる規則は置き場に入ったとき（docked=true）だけ。置き場の無い画面では道具が並ぶ（A 審 #1095）', () => {
    const rules = [...orderTabs.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^}]*)\}/g)];
    const panelRules = rules.filter(([, sel, body]) => /order-tools-menu__panel(?![^,]*>)/.test(sel) && /display:\s*(none|flex)|position:\s*absolute/.test(body));
    expect(panelRules.length).toBeGreaterThan(0);
    for (const [, sel] of panelRules) {
      for (const one of sel.split(',').map(x => x.trim()).filter(x => x.includes('order-tools-menu__panel'))) {
        expect(one.startsWith(".order-tools-capsule[data-docked='true']"), one).toBe(true);
      }
    }
    expect(rule(orderTabs, ".order-tools-capsule[data-docked='false'] .order-tools-menu__panel")).toMatch(/display:\s*contents/);
  });

  it('付款の釦は縮まず折り返さない（縦書きに潰れない）', () => {
    expect(rule(entryCompact, '.entry-form--compact .entry-form__trade-host .entry-form__payment-choice button'))
      .toMatch(/white-space:\s*nowrap;\s*flex-shrink:\s*0/);
    expect(rule(entryCompact, '.entry-form--compact .entry-form__trade-host .entry-form__financial-choice'))
      .toMatch(/min-width:\s*max-content/);
  });
});

describe('開単頁の実行釦（打印・記入出納帳）は青（大王 2026-11-24「原来蓝色的不挺好的吗」・#1855 の黒を戻した）', () => {
  it('実行釦の地色は青 #245bca で、明るい頁だけ黒くする規則が無い', () => {
    expect(rule(entryCompact, '.entry-form--compact .entry-form__execute > button:nth-child(2)')).toContain('#245bca');
    expect(entryCompact).not.toMatch(/:root:not\(\.dark\)[^{]*\.entry-form__execute[^{]*\{[^}]*background:\s*#(111|111111|000|000000|333|333333)\b/);
  });
});
