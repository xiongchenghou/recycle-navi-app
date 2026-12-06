// @vitest-environment jsdom
//
// v2 下の帯（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq の .nx/.hint/.snd/.bk2/.undo）を field.css の実際の勝ち負けで釘留めする。
// 1200×719: 帯は y=596 から高さ 116（下端 712）。左「＋次の品目」8〜244｜まん中 その一句 252〜772（枠なし）｜右 送信 780〜1192。
// 送信は 3 つの姿：押せない＝灰／押せる＝白地に青の縁／全部そろった＝実心の青（3 回だけ光る）。差し戻しの間は 削除｜修正 を 202 ずつ。
// 元に戻すの黒い条は「その一句」の格だけを覆う（車の段・明細・送信は隠さない）。cmp・tight・offl でも同じ寸法
import { describe, expect, it } from 'vitest';
import css from './field.css?raw';
import { cascadeWinner } from '../styles/cssCascadeKit';
import { FIELD_GLOVE } from './fieldViewport';

const SRC = [{ name: 'field.css', css }];

function build(appCls: string) {
  document.body.innerHTML = `
    <div class="${appCls}">
      <div class="fm-co" id="co">
        <button class="fm-btn fm-next" id="next">＋ 次の品目</button>
        <div class="fm-acts">
          <div class="fm-line i" id="line">品名を選んでください</div><div class="fm-line g" id="lineg"></div><div class="fm-line r" id="liner"></div><div class="fm-line b" id="lineb"></div>
          <div class="fm-btns" id="btns">
            <button class="fm-btn" id="sdis" disabled>内場へ送る</button>
            <button class="fm-btn po" id="spo">内場へ送る</button>
            <button class="fm-btn p" id="sp">内場へ送る</button>
            <button class="fm-btn p fm-hl" id="schk">結果を確認</button>
          </div>
          <div class="fm-btns two" id="two"><button class="fm-btn fm-del" id="del">削除</button><button class="fm-btn p" id="fix">修正</button></div>
        </div>
      </div>
      <div class="fm-undo" id="undo"><span class="tx" id="utx">消しました</span><button class="ub" id="ub">元に戻す</button></div>
    </div>`;
  const $ = (id: string) => document.getElementById(id)!;
  return (id: string, prop: string, width = 1200) => cascadeWinner(SRC, $(id), prop, { width })?.value;
}

describe('v2 下の帯の寸法（1200×719）', () => {
  const win = build('fm-app');

  it('🔴 帯は下から 123（719 で y=596・明細の下端 594 と重ならない）・左右 8・格の間 8・段の背景も線も無し', () => {
    expect(win('co', 'height')).toBe('123px');
    expect(win('co', 'padding')).toBe('0 8px 7px');
    expect(win('co', 'gap')).toBe('8px');
    expect(win('co', 'grid-template-columns')).toBe('236px minmax(0,1fr) 412px');
    expect(win('co', 'background')).toBe('none');
    expect(win('co', 'border-top')).toBe('0');
    expect(719 - 123).toBe(596);
    expect(719 - FIELD_GLOVE.bottom).toBeLessThanOrEqual(596);
    // 1200 − 8×2 − 8×2 − 236 − 412 ＝ 520（その一句の格）
    expect(1200 - 32 - 236 - 412).toBe(520);
  });

  it('「＋次の品目」は 116 高・白・2px #b8b8bf・26px（黒い太枠にしない）', () => {
    expect(win('next', 'height')).toBe('116px');
    expect(win('next', 'background')).toBe('#fff');
    expect(win('next', 'border-color')).toBe('2px solid #b8b8bf');
    expect(win('next', 'font-size')).toBe('26px');
    expect(win('next', 'border-radius')).toBe('16px');
  });

  it('🔴 その一句は枠も地も無く 30px の太字（D「那一句去掉框」）・色だけで状態を言う', () => {
    expect(win('line', 'background')).toBe('transparent');
    expect(win('line', 'border-radius')).toBe('0');
    expect(win('line', 'font-size')).toBe('30px');
    expect(win('line', 'height')).toBe('116px');
    expect(win('lineb', 'color')).toBe('#0058b8');
    expect(win('lineg', 'color')).toBe('#1a7f37');
    expect(win('lineg', 'font-size')).toBe('24px');
    expect(win('liner', 'color')).toBe('#c4001a');
    expect(win('liner', 'font-size')).toBe('26px');
  });

  it('🔴 送信の 3 つの姿：押せない＝灰・押せる＝白地に 3px の青・そろった＝実心で 3 回だけ光る', () => {
    for (const id of ['sdis', 'spo', 'sp']) {
      expect(win(id, 'height'), id).toBe('116px');
      expect(win(id, 'font-size'), id).toBe('32px');
      expect(win(id, 'border-radius'), id).toBe('16px');
    }
    expect(win('sdis', 'background')).toBe('#d1d1d6');
    expect(win('sdis', 'color')).toBe('#8e8e93');
    expect(win('spo', 'background')).toBe('#fff');
    expect(win('spo', 'border-color')).toBe('3px solid #0071e3');
    expect(win('spo', 'color')).toBe('#0058b8');
    expect(win('sp', 'background')).toBe('#0071e3');
    expect(win('sp', 'color')).toBe('#fff');
    expect(win('sp', 'animation')).toMatch(/ 3$/);
    expect(win('schk', 'border-color')).toBe('5px solid #ffcc00');
  });

  it('差し戻しの間: 削除（白地に赤 3px）｜修正（実心の青）を同じ幅で並べる・28px', () => {
    expect(win('two', 'gap')).toBe('8px');
    expect(win('del', 'background')).toBe('#fff');
    expect(win('del', 'border-color')).toBe('3px solid #c4001a');
    expect(win('del', 'color')).toBe('#c4001a');
    for (const id of ['del', 'fix']) {
      expect(win(id, 'height'), id).toBe('116px');
      expect(win(id, 'font-size'), id).toBe('28px');
      expect(win(id, 'flex'), id).toBe('1 1 0');
    }
  });

  it('🔴 元に戻すの黒い条は「その一句」の格だけを覆う（left 252・幅 520・下 7・高さ 116）・釦 176×84', () => {
    expect(win('undo', 'left')).toBe('252px');
    expect(win('undo', 'width')).toBe('520px');
    expect(win('undo', 'bottom')).toBe('7px');
    expect(win('undo', 'height')).toBe('116px');
    expect(win('undo', 'transform')).toBe('none');
    expect(win('undo', 'border-radius')).toBe('16px');
    expect(win('utx', 'font-size')).toBe('22px');
    expect(win('ub', 'width')).toBe('176px');
    expect(win('ub', 'height')).toBe('84px');
    expect(win('ub', 'font-size')).toBe('26px');
  });
});

describe('🔴 低い画面（cmp）・断線（offl）でも同じ寸法（旧い規則に負けない）', () => {
  for (const cls of ['fm-app cmp', 'fm-app offl', 'fm-app cmp offl', 'fm-app tight', 'fm-app nar']) {
    it(cls, () => {
      const win = build(cls);
      expect(win('co', 'height')).toBe('123px');
      expect(win('next', 'height')).toBe('116px');
      expect(win('sp', 'height')).toBe('116px');
      expect(win('line', 'background')).toBe('transparent');
      expect(win('undo', 'bottom')).toBe('7px');
      expect(win('undo', 'height')).toBe('116px');
    });
  }
});

describe('🔴 押せない間（busy）の送信の釦（A #1665 意見①②）', () => {
  function busy(appCls = 'fm-app') {
    document.body.innerHTML = `
      <div class="${appCls}"><div class="fm-co"><div class="fm-acts"><div class="fm-btns">
        <button class="fm-btn p" id="pbusy" disabled>修正</button>
        <button class="fm-btn p fm-hl" id="hlbusy" disabled>結果を確認</button>
      </div></div></div>
      <div class="fm-undo" id="undo"><span class="tx">消しました</span><button class="ub">元に戻す</button></div></div>`;
    const $ = (id: string) => document.getElementById(id)!;
    return (id: string, prop: string, width = 1200) => cascadeWinner(SRC, $(id), prop, { width })?.value;
  }

  it('実心の青（修正・送信）も押せない間は灰・光らない（青のまま 3 回光らせない）', () => {
    const win = busy();
    expect(win('pbusy', 'background')).toBe('#d1d1d6');
    expect(win('pbusy', 'color')).toBe('#8e8e93');
    expect(win('pbusy', 'animation')).toBe('none');
  });

  it('「結果を確認」も押せない間は黄色の縁を外して灰（押せない物を「押して」と光らせない）', () => {
    const win = busy();
    expect(win('hlbusy', 'background')).toBe('#d1d1d6');
    expect(win('hlbusy', 'border-color')).toBe('0 solid transparent');
    expect(win('hlbusy', 'animation')).toBe('none');
  });

  it('狭い画面（tight・nar）では元に戻すの条は幅を決めず右 428 で止める（送信 412＋右 8＋間 8 を隠さない）', () => {
    for (const cls of ['fm-app tight', 'fm-app nar']) {
      const win = busy(cls);
      expect(win('undo', 'width'), cls).toBe('auto');
      expect(win('undo', 'right'), cls).toBe('428px');
      expect(win('undo', 'left'), cls).toBe('252px');
    }
    expect(412 + 8 + 8).toBe(428);
  });
});
