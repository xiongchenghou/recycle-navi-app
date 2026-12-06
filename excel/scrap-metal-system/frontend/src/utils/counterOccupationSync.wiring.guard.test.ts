import { describe, expect, it } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import pageSrc from '../pages/CounterTabletPage.tsx?raw';
import facesSrc from '../components/counter/CounterFaces.tsx?raw';
import declaredSrc from './counterDeclared.ts?raw';

// #444: PC の任意入力・既存値の保存は維持し、iPad では収集しない。
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const count = (s: string, n: string) => code(s).split(n).length - 1;

describe('PC任意職業とiPad非収集の繋ぎ目', () => {
  it('母数', () => {
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
    expect(pageSrc.length).toBeGreaterThan(20_000);
  });
  it('PC: 職業の入力・同期の通路は撤去済み（大王 2026-10-08 ⑥「不要职业，我说了算」）', () => {
    expect(count(slipFormSrc, 'putCounterPlate(id, { occupation: value })')).toBe(0);
    expect(count(slipFormSrc, 'withSyncedOccupation')).toBe(0);
    expect(count(slipFormSrc, 'occupationFromSessionView')).toBe(0);
    expect(count(slipFormSrc, 'data-testid="slip-counter-occupation-select"')).toBe(0);
  });
  it('iPad: 職業を表示・編集・送信しない', () => {
    expect(code(pageSrc)).not.toMatch(/setOccupation|onChangeOccupation|returningOccupation/);
    expect(code(facesSrc)).not.toMatch(/OccupationPicker|counter-row-occupation/);
    expect(code(declaredSrc)).not.toMatch(/occupation:/);
  });
});
