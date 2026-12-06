import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isTopLayer } from '../utils/layerStack';
import { useLayer } from './useLayer';

/**
 * 「重なっている物」をブラウザの戻るで閉じられるようにする。
 *
 * ## 直している壊れ方（大王の第 3 条・PC も手機も）
 *
 * `PageTransition.tsx` は `<div key={pathname}>` で画面を包んでいる。伝票詳細を開いた状態で
 * 戻ると pathname が変わり、**モーダルが閉じるのではなくページごと再マウントされる** ——
 * 一覧の絞り込みも頁も選択もまとめて消える。利用者から見れば「戻ったら全部やり直し」。
 *
 * ## やり方: React Router の `state` に印を置く
 *
 * 開いたときに**同じ URL のまま** `state` に印を付けて 1 エントリ積む。
 * 戻ると印が消えるので、それを見て閉じる。
 *
 * ⚠️ **素の `window.history.pushState` を使ってはいけない。** React Router v6 は
 * `history.state.idx` で「アプリ内の何番目か」を管理しており、素の pushState はこれを
 * 壊す。壊れると `utils/backNavigation.ts` の `canGoBack`（＝画面内の「‹ 戻る」を
 * 出すかどうか）が誤判定する。`navigate()` を通せば idx は正しく進む。
 *
 * ⚠️ pathname を変えないこと。変えると `key={pathname}` が効いて**結局ページが作り直される**
 * ——直そうとしている当のものを踏む。
 *
 * ## ⚠️ 「印が付くのを見届けるまで武装しない」（実測で捕まえた事故）
 *
 * 最初の実装は「開いている ＆ 積んだ ＆ 印が無い ＝ 戻られた」で閉じていた。
 * ところが**開いた瞬間の 1 コミットで両方の effect が走る**:
 * 積む effect が `navigate` を呼んでも、その回の `location` はまだ古いので
 * 印は付いていない。結果、**開いた直後に自分で閉じてしまい、モーダルが一瞬も出なかった**
 * （2026-08-17 実測: 履歴には `__layer` が入っているのに画面には何も無い、という姿）。
 *
 * だから「印が付いた」ことを一度**実際に観測**してから武装する（`armedRef`）。
 * 印が付く前に印の不在を根拠にしてはいけない。
 *
 * ## 他の閉じ方（Escape・×・背景クリック）との整合
 *
 * それらで閉じたときは、積んだエントリが**残ったまま**になる。放置すると次に戻るを
 * 押しても「印を外すだけ」で何も起きない（利用者には戻るが 1 回効かないように見える）。
 * だから閉じた瞬間に `navigate(-1)` でエントリを回収する。
 *
 * ## ⚠️ 順序の出どころは `utils/layerStack` 一本
 *
 * 戻ると Escape で**別々の順序**を持つと「Escape では閉じるのに戻るでは閉じない層」が
 * できる。だからこの hook は開いている間その層を帳簿へ載せ、**自分が最前面のときだけ**
 * 戻るを受け取る。履歴に積まない層（子部品のインライン編集など）が上に乗っている間は、
 * 戻るは何も閉じない — 消費された履歴エントリは積み直して次の戻るに備える。
 *
 * ## 🔴 持ち主が「今は閉じられない」と言えること（`onClose` が `false` を返す）
 *
 * 戻るで閉じるのは**持ち主の許しが要る**。未保存の入力を抱えている層
 *（顧客ページの車番・住所・特徴メモ）を黙って外すと、打った内容がそのまま消える。
 *
 * `onClose` が **`false` を返したら「閉じなかった」**とみなし、戻るで消費された
 * 履歴エントリを積み直す（＝その戻るを無かったことにする）。`void` を返す既存の
 * 呼び出し側は今までどおり「必ず閉じた」扱い。
 *
 * ⚠️ **判定は同期でなければならない。**「onClose を呼んだ後のコミットで
 * まだ開いていたら断られた」という数え方は成り立たない —— 持ち主が断るときに
 * 状態を変えるのは<b>子部品の中</b>なので、この hook を持つ側が再描画される保証が無い。
 * 再描画されなければ効果も走らず、エントリは永久に戻らない。
 *
 * ⚠️ 積み直しは `navigate()` を通す（＝`rearm`）。素の `pushState` は使わない。
 * 実測（2026-09-20・jsdom + BrowserRouter）: `idx` は 0→push 1→戻る 0→積み直し 1 と
 * 元へ戻り、`canGoBack`（`idx > 0`）の判定材料は壊れない。
 */
export function useBackClosesLayer(opts: {
  /** この層が開いているか */
  isOpen: boolean;
  /**
   * 戻るで閉じるときに呼ばれる。
   *
   * **`false` を返すと「閉じなかった」**とみなし、この戻るを取り消して履歴エントリを
   * 積み直す（未保存の確認を出した・保存中で断った、など）。`void` は「閉じた」。
   */
  onClose: () => void | boolean;
  /** 同じ画面に複数の層がある場合に見分ける印。層ごとに別の文字列にする */
  token: string;
}) {
  const { isOpen, onClose, token } = opts;
  const location = useLocation();
  const navigate = useNavigate();

  // 開いている層の帳簿。Escape 側と**同じ**ものを見る（＝順序が食い違いようがない）
  useLayer(token, isOpen);

  /** 弾いた戻るの分だけエントリを積み直すための数え札 */
  const [rearm, setRearm] = useState(0);

  /** 積んだエントリの上に居るか */
  const pushedRef = useRef(false);
  /** **印が付いたのを実際に見た**か。見るまでは「印が無い＝戻られた」と判断しない */
  const armedRef = useRef(false);
  /** 自分で `navigate(-1)` した直後か（その戻りでは `onClose` を呼ばない） */
  const closingRef = useRef(false);
  /** 最新の onClose を掴む（依存に入れるとエントリを積み直してしまう） */
  const onCloseRef = useRef<(() => void | boolean)>(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const state = location.state as Record<string, unknown> | null;
  const stack: string[] = Array.isArray(state?.__layers) ? (state!.__layers as string[]) : [];
  const marked = stack.includes(token);
  const topMarker = stack[stack.length - 1];

  // 開いた → 印を積んで 1 エントリ進める
  useEffect(() => {
    if (!isOpen) return;
    if (pushedRef.current) return;
    if (marked) return;
    pushedRef.current = true;
    navigate(location.pathname + location.search, {
      // ⚠️ **印は 1 個ではなく積み上げる。** 伝票詳細の上に顧客ページが重なるように
      // 層は入れ子になるので、単一の値にすると内側が開いた瞬間に外側の印が消え、
      // **外側まで一緒に閉じてしまう**（2026-08-17 実測で捕まえた）。
      state: { ...(state ?? {}), __layers: [...stack, token] },
    });
    // location は「積む」判断のためだけに読む。依存に入れると積んだ直後に
    // もう一度走って二重に積まれる。`rearm` は「上に別の層が居たので戻るを弾いた」
    // ときだけ動き、消費されたエントリを積み直すためにこの効果をもう一度走らせる。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, rearm]);

  // 印の出入りを見る
  useEffect(() => {
    if (!isOpen) {
      // Close/pop has finished. A later opening must push its own new entry.
      if (!marked) {
        armedRef.current = false;
        pushedRef.current = false;
        closingRef.current = false;
      }
      return;
    }
    if (!pushedRef.current) return;

    if (marked) {
      // ここで初めて武装する。これより前に「印が無い」を根拠にしてはいけない
      armedRef.current = true;
      return;
    }
    if (!armedRef.current) return; // まだ印が付くのを見ていない＝navigate が届いていないだけ

    armedRef.current = false;
    pushedRef.current = false;
    if (closingRef.current) {
      // The previous close's pop arrived after reopening. Keep this opening
      // visible, but give it a fresh marker before the next user return.
      closingRef.current = false;
      setRearm((n) => n + 1);
      return;
    }
    if (!isTopLayer(token)) {
      // 上に別の層が乗っている。戻る 1 回 = 手前から 1 段なので、ここは閉じない。
      // ただし履歴エントリはもう消費されているため、積み直さないと次の戻るで
      // 画面ごと離脱してしまう（＝戻るが 1 回効かないように見える壊れ方）。
      setRearm((n) => n + 1);
      return;
    }
    // 🔴 持ち主が断ったら（`false`）、この戻るを取り消してエントリを積み直す。
    // 断りの判定は**この場で同期に**受け取る（上の注釈：後のコミットは来ない）。
    // `pushedRef` は上で既に降ろしてあるので、`rearm` だけで積む効果がもう一度走る
    if (onCloseRef.current() === false) setRearm((n) => n + 1);
  }, [marked, isOpen, token]);

  // Escape・×・背景で閉じられた → 積んだエントリを回収する
  useEffect(() => {
    if (isOpen) return;
    if (!pushedRef.current) return;
    // Never consume a different layer's entry, or pop twice while awaiting it.
    if (!marked || topMarker !== token || closingRef.current) return;
    closingRef.current = true;
    navigate(-1);
  }, [isOpen, navigate, marked, topMarker, token]);
}
