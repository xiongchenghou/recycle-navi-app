// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import PageHeader from './components/PageHeader';
import { canAccess, visibleEntries } from './navConfig';
import { pinPolicyChoices } from './utils/pinPolicyChoices';

afterEach(cleanup);

describe('旧官网公開価格 — 隠し管理ルートのメタデータ', () => {
  it('日常ナビだけ非表示にし、PIN・見出し図標・ADMIN 権限を保持する', () => {
    expect(visibleEntries('ADMIN').map(entry => entry.to)).not.toContain('/public-prices');
    expect(pinPolicyChoices()).toContainEqual({
      to: '/public-prices',
      label: '官网公開価格',
      labelKey: 'nav.menu.publicPrices',
      adminOnly: true,
      locked: false,
    });
    expect(canAccess('/public-prices', 'OPERATOR')).toBe(false);
    expect(canAccess('/public-prices', 'ADMIN')).toBe(true);

    render(
      <MemoryRouter initialEntries={['/public-prices']}>
        <PageHeader title="官网公開価格" />
      </MemoryRouter>,
    );

    const heading = screen.getByRole('heading', { name: '官网公開価格' });
    // 見出しと副題は手機用の塊に包まれた（PC では md:contents で塊が無いのと同じ）ので、見出し行の図標枠を直接見る
    const icon = heading.closest('.system-page-header')?.querySelector('.system-page-header__icon');
    expect(icon?.tagName).toBe('SPAN');
    expect(icon?.querySelector('svg')).not.toBeNull();
  });
});
