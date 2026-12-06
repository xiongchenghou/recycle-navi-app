import { fireEvent, screen } from '@testing-library/react';

/** 試験用: MonthButton を押し、月盤を目的の年まで送って月を選ぶ */
export function pickMonthIn(button: HTMLElement, ym: string): void {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  fireEvent.click(button);
  const panel = screen.getByTestId('date-panel');
  for (let guard = 0; guard < 200; guard++) {
    const shown = Number(panel.querySelector<HTMLElement>('[data-panel-year]')?.dataset.panelYear);
    if (shown === y) break;
    fireEvent.click(panel.querySelector(`[data-panel-nav="${shown < y ? 1 : -1}"]`)!);
  }
  fireEvent.click(panel.querySelector(`button[data-month="${m}"]`)!);
}
