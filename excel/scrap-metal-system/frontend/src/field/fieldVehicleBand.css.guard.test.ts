// v2 車の段（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）の座標を field.css から計算して釘で留める。
// 5 格は固定幅 252｜320｜156｜312｜112・高さ 104。中身が替わっても他は 1px も動かない（裁定 111）
import { describe, expect, it } from 'vitest';
import fieldCss from './field.css?raw';

const rule = (sel: string) => {
  const hit = fieldCss.split('\n').filter((l) => l.split('{')[0].split(',').includes(sel));
  expect(hit.length, `${sel} の規則が無い`).toBeGreaterThan(0);
  return hit.join('\n');
};
const px = (r: string, prop: string) => {
  const m = [...r.matchAll(new RegExp(`(?:^|[;{])${prop}:(\\d+)px`, 'g'))].pop();
  expect(m, `${prop} が無い: ${r}`).toBeTruthy();
  return Number(m![1]);
};

const CELLS = [
  ['車番', '.fm-app .fm-veh .fm-vc.no', 252],
  ['車両詳細', '.fm-app .fm-veh .fm-vc.plate', 320],
  ['お客様', '.fm-app .fm-veh .fm-vc.cust', 156],
  ['大秤', '.fm-app .fm-veh .fm-vc.scale', 312],
  ['＋ゴミ', '.fm-app .fm-veh .fm-vc.gomi', 112],
] as const;

describe('v2 車の段の座標（1200 幅）', () => {
  const band = rule('.fm-app .fm-veh');

  it('段は y=100・高さ 104・左右 8・格の間 8、5 格の左端は 8／268／596／760／1080 で右端 1192', () => {
    expect(px(band, 'top')).toBe(100);
    expect(px(band, 'height')).toBe(104);
    expect(px(band, 'left')).toBe(8);
    expect(px(band, 'right')).toBe(8);
    const gap = px(band, 'gap');
    let x = 8;
    const lefts: number[] = [];
    for (const [, sel, w] of CELLS) {
      lefts.push(x);
      const r = rule(sel);
      expect(r).toMatch(new RegExp(`flex:0 0 ${w}px`));
      x += w + gap;
    }
    expect(lefts).toEqual([8, 268, 596, 760, 1080]);
    expect(x - gap).toBe(1192);
  });

  it('段そのものは枠を持たない（白い箱は格ごと・段の箱が残ると二重枠）', () => {
    expect(band).toMatch(/background:none/);
    expect(band).toMatch(/border:0/);
    expect(band).toMatch(/padding:0/);
  });

  it('格は高さ 104・2px の枠・角 14（中身で高さが変わらない）', () => {
    const c = rule('.fm-app .fm-veh .fm-vc');
    expect(px(c, 'height')).toBe(104);
    expect(c).toMatch(/border:2px solid #b8b8bf/);
    expect(px(c, 'border-radius')).toBe(14);
    expect(c).toMatch(/box-sizing:border-box/);
  });

  it('見出し 18px・車番 52px・空の車番の案内 26px・大秤の読み値 42px（手袋規範 16px 以上）', () => {
    expect(px(rule('.fm-app .fm-veh .fm-lab'), 'font-size')).toBe(18);
    expect(px(rule('.fm-app .fm-veh .fm-vc.no .fm-big'), 'font-size')).toBe(52);
    expect(px(rule('.fm-app .fm-veh .fm-vc.no .fm-vno'), 'font-size')).toBe(26);
    expect(px(rule('.fm-app .fm-veh .fm-tcard .v'), 'font-size')).toBe(42);
  });

  it('🔴 車番 0 の「ナンバーなし」は 52px にしない：26px・折り返し可で 166px の枠に全部入る（「なし」が切れない・Codex P2 #1663）', () => {
    const r = rule('.fm-app .fm-veh .fm-vc.no .fm-big.fm-nop');
    expect(px(r, 'font-size')).toBe(26);
    expect(r).toMatch(/white-space:normal/);
    // 26px×6 字＝156 ≤ 166。越南語「Không biển số」は 2 行に折れて 104 の格に収まる（見出し 22＋2 行 60）
    expect(26 * 'ナンバーなし'.length).toBeLessThanOrEqual(166);
  });

  it('🔴 2 行に折れても格の内高 84（104−枠 2×2−上下 8×2）に収まる：見出し 18×1.2＋上の空き＋26×行高×2 ≤ 84（A #1663 意見③・越南語で下が 6px 切れた）', () => {
    const r = rule('.fm-app .fm-veh .fm-vc.no .fm-big.fm-nop');
    const lh = Number(r.match(/line-height:([\d.]+)/)![1]);
    const pt = px(r, 'padding-top');
    expect(18 * 1.2 + pt + 26 * lh * 2).toBeLessThanOrEqual(84);
  });

  it('✕ は 56×56（手袋で押せる・裁定 278 場面）', () => {
    for (const sel of ['.fm-app .fm-veh .fm-vbxx', '.fm-app .fm-veh .fm-platex']) {
      const r = rule(sel);
      expect(px(r, 'width'), sel).toBe(56);
      expect(px(r, 'height'), sel).toBe(56);
    }
  });

  it('大秤: 押せる時は 3px の黒枠、押せない時は全体を淡く（0.5）', () => {
    expect(rule('.fm-app .fm-veh .fm-tcard.live')).toMatch(/border:3px solid #1d1d1f/);
    expect(rule('.fm-app .fm-veh .fm-tcard.dim')).toMatch(/opacity:\.5/);
  });

  it('🔴 断線の赤い帯は車の段にだけ重なる（y=100・高さ 104・上の車卡は隠さない）', () => {
    const r = rule('.fm-app .fm-offband');
    expect(px(r, 'top')).toBe(100);
    expect(px(r, 'height')).toBe(104);
    expect(px(r, 'left')).toBe(8);
    expect(px(r, 'right')).toBe(8);
    expect(r).toMatch(/bottom:auto/);
  });
});

describe('🔴 1200 より狭い画面（tight）では格が縮み、＋ゴミが画面の外へ出ない', () => {
  it('tight の格は flex:1 1 Npx・min-width:0', () => {
    for (const [, sel, w] of CELLS) {
      const tight = sel.replace('.fm-app ', '.fm-app.tight ');
      const r = rule(tight);
      expect(r, tight).toMatch(new RegExp(`flex:1 1 ${w}px`));
      expect(r, tight).toMatch(/min-width:0/);
    }
  });
});
