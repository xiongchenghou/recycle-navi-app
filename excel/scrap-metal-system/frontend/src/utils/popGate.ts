/**
 * ブラウザの戻る／進み（popstate）を React Router より先に見る関所。
 *
 * ⚠️ **この監視は React が描画を始める前に登録しなければならない**（`main.tsx` が最初に import する）。
 * window に届くイベントは Chromium では**登録順**に呼ばれ、capture を指定しても先にならない
 * （2026-11-06 実測。jsdom は capture が先なので、テストだけ通って本物では素通りした）。
 * 画面の effect で登録すると `BrowserRouter` の後ろになり、止める前に頁が替わってしまう。
 *
 * 関所を置くのは「未保存を抱えた画面」だけ。置いていないときは何もしない。
 */
export type PopGate = (event: PopStateEvent) => boolean;

let gate: PopGate | null = null;

/** gate が true を返すと、その popstate は React Router へ届かない。戻り値は外すための関数 */
export function setPopGate(next: PopGate): () => void {
  gate = next;
  return () => {
    if (gate === next) gate = null;
  };
}

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (event) => {
    if (gate?.(event)) event.stopImmediatePropagation();
  });
}
