import { useLayoutEffect } from 'react';
import { popLayer, pushLayer } from '../utils/layerStack';

/**
 * この部品が開いている間、`utils/layerStack` の帳簿に載せる。
 *
 * 載せておくと、宿主も子も「自分が最前面か」を **状態を知らずに** 判定できる
 * ——「Escape 1 回で 2 段閉じる」を防ぐ唯一の口径。詳しい経緯は `layerStack.ts`。
 *
 * ⚠️ **子は自分の内側の層だけを載せる。** 自分の外枠（宿主が開閉を持つ層）まで
 * 載せると、同じコミットで親子が開いたときに **effect が子から先に走る** ので
 * 上下が逆さまに積まれる。
 *
 * ⚠️ **外枠を宿主が積むなら、子はそのトークンを受け取る。** 子が「Escape で自分を
 * 閉じてよいか」を判断するには自分の層の名前が要るので、宿主は `useLayer` に渡したのと
 * <b>同じ文字列</b>を prop で子へ渡し、子は `isTopLayer(token)` で聞く
 *（手本: `CustomerDetailModal` の `layerToken`）。「最前面が自分の内層で<b>ない</b>なら
 * 閉じてよい」という白名単で書くと、宿主が自分の上に開いた層を素通りする。
 *
 * ⚠️ **`ui/Modal` を使うだけでは登録されない。** `Modal` 自身は自前で
 * `keydown Escape → onClose` を持つが（帳簿を見ない）、それは「開いたことを
 * 帳簿へ伝える」とは別の仕事。新しく `Modal` を使う層を足したら、
 * その開閉状態を明示的にここへ渡すこと（2026-09-03、`useLayer` を書き忘れた
 * ピッカーが1枚奥の層まで一緒に閉じた実例あり）。
 *
 * ⚠️ **`useEffect` に戻さないこと。** 受動 effect だと、層が画面に出てから帳簿へ載るまでに
 * 隙間ができ、その間のキー入力は「上に何も開いていない」と判定される（2026-11-06、
 * 伝票が開いた直後の Enter が裏で検索を飛ばし、CI を何度も赤くした）。
 */
export function useLayer(token: string, isOpen: boolean): void {
  useLayoutEffect(() => {
    if (!isOpen) return;
    pushLayer(token);
    return () => popLayer(token);
  }, [token, isOpen]);
}
