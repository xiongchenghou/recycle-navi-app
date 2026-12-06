import { describe, it, expect } from 'vitest';
import {
  TOUCH_MIN,
  isInteractive,
  shouldSkip,
  judgeSize,
  describe as describeEl,
  isPointerRegionTop,
  isSwallowedByAncestor,
} from './touchTarget';

/** 最小限の要素もどき。jsdom を起こさずに判定だけ試す。 */
function fake(tagName: string, attrs: Record<string, string> = {}, className = '') {
  return {
    tagName,
    className,
    getAttribute: (n: string) => (n in attrs ? attrs[n] : null),
  };
}

describe('TOUCH_MIN', () => {
  it('大王の裁定は 48（業界最低の 44 ではない）', () => {
    expect(TOUCH_MIN).toBe(48);
  });
});

describe('isInteractive — 押される物の定義（ここが 1 か所の正本）', () => {
  it.each(['BUTTON', 'SELECT', 'TEXTAREA', 'SUMMARY'])('%s は対象', (tag) => {
    expect(isInteractive(fake(tag))).toBe(true);
  });

  it('input は既定で対象', () => {
    expect(isInteractive(fake('INPUT'))).toBe(true);
    expect(isInteractive(fake('INPUT', { type: 'checkbox' }))).toBe(true);
  });

  it('input[type=hidden] は対象外（押せない）', () => {
    expect(isInteractive(fake('INPUT', { type: 'hidden' }))).toBe(false);
    expect(isInteractive(fake('INPUT', { type: 'HIDDEN' }))).toBe(false);
  });

  it('a は href を持つときだけ対象（飾りの a を数えない）', () => {
    expect(isInteractive(fake('A', { href: '/x' }))).toBe(true);
    expect(isInteractive(fake('A'))).toBe(false);
  });

  it('role="button" / role="tab" の div も対象', () => {
    expect(isInteractive(fake('DIV', { role: 'button' }))).toBe(true);
    expect(isInteractive(fake('SPAN', { role: 'tab' }))).toBe(true);
  });

  it('ただの div/span は対象外', () => {
    expect(isInteractive(fake('DIV'))).toBe(false);
    expect(isInteractive(fake('SPAN'))).toBe(false);
    expect(isInteractive(fake('P'))).toBe(false);
  });

  it('小文字のタグ名でも判定できる', () => {
    expect(isInteractive(fake('button'))).toBe(true);
  });

  // 16px のチェックボックスを 48px の label で包むのが、
  // 見た目を壊さずに的を広げる唯一の手。label 自身が的として数えられ、
  // 中の input は「他の押せる物の中」として除かれる（DOM 側の closest に label を入れてある）
  // 16px のチェックを 48px の label で包むのが、見た目を壊さずに的を広げる唯一の手
  it('入力を包んでいる label は的', () => {
    expect(isInteractive(fake('LABEL'), { containsControl: true })).toBe(true);
  });

  // 「1万円札」のような添え字の label まで数えると偽陽性になる
  //（2026-08-17、現金管理で 301x16 の見出し label が 1 件出た）
  it('文字だけの label は的ではない', () => {
    expect(isInteractive(fake('LABEL'))).toBe(false);
    expect(isInteractive(fake('LABEL'), { containsControl: false })).toBe(false);
  });
});

describe('shouldSkip — 数えてはいけない物', () => {
  const base = {
    display: 'block',
    visibility: 'visible',
    pointerEvents: 'auto',
    insideInteractive: false,
    disabled: false,
  };

  it('ふつうの要素は数える', () => {
    expect(shouldSkip(base)).toBe(false);
  });

  // これが無いと、閉じたメニューの中身まで数えて全画面が赤になる
  it('伏せてある物は数えない', () => {
    expect(shouldSkip({ ...base, display: 'none' })).toBe(true);
    expect(shouldSkip({ ...base, visibility: 'hidden' })).toBe(true);
    expect(shouldSkip({ ...base, visibility: 'collapse' })).toBe(true);
  });

  it('押せない物は数えない', () => {
    expect(shouldSkip({ ...base, pointerEvents: 'none' })).toBe(true);
    expect(shouldSkip({ ...base, disabled: true })).toBe(true);
  });

  // ボタンの中のアイコンは標的ではない。外側のボタンが標的
  it('他の押せる物の中に入っている物は数えない', () => {
    expect(shouldSkip({ ...base, insideInteractive: true })).toBe(true);
  });

  // ⚠️ `insideInteractive` に何を渡すかは呼び出し側の判断。
  // 「押せる祖先が在る」で渡すと本物のボタンまで消える（下の isSwallowedByAncestor を見よ）
  it('insideInteractive が false なら、祖先が居ても数える', () => {
    expect(shouldSkip({ ...base, insideInteractive: false })).toBe(false);
  });

  // 実ブラウザで最初に走らせたとき、これが無くて全画面に 14 件の偽物が出た。
  // `hidden md:block` の中の PC サイドバーは、**自分の display は flex のまま**
  // （display:none は継承しない）。0×0 の「押せない標的」として毎回数えられていた
  it('祖先ごと伏せられている物は数えない（自分の display は none にならない）', () => {
    expect(shouldSkip({ ...base, display: 'flex', hasBox: false })).toBe(true);
  });

  it('箱を描いていれば数える', () => {
    expect(shouldSkip({ ...base, hasBox: true })).toBe(false);
  });

  // 呼び出し側が hasBox を渡さなくても壊れない（純関数だけを試す既存の呼び出し）
  it('hasBox 未指定なら他の条件だけで決める', () => {
    expect(shouldSkip(base)).toBe(false);
    expect(shouldSkip({ ...base, display: 'none' })).toBe(true);
  });
});

/**
 * 2026-09-03、実ブラウザで `/history` を測って見つけた穴。
 *
 * `findSmallTouchTargets()` は **0 件**を返すのに、同じファイルの `judgeSize()` は
 * 同じボタンに `short:'both'` を返していた（詳細/印刷/編集 = 24×16、コピー = 36×16）。
 * 一覧のカードが `<div role="button" onClick={詳細を開く}>` で中身を丸ごと包んでおり、
 * 「押せる祖先が在る」だけで中の**本物のボタン**まで飛ばしていたため。
 * 実測: 交互要素 392 個のうち **119 個**がこの理由で数から消えていた。
 *
 * ＝「0 件」は**合格ではなく未計測**だった。`zero-data-turns-count-checks-all-green` と同じ形。
 *
 * 呑まれてよいのは **`<label>` だけ** — click が中の control へ転送されるので、
 * 指が当たる箱は label のほう（これは既存の設計で、壊してはいけない）。
 * `role="button"` の行に入った button は、行とは別に押せる**独立した的**なので数える。
 */
describe('isSwallowedByAncestor — 外側に呑まれる的、呑まれない的', () => {
  it('label に包まれた control は呑まれる（的は label のほう）', () => {
    expect(isSwallowedByAncestor({ ancestorTag: 'LABEL' })).toBe(true);
  });

  // これが今回の本題。false でないと /history の 119 個が消えたままになる
  it('role="button" の行に入った本物のボタンは呑まれない', () => {
    expect(isSwallowedByAncestor({ ancestorTag: 'DIV' })).toBe(false);
  });

  it('button / a の中に入っていても、それ自体が的なら数える', () => {
    expect(isSwallowedByAncestor({ ancestorTag: 'BUTTON' })).toBe(false);
    expect(isSwallowedByAncestor({ ancestorTag: 'A' })).toBe(false);
  });

  it('押せる祖先がそもそも無ければ呑まれない', () => {
    expect(isSwallowedByAncestor({ ancestorTag: null })).toBe(false);
  });

  it('小文字のタグ名でも判定できる', () => {
    expect(isSwallowedByAncestor({ ancestorTag: 'label' })).toBe(true);
  });
});

describe('judgeSize — 何が足りないか', () => {
  it('両方足りていれば null', () => {
    expect(judgeSize({ width: 48, height: 48 })).toBeNull();
    expect(judgeSize({ width: 100, height: 60 })).toBeNull();
  });

  it('幅だけ足りない', () => {
    expect(judgeSize({ width: 39, height: 60 })).toBe('width');
  });

  it('高さだけ足りない', () => {
    expect(judgeSize({ width: 80, height: 28 })).toBe('height');
  });

  it('両方足りない', () => {
    expect(judgeSize({ width: 20, height: 20 })).toBe('both');
  });

  // 実測値は 47.99 のような小数で返る。0.5px は指でも目でも区別できない
  it('0.5px の丸め誤差では落とさない', () => {
    expect(judgeSize({ width: 47.6, height: 47.6 })).toBeNull();
    expect(judgeSize({ width: 47.4, height: 48 })).toBe('width');
  });

  it('基準は差し替えられる（44 で測りたいとき）', () => {
    expect(judgeSize({ width: 45, height: 45 }, 44)).toBeNull();
    expect(judgeSize({ width: 45, height: 45 }, 48)).toBe('both');
  });

  // 大王が実際に見た形。**44 基準では高さが合格していた**のがこの道具で覆る:
  // 46px は 44 なら○だが 48 では×。つまり 4 格は「幅を広げる」だけでは足りず、
  // **高さも 46 → 48 以上へ上げる**必要がある（気づかず幅だけ直すと再び落ちる）。
  it('顧客詳細の 4 格（46px 高・39px 幅）は 44 基準では幅だけ、48 基準では両方', () => {
    expect(judgeSize({ width: 39, height: 46 }, 44)).toBe('width');
    expect(judgeSize({ width: 39, height: 46 }, 48)).toBe('both');
  });
});

describe('isPointerRegionTop — 幽霊を数えるときの唯一の勘所', () => {
  const base = { cursor: 'pointer', parentCursor: 'auto', parentIsInteractive: false };

  it('指針で、親が指針でなければ「外側」', () => {
    expect(isPointerRegionTop(base)).toBe(true);
  });

  it('そもそも指針でなければ対象外', () => {
    expect(isPointerRegionTop({ ...base, cursor: 'auto' })).toBe(false);
    expect(isPointerRegionTop({ ...base, cursor: 'default' })).toBe(false);
  });

  // ⚠️ ここが本体。cursor は継承するので、押せる行の中の span/td も pointer を返す。
  //    これが無いと /ledger で 3131 件に化けた（2026-08-17 実測）
  it('親も指針なら数えない（cursor は継承するため）', () => {
    expect(isPointerRegionTop({ ...base, parentCursor: 'pointer' })).toBe(false);
  });

  // 親が button なら、そこが区切り。中の要素は別の押下対象になりうる
  it('親が意味のあるタグならそこで区切る', () => {
    expect(isPointerRegionTop({ ...base, parentCursor: 'pointer', parentIsInteractive: true })).toBe(true);
  });

  it('親が無い（root 直下）でも落ちない', () => {
    expect(isPointerRegionTop({ ...base, parentCursor: null })).toBe(true);
  });
});

describe('describe — 場所を特定できる名札', () => {
  it('タグと class の先頭 3 つ', () => {
    expect(describeEl(fake('BUTTON', {}, 'px-2 py-1 text-xs rounded-md border')))
      .toBe('button.px-2.py-1.text-xs');
  });

  it('class が無くても落ちない', () => {
    expect(describeEl(fake('BUTTON'))).toBe('button');
  });

  it('aria-label / title / placeholder が在れば添える', () => {
    expect(describeEl(fake('BUTTON', { 'aria-label': '顧客を削除' }, 'w-5')))
      .toBe('button.w-5 "顧客を削除"');
    expect(describeEl(fake('INPUT', { placeholder: '一連番号' }))).toContain('一連番号');
  });

  it('長すぎる名札は切る（一覧が読めなくなるため）', () => {
    const long = 'あ'.repeat(50);
    expect(describeEl(fake('BUTTON', { title: long })).length).toBeLessThan(40);
  });
});
