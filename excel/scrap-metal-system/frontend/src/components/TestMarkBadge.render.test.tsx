// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import TestMarkBadge from './TestMarkBadge';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });

describe('TestMarkBadge — テストの伝票・顧客の印（BOARD #66）', () => {
  it('印の付いた物にだけ「テスト」を出す', () => {
    render(<TestMarkBadge isTest />);
    expect(screen.getByTestId('test-mark-badge').textContent).toBe('テスト');
  });
  it('本物（false）・印を持たない古いデータ（undefined/null）には何も描かない', () => {
    const { container } = render(<><TestMarkBadge isTest={false} /><TestMarkBadge /><TestMarkBadge isTest={null} /></>);
    expect(container.innerHTML).toBe('');
  });
});
