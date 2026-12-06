// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PrintResultDialog, { type PrintResultDialogProps } from './PrintResultDialog';
import type { OffSlipChargeLine } from '../types';
import { useLayoutStore } from '../stores/useLayoutStore';
import { ENTER_CONFIRM_GUARD_MS } from '../hooks/useEnterToConfirm';
import dialogSrc from './PrintResultDialog.tsx?raw';
import slipFormSrc from './SlipForm.tsx?raw';
import historySrc from '../pages/TransactionHistory.tsx?raw';
import jaSrc from '../i18n/locales/ja-JP.ts?raw';

const labels = { retry: '再印刷', success: '印刷成功', skip: '印刷せずに閉じる' };
function setup(over: Partial<PrintResultDialogProps> = {}) {
  const fns = { onRetry: vi.fn(), onSuccess: vi.fn(), onSkip: vi.fn() };
  render(
    <PrintResultDialog
      ariaLabel="印刷結果の確認" title="印刷は成功しましたか？"
      slipType="PURCHASE" slipStatus="SAVED" slipNo={100478} customerName="示例客" paymentMethod="CASH"
      totalAmount={55000} labels={labels} {...fns} {...over}
    />,
  );
  return fns;
}
const hero = () => screen.getByTestId('print-result-amount').textContent;
beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('PrintResultDialog — 現金の仕入', () => {
  it('5 万円以上: 印紙の案内・お支払額（大字）・算式を 1 つの面板にまとめる（行の内訳を別に並べない）', () => {
    setup();
    expect(hero()).toBe('¥54,800');
    const hero_ = screen.getByTestId('print-result-hero');
    expect(hero_.textContent).toContain('印紙代 ¥200 を受け取ってから支払ってください');
    expect(hero_.textContent).toContain('お支払額');
    expect(screen.getByTestId('print-result-formula').textContent).toBe('（合計 ¥55,000 − 印紙代 ¥200）'.replace('合計 ', '').replace('印紙代 ', '') && '¥55,000 − ¥200 = ¥54,800');
    expect(hero_.contains(screen.getByTestId('print-result-formula'))).toBe(true);
    expect(screen.queryByText('お客様へお渡しする現金')).toBeNull();
    expect(screen.queryByText('− ¥200')).toBeNull();
    expect(document.querySelectorAll('dl').length).toBe(0);
    expect(screen.getByTestId('print-result-method').textContent).toBe('現金');
  });

  it('5 万円未満: 合計がそのまま渡す額。印紙代の行も式も出さない', () => {
    setup({ totalAmount: 15000 });
    expect(hero()).toBe('¥15,000');
    expect(screen.queryByText('− ¥200')).toBeNull();
    expect(screen.queryByTestId('print-result-formula')).toBeNull();
  });

  it('実在する差し引き（ごみ処分費など）を渡したときだけ行・式・最大字が変わる。渡さなければ作らない', () => {
    setup({ deductions: [{ label: 'ごみ処分費', detail: '10 kg × ¥200/kg', amount: 2000 }] });
    expect(hero()).toBe('¥52,800');
    expect(screen.getByTestId('print-result-formula').textContent).toBe('¥55,000 − ¥2,000 − ¥200 = ¥52,800');
    cleanup();
    setup();
    expect(screen.queryByTestId('print-result-formula')?.textContent).toBe('¥55,000 − ¥200 = ¥54,800');
  });

  it('続き伝票は束の合計（渡された totalAmount）で判定・表示する', () => {
    setup({ totalAmount: 120000 }); // 4 枚の束の合計
    expect(hero()).toBe('¥119,800');
  });
});

describe('PrintResultDialog — 現金でない仕入', () => {
  it('🔴 月結: 現金を渡す指示にしない（見出しは伝票の合計）、5 万円以上でも印紙代は言わない（大王 10-31「只有现金才提」）', () => {
    setup({ paymentMethod: 'MONTHLY' });
    expect(hero()).toBe('¥55,000');
    expect(screen.queryByText('お客様へお渡しする現金')).toBeNull();
    expect(screen.getByText('伝票の合計金額')).toBeTruthy();
    expect(screen.getByTestId('print-result-method').textContent).toBe('月結');
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    expect(document.body.textContent).not.toContain('¥200');
  });

  it('🔴 振込 ¥55,000 も印紙代を言わない', () => {
    setup({ paymentMethod: 'TRANSFER' });
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    expect(document.body.textContent).not.toContain('¥200');
  });

  it('後日払いは今日現金を渡さないので印紙代の案内を出さない', () => {
    setup({ paymentMethod: 'PAY_LATER' });
    expect(screen.queryByTestId('revenue-stamp-notice')).toBeNull();
    expect(screen.getByTestId('print-result-method').textContent).toBe('後日払い');
  });
});

describe('PrintResultDialog — 販売', () => {
  const sale = { slipType: 'SALE', paymentMethod: 'CASH', totalAmount: 462000, slipNo: 100479, customerName: '示例買家' };
  it('税込合計を橙で最大字、振込・入金待ち。現金を渡す指示にならず、印紙代は無い', () => {
    setup({ ...sale, saleCollection: 'WAITING', saleBreakdown: { subtotal: 420000, tax: 42000 } });
    expect(screen.getByRole('dialog').getAttribute('data-kind')).toBe('SALE');
    expect(hero()).toBe('¥462,000');
    expect(screen.getByText('今回の販売・税込金額')).toBeTruthy();
    expect(screen.getByTestId('print-result-method').textContent).toBe('振込 · 入金待ち');
    expect(screen.getByTestId('print-result-collection').textContent).toBe('先方の振込待ち');
    expect(screen.getByText('¥420,000')).toBeTruthy();
    expect(screen.getByText('¥42,000')).toBeTruthy();
    expect(screen.getByTestId('print-result-sale-note').textContent).toContain('現金を渡す指示ではありません');
    expect(screen.queryByText('お客様へお渡しする現金')).toBeNull();
    expect(screen.queryByText('今回の印紙代')).toBeNull();
    expect(screen.getByTestId('print-result-footer').textContent).toContain('入金済みではありません');
  });

  it('入金待ちを言うのは呼び出し側が「未計上」と知っているときだけ。既定（計上済みの再印刷など）では言わず、中立の足元にする', () => {
    setup({ ...sale, saleBreakdown: { subtotal: 420000, tax: 42000 } });
    expect(screen.queryByTestId('print-result-collection')).toBeNull();
    expect(screen.getByTestId('print-result-method').textContent).toBe('振込');
    expect(screen.queryByText(/入金待ち|振込待ち/)).toBeNull();
    expect(screen.getByTestId('print-result-footer').textContent).toContain('この画面では確認していません');
    expect(screen.getByTestId('print-result-footer').textContent).not.toContain('入金待ち');
  });

  it.each(['zh-CN', 'en-US'] as const)('%s: 方法と状態の間の区切りは言語に依らない記号で、日本語の中点「・」が混ざらない', (locale) => {
    useLayoutStore.setState({ locale });
    setup({ ...sale, saleCollection: 'WAITING' });
    const badge = screen.getByTestId('print-result-method');
    expect(badge.textContent).not.toContain('・');
    expect(badge.textContent).toContain(' · ');
    expect(badge.querySelectorAll('span').length).toBeGreaterThanOrEqual(3);
  });

  it('続き伝票の束では内訳を出さず合計だけ', () => {
    setup({ ...sale, saleBreakdown: null });
    expect(screen.queryByText('税抜金額')).toBeNull();
    expect(hero()).toBe('¥462,000');
  });
});

describe('PrintResultDialog — 3 つの操作', () => {
  it('「印刷成功」が唯一の主ボタン（大・緑・既定の焦点）。再印刷は枠線、閉じるは文字リンクで紫を使わない', () => {
    setup();
    const success = screen.getByTestId('print-result-success');
    const retry = screen.getByTestId('print-result-retry');
    const skip = screen.getByTestId('print-result-skip');
    expect(document.activeElement).toBe(success);
    expect(success.className).toContain('bg-[#079B4E]');
    expect(success.className).toContain('text-white');
    expect(success.className).toMatch(/min-h-\[64px\]/);
    expect(retry.className).not.toMatch(/bg-\[#/);
    expect(retry.className).toMatch(/border-2/);
    expect(skip.tagName).toBe('BUTTON');
    expect(skip.className).toMatch(/underline/);
    expect(skip.className).not.toMatch(/bg-|#7C3AED/);
    expect(dialogSrc).not.toContain('#7C3AED');
    // 主ボタンが先頭、閉じるは操作群の外（距離を取る）
    expect(within(screen.getByRole('group')).getAllByRole('button').map((b) => b.textContent)).toEqual(['印刷成功', '再印刷']);
    expect(screen.getByRole('group').contains(skip)).toBe(false);
  });

  it('標題だけ。説明文の行は出さない', () => {
    setup();
    expect(screen.getByRole('heading').textContent).toBe('印刷は成功しましたか？');
    expect(screen.queryByText('用紙が正常に出力されたことを確認してください。')).toBeNull();
  });

  it('各ボタンは対応するハンドラを 1 回ずつ呼ぶ（他は呼ばない）', () => {
    const fns = setup();
    fireEvent.click(screen.getByTestId('print-result-retry'));
    expect(fns.onRetry).toHaveBeenCalledTimes(1);
    expect(fns.onSuccess).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('print-result-success'));
    expect(fns.onSuccess).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('print-result-skip'));
    expect(fns.onSkip).toHaveBeenCalledTimes(1);
    expect(fns.onRetry).toHaveBeenCalledTimes(1);
  });

  it('紙の成功は支払済みではない、と画面に書く（仕入）', () => {
    setup();
    expect(screen.getByTestId('print-result-footer').textContent).toContain('支払済みを意味しません');
  });

  it('底の注記は読める大きさ（text-sm 以上）で、閉じるときは備考に理由を残すよう言う（三言語）', () => {
    setup({ footnote: '印刷せずに閉じるときは、備考欄に理由を一言残してください。' });
    expect(screen.getByTestId('print-result-footer').className).toMatch(/text-sm/);
    expect(screen.getByTestId('print-result-footnote').className).toMatch(/text-sm/);
    expect(screen.getByTestId('print-result-footnote').className).not.toMatch(/text-\[11px\]|text-xs/);
    expect(slipFormSrc).toContain("footnote={t('slip.printConfirm.note')}");
    const ja = jaSrc.match(/'slip.printConfirm.note': '([^']*)'/)?.[1];
    expect(ja).toBe('印刷せずに閉じるときは、備考欄に理由を一言残してください。');
  });
});

describe('PrintResultDialog — 色と三言語', () => {
  const lum = (hex: string) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  it('主ボタンの緑は白字で大字の基準 3:1 を満たす', () => {
    expect(dialogSrc).toContain('bg-[#079B4E]');
    expect(ratio('#079B4E', '#FFFFFF')).toBeGreaterThanOrEqual(3);
  });

  it('面板の色（承認図）と、浅い地の文字色が基準を満たす（最大字 ≥3:1・小さい金額 ≥4.5:1）', () => {
    expect(dialogSrc).toContain('bg-[#EAFBF1]');
    expect(dialogSrc).toContain('bg-[#FFF2E4]');
    expect(ratio('#079447', '#EAFBF1')).toBeGreaterThanOrEqual(3); // 仕入の最大字
    // 販売の最大字は大王の承認色 #F47700 のまま（浅い地で 2.55:1。大王が承知の上で選んだ）。置き換えていないことを固定する
    expect(dialogSrc).toContain("hero: 'text-[#F47700]");
    expect(dialogSrc).not.toContain('#E85A00');
    expect(ratio('#F47700', '#FFF2E4')).toBeGreaterThan(2.4);
    for (const [fg, bg] of [['#C2410C', '#FFF2E4'], ['#047857', '#EAFBF1'], ['#C2410C', '#FFFFFF']]) {
      expect(ratio(fg, bg), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('暗色テーマの指定がある（面板・最大字・縁取り）', () => {
    expect((dialogSrc.match(/dark:/g) ?? []).length).toBeGreaterThanOrEqual(8);
  });

  it.each([
    ['zh-CN', '本次销售含税金额', '打印成功不等于已到账'],
    ['en-US', 'Sale amount incl. tax', 'does not mean payment was received'],
  ] as const)('%s でも見出しと注記が出る', (locale, heroLabel, footer) => {
    useLayoutStore.setState({ locale });
    setup({ slipType: 'SALE', totalAmount: 462000 });
    expect(screen.getByText(heroLabel)).toBeTruthy();
    expect(screen.getByTestId('print-result-footer').textContent).toContain(footer);
  });
});

describe('PrintResultDialog — ブラウザーで刷り直す口（③ 紙が出たか分からないとき・2026-10-13）', () => {
  it('onBrowserPrint と labels.browser を渡したときだけ出し、押すとそれだけを呼ぶ', () => {
    const onBrowserPrint = vi.fn();
    const fns = setup({ labels: { ...labels, browser: 'ブラウザーで印刷' }, onBrowserPrint });
    fireEvent.click(screen.getByTestId('print-result-browser'));
    expect(onBrowserPrint).toHaveBeenCalledTimes(1);
    expect(fns.onRetry).not.toHaveBeenCalled(); expect(fns.onSuccess).not.toHaveBeenCalled(); expect(fns.onSkip).not.toHaveBeenCalled();
    expect(screen.getByTestId('print-result-browser').textContent).toContain('ブラウザーで印刷');
  });
  it('渡さなければ出さない（取引履歴・Chrome で刷った開単は従来の 3 つのまま）', () => {
    setup({ labels: { ...labels, browser: 'ブラウザーで印刷' } });
    expect(screen.queryByTestId('print-result-browser')).toBeNull();
    cleanup(); setup({ onBrowserPrint: vi.fn() });
    expect(screen.queryByTestId('print-result-browser')).toBeNull();
  });
});

describe('PrintResultDialog — 呼び出し側の結線（3 つの操作を取り違えない）', () => {
  const around = (src: string, marker: string) => {
    const i = src.indexOf(marker);
    expect(i, marker).toBeGreaterThan(-1);
    return src.slice(i, i + 2000);
  };
  it('開単画面: 再印刷＝失敗・印刷成功＝成功＋処理・スキップ＝スキップ。ラベルも取り違えない', () => {
    const block = around(slipFormSrc, '<PrintResultDialog');
    // 再印刷は代理（既定）・ブラウザーは明示の 'browser'。onRetry にクリックの event を via として渡さない
    expect(block).toContain("onRetry={() => { void handlePrintConfirmFail('agent'); }}");
    expect(block).toContain("() => { void handlePrintConfirmFail('browser'); }");
    expect(block).toContain('onSuccess={handlePrintConfirmWithActions}');
    expect(block).toContain('onSkip={handlePrintConfirmSkip}');
    // 印刷済みの記録だけ届かなかった窓（/evolve 段 1 A4）では成功の釦が「記録を送り直す」になる —— 中身は同じ onSuccess
    expect(block).toMatch(/retry: t\(currentPrintUncertain \? 'slip.print.uncertain.retry' : 'slip.printConfirm.retry'\),\s*success: t\(currentMarkRetry \? 'slip.print.markRetry.success' : 'slip.printConfirm.success'\), skip: t\('slip.printConfirm.skip'\)/);
    expect(block).toContain("browser: t('slip.print.browserRetry')");
  });
  it('取引履歴: 同じ取り違えをしない（印刷成功がスキップへ繋がると紙の成功が記録されない）', () => {
    const block = around(historySrc, '<PrintResultDialog');
    expect(block).toContain('onRetry={handlePrintConfirmFail}');
    expect(block).toContain('onSuccess={handlePrintConfirmSuccess}');
    expect(block).toContain('onSkip={handlePrintConfirmSkip}');
    expect(block).toMatch(/retry: t\('history.action.reprint'\), success: t\('history.printConfirm.success'\), skip: t\('history.printConfirm.closeWithoutPrint'\)/);
    expect(block).toContain("saleCollection={printConfirmSlip && !printConfirmSlip.saleConfirmedAt ? 'WAITING' : null}");
  });
});

describe('PrintResultDialog — Enter で「印刷成功」（大王 2026-10-22）', () => {
  let now = 1_000_000;
  beforeEach(() => { now = 1_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); });
  afterEach(() => { vi.restoreAllMocks(); });
  const pressEnter = (init: Partial<KeyboardEventInit> = {}) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Enter', ...init });
  const settle = () => act(async () => { await Promise.resolve(); });

  it('開いたら「印刷成功」に焦点があり、保護期間の後の Enter で 1 回だけ成功にする', async () => {
    const fns = setup();
    expect(document.activeElement).toBe(screen.getByTestId('print-result-success'));
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter();
    await settle();
    expect(fns.onSuccess).toHaveBeenCalledTimes(1);
    expect(fns.onRetry).not.toHaveBeenCalled();
    expect(fns.onSkip).not.toHaveBeenCalled();
  });

  it('焦点が外れて body にあっても Enter で成功にする（代理の印刷中に焦点を失っても効く）', async () => {
    const fns = setup();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter();
    await settle();
    expect(fns.onSuccess).toHaveBeenCalledTimes(1);
  });

  it('開いた直後の Enter・キーリピート・IME 変換の Enter では成功にしない', async () => {
    const fns = setup();
    pressEnter();
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter({ repeat: true });
    pressEnter({ isComposing: true });
    pressEnter({ keyCode: 229 });
    await settle();
    expect(fns.onSuccess).not.toHaveBeenCalled();
  });

  it('「再印刷」に焦点を移して Enter したときは成功にしない（そのボタン自身の動作に任せる）', async () => {
    const fns = setup();
    screen.getByTestId('print-result-retry').focus();
    now += ENTER_CONFIRM_GUARD_MS;
    pressEnter();
    await settle();
    expect(fns.onSuccess).not.toHaveBeenCalled();
  });

  describe('紙が出たか言い切れないとき（裁定 206〔仮番〕・requireClick）', () => {
    it('Enter では成功にせず、3 つの釦のどれにも焦点を置かない（背後の印刷釦にも残さない）', async () => {
      const behind = document.createElement('button');
      document.body.appendChild(behind);
      behind.focus();
      const fns = setup({ requireClick: true });
      const dialog = screen.getByRole('dialog');
      expect(document.activeElement).toBe(dialog);
      now += ENTER_CONFIRM_GUARD_MS;
      pressEnter();
      await settle();
      expect(fns.onSuccess).not.toHaveBeenCalled();
      expect(fns.onRetry).not.toHaveBeenCalled();
      expect(fns.onSkip).not.toHaveBeenCalled();
      behind.remove();
    });

    it('焦点が body へ落ちても Enter では成功にしない', async () => {
      const fns = setup({ requireClick: true });
      (document.activeElement as HTMLElement).blur();
      now += ENTER_CONFIRM_GUARD_MS;
      pressEnter();
      await settle();
      expect(fns.onSuccess).not.toHaveBeenCalled();
    });

    it('釦を押せば今まで通り成功にできる（出口を塞がない）', () => {
      const fns = setup({ requireClick: true });
      fireEvent.click(screen.getByTestId('print-result-success'));
      expect(fns.onSuccess).toHaveBeenCalledTimes(1);
    });

    it('requireClick が外れたら（確認が取れた）普段の Enter に戻る', async () => {
      const fns = { onRetry: vi.fn(), onSuccess: vi.fn(), onSkip: vi.fn() };
      const ui = (requireClick: boolean) => (
        <PrintResultDialog ariaLabel="印刷結果の確認" title="印刷は成功しましたか？" slipType="PURCHASE" totalAmount={1000}
          labels={labels} requireClick={requireClick} {...fns} />
      );
      const { rerender } = render(ui(true));
      rerender(ui(false));
      expect(document.activeElement).toBe(screen.getByTestId('print-result-success'));
      now += ENTER_CONFIRM_GUARD_MS;
      pressEnter();
      await settle();
      expect(fns.onSuccess).toHaveBeenCalledTimes(1);
    });
  });
});

/**
 * 方案 F（裁定 182〔仮番〕・大王 11-02「C＋F」）: 差し引きのある現金の仕入だけ、「合計を渡してしまった」ときの取り返しを当場で言う。
 * 2 つの選択釦はどちらも元の「印刷成功」の道へ進む（手順は増やさない）。差し引きが無い・月結・販売は出さない。
 */
const gomi = (quantity: number): OffSlipChargeLine[] => [{ chargeTypeId: 1, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity, unitPrice: 150, defaultPrice: 150 }];
describe('PrintResultDialog — 方案 F：合計を渡していたら差額を返してもらう', () => {
  it('現金・印紙＋ゴミ ¥1,800（合計 ¥103,230）: 「差額 ¥2,000」と 2 つの釦。どちらも印刷成功を 1 回呼ぶ', () => {
    const fns = setup({ totalAmount: 103230, offSlipCharges: gomi(12) });
    const box = screen.getByTestId('print-result-overpay');
    expect(box.textContent).toContain('もし伝票合計 ¥103,230 を渡していたら、差額 ¥2,000 をお客様から返してもらってください');
    fireEvent.click(within(box).getByRole('button', { name: '¥101,230 を渡した' }));
    fireEvent.click(within(box).getByRole('button', { name: '¥103,230 を渡した → ¥2,000 返してもらった' }));
    expect(fns.onSuccess).toHaveBeenCalledTimes(2);
    expect(fns.onRetry).not.toHaveBeenCalled();
    expect(fns.onSkip).not.toHaveBeenCalled();
  });

  it('ゴミが合計を上回る（¥1,200・ゴミ ¥3,000）: 「もし ¥1,800 をいただいていなければ、今いただいてください」・釦は出さない', () => {
    setup({ totalAmount: 1200, offSlipCharges: gomi(20) });
    const box = screen.getByTestId('print-result-overpay');
    expect(box.textContent).toBe('もし ¥1,800 をいただいていなければ、今いただいてください');
    expect(within(box).queryAllByRole('button')).toHaveLength(0);
  });

  it('差し引き無し（¥38,400）・月結・販売では出さない', () => {
    setup({ totalAmount: 38400 });
    expect(screen.queryByTestId('print-result-overpay')).toBeNull();
    cleanup();
    setup({ paymentMethod: 'MONTHLY', totalAmount: 86500 });
    expect(screen.queryByTestId('print-result-overpay')).toBeNull();
    cleanup();
    setup({ slipType: 'SALE', paymentMethod: 'TRANSFER' });
    expect(screen.queryByTestId('print-result-overpay')).toBeNull();
  });
});
