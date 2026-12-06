// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DenominationGrid from './DenominationGrid';
import { emptySheetInput } from '../../utils/denominations';
import { useLayoutStore } from '../../stores/useLayoutStore';

beforeEach(() => useLayoutStore.setState({ locale: 'ja-JP' }));
afterEach(cleanup);

describe('DenominationGrid i18n', () => {
  it.each([
    ['ja-JP', '紙幣（1束 = 100枚）', '1万円札の枚数'],
    ['zh-CN', '纸币（1束 = 100枚）', '1万元券的枚数'],
    ['en-US', 'Banknotes (1 bundle = 100 notes)', 'Count for ¥10,000 note'],
  ] as const)('localizes labels and controls in %s', (locale, heading, inputName) => {
    useLayoutStore.setState({ locale });
    const onChange = vi.fn();
    render(<DenominationGrid value={emptySheetInput()} onChange={onChange} onStep={vi.fn()} accent="emerald" twoColumns />);
    expect(screen.getByText(heading)).toBeTruthy();
    expect(screen.getByRole('textbox', { name: inputName })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });
});
