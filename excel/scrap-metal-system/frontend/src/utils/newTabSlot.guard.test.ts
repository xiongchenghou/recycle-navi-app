import { describe, it, expect } from 'vitest';
import { cssOnly, codeOnly } from './testing/sourceGuards';
import tabBarSrc from '../components/TabBar.tsx?raw';
import indexCssSrc from '../styles/index.css?raw';
import entryShellCssSrc from '../styles/entry-shell.css?raw';

/**
 * 新規タブの「+」が占める幅と、軌道のスクロール余白は**同じ変数から引く**。
 *
 * <p>この 2 つは別々の数字で書けてしまう。書けてしまうと、片方だけ動かしたときに
 * <b>選んだタブの × が + の下に潜り込む</b> —— しかも全量テストは一行も赤くならない。
 * 実際、審査で当時の `margin-left: 6px` を 40px に変えたら、占有 88px に対して余白は
 * 56px のままになり、4954 例が全部緑で通った（2026-09-16 実測）。その後 margin は
 * `--new-tab-slot` に畳んだので、いま動かせる数字はこの変数 1 つだけ。</p>
 *
 * <p>だから数字は `--new-tab-slot` 1 本に寄せ、<b>字面でそれを固定する</b>。
 * ここが赤くなったら、直すのは「もう一方の数字」ではなく「変数に戻すこと」。</p>
 */
describe('前提: 断言の材料が空でない', () => {
  it.each([
    ['TabBar.tsx', () => tabBarSrc],
    ['index.css', () => indexCssSrc],
    ['entry-shell.css', () => entryShellCssSrc],
  ])('%s の ?raw が中身を持っている', (_name, get) => {
    expect(get().length).toBeGreaterThan(1000);
  });
});

/**
 * ボタン本体の className だけを取る。
 * - 内側の丸 `entry-tabbar__new-tab__dot` を拾わないため、クラス名の後ろの**空白まで**見る
 * - 素の文字列 `className="…"` とテンプレート `className={`…`}` の両方を受ける
 *   （条件付きクラスを足した途端に守衛が空振りする、という穴を塞ぐ）
 */
const buttonClass = (src: string) => src.match(/className=(?:"|\{`)entry-tabbar__new-tab [^"`]*/)?.[0] ?? '';

describe('+ の占有幅とスクロール余白は 1 本の変数から引く', () => {
  const css = cssOnly(indexCssSrc);
  const shell = cssOnly(entryShellCssSrc);
  const code = codeOnly(tabBarSrc);

  it('軌道の scroll-padding も + の width も --new-tab-slot を読む', () => {
    expect(css).toMatch(/\.entry-tabbar__tabs\s*\{[^}]*scroll-padding-right:\s*var\(--new-tab-slot\)/);
    expect(css).toMatch(/\.entry-tabbar__new-tab\s*\{[^}]*width:\s*var\(--new-tab-slot\)/);
  });

  it('値の定義は皮膚ごとに 1 本だけ（既定と entry-shell）', () => {
    // 数値そのものは意匠の都合で動く。守るのは「定義が皮膚ごとに 1 本」と
    // 「TOUCH_MIN(48) を割らない」の 2 点で、特定の px ではない。
    const declarations = [...`${css}${shell}`.matchAll(/--new-tab-slot:\s*(\d+)px;/g)].map(m => Number(m[1]));
    expect(declarations).toHaveLength(2);
    declarations.forEach(px => expect(px).toBeGreaterThanOrEqual(48));
  });

  it('+ に Tailwind の w-* を足さない（足しても効かない死んだクラスになる）', () => {
    // `@tailwind utilities` はこのファイルの 3 行目、`.entry-tabbar__new-tab` は 1400 行台。
    // 特異度は同じ (0,1,0) なので**後に来る自作規則が勝つ** —— つまり w-* は上書きではなく
    // **無効**になる。効かないクラスを残すと次の人が「幅はここで決まる」と読み違える。
    // ⚠️ 内側の視覚丸 `entry-tabbar__new-tab__dot` は w-9 を持つ。前方一致だと
    //    そちらを拾って「違反」に見える。ボタン本体だけを取るため後ろの空白まで見る。
    expect(buttonClass(code)).toBeTruthy();
    expect(buttonClass(code)).not.toMatch(/\sw-/);
  });

  it('余白を字面の px で書き戻さない（inline style / CSS のどちらでも）', () => {
    expect(code).not.toMatch(/scrollPaddingRight/);
    expect(css).not.toMatch(/scroll-padding-right:\s*\d/);
  });
});

/**
 * タブは**常に一行**（大王の裁定 2026-09-16）。溢れた分は横へ送る。
 * だから + が消えないための貼り付きは「右端」1 方向でよく、
 * 逆に折返しを足すと + が縦スクロールで見えなくなる穴が戻ってくる。
 */
describe('一行固定と、右端への貼り付き', () => {
  const code = codeOnly(tabBarSrc);
  it('+ は sticky right-0 で右端に貼る', () => {
    expect(buttonClass(code)).toContain('sticky');
    expect(buttonClass(code)).toContain('right-0');
  });

  it('軌道は nowrap 固定 — 折返し系のクラスを持たない', () => {
    const track = code.match(/className="entry-tabbar__tabs[^"]*"/)?.[0] ?? '';
    expect(track).toContain('flex-nowrap');
    expect(track).toContain('overflow-x-auto');
    expect(track).not.toMatch(/flex-wrap|overflow-y-auto|content-start/);
  });

  it('高さ調節の仕掛けは残っていない（取っ手・保存値・上限）', () => {
    expect(code).not.toMatch(/tabBar-height|resizeHint|role="slider"|ns-resize/);
  });
});

/**
 * ここから下は「作った物が本当に繋がっているか」の守り。
 *
 * <p>純関数はいくら試験しても<b>誰も呼んでいない</b>ことは教えてくれない。
 * 実際、審査で wheel の配線を丸ごと消しても 48 例が全部緑だった（2026-09-16 実測）。
 * この仓库の memory でいう `last-hop-never-connected` の形そのもの。</p>
 */
describe('横送りと「右にまだある」の配線', () => {
  const code = codeOnly(tabBarSrc);

  it('ホイールは受動でない監視で受け、既定動作を止めてから横へ送る', () => {
    expect(code).toContain("addEventListener('wheel'");
    expect(code).toContain('passive: false');
    expect(code).toContain('wheelToHorizontalScroll');
    expect(code).toContain('event.preventDefault()');
    // 片付けを忘れない（この軌道は下書きを開くたびに作り直される）
    expect(code).toContain("removeEventListener('wheel'");
  });

  it('「右にまだある」の印を軌道へ書き、スクロールと寸法変化の両方で追う', () => {
    expect(code).toContain('hasMoreTabsToTheRight');
    expect(code).toContain('dataset.moreRight');
    expect(code).toContain("addEventListener('scroll'");
    // 寸法変化は既存の ResizeObserver に相乗りする。2 本目を立てると同じ要素を
    // 二重に観測し、「unmount で観測をやめる」を見ている試験が赤くなる。
    expect([...code.matchAll(/new ResizeObserver\(/g)]).toHaveLength(1);
  });
});

/**
 * ネイティブの横スクロールバーは Windows では場所を取り、5 枚目で出た瞬間に
 * 56px の列が跳ねて下の入力欄を押し下げる（macOS は overlay なので 0px＝気づけない）。
 * だから隠す。**隠したこと自体に守りが無い**と、className を戻すだけで再発して誰も赤くならない。
 */
/**
 * ネイティブのスクロールバーを隠すなら、**掴んで送る手段を代わりに置く**。
 * 隠しただけで放置した版を本番へ出し、大王が「左右にドラッグできない」と踏んだ（2026-09-16）。
 * 隠す側（下の describe）と出す側（ここ）は対で守る。
 */
describe('掴んで送るつまみ', () => {
  const code = codeOnly(tabBarSrc);
  const css = cssOnly(indexCssSrc);

  it('つまみは既定では見せない — 鼠がタブ列に入ったときと掴んでいる間だけ出す', () => {
    // 常駐させた版を本番へ出して差し戻された（2026-09-16「一直存在，太影响美观」）。
    // タブ列は一日中見ている面。使っていない道具を居座らせない。
    expect(css).toMatch(/\.entry-tabbar__rail\s*\{[^}]*opacity:\s*0\s*;/);
    expect(css).toMatch(/\.entry-tabbar__track:hover \.entry-tabbar__rail[^{]*\{[^}]*opacity:\s*1/);
    expect(css).toMatch(/\.entry-tabbar__rail\[data-dragging='true'\][^{]*\{[^}]*opacity:\s*1/);
  });

  it('つまみは絶対配置 — タブ列の高さを食わない', () => {
    expect(css).toMatch(/\.entry-tabbar__rail\s*\{[^}]*position:\s*absolute/);
    expect(css).toMatch(/\.entry-tabbar__rail\s*\{[^}]*right:\s*var\(--new-tab-slot\)/);
  });

  it('掴む配線がある（押す・動かす・離す）', () => {
    expect(code).toContain('onPointerDown={onThumbPointerDown}');
    expect(code).toContain('onPointerMove={onThumbPointerMove}');
    expect(code).toContain('thumbDragToScrollLeft');
    expect(code).toContain('setPointerCapture');
    // 離す側を忘れると、一度掴んだら永久に追い続ける
    expect(code).toContain('onPointerUp={endThumbDrag}');
    expect(code).toContain('onPointerCancel={endThumbDrag}');
  });

  it('隠し方は visibility — display:none だと幅 0 で自分を閉じ込める', () => {
    expect(code).toContain("rail.style.visibility");
    // `hidden` 属性で隠すと rail.clientWidth が 0 になり、
    // tabScrollbarGeometry が「溢れていない」と答えて二度と出てこない
    expect(code).not.toMatch(/rail\.hidden\s*=/);
  });

  it('寸法の更新は印と同じ 1 回で回す（別の監視を増やさない）', () => {
    expect(code).toContain('tabScrollbarGeometry');
    expect([...code.matchAll(/new ResizeObserver\(/g)]).toHaveLength(1);
  });
});

/**
 * 订单标签・纯色方案（大王 2026-10-02 批准・10-03 视觉基准・10-06「白字加粗加大」）。
 * 選択中タブは取引区分で決まる実底（買取 #0071e3／販売 #FF7900）・白字。勾配・呼吸アニメ・下線は無い。
 * 色を 1 本の変数に戻したり、勾配／アニメを足し直したりすると、基準（純色・無動画）から外れる。
 * 交易条の色（買取緑・販売橙・現金青）はここに含めない（#555 のまま）。
 */
describe('選択中タブは取引区分の純色（買取＝青／販売＝橙）', () => {
  const shell = cssOnly(entryShellCssSrc);
  it('販売のタブは販売色の変数へ切り替わり、色値は承認済みのもの', () => {
    expect(shell).toMatch(/\.entry-tab\[data-tab-slip-type='SALE'\]\s*\{[^}]*--tab-solid:\s*var\(--tab-solid-sale\)/);
    expect(shell).toMatch(/--tab-solid-purchase:\s*#0071e3/i);
    expect(shell).toMatch(/--tab-solid-sale:\s*#FF7900/i);
  });
  it('選択中タブの本体は変数の実底（!important で他の地色に負けない）＋白字', () => {
    expect(shell).toMatch(/chrome-tab-active:not\(\.accent-red\)[^{]*\{[^}]*background:\s*var\(--tab-solid\)\s*!important/);
    expect(shell).toMatch(/chrome-tab-active:not\(\.accent-red\)[^{]*\{[^}]*color:\s*var\(--tab-solid-ink\)/);
  });
  it('勾配・呼吸アニメ・下線は無い（選択中タブの擬似要素も消す）', () => {
    expect(shell).not.toMatch(/entry-tab-breathe/);
    expect(shell).not.toMatch(/linear-gradient/);
    expect(shell).toMatch(/chrome-tab-active::after,\s*\.entry-shell \.entry-tab\.chrome-tab-active::before\s*\{[^}]*display:\s*none/);
    expect(shell).not.toMatch(/--tab-active-tint/);
  });
});

/**
 * 両端の頁送りは**絶対配置**。流れに置くと 60px ぶん溢れやすくなり、
 * 「出す→溢れる→出す」の自分で自分を呼ぶ形になる。出し入れは軌道の印（data-more-*）で決める。
 */
describe('両端の頁送り', () => {
  const css = cssOnly(indexCssSrc);
  it('絶対配置で、隠れた分がある側だけ出る', () => {
    expect(css).toMatch(/\.entry-tabbar__page\s*\{[^}]*position:\s*absolute/);
    expect(css).toMatch(/\[data-more-left='true'\]\s*~\s*\.entry-tabbar__page--left/);
    expect(css).toMatch(/\[data-more-right='true'\]\s*~\s*\.entry-tabbar__page--right/);
    expect(css).toMatch(/\.entry-tabbar__page\s*\{[^}]*pointer-events:\s*none/);
  });
  it('右の矢印は + の内側に立つ', () => {
    expect(css).toMatch(/\.entry-tabbar__page--right\s*\{[^}]*right:\s*var\(--new-tab-slot\)/);
  });
});

describe('横スクロールバーは出さない（列の高さを跳ねさせない）', () => {
  const code = codeOnly(tabBarSrc);
  const css = cssOnly(indexCssSrc);

  it('横に振り切っても履歴手勢へ流さない', () => {
    // 流すと「戻る」が出て、入力途中の伝票画面から飛ばされる
    expect(css).toMatch(/\.entry-tabbar__tabs\s*\{[^}]*overscroll-behavior-x:\s*contain/);
  });

  it('軌道は scrollbar を隠す器を着る', () => {
    const track = code.match(/className="entry-tabbar__tabs[^"]*"/)?.[0] ?? '';
    expect(track).toContain('tab-scroll-hide');
    // nav-scroll は棒の席を常に取る（scrollbar-gutter: stable）。混ぜると隠れない
    expect(track).not.toContain('nav-scroll');
  });

  it('その器は標準プロパティと webkit の両方で隠す', () => {
    expect(css).toMatch(/\.tab-scroll-hide\s*\{[^}]*scrollbar-width:\s*none/);
    expect(css).toMatch(/\.tab-scroll-hide::-webkit-scrollbar\s*\{[^}]*display:\s*none/);
  });
});
