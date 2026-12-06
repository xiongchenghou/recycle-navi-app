// @vitest-environment jsdom
// v2 上の帯（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）の座標を field.css から計算して釘で留める。
// どの枠も固定幅なので、車が増えても札が変わっても他は 1px も動かない（裁定 111）—— その前提が崩れたらここが赤くなる
import { describe, expect, it } from 'vitest';
import fieldCss from './field.css?raw';
import { cascadeWinner } from '../styles/cssCascadeKit';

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

describe('v2 上の帯の座標（1200 幅）', () => {
  const band = rule('.fm-app .fm-tabs');
  const pad = Number(band.match(/padding:0 (\d+)px/)![1]);
  const gap = px(band, 'gap');
  const parts = [
    ['新しい車', '.fm-app .fm-tabs .fm-plus'],
    ['車卡 3 枠', '.fm-app .fm-tabs .fm-tabscroll'],
    ['印刷済み', '.fm-app .fm-tabs .fm-printslot'],
    ['●', '.fm-app .fm-tabs .fm-rb'],
    ['🌐', '.fm-app .fm-tabs .fm-langbtn'],
    ['⋯', '.fm-app .fm-tabs .fm-menu'],
  ] as const;

  it('帯は高さ 92・各枠の左端は 8／172／808／984／1048／1136・右端で 1200 ちょうど', () => {
    expect(px(band, 'height')).toBe(92);
    let x = pad;
    const lefts: number[] = [];
    for (const [, sel] of parts) { lefts.push(x); x += px(rule(sel), 'width') + gap; }
    expect(lefts).toEqual([8, 172, 808, 984, 1048, 1136]);
    expect(x - gap + pad).toBe(1200);
  });

  it('枠の高さは全部 76・外側の余白なし（margin が残ると縦にずれる）', () => {
    for (const [name, sel] of parts) {
      const r = rule(sel);
      expect(px(r, 'height'), name).toBe(76);
      if (sel !== '.fm-app .fm-tabs .fm-tabscroll') expect(r, name).toMatch(/margin:0[;}]/);
    }
  });

  it('車卡は 204×76 固定で 3 枚＋間 2 つ＝ 628（「ほか」卡も同じ外寸・縮まない）', () => {
    const card = rule('.fm-app .fm-tabs .fm-tab');
    expect(px(card, 'width')).toBe(204);
    expect(px(card, 'min-width')).toBe(204);
    expect(px(card, 'height')).toBe(76);
    expect(card).toMatch(/flex:none/);
    expect(card).toMatch(/box-sizing:border-box/);
    const strip = rule('.fm-app .fm-tabs .fm-tabscroll');
    expect(3 * 204 + 2 * px(strip, 'gap')).toBe(px(strip, 'width'));
    // 「ほか」・内場から（3px 枠）は外寸を変えない
    expect(rule('.fm-app .fm-tabs .fm-tab.mor')).not.toMatch(/width|height:\d/);
    expect(rule('.fm-app .fm-tabs .fm-tab.frm')).not.toMatch(/width|height/);
  });

  it('車番 34px・札 18px（手袋規範 16px 以上）', () => {
    expect(px(rule('.fm-app .fm-tabs .fm-tab .l1 .fm-num'), 'font-size')).toBe(34);
    expect(px(rule('.fm-app .fm-tabs .fm-chip'), 'font-size')).toBe(18);
    expect(px(rule('.fm-app .fm-tabs .fm-tab .l1 .fm-noyet'), 'font-size')).toBe(24);
  });

  it('「ほか」の一覧は浮き層（absolute）で、下の物を押し下げない', () => {
    expect(rule('.fm-app .fm-drop.fm-moredrop')).toMatch(/top:88px/);
    expect(rule('.fm-drop')).toMatch(/position:absolute/);
    // 勝ち残る宣言で見る（後ろの規則が position を上書きすると、基の .fm-drop だけ見ても素通りした・変異 G4）
    document.body.innerHTML = '<div class="fm-app"><div class="fm-drop fm-moredrop" id="m"></div></div>';
    const el = document.getElementById('m')!;
    expect(cascadeWinner([{ name: 'field.css', css: fieldCss }], el, 'position', { width: 1200 })?.value).toBe('absolute');
  });
});

describe('車卡の中身が 76 に収まる（札が下で切れない・11-14 実ブラウザで切れていた）', () => {
  it('上下の内側余白＋枠＋車番の段＋札の段 ≤ 76', () => {
    const card = rule('.fm-app .fm-tabs .fm-tab');
    const [padV] = card.match(/padding:(\d+)px \d+px/)!.slice(1).map(Number);
    const border = Number(card.match(/border:(\d+)px solid/)![1]);
    const l1 = px(rule('.fm-app .fm-tabs .fm-tab .l1'), 'height');
    const l2 = px(fieldCss.split('\n').filter((l) => l.startsWith('.fm-app .fm-tabs .fm-tab .l2{')).at(-1)!, 'height');
    expect(padV * 2 + border * 2 + l1 + l2).toBeLessThanOrEqual(76);
    const frm = rule('.fm-app .fm-tabs .fm-tab.frm');
    const fPad = Number(frm.match(/padding:(\d+)px/)![1]);
    const fBorder = Number(frm.match(/border:(\d+)px solid/)![1]);
    expect(fPad * 2 + fBorder * 2 + l1 + l2).toBeLessThanOrEqual(76);
  });
});

describe('切れても ● は 56 のまま（字は下の赤い帯・読み上げ名だけ）', () => {
  it('🔴 .fm-rb.off も幅 56・字は 0（広がると車卡が押し縮められる・11-14 実ブラウザで 3 枚目が切れた）', () => {
    const off = rule('.fm-app .fm-tabs .fm-rb.off');
    expect(px(off, 'width')).toBe(56);
    expect(off).toMatch(/font-size:0[;}]/);
  });
  it('車卡の枠は縮まない（flex-shrink 0）', () => {
    expect(rule('.fm-app .fm-tabs .fm-tabscroll')).toMatch(/flex:none|flex:0 0 628px/);
  });
});

describe('🔴 1200 より狭い画面（tight：1143・1000・941）では車卡が縮み、右の ●🌐⋯ も「ほか」も切れない（Codex P2・#1659）', () => {
  it('tight の車卡の枠と車卡は縮める（固定 204 のままだと右端が画面の外）', () => {
    expect(rule('.fm-app.tight .fm-tabs .fm-tabscroll')).toMatch(/flex:1 1 0/);
    const card = rule('.fm-app.tight .fm-tabs .fm-tab');
    expect(card).toMatch(/flex:1 1 0/);
    expect(card).toMatch(/min-width:0/);
    // 固定の 204 の規則に tight を混ぜない（混ぜると上の縮める規則と打ち消し合う）
    expect(fieldCss.split('\n').some((l) => l.includes('.fm-app.tight .fm-tabs .fm-tab,') || l.includes(',.fm-app.tight .fm-tabs .fm-tab{flex:none'))).toBe(false);
  });

  it('tight の「ほか」一覧は右端に寄せ、画面幅を超えない（941 幅で右が切れていた）', () => {
    const drop = rule('.fm-app.tight .fm-drop.fm-moredrop');
    expect(drop).toMatch(/left:auto/);
    expect(drop).toMatch(/right:8px/);
    expect(drop).toMatch(/max-width:calc\(100% - 16px\)/);
  });
});
