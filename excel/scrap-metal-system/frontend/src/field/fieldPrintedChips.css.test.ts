import { describe, expect, it } from 'vitest';
import fieldCss from './field.css?raw';

// 🔴 裁定 111：小札の予約枠は幅・高さを固定して、出入りで右の灯・🌐・⋯ を動かさない（#1616 A 指摘）
// 幅を外すと中身の長さで枠が伸び縮みし、jsdom の描画テストでは座標が出ないので捕まらない —— css の原文で固定する
const rule = (sel: string) => {
  const m = fieldCss.match(new RegExp(`(?:^|[\\n}])[ \\t]*${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\{([^}]*)\\}`));
  return m ? m[1] : null;
};

describe('外場の「印刷済み」小札の予約枠（css）', () => {
  it('予約枠は flex:none・幅 210px・高さ 56px で固定（中身で伸び縮みしない）', () => {
    const body = rule('.fm-printslot');
    expect(body).not.toBeNull();
    expect(body).toMatch(/(?:^|;)flex:none(?:;|$)/);
    expect(body).toMatch(/(?:^|;)width:210px(?:;|$)/);
    expect(body).toMatch(/(?:^|;)height:56px(?:;|$)/);
  });

  it('狭い画面でも幅は固定（160px）', () => {
    expect(rule('.fm-app.nar .fm-printslot')).toMatch(/(?:^|;)width:160px(?:;|$)/);
  });

  it('枠の中の札は枠からはみ出さない（min-width:0・省略記号）', () => {
    const body = rule('.fm-printslot .fm-printed');
    expect(body).toMatch(/min-width:0/);
    expect(body).toMatch(/overflow:hidden/);
    expect(body).toMatch(/text-overflow:ellipsis/);
  });
});
