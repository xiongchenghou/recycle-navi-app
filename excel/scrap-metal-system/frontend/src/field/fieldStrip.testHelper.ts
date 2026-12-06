/** テスト用：v2 上の帯は車卡 3 枠まで（溢れは「ほか N 台」）。見えている車卡＋畳んだ車を数える・選ぶ */
import { fireEvent, screen } from '@testing-library/react';

/** 上の帯の車の総数（見えている車卡＋「ほか」に畳んだ台数） */
export function stripCarCount(): number {
  const more = screen.queryByTestId('field-more-cars');
  return screen.queryAllByTestId('field-tab').length + (more ? Number(more.getAttribute('data-hidden')) : 0);
}

/** 車番の字で車へ移る。見えていなければ「ほか」の一覧から押す */
export function pickStripCar(vehicleNo: string): void {
  const hit = screen.queryAllByTestId('field-tab').find((t) => t.textContent?.includes(vehicleNo));
  if (hit) { fireEvent.click(hit); return; }
  fireEvent.click(screen.getByTestId('field-more-cars'));
  const item = screen.getAllByTestId('field-more-item').find((t) => t.textContent?.includes(vehicleNo));
  if (!item) throw new Error(`車 ${vehicleNo} が上の帯にも「ほか」にも無い`);
  fireEvent.click(item);
}
