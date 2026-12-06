// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import VerdictBadge from './VerdictBadge';
import { setLocale } from '../i18n/useI18n';

/**
 * 🔴 この画面でいちばん壊れてはいけない規則: <b>登録が確認できるまで T 番号を 1 文字も見せない</b>。
 * 法人番号 API の registrationNumber は「T＋法人番号」の推定で、老板娘はそれを請求書に写す。
 */
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const T = 'T3021001024127';

describe('VerdictBadge', () => {
  it('登録あり: T 番号を大きく出し、コピーできる', async () => {
    setLocale('ja-JP');
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<VerdictBadge face={{ registered: 'yes', date: '2023-10-01', nameMismatch: false }} registrationNumber={T} />);

    expect(screen.getByText('登録あり')).toBeTruthy();
    expect(screen.getByText(T)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'コピー' }));
    expect(writeText).toHaveBeenCalledWith(T);
    expect(await screen.findByText('コピーしました')).toBeTruthy();
  });

  it('🔴 登録なし: 完全な一文で言い切り、T 番号はどこにも出ない（灰色・エラー扱いにしない）', () => {
    setLocale('ja-JP');
    const { container } = render(
      <VerdictBadge face={{ registered: 'no', nameMismatch: false }} registrationNumber={T} />,
    );
    expect(screen.getByText('この会社は登録されていません')).toBeTruthy();
    expect(screen.getByText(/請求書に T から始まる番号は書けません/)).toBeTruthy();
    expect(screen.queryByText(T)).toBeNull();
    expect(container.textContent).not.toContain(T);
    expect(container.querySelector('[data-tone]')?.getAttribute('data-tone')).toBe('none');
  });

  it('🔴 失効・取消・不明でも T 番号は出ない', () => {
    setLocale('ja-JP');
    for (const registered of ['expired', 'disposed', 'unknown'] as const) {
      const { container, unmount } = render(
        <VerdictBadge face={{ registered, date: '2025-03-31', nameMismatch: false }} registrationNumber={T} />,
      );
      expect(container.textContent, registered).not.toContain(T);
      unmount();
    }
  });

  it('不明は「なし」と言わない（通信できなかっただけ）', () => {
    setLocale('ja-JP');
    render(<VerdictBadge face={{ registered: 'unknown', nameMismatch: false }} registrationNumber={T} />);
    expect(screen.getByText('登録状況を確認できませんでした')).toBeTruthy();
    expect(screen.getByText(/「なし」ではありません/)).toBeTruthy();
  });

  it('名前が違えば「別の会社の番号かも」を出す（9/11 の 4 件の型）', () => {
    setLocale('ja-JP');
    render(
      <VerdictBadge
        face={{ registered: 'yes', ntaName: '株式会社田中商店', nameMismatch: true }}
        registrationNumber={T}
      />,
    );
    expect(screen.getByText(/株式会社田中商店/)).toBeTruthy();
    expect(screen.getByText(/別の会社の番号かもしれません/)).toBeTruthy();
  });

  it('中文に切り替えると同じ判定が中文で出る', () => {
    setLocale('zh-CN');
    render(<VerdictBadge face={{ registered: 'no', nameMismatch: false }} registrationNumber={T} />);
    expect(screen.getByText('这家公司没有登录')).toBeTruthy();
    setLocale('ja-JP');
  });
});
