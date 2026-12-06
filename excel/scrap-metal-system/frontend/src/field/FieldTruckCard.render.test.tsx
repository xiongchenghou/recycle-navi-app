// @vitest-environment jsdom
//
// 車の段の大秤の格（v2・裁定 278〔仮番〕）：押せる時だけ 3px の黒枠（live）、線が切れた・車が居ない時は全体を淡く（dim）。
// 両方が同時に付くことは無い（A #1663 の残り意見：live/dim の切り替えに試験が無かった）
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import FieldTruckCard from './FieldTruckCard';
import type { FieldTruckCardView } from './fieldTruck';

afterEach(cleanup);

const card = (v: Partial<FieldTruckCardView>) => {
  render(<FieldTruckCard view={{ tone: 'ready', value: '1,230', to: '総重量へ', hint: '押して入れる', pressable: true, ...v }} name="大秤" onPress={() => {}} />);
  return screen.getByTestId('field-truck-card') as HTMLButtonElement;
};

describe('大秤の格の live／dim', () => {
  it('押せる（ready）＝live・dim なし・押せる', () => {
    const b = card({});
    expect(b.classList.contains('live')).toBe(true);
    expect(b.classList.contains('dim')).toBe(false);
    expect(b.disabled).toBe(false);
  });

  for (const tone of ['off', 'zero'] as const) {
    it(`${tone}＝dim・live なし・押せない`, () => {
      const b = card({ tone, value: '—', pressable: false });
      expect(b.classList.contains('dim')).toBe(true);
      expect(b.classList.contains('live')).toBe(false);
      expect(b.disabled).toBe(true);
    });
  }

  for (const tone of ['moving', 'block', 'noRow'] as const) {
    it(`${tone}（押せないが線は生きている）＝淡くしない・黒枠も付けない`, () => {
      const b = card({ tone, pressable: false });
      expect(b.classList.contains('dim')).toBe(false);
      expect(b.classList.contains('live')).toBe(false);
      expect(b.disabled).toBe(true);
    });
  }

  it('読み値が「—」の時は kg を付けない', () => {
    const b = card({ tone: 'off', value: '—', pressable: false });
    expect(b.querySelector('small')).toBeNull();
  });
});
