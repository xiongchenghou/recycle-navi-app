// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Modal from './Modal';

afterEach(cleanup);

describe('Modal mobile layer', () => {
  it('stays above the fixed mobile navigation and keeps long content scrollable', () => {
    const { container } = render(
      <Modal title="現金入力" ariaLabel="現金入力" mobileFull onClose={vi.fn()}>
        <div>内容</div>
      </Modal>,
    );

    const overlay = container.firstElementChild as HTMLElement;
    const match = overlay.className.match(/\bz-\[(\d+)\]/)
      ?? overlay.className.match(/\bz-(\d+)\b/);
    expect(match, `z-index class missing: ${overlay.className}`).toBeTruthy();
    expect(Number(match![1])).toBeGreaterThan(50);

    const dialog = screen.getByRole('dialog', { name: '現金入力' });
    expect(dialog.className).toContain('h-full');
    expect(dialog.className).toContain('overflow-y-auto');
  });
});
