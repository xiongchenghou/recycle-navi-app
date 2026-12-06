// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import ZoneMoreMenu from './ZoneMoreMenu';
import { resetLayerStack, layerTokens } from '../../utils/layerStack';

afterEach(() => { cleanup(); resetLayerStack(); });

const mount = () => render(
  <div>
    <button data-testid="outside">outside</button>
    <ZoneMoreMenu token="zone-more-t1" label="更多">
      <button data-testid="item">拿不出证件</button>
      <button data-testid="closer" data-closes-menu><span data-testid="closer-label">取消这笔交易</span></button>
    </ZoneMoreMenu>
  </div>,
);

describe('ZoneMoreMenu（客人確認の区の「更多」・D v4）', () => {
  it('🔴 中身は閉じていても常に描く（受付の操作釦が portal で入る先を消さない）', () => {
    const { getByTestId } = mount();
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('false');
    expect(getByTestId('item')).toBeTruthy();
    expect(getByTestId('entry-zone-more-panel').contains(getByTestId('item'))).toBe(true);
  });

  it('釦で開閉し、開いている間は層の帳簿に載る（Escape の順序の唯一の出どころ）', () => {
    const { getByTestId } = mount();
    fireEvent.click(getByTestId('entry-zone-more-btn'));
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('true');
    expect(getByTestId('entry-zone-more-btn').getAttribute('aria-expanded')).toBe('true');
    expect(layerTokens()).toContain('zone-more-t1');
    fireEvent.click(getByTestId('entry-zone-more-btn'));
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('false');
    expect(layerTokens()).not.toContain('zone-more-t1');
  });

  it('外を押す・Escape で閉じる。中を押しても閉じない（取消の 2 段目などを押せる）', () => {
    const { getByTestId } = mount();
    fireEvent.click(getByTestId('entry-zone-more-btn'));
    fireEvent.mouseDown(getByTestId('item'));
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('true');
    fireEvent.mouseDown(getByTestId('outside'));
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('false');
    fireEvent.click(getByTestId('entry-zone-more-btn'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('false');
  });

  it('確認の窓を開く項目（data-closes-menu）だけは押すと閉じ、光標は「更多」釦へ戻る（窓を閉じたときの戻り先）', () => {
    const { getByTestId } = mount();
    fireEvent.click(getByTestId('entry-zone-more-btn'));
    fireEvent.click(getByTestId('item'));
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('true');
    fireEvent.click(getByTestId('closer-label'));
    expect(getByTestId('entry-zone-more').getAttribute('data-open')).toBe('false');
    expect(layerTokens()).not.toContain('zone-more-t1');
    expect(document.activeElement).toBe(getByTestId('entry-zone-more-btn'));
  });

  it('手機（md 未満）では「更多」釦を出さず、釦はそのまま並ぶ（PC だけ popover）', () => {
    const { getByTestId } = mount();
    const cls = getByTestId('entry-zone-more-btn').className;
    expect(cls).toContain('hidden');
    expect(cls).toContain('md:inline-flex');
  });
});
