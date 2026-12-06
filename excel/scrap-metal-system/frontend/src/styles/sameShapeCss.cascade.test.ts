// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cascadeWinner, type CascadeSource, type CascadeState } from './cssCascadeKit';
import entryShell from './entry-shell.css?raw';
import systemDesign from './system-design.css?raw';
import orderTabs from './order-tabs.css?raw';
import indexCss from './index.css?raw';
import orderEntry from './order-entry.css?raw';
import entryCompact from './entry-compact.css?raw';
import modalSource from '../components/CustomerDetailModal.tsx?raw';
import slipFormSource from '../components/SlipForm.tsx?raw';
import pushDetailsSource from '../components/customer/PushDetailsButton.tsx?raw';

/**
 * 同形の CSS 掃除（2026-10-10）: 「狙った上書きが、より詳細な汎用規則（や utility）に負けて消える」形の 15 件。
 * 大王の截图（「更多」の取消で赤い确定が白地に白字）から全 CSS を掃除して見つけた分のうち、main に在るもの。
 *
 * <p>本番の読み込み順（Layout の entry-shell・system-design → TabBar の order-tabs → index.css（Tailwind の utility を含む）
 * → 開単 chunk の order-entry・entry-compact）で並べ、要素ごとに<b>勝つ宣言</b>を出して確かめる（cssCascadeKit）。
 * 競る Tailwind の utility は raw に無いので、本番の build と同じ詳細度の写しを TW に置く。</p>
 *
 * <p>実 Chrome（本番構成の build を 2 つ・修正前／修正後）でも同じ 15 件を測った:
 * 修正前は全件再現、修正後は全件解消、対照は不変（PR 本文に数値）。</p>
 */
const TW = `
.text-gray-700{color:#374151}.font-medium{font-weight:500}.dark\\:text-gray-300:where(.dark,.dark *){color:#d1d5db}
.text-red-600{color:#dc2626}.bg-red-500\\/10{background-color:rgb(239 68 68 / .1)}.border-red-500\\/40{border-color:rgb(239 68 68 / .4)}
.disabled\\:hover\\:text-orange-100\\/90:hover:disabled{color:rgb(255 237 213 / .9)}
.text-green-700{color:#15803d}.dark\\:text-green-300:where(.dark,.dark *){color:#86efac}
.text-red-400{color:#f87171}.hover\\:text-red-600:hover{color:#dc2626}.hover\\:bg-red-50:hover{background-color:#fef2f2}
`;
const SOURCES: CascadeSource[] = [
  { name: 'entry-shell.css', css: entryShell }, { name: 'system-design.css', css: systemDesign }, { name: 'order-tabs.css', css: orderTabs },
  { name: 'tailwind(utility の写し)', css: TW }, { name: 'index.css', css: indexCss },
  { name: 'order-entry.css', css: orderEntry }, { name: 'entry-compact.css', css: entryCompact },
];
afterEach(() => { document.documentElement.classList.remove('dark'); document.body.innerHTML = ''; });
function put(html: string, target: string, dark = false): Element {
  document.documentElement.classList.toggle('dark', dark);
  document.body.innerHTML = html;
  return document.body.querySelector(target)!;
}
const win = (el: Element, prop: string, state: CascadeState = 'normal', width = 1920) => cascadeWinner(SOURCES, el, prop, { state, width })?.value ?? null;

describe('同形の CSS 掃除（10-10）: 狙った上書きが実際に勝つ', () => {
  it('#3 受付の帯: 暗色でも「終わった」は灰色（青へ戻らない）', () => {
    const ended = put(`<button class="entry-status-button" data-tone="ended"></button>`, 'button', true);
    expect(win(ended, 'background')).toBe('rgb(var(--card-alt))');
    const running = put(`<button class="entry-status-button" data-tone="running"></button>`, 'button', true);
    expect(win(running, 'background')).toBe('#243d60');   // 対照: 進行中は暗色の青のまま
  });

  it.each([false, true])('#6 選んだ明細行の行番号は太い青（span 自身の Tailwind の灰色に負けない） dark=%s', (dark) => {
    const n = put(`<div class="entry-form entry-form--compact"><table><tbody><tr data-row-selected="true"><td>
      <span class="slip-row-number text-gray-700 dark:text-gray-300 font-medium">1</span></td></tr></tbody></table></div>`, '.slip-row-number', dark);
    expect(win(n, 'color')).toBe(dark ? '#bfdbfe' : '#1d4ed8');
    expect(win(n, 'font-weight')).toBe('700');
  });

  it('#7 確定した販売伝票の「税(10%)」: 押せない釦は hover で白字（白地に消える）にならない', () => {
    const b = put(`<div class="entry-form__amounts"><div class="text-[10px]"><button disabled class="disabled:hover:text-orange-100/90">税</button></div></div>`, 'button');
    expect(win(b, 'color', 'hover')).toBe('inherit');
  });

  it('#8 紙（確定済み）の商品一覧 ▼ は中文・英語の title でも隠れる', () => {
    for (const title of ['选择商品', 'Pick a product', '商品選択']) {
      const b = put(`<div class="slip-paper"><div class="slip-cell-box"><button class="entry-product-open" data-testid="slip-open-product-selector" title="${title}">▼</button></div></div>`, 'button');
      expect(win(b, 'visibility'), title).toBe('hidden');
    }
  });

  it('#9 皮重＞総重量の正味欄は赤い地のまま（「答えの枡を沈める」に消されない）', () => {
    const c = put(`<div class="entry-form"><table class="entry-form__table"><tbody><tr><td>
      <div class="slip-cell-box bg-red-500/10 border-red-500/40 text-red-600">負</div></td></tr></tbody></table></div>`, '.slip-cell-box');
    expect(win(c, 'background')).toBe('rgb(239 68 68 / .1)');
    const plain = put(`<div class="entry-form"><table class="entry-form__table"><tbody><tr><td><div class="slip-cell-box">1.0</div></td></tr></tbody></table></div>`, '.slip-cell-box');
    expect(win(plain, 'background')).toBe('transparent');   // 対照: 普通の答えの枡は沈む
  });

  it('#18 無効の行でも「皮重が総重量を超えています」は伏せない（占位 --- は伏せる）', () => {
    const row = (inner: string) => `<div class="entry-form"><table class="entry-form__table"><tbody><tr><td><input disabled></td><td>${inner}</td></tr></tbody></table></div>`;
    const warn = put(row(`<div class="slip-cell-box bg-red-500/10 border-red-500/40 text-red-600">!</div>`), '.slip-cell-box');
    expect(win(warn, 'color')).not.toBe('transparent');
    const placeholder = put(row(`<div class="slip-cell-box">---</div>`), '.slip-cell-box');
    expect(win(placeholder, 'color')).toBe('transparent');   // 対照
  });

  it.each<CascadeState>(['normal', 'hover'])('#10 明細の入力欄: aria-invalid の赤枠が「枠を透明に」に消されない（%s）', (state) => {
    const i = put(`<div class="entry-form"><table class="entry-form__table"><tbody><tr><td><input aria-invalid="true"></td></tr></tbody></table></div>`, 'input');
    expect(win(i, 'border-color', state)).toBe('#b4313d');
  });

  it.each([false, true])('#14 選んだ販売タブ（実底の橙）の「計上済」は実底の字色 dark=%s', (dark) => {
    const b = put(`<div class="entry-shell"><div class="entry-tab chrome-tab-active"><button class="entry-tab__select">
      <span class="sale-accounting-badge text-green-700 dark:text-green-300">計上済</span></button></div></div>`, '.sale-accounting-badge', dark);
    expect(win(b, 'color')).toBe('var(--tab-solid-ink)');
  });

  it('#15 暗色の現金補充: 主釦と徽章は淡い青の地に濃い字', () => {
    for (const html of [`<div class="entry-shell"><button class="cash-refill__btn cash-refill__btn--primary">保存</button></div>`,
      `<div class="entry-shell"><span class="cash-refill-chip__badge">¥1</span></div>`]) {
      const el = put(html, '.entry-shell > *', true);
      expect(win(el, 'color')).toBe('#0b2a57');
    }
  });

  it('#16 暗色の候補一覧: 「確認」釦は濃い字（--scan は透明地なので従来のまま）', () => {
    expect(win(put(`<div class="customer-search-panel"><button class="customer-candidate-select">確認</button></div>`, 'button', true), 'color')).toBe('#0b2a57');
    expect(win(put(`<div class="customer-search-panel"><button class="customer-candidate-select customer-candidate-select--scan">読</button></div>`, 'button', true), 'color'))
      .toBe('rgb(var(--accent))');
  });

  it('#17 ログイン（幅 ≤1199・city）: 選んだ言語は赤い丸に白字', () => {
    const b = put(`<div class="auth-scene--city"><button class="auth-language__button" aria-pressed="true">中文</button></div>`, 'button');
    expect(win(b, 'color', 'normal', 800)).toBe('white');
    expect(win(b, 'background', 'normal', 800)).toBe('#d82131');
  });

  it('#20 携帯の明細 ✕: hover の地は淡い桃色（hover:bg-red-50）でなく主題の hover 色', () => {
    const b = put(`<div class="mobile-entry-item__header"><button>a</button><button class="text-red-400 hover:text-red-600 hover:bg-red-50">✕</button></div>`, 'button:last-of-type', true);
    expect(win(b, 'background', 'hover', 375)).toBe('rgb(var(--hover-bg))');
  });

  it('#21 ログイン（暗色・split）: 選んだ言語は hover しても赤のまま', () => {
    const b = put(`<div class="auth-scene--split"><button class="auth-language__button" aria-pressed="true">中文</button></div>`, 'button', true);
    expect(win(b, 'background', 'hover')).toBe('#d82131');
    const other = put(`<div class="auth-scene--split"><button class="auth-language__button" aria-pressed="false">EN</button></div>`, 'button', true);
    expect(win(other, 'background', 'hover')).toBe('rgb(255 255 255 / .08)');   // 対照: 選んでいない言語は従来の hover
  });

  it('#11 #12 主題の暗色で読めない字を TSX に戻さない', () => {
    // 顧客詳細: 主題の字色（text-content-*）の上に明色専用の灰色を hover で被せない（暗色で 1.4〜1.9:1 だった）
    expect(modalSource).not.toMatch(/text-content-(secondary|tertiary)[^'"`]*hover:text-gray-/);
    // 明細見出しの「明細が変わりました」は暗色でも読める（#202c38 の上の橙字で 2.7:1 だった）。
    // 10-24 から受付後の札は送明細釦と同じ部品（塗りつぶし＋白字＝主題に依らない）
    expect(slipFormSource).toContain('<SavedDetailsReceiptBadge');
    expect(pushDetailsSource).toContain("changed: 'border-[#e8620c] bg-[#e8620c] text-white'");
  });
});
