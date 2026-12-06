// @vitest-environment jsdom
// 首页改版 P3 の守り（A2 審査の非阻断 ②）: touch は手機だけ押す的を 48px にし、PC の寸法は変えない。
// jsdom は Tailwind を描かないので class の形で守る（`min-h-touch md:min-h-0` の対は禁じ手・tailwind.config.js 参照）。
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Segmented from './Segmented';

afterEach(() => cleanup());

const options = [{ value: 'kg', label: 'kg' }, { value: '本', label: '本' }] as const;
const radioClasses = (touch?: boolean) => {
  render(<Segmented ariaLabel="単位" value="kg" onChange={() => {}} options={options} touch={touch} />);
  return screen.getAllByRole('radio').map(button => button.className.split(/\s+/));
};

describe('Segmented の touch', () => {
  it('touch のとき、どの釦も手機だけ 48px（max-md:min-h-touch／min-w-touch・高さ固定を外す）', () => {
    for (const classes of radioClasses(true)) {
      expect(classes).toEqual(expect.arrayContaining(['max-md:h-auto', 'max-md:min-h-touch', 'max-md:min-w-touch']));
      expect(classes).toContain('h-7');
      expect(classes.some(c => c.startsWith('md:min-h') || c === 'min-h-touch')).toBe(false);
    }
  });

  it('touch を付けない既存の呼び出し側は寸法が変わらない', () => {
    for (const classes of radioClasses()) {
      expect(classes).toContain('h-7');
      expect(classes.some(c => c.includes('touch') || c === 'max-md:h-auto')).toBe(false);
    }
  });
});
