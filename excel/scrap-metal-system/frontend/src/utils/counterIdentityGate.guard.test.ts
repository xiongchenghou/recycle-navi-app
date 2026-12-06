import { describe, expect, it } from 'vitest';
import { codeOnly } from './testing/sourceGuards';
import cardSource from '../components/counter/CounterIdentityChoice.tsx?raw';
import styles from '../styles/index.css?raw';

/*
 * 🔴 P0 A（大王 2026-10-10「没认的单不让打印」・A 審 P2-2）: 伝票を刷る入口は全部、待認の門（後端 409 COUNTER_IDENTITY_PENDING）に
 * 出口を付ける。開単頁（SlipForm）は三択の対話框、それ以外（打印队列・交易履历）は共通の handleCounterIdentityPending の案内。
 * 一行の文字だけの赤い帯で止めない。新しい入口が増えたらここが赤くなる。
 */
const sources = import.meta.glob(['../components/**/*.tsx', '../pages/**/*.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('前提', () => {
  it('走査の母数が空でない（陽性対照: 開単頁と打印队列が入っている）', () => {
    const names = Object.keys(sources);
    expect(names.length).toBeGreaterThan(100);
    expect(names.some(n => n.endsWith('/SlipForm.tsx'))).toBe(true);
    expect(names.some(n => n.endsWith('/PrintTaskQueuePanel.tsx'))).toBe(true);
  });
});

describe('伝票を刷る入口は待認の門に出口を持つ', () => {
  const printers = Object.entries(sources)
    .filter(([name]) => !/\.test\.tsx$/.test(name))
    .filter(([, src]) => /\bprintSlip(Group)?\(/.test(codeOnly(src)));

  it('刷る入口を拾えている（陽性対照）', () => {
    const names = printers.map(([n]) => n.split('/').pop());
    expect(names).toEqual(expect.arrayContaining(['SlipForm.tsx', 'PrintTaskQueuePanel.tsx', 'TransactionHistory.tsx']));
  });

  it('開単頁以外は handleCounterIdentityPending を呼ぶ', () => {
    for (const [name, src] of printers) {
      if (name.endsWith('/SlipForm.tsx')) continue;
      expect(codeOnly(src), name).toMatch(/handleCounterIdentityPending\(/);
    }
  });

  it('開単頁は、草稿へ落とす判断より前に待認を三択で決める（askIdentity）', () => {
    const src = codeOnly(sources[Object.keys(sources).find(n => n.endsWith('/components/SlipForm.tsx'))!]);
    const gate = src.indexOf('counterIdentityPending(fresh)');
    const draft = src.indexOf('counterDocumentChoiceBlocksSave(fresh, currentTab)');
    expect(gate, '待認の門が保存の流れに無い').toBeGreaterThan(0);
    expect(draft).toBeGreaterThan(0);
    expect(gate, '待認の門は草稿判断より前').toBeLessThan(draft);
    expect(src.slice(gate, gate + 200)).toMatch(/askIdentity\(fresh\.id\)/);
    expect(src).toMatch(/<CounterIdentityChoice[^>]*variant="dialog"/);
    expect(src).toMatch(/<CounterIdentityChoice[^>]*variant="card"/);
  });
});

/*
 * 🔴 一屏契約（1920×945・明細 7 行で印刷釦が画面内）: 卡片を出しても印刷釦を画面外へ押し出さない
 * （2026-10-10 実測: 折り返す卡片 176px で 1066px／3 列 96px でも明細表が譲らないと 986px／譲れば 933px・画面 945px）。
 * jsdom は配置を計算しないので形を固定する: 卡片は折り返さない 3 列・卡片の間は明細表が場所を譲る。
 */
describe('待認の卡片は一屏を壊さない', () => {
  const slipForm = () => codeOnly(sources[Object.keys(sources).find(n => n.endsWith('/components/SlipForm.tsx'))!]);
  it('卡片は折り返さない（候補は中央の 1 行・候補の数で高さが変わらない）', () => {
    const card = cardSource.match(/data-testid="counter-identity-card"\s*className="([^"]*)"/)?.[1];
    expect(card, '卡片の className が見つからない').toBeTruthy();
    expect(card!.split(/\s+/)).not.toContain('flex-wrap');
    // 候補は最大 3 人・横スクロールにしない（後ろの人を見落とす）。それ以上は「ほか N 人」で全員の対話框（D 審）
    const middle = cardSource.match(/className="([^"]*)" data-testid="counter-identity-candidates"/)?.[1];
    expect(middle, '候補の列が見つからない').toBeTruthy();
    expect(middle!).not.toMatch(/overflow-x-(auto|scroll)/);
    expect(cardSource).toMatch(/onClick=\{\(\) => \(onMore \? onMore\(\) : setShowAll\(true\)\)\}/);
    expect(slipForm()).toMatch(/onMore=\{\(\) => setIdentityPrompt\(/);
  });
  it('卡片を出している間は開単頁の根に entry-form--identity-pending を付け、その間だけ明細表が場所を譲る', () => {
    expect(slipForm()).toMatch(/identityCardShown \? ' entry-form--identity-pending' : ''/);
    expect(slipForm()).toMatch(/\{identityCardShown && counterLiveSession && \(\s*<div className="pointer-events-auto">\s*<CounterIdentityChoice/);
    expect(styles).toMatch(/\.entry-form--identity-pending \.slip-section-items \{ min-height: 0; \}/);
    expect(styles).toMatch(/\.entry-form--identity-pending \.entry-form__table-scroll \{ min-height: \d+px; \}/);
  });
});
