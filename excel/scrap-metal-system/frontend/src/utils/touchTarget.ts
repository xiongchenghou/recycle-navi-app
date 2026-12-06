/**
 * 「指で押せる大きさか」を機械で数えるための道具。
 *
 * 背景（2026-08-16、大王の指摘）:
 * > 「不光是这个页面是这样，整个系统你都要有这样的统一思维」
 *
 * 全画面を数えたら **押される物 798 個のうち 444 個（56%）が 44px 未満**だった。
 * 148 個は 28px 以下。しかも規則自体は `CLAUDE.md` に前から書いてあり、遵守は約 10% だった。
 *
 * **規則をもう一度書いても効かない。** 効くのは「既定値を直す」と「機械で数えて落とす」の 2 つ。
 * これは後者のための道具。
 *
 * ⚠️ **class を読むだけでは足りない**ことが実測で分かっている:
 * - 248 個は親や内容に高さを委ねていて class からは判定できない
 * - `CustomerDetailModal` の 4 格は**高さ 46px で合格しながら幅 39px** だった
 *   （親が 175px しか無かった）。**幅由来の潰れは class 走査では 1 件も数えられない**
 *
 * だから判定は**実ブラウザの実寸**で行う。ここはその実寸を集める側。
 */

/** 大王の裁定（2026-08-16）: 廃鉄場で手が汚れていても押せる大きさ。業界最低の 44 より広く取る。 */
export const TOUCH_MIN = 48;

export interface Size {
  width: number;
  height: number;
}

export interface SmallTarget {
  /** `button.px-2.py-1` のような、人が見て場所を特定できる名札 */
  label: string;
  width: number;
  height: number;
  /** 何が足りないか */
  short: 'width' | 'height' | 'both';
  /** 実際の要素（ブラウザで走らせたときだけ入る） */
  el?: Element;
}

/* ────────────────────────── 純粋な判定（ここが単体テストの対象） ────────────────────────── */

/** 押される物のタグ。**定義を 1 か所に持つ**のがこのファイルの主目的。 */
const INTERACTIVE_TAGS = new Set(['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);

/**
 * この要素は「指で押す物」か。
 *
 * ⚠️ `<a>` は href の無い飾りが在るので除く。`<input type="hidden">` も除く。
 */
export function isInteractive(
  el: { tagName: string; getAttribute(name: string): string | null },
  opts?: {
    /**
     * `<label>` が中に入力を包んでいるか。
     * **包んでいるときだけ**的として数える —— 文字だけの見出し label
     *（「1万円札」のような添え字）は押す物ではないので数えると偽陽性になる
     * （2026-08-17、現金管理で実際に 1 件出た）。
     */
    containsControl?: boolean;
  }
): boolean {
  const tag = el.tagName.toUpperCase();
  if (tag === 'LABEL') return opts?.containsControl === true;
  if (tag === 'A') return el.getAttribute('href') !== null;
  if (tag === 'INPUT') return (el.getAttribute('type') || 'text').toLowerCase() !== 'hidden';
  if (INTERACTIVE_TAGS.has(tag)) return true;
  // onClick を持つ div/span/td/tr。React は onClick を属性として書き出さないので
  // role か tabindex で「押す気の物」として名乗っているかを見る。
  return el.getAttribute('role') === 'button' || el.getAttribute('role') === 'tab';
}

/**
 * 外側の押せる物に「呑まれる」か（＝自分ではなく祖先のほうが指の当たる箱か）。
 *
 * 🔴 **呑まれてよいのは `<label>` だけ。**
 * label への click は中の control へ転送されるのがブラウザの標準動作なので、
 * 16px のチェックを 48px の label で包む手は「見た目を変えずに的を広げる」唯一の手であり、
 * そのとき指が当たる箱は label のほうになる。
 *
 * ⚠️ **それ以外の祖先では呑まれない。**
 * 2026-09-03、実ブラウザで `/history` を測って見つけた穴:
 * 一覧のカードが `<div role="button" onClick={詳細を開く}>` で中身を丸ごと包んでおり、
 * 「押せる祖先が在る」だけで中の**本物のボタン**（詳細 24×16 / コピー 36×16）まで
 * 数から消えていた。**交互要素 392 個のうち 119 個**がこの理由で見えていなかった。
 * 症状は `findSmallTouchTargets()` が 0 件を返す一方で `judgeSize()` は同じボタンに
 * `short:'both'` を返す、という食い違い ——「0 件」は合格ではなく**未計測**だった。
 *
 * 行が押せることと、行の中のボタンが押せることは**別の的**。両方が指で狙える必要がある。
 */
export function isSwallowedByAncestor(opts: {
  /** いちばん近い「押せる祖先」のタグ名。祖先が無ければ null */
  ancestorTag: string | null;
}): boolean {
  if (!opts.ancestorTag) return false;
  return opts.ancestorTag.toUpperCase() === 'LABEL';
}

/**
 * 数える対象から外すべきか。
 *
 * - 伏せてある物（`display:none` / `visibility:hidden`）は**数えない** —
 *   閉じたメニューの中身まで数えると、開いていない画面が全部赤になる
 * - `pointer-events: none` は押せないので対象外
 * - **他の押せる物の中に入っている物**は対象外 — 中のアイコンではなく外側のボタンが標的
 *
 * ⚠️ `display` は**自分の計算値**しか見えない。`display:none` は継承しないので、
 * 親が伏せてあっても子の計算値は `flex` のまま返る。だから `hasBox` が要る
 * （2026-08-16 実測: `hidden md:block` の中の PC サイドバー 14 件が
 *  「0×0 の押せない標的」として全画面に出続けていた）。
 */
export function shouldSkip(opts: {
  display: string;
  visibility: string;
  pointerEvents: string;
  insideInteractive: boolean;
  disabled: boolean;
  /** 実際に箱を描いているか（`getClientRects().length > 0`）。祖先ごと伏せられていれば false */
  hasBox?: boolean;
}): boolean {
  if (opts.hasBox === false) return true;
  if (opts.display === 'none') return true;
  if (opts.visibility === 'hidden' || opts.visibility === 'collapse') return true;
  if (opts.pointerEvents === 'none') return true;
  if (opts.insideInteractive) return true;
  if (opts.disabled) return true;
  return false;
}

/** 基準に足りているか。足りないなら「どちらが」足りないかを返す。 */
export function judgeSize(size: Size, min = TOUCH_MIN): SmallTarget['short'] | null {
  // 小数の丸めで 47.99 を落とさない。0.5px は目でも指でも区別できない
  const w = size.width + 0.5 >= min;
  const h = size.height + 0.5 >= min;
  if (w && h) return null;
  if (!w && !h) return 'both';
  return w ? 'height' : 'width';
}

/** 人が見て場所を特定できる名札を作る（class は先頭 3 つまで）。 */
export function describe(el: {
  tagName: string;
  className?: unknown;
  getAttribute(name: string): string | null;
}): string {
  const tag = el.tagName.toLowerCase();
  const cls = typeof el.className === 'string' ? el.className : '';
  const head = cls.split(/\s+/).filter(Boolean).slice(0, 3).join('.');
  const hint =
    el.getAttribute('aria-label') ||
    el.getAttribute('title') ||
    el.getAttribute('placeholder') ||
    '';
  return `${tag}${head ? '.' + head : ''}${hint ? ` "${hint.slice(0, 20)}"` : ''}`;
}

/* ────────────────────────── DOM を歩く側（実ブラウザ専用） ────────────────────────── */

/**
 * `root` の下から、基準に足りない押下対象を全部拾う。
 *
 * ⚠️ **jsdom では使えない**（`getBoundingClientRect` が全部 0 を返すので全件が「小さい」になる）。
 * 実ブラウザの DevTools か browser-verifier から呼ぶこと。
 * 判定のロジック自体は上の純関数に出してあり、そちらは jsdom でテストできる。
 */
export function findSmallTouchTargets(
  root: ParentNode = document.body,
  min = TOUCH_MIN
): SmallTarget[] {
  const out: SmallTarget[] = [];
  const all = root.querySelectorAll('*');

  for (const el of Array.from(all)) {
    // label は入力を包んでいるときだけ的（見出しの label を数えない）
    if (!isInteractive(el, { containsControl: !!el.querySelector('input,select,textarea') })) continue;

    const style = getComputedStyle(el);
    // `label` を含めるのが要点。チェックボックスは 16px のままでも、
    // 48px の `<label>` で包めば**指が当たる箱は label のほう**になる
    //（クリックが中の input へ転送されるのはブラウザの標準動作）。
    // これを入れないと「見た目を壊さずに的を広げる」唯一の手が使えない。
    //
    // ⚠️ ただし**祖先が押せるというだけでは飛ばさない**（`isSwallowedByAncestor` を見よ）。
    // 押せる行 `<div role="button">` の中の本物のボタンは、行とは別の的なので数える。
    const ancestor = el.parentElement?.closest(
      'button,a[href],input,select,textarea,summary,label,[role="button"],[role="tab"]'
    );
    const insideInteractive = isSwallowedByAncestor({ ancestorTag: ancestor ? ancestor.tagName : null });

    if (
      shouldSkip({
        display: style.display,
        visibility: style.visibility,
        pointerEvents: style.pointerEvents,
        insideInteractive,
        disabled: (el as HTMLButtonElement).disabled === true,
        // 祖先ごと伏せられている物は箱を 1 つも描かない。ここが唯一の見分け方
        hasBox: el.getClientRects().length > 0,
      })
    ) {
      continue;
    }

    const r = el.getBoundingClientRect();
    const short = judgeSize({ width: r.width, height: r.height }, min);
    if (short) {
      out.push({
        label: describe(el),
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        short,
        el,
      });
    }
  }
  return out;
}

/* ────────────────── 「幽霊」— 道具から見えない押下対象（実ブラウザ専用） ────────────────── */

/**
 * この要素は「指針領域のいちばん外側」か。
 *
 * ⚠️ **`cursor` は継承する。** 押せる行の中の `<span>` や `<td>` も
 * `cursor: pointer` を返すので、素朴に数えると数千件に化ける
 * （2026-08-17 実測: /ledger で **3131 件**）。
 * 親が既に指針なら、本体は外側なので数えない。
 */
export function isPointerRegionTop(opts: {
  cursor: string;
  parentCursor: string | null;
  /** 親が button などの意味を持つタグなら、そこで区切る */
  parentIsInteractive: boolean;
}): boolean {
  if (opts.cursor !== 'pointer') return false;
  if (opts.parentCursor === 'pointer' && !opts.parentIsInteractive) return false;
  return true;
}

/**
 * `role` もタグの意味も持たないのに押される物を拾う。
 *
 * React の `onClick` / `onMouseDown` は**属性として書き出されない**ので、
 * `findSmallTouchTargets` からは**一件も見えない**。
 * 開単の「＋ 新規顧客として登録」は `<p onMouseDown>` で高さ 16px のまま
 * 5 画面を 0 件にしても最後まで残っていた（2026-08-17）。
 *
 * 唯一の手掛かりが `cursor: pointer`。**恒久対策は意味のあるタグへ直すこと**で、
 * これは「直す対象を見つける」ための道具。
 *
 * ⚠️ jsdom では使えない（寸法が取れない）。判定は上の純関数に出してある。
 */
export function findGhostTargets(root: ParentNode = document.body, min = TOUCH_MIN): SmallTarget[] {
  const SEL = 'button,a[href],input,select,textarea,summary,label,[role="button"],[role="tab"]';
  const out: SmallTarget[] = [];
  for (const el of Array.from(root.querySelectorAll('*'))) {
    if (el.matches(SEL) || el.closest(SEL)) continue;
    const cs = getComputedStyle(el);
    if (cs.pointerEvents === 'none') continue;
    const parent = el.parentElement;
    if (
      !isPointerRegionTop({
        cursor: cs.cursor,
        parentCursor: parent ? getComputedStyle(parent).cursor : null,
        parentIsInteractive: !!parent && parent.matches(SEL),
      })
    ) {
      continue;
    }
    if (el.getClientRects().length === 0) continue;
    const r = el.getBoundingClientRect();
    const short = judgeSize({ width: r.width, height: r.height }, min);
    if (short) {
      out.push({
        label: describe(el),
        width: Math.round(r.width * 10) / 10,
        height: Math.round(r.height * 10) / 10,
        short,
        el,
      });
    }
  }
  return out;
}

/** 実ブラウザで貼り付けて使うための、読みやすい要約。 */
export function summarize(found: SmallTarget[], min = TOUCH_MIN): string {
  if (found.length === 0) return `✅ ${min}px 未満の押下対象なし`;
  const lines = found
    .slice()
    .sort((a, b) => a.width * a.height - b.width * b.height)
    .map((f) => `  ${f.width}×${f.height}  (${f.short})  ${f.label}`);
  return `❌ ${found.length} 件が ${min}px 未満\n` + lines.join('\n');
}
