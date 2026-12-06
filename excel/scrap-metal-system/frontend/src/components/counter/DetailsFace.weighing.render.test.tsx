// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DetailsFace } from './CounterFaces';
import { parseCounterDisplay } from '../../utils/counterTablet';

/** G3（裁定 185 ②）: 明細が届く前は副文の席だけを「係員が計量しています · N 品目」へ。件数だけ・席は動かさない */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k), lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
afterEach(cleanup);

const ITEMS = [{ productName: '上銅', netWeight: '12.4', unitPrice: '1500', amount: '18600' }];
function face(items: unknown[], weighingItems?: number) {
  render(<DetailsFace items={items as never} total={items.length ? '¥18,600' : undefined} onConfirm={() => {}} onBack={() => {}}
    weighingItems={weighingItems} />);
}

describe('G3 計量中の品目数', () => {
  it('届く前・1 以上: 副文が「計量しています · N 品目」に替わり、骨格の表は残る', () => {
    face([], 3);
    expect(screen.getByTestId('counter-details-weighing').textContent).toBe('counterTablet.details.weighing:{"n":3}');
    expect(screen.queryByText('counterTablet.details.waiting')).toBeNull();
    expect(screen.getByTestId('counter-details-waiting')).toBeTruthy();
  });

  it('0・無し: 今までの「係員が入力しています」', () => {
    face([], 0);
    expect(screen.queryByTestId('counter-details-weighing')).toBeNull();
    expect(screen.getByText('counterTablet.details.waiting')).toBeTruthy();
    cleanup();
    face([]);
    expect(screen.queryByTestId('counter-details-weighing')).toBeNull();
  });

  it('明細が届いたら件数は出さず、今日の明細の案内へ（後端が鍵を消し損ねても）', () => {
    face(ITEMS, 3);
    expect(screen.queryByTestId('counter-details-weighing')).toBeNull();
    expect(screen.getByTestId('counter-details-look-here')).toBeTruthy();
  });

  it('白名単: 1〜99 の整数だけ通す', () => {
    expect(parseCounterDisplay('{"weighingItems":4}').weighingItems).toBe(4);
    for (const bad of ['0', '-1', '100', '2.5', '"3"', 'null']) {
      expect(parseCounterDisplay(`{"weighingItems":${bad}}`).weighingItems).toBeUndefined();
    }
  });
});
