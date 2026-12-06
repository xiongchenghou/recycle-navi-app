// @vitest-environment jsdom
//
// v2 明細（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）を、field.css の実際の勝ち負け（詳細度→出現順）で釘留めする。
// 行は y=216+i×126・格の高さ 116・行番号 46px の丸（列 8〜60）・品名 68〜544・重さ 552〜984・✕ 992〜1084・▲▼ 1092〜1192。
// 空の格は枠を描かず浅い灰、次に押す 1 格だけ青く光る（3 回で止まる・裁定 122）。低い画面（cmp）でも同じ寸法（Codex P2 #1558 の再発防止）
import { describe, expect, it } from 'vitest';
import css from './field.css?raw';
import { cascadeWinner } from '../styles/cssCascadeKit';
import { FIELD_GLOVE, fieldGloveRows } from './fieldViewport';
import { GLOVE_STEP } from './fieldGlove';

const SRC = [{ name: 'field.css', css }];
// cascadeKit は border の略記を 'border-color' で引く（略記の値がそのまま返る）

function build(appCls: string) {
  document.body.innerHTML = `
    <div class="${appCls}"><div class="fm-box fm-items" id="items"><div class="fm-tablewrap"><table class="fm-table"><tbody>
      <tr id="main">
        <td id="name"><span class="fm-rno" id="rno">1</span><span class="fm-rno on" id="rnoon">2</span>
          <span class="fm-nbx" id="nbx"><button class="pn"><span class="pc" id="pc">込銅</span></button></span>
          <span class="fm-nbx em" id="nbxem"></span><span class="fm-nbx nx nxa" id="nbxnx"></span><span class="fm-bxoff" id="nboff"><button class="pn">込銅</button></span></td>
        <td class="fm-num" id="w"><span class="fm-bx" id="bx"><input id="win" /></span><span class="fm-bx em" id="bxem"></span><span class="fm-bx nx nxa" id="bxnx"></span><span class="fm-bx res" id="bxres"><input id="resin" /></span><span class="fm-bx em res" id="bxemres"></span><span class="fm-bx nx res" id="bxnxres"></span><span class="fm-bxoff" id="wboff">120.0</span></td>
        <td class="fm-x" id="x"><button id="xb">✕</button></td>
      </tr>
      <tr class="ask" id="ask"><td id="asktd">消す？</td></tr>
    </tbody></table></div>
    <div class="fm-gscroll idle" id="sc"><button id="up">▲</button><span class="ix" id="ix">1–3／3</span><button id="dn">▼</button></div></div></div>`;
  const $ = (id: string) => document.getElementById(id)!;
  return (id: string, prop: string, width = 1200) => cascadeWinner(SRC, $(id), prop, { width })?.value;
}

describe('v2 明細の寸法（1200×719）', () => {
  const win = build('fm-app');

  it('明細の箱は y=216 から・下は 125 空ける（719 で 216〜594＝378＝126×3・滾らない 3 行で ▼ が押せる錯覚を作らない）', () => {
    expect(win('items', 'top')).toBe('216px');
    expect(win('items', 'bottom')).toBe('125px');
    expect(win('items', 'left')).toBe('8px');
    expect(win('items', 'right')).toBe('8px');
    expect(win('items', 'gap')).toBe('8px');
    expect(719 - 216 - 125).toBe(3 * GLOVE_STEP);
  });

  it('🔴 1 行 126（格 116＋間 10）・▼ の一歩も 126・DT3 は 3 行', () => {
    expect(FIELD_GLOVE).toEqual({ row: 116, gap: 10, top: 216, bottom: 125, pad: 0 });
    expect(GLOVE_STEP).toBe(126);
    expect(win('name', 'height')).toBe('126px');
    expect(win('asktd', 'height')).toBe('126px');
    expect(fieldGloveRows(719)).toBe(3);
  });

  it('格は td の下 10・左 8 を空ける。品名は左 60（行番号の列 52＋間 8）', () => {
    for (const id of ['nbx', 'bx']) {
      expect(win(id, 'top'), id).toBe('0');
      expect(win(id, 'bottom'), id).toBe('10px');
      expect(win(id, 'right'), id).toBe('0');
    }
    expect(win('bx', 'left')).toBe('8px');
    expect(win('nbx', 'left')).toBe('60px');
  });

  it('入った格: 白・2px #b8b8bf・角 14', () => {
    for (const id of ['nbx', 'bx']) {
      expect(win(id, 'background'), id).toBe('#fff');
      expect(win(id, 'border-color'), id).toBe('2px solid #b8b8bf');
      expect(win(id, 'border-radius'), id).toBe('14px');
    }
  });

  it('🔴 空の格は枠を描かず浅い灰 #dfdfe5（D「没填的格不画框」）', () => {
    for (const id of ['nbxem', 'bxem']) {
      expect(win(id, 'background'), id).toBe('#dfdfe5');
      expect(win(id, 'border-color'), id).toBe('2px solid transparent');
    }
  });

  it('🔴 次に押す 1 格だけ: 薄い青＋4px の青枠・光るのは 3 回だけ（122 の「無限点滅させない」）', () => {
    for (const id of ['nbxnx', 'bxnx']) {
      expect(win(id, 'background'), id).toBe('#d6e8ff');
      expect(win(id, 'border-color'), id).toBe('4px solid #0071e3');
      expect(win(id, 'animation'), id).toMatch(/ 3$/);
    }
  });

  it('🔴 押せない間（断線・内場が開いている）の格も同じ場所に灰で描く：品名は左 60 から（行番号の丸と重ならない）', () => {
    for (const id of ['nboff', 'wboff']) {
      expect(win(id, 'display'), id).toBe('flex');
      expect(win(id, 'position'), id).toBe('absolute');
      expect(win(id, 'top'), id).toBe('0');
      expect(win(id, 'bottom'), id).toBe('10px');
      expect(win(id, 'background'), id).toBe('#dcdce1');
      expect(win(id, 'border-color'), id).toBe('2px solid #c7c7cc');
      expect(win(id, 'border-radius'), id).toBe('14px');
    }
    expect(win('nboff', 'left')).toBe('60px');
    expect(win('wboff', 'left')).toBe('8px');
    expect(win('wboff', 'justify-content')).toBe('flex-end');
  });

  it('行番号は 46px の丸・26px・いまの行は青', () => {
    expect(win('rno', 'width')).toBe('46px');
    expect(win('rno', 'height')).toBe('46px');
    expect(win('rno', 'border-radius')).toBe('50%');
    expect(win('rno', 'font-size')).toBe('26px');
    expect(win('rno', 'background')).toBe('#d1d1d6');
    expect(win('rnoon', 'background')).toBe('#0071e3');
    expect(win('rnoon', 'color')).toBe('#fff');
  });

  it('字: 品名 34・重さ 46（手袋規範 16px 以上）', () => {
    expect(win('name', 'font-size')).toBe('34px');
    expect(win('w', 'font-size')).toBe('46px');
  });

  it('✕ は列いっぱい（1200 幅で 92）×116・灰の枠（赤くしない）', () => {
    expect(win('x', 'padding-left')).toBe('8px');
    expect(win('xb', 'width')).toBe('100%');
    expect(win('xb', 'height')).toBe('116px');
    expect(win('xb', 'border-color')).toBe('2px solid #b8b8bf');
    expect(win('xb', 'color')).toBe('#3a3a3c');
  });

  it('▲▼ は 100×116・列は 100・高さ 368（▼ は y=252）・滾らない間は 0.3', () => {
    expect(win('sc', 'flex')).toBe('0 0 100px');
    expect(win('sc', 'height')).toBe('min(368px,100%)');
    for (const id of ['up', 'dn']) {
      expect(win(id, 'width'), id).toBe('100px');
      expect(win(id, 'height'), id).toBe('116px');
      expect(win(id, 'border-color'), id).toBe('2px solid #b8b8bf');
    }
    expect(win('sc', 'opacity')).toBe('.3');
  });

  it('🔴 低い窓（明細の箱が 368 未満）では ▲▼ の列が箱に合わせて縮み、▼ が切れない（56 までは縮んでよい・Codex P2 #1664）', () => {
    expect(win('sc', 'height')).toMatch(/^min\(368px,100%\)$/);
    for (const id of ['up', 'dn']) {
      expect(win(id, 'flex-shrink'), id).toBe('1');
      expect(win(id, 'min-height'), id).toBe('56px');
    }
  });

  it('🔴 大秤の予約の格（.res）は橙のまま（白・灰・青の基礎規則に負けない・Codex P2 #1664）', () => {
    for (const id of ['bxres', 'bxemres', 'bxnxres']) {
      expect(win(id, 'border-color'), id).toBe('2px solid #e59a2c');
      expect(win(id, 'background'), id).toBe('#fff4e0');
    }
  });
});

describe('🔴 低い画面（cmp）・狭い画面（tight）でも同じ寸法（旧い .cmp の規則に負けない）', () => {
  for (const cls of ['fm-app cmp', 'fm-app cmp tight', 'fm-app tight', 'fm-app nar', 'fm-app nar cmp', 'fm-app offl', 'fm-app cmp offl']) {
    it(cls, () => {
      const win = build(cls);
      expect(win('items', 'top')).toBe('216px');
      expect(win('items', 'bottom')).toBe('125px');
      expect(win('name', 'height')).toBe('126px');
      expect(win('xb', 'height')).toBe('116px');
      expect(win('nbx', 'left')).toBe('60px');
      // 字も同じ（A #1664 の残り意見：狭い画面で重さが 46 から縮まない）
      expect(win('w', 'font-size')).toBe('46px');
      expect(win('name', 'font-size')).toBe('34px');
      expect(win('bxem', 'background')).toBe('#dfdfe5');
    });
  }
});
