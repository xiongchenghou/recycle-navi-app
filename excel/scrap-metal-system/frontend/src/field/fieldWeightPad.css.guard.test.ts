// 全画面の重量鍵盤の値の欄（高さ 96px の縦 flex）: 途中の行（28px）と値の行（60px）が潰れ合わない（11-12 実ブラウザで 14.5px に潰れていた）
import { describe, expect, it } from 'vitest';
import css from './fieldWeightPad.css?raw';
import fieldCss from './field.css?raw';
import soundTsx from './FieldSoundSettings.tsx?raw';

const rule = (sel: string) => css.split('\n').filter((l) => l.includes(`${sel}{`)).join('\n');

describe('全画面鍵盤の値の欄', () => {
  it('途中の行は縮まない・値の行は 60px 固定で子の行の高さは 1', () => {
    expect(css.length).toBeGreaterThan(500);
    expect(rule('.fwp-pr')).toMatch(/flex:none/);
    expect(rule('.fwp-v')).toMatch(/flex:none;height:60px/);
    expect(rule('.fwp-v>span')).toMatch(/line-height:1\b/);
  });
});

// D 草稿 v3「規範」（大王 11-12 問答卡 Q4「全部照稿」）: 選んでいる物＝濃い実心（#1d2935 地・白字）・「次」の段＝白地＋濃い 2px 枠
const fieldRule = (sel: string) => fieldCss.split('\n').filter((l) => l.startsWith(`${sel}{`)).join('\n');

describe('音の設定の オン／オフ', () => {
  it('選んでいる方（.on・aria-pressed=true・押せる）は濃い実心＋✓ —— 無いと 2 つが同じ灰色（D 規範 f）', () => {
    expect(fieldCss.length).toBeGreaterThan(5000);
    expect(fieldRule('.fm-sound .fm-btn.on[aria-pressed="true"]:not(:disabled)')).toMatch(/background:#1d2935;border-color:#1d2935;color:#fff/);
    expect(fieldRule('.fm-sound .fm-btn.on[aria-pressed="true"]:not(:disabled)::before')).toMatch(/content:"✓ "/);
  });
  it('備考の候補など他の層の選択は今のまま（草稿に無い所は変えない）', () => {
    expect(fieldCss).toMatch(/\.fm-sheet \.fm-btn\.on\[aria-pressed="true"\]:not\(:disabled\)\{background:#e8f1fd;border-color:#0071e3;color:#0071e3\}/);
  });
});

describe('D 規範 b・e・f の残り', () => {
  it('b: 車番鍵盤の「あとで」は黄ではなく「次」の段（白地・濃い 2px 枠・濃い字）', () => {
    const r = fieldRule('.fm-btn.fm-later');
    expect(r).toMatch(/background:#fff;border:2px solid #1d2935;color:#1d2935/);
    expect(r).not.toMatch(/#ffd60a/);
  });
  it('e: ⋯ の菜単は幅 760（画面より広ければ画面に収める）・説明は同じ行の右・1 項 56', () => {
    expect(fieldRule('.fm-drop')).toMatch(/width:760px;max-width:calc\(100% - 24px\)/);
    expect(fieldRule('.fm-drop button.two')).toMatch(/flex-direction:row/);
    expect(fieldRule('.fm-drop button .sub')).toMatch(/margin-left:auto/);
    expect(fieldRule('.fm-drop button')).toMatch(/min-height:56px/);
  });
  it('f: ダストの ％／kg も選んでいる方は濃い実心（青い実心は「主」の釦だけ）', () => {
    expect(fieldRule('.fm-wpad .sg button.on')).toMatch(/background:#1d2935;border-color:#1d2935;color:#fff/);
  });
});

describe('上の規則が当たる先（A 変異 11-13: 外しても緑だった 2 件）', () => {
  it('音の設定の層は .fm-sound を持つ（無いと濃い実心＋✓ が当たらない）', () => {
    expect(soundTsx.length).toBeGreaterThan(500);
    expect(soundTsx).toMatch(/className="fm-mask fm-sound"[^>]*data-testid="field-sound-settings"/);
  });
  it('言語の一覧は 330 のまま（.fm-drop を 760 にしたので、ここが無いと一緒に広がる）', () => {
    expect(fieldRule('.fm-langmenu')).toMatch(/width:330px/);
  });
});

// 審計 06 #3（裁定 111）: 浮き鍵盤の「先に総重量」を流れに入れると、出た瞬間に鍵が縮む。鍵の区の上に浮かせる
describe('浮き鍵盤の「先に総重量」は鍵を押し縮めない', () => {
  it('鍵の区（.kk）を基準に absolute で浮かせ、押せない鍵の上に重ねる', () => {
    expect(rule('.fm-wpad:not(.fwp) .kk')).toMatch(/position:relative/);
    expect(rule('.fm-wpad:not(.fwp) .kk>.why')).toMatch(/position:absolute/);
    expect(rule('.fm-wpad:not(.fwp) .kk>.why')).toMatch(/pointer-events:none/);
  });
});

// 裁定 278〔仮番〕: 頭に車番と品名を足しても頭の高さ 64px は変わらない —— 1 行目は折り返さず省略
describe('全画面鍵盤の頭', () => {
  it('頭は 64px 固定・1 行目（車番・何行目・品名）は nowrap＋省略', () => {
    expect(rule('.fwp-hd')).toMatch(/[{;]height:64px;flex:none/); // min-height:64px に化けても素通りしない（変異 G12）
    expect(rule('.fwp-hd .fwp-t1')).toMatch(/overflow:hidden;text-overflow:ellipsis;white-space:nowrap/);
  });
});
