// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import MiniRegionPicker from './MiniRegionPicker';

afterEach(cleanup);

describe('MiniRegionPicker の表示（label は未選択のときの見出し）', () => {
  it('地名を選んだら、label ではなく選んだ地名を出す（D b29: 千葉を選んでも「地名」のままだった）', () => {
    render(<MiniRegionPicker compact value="千葉" label="地名" onSelect={vi.fn()} />);
    const trigger = screen.getAllByRole('button')[0];
    expect(trigger.textContent).toContain('千葉');
    expect(trigger.textContent).not.toContain('地名');
  });
  it('未選択のときは label を出す', () => {
    render(<MiniRegionPicker compact value="" label="地名" onSelect={vi.fn()} />);
    expect(screen.getAllByRole('button')[0].textContent).toContain('地名');
  });
});
