// @vitest-environment jsdom
//
// この 1 ファイルだけ jsdom で走らせる（PlateCard.render.test.tsx と同じ理由）。
//
// **なぜ色を数値で見るのか。**
// 2026-08-16、ダークモードで「キャンセル」の文字が見えない不具合が本番にあった。
// 原因は `bg-white` と `bg-surface-alt` の併記で、Tailwind の出力順により
// `bg-white` が勝ち、背景がテーマに追従せず白で固定されていた（実測 1.05:1）。
//
// ⚠️ `?raw` で「`bg-white` が書かれていない」と断言する守衛では**不十分**。
// 別の原因（文字色の変更・トークンの定義変更・新しいクラスの追加）で
// 読めなくなったとき、その守衛は素通りする。**見えるかどうかを直接測る。**

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { fireEvent, render, cleanup, screen } from '@testing-library/react';
import ConfirmDialog from './ConfirmDialog';
import { useLayoutStore } from '../stores/useLayoutStore';

// 三言語化（2026-09-01）で「キャンセル」は props の既定値ではなく i18n から来る。
// 既定ロケールは中文（DEFAULT_LOCALE='zh-CN'）なので、明示しないと日本語の断言が落ちる。
// このテストが見ているのは<b>コントラスト比</b>であって文言ではないから、
// 表示言語を日本語へ固定して断言をそのまま残す
// （手本: components/cash/LedgerStatsPanel.render.test.tsx）。
beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
});

/**
 * ⚠️ **jsdom は CSS 変数を解決しない。**`getComputedStyle` は
 * `rgb(var(--card-alt))` を文字列のまま返すので、変数を使った再現はできない。
 * そこで「そのテーマで変数が取る値」をあらかじめ埋めた字面値で注入する。
 *
 * <p>**出力順は本物に合わせる** — Tailwind は `bg-surface-alt` を先に、
 * `bg-white` を後に出力する。詳細度が同じなので後者が勝つ。この順序こそが
 * 不具合の機序なので、ここを崩すと守衛が意味を失う。</p>
 *
 * 値の出どころ: styles/index.css の :root / .dark
 */
function installTokens(dark: boolean) {
  const style = document.createElement('style');
  style.textContent = `
    .bg-surface-alt { background-color: ${dark ? 'rgb(55, 65, 81)' : 'rgb(249, 250, 251)'}; }
    .bg-white { background-color: rgb(255, 255, 255); }
    .text-content { color: ${dark ? 'rgb(249, 250, 251)' : 'rgb(17, 24, 39)'}; }
  `;
  document.head.appendChild(style);
  return () => style.remove();
}

/** 相対輝度（WCAG 2.x） */
function luminance(rgb: string): number {
  const [r, g, b] = (rgb.match(/\d+/g) ?? ['0', '0', '0']).map(Number).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** コントラスト比。WCAG AA の本文基準は 4.5:1 */
function contrast(bg: string, fg: string): number {
  const a = luminance(bg);
  const b = luminance(fg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const WCAG_AA = 4.5;

function renderDialog() {
  return render(
    <ConfirmDialog
      open
      title="入力内容をクリア"
      message="入力中の内容がすべて消去されます。よろしいですか？"
      variant="warning"
      confirmText="続行"
      onConfirm={() => {}}
      onCancel={() => {}}
    />
  );
}

describe('前提: ダイアログが描けている', () => {
  it('キャンセルと確定の両方が出る', () => {
    renderDialog();
    expect(screen.getByText('キャンセル')).toBeTruthy();
    expect(screen.getByText('続行')).toBeTruthy();
  });

  it('安全側の取消へフォーカスし、Tabを内部で循環し、閉じたら元の操作へ戻す', () => {
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const view = renderDialog();
    const cancel = screen.getByRole('button', { name: 'キャンセル' });
    const confirm = screen.getByRole('button', { name: '続行' });
    expect(document.activeElement).toBe(cancel);

    confirm.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(cancel);
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(confirm);

    view.unmount();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('busy中はボタン、Escape、背景クリックの全経路を止める', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const { container } = render(
      <ConfirmDialog open busy title="送信中" message="処理しています" onConfirm={onConfirm} onCancel={onCancel} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(container.querySelector('[role="presentation"]')!);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog').getAttribute('aria-busy')).toBe('true');
  });

  it('IME変換を取り消すEscapeでは閉じず、通常のEscapeだけを取消として扱う', () => {
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="確認"
        message="入力内容を確認してください"
        onConfirm={() => {}}
        onCancel={onCancel}
      />,
    );

    fireEvent.keyDown(document, { key: 'Escape', isComposing: true });
    fireEvent.keyDown(document, { key: 'Escape', keyCode: 229 });
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('L10: キャンセルの文字が読めること（明暗どちらでも）', () => {
  it.each([
    ['ライト', false],
    ['ダーク', true],
  ])('%s モードで 4.5:1 以上ある', (_name, dark) => {
    const remove = installTokens(dark);
    renderDialog();

    const btn = screen.getByText('キャンセル');
    const s = getComputedStyle(btn);
    const ratio = contrast(s.backgroundColor, s.color);

    expect(
      ratio,
      `背景 ${s.backgroundColor} / 文字 ${s.color} = ${ratio.toFixed(2)}:1`
    ).toBeGreaterThanOrEqual(WCAG_AA);
    remove();
  });

  it('背景がテーマに追従する — 明暗で違う色になる', () => {
    // 追従していなければ（bg-white が勝っていれば）両方 rgb(255, 255, 255) になる。
    let remove = installTokens(false);
    renderDialog();
    const light = getComputedStyle(screen.getByText('キャンセル')).backgroundColor;
    cleanup();
    remove();

    remove = installTokens(true);
    renderDialog();
    const dark = getComputedStyle(screen.getByText('キャンセル')).backgroundColor;
    remove();

    expect(dark, `明=${light} 暗=${dark} — 同じならテーマに追従していない`).not.toBe(light);
    expect(light, '白で固定されていないこと').not.toBe('rgb(255, 255, 255)');
    expect(dark, '白で固定されていないこと').not.toBe('rgb(255, 255, 255)');
  });
});

/**
 * 押下寸法の守衛（2026-09-02 追加）。
 *
 * 大王の裁定 2026-08-16 で押下対象は **48px**（`--touch-min`）になったのに、
 * この共用ダイアログの 2 つのボタンは `min-h-[44px]` のまま取り残されていた
 * ——**旧基準 44px の書き残し**。実ブラウザ 375px で実測して見つけた
 * （CLAUDE.md「この規則は前から在って守られていなかった」の実例がもう1件）。
 * 破壊的操作 18 箇所で共用される部品なので、影響範囲は全画面。
 *
 * ⚠️ jsdom にレイアウトが無いので**実寸は測れない**。ここで固定できるのは
 * 「宣言が書いてあること」だけ。実寸は実ブラウザで `findSmallTouchTargets()` を
 * 375px で走らせて数えること（今回は 0 件を確認済み）。
 *
 * ⚠️ `md:min-h-0` を足さないこと — あれは「元に戻す」ではなく PC 側へ
 * `min-height:0` を出力して呼び出し側の指定を打ち消す既知の事故元。
 */
describe('押下寸法: 手機で 48px を下回らない', () => {
  beforeEach(() => { useLayoutStore.setState({ theme: 'light' }); });

  it.each(['キャンセル', '続行'])('%s ボタンが手機用の下限指定を持つ', (label) => {
    renderDialog();
    const cls = screen.getByText(label).className;
    expect(cls, `${label}: max-md:min-h-touch が無い（48px を満たさない）`)
      .toContain('max-md:min-h-touch');
    expect(cls.split(/\s+/), `${label}: 無条件 44px が手機の48pxを後勝ちで打ち消す`)
      .not.toContain('min-h-[44px]');
    expect(cls, `${label}: md:min-h-0 は PC 側を壊すので書かない`)
      .not.toContain('md:min-h-0');
  });
});
