// 条の字の上を押しても下の物（品名の枡・重量の格）に届く —— 釦だけが押せる（大王 11-13 問答卡「不挡手」）
import { describe, expect, it } from 'vitest';
import css from './field.css?raw';

const rule = (sel: string) => {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = css.match(new RegExp(`(?:^|\\n)${esc}\\{([^}]*)\\}`));
  return m ? m[1] : '';
};

describe('元に戻すの条は手を塞がない', () => {
  it('条は pointer-events:none・「元に戻す」の釦だけ auto', () => {
    expect(css.length).toBeGreaterThan(10000);
    expect(rule('.fm-undo')).toMatch(/position:absolute/);
    expect(rule('.fm-undo')).toMatch(/pointer-events:none/);
    expect(rule('.fm-undo .ub')).toMatch(/pointer-events:auto/);
  });
});
