/**
 * ルーターの<b>外</b>から画面を移すための唯一の口。
 *
 * <h2>なぜ要るのか</h2>
 *
 * <p>読み取りを進める常駐ドライバ（{@code IdScanDriver}）は
 * <b>{@code BrowserRouter} の外</b>に居る —— 中へ入れると
 * {@code PageTransition} の {@code key={pathname}} でページを移るたびに張り直され、
 * 走っている読み取りが切れる（`stores/useIdScanStore.ts` の注記）。
 * だから {@code useNavigate} が使えない。</p>
 *
 * <p>大王の裁定 2026-09-05:「別のタブに居るときに前の客の読み取りが失敗したら、
 * <b>toast を押せばその伝票へ戻れる</b>」。</p>
 *
 * <h2>🔴 なぜ「ルーターの中に navigate を預ける係」を置かなかったか</h2>
 *
 * <p>最初は {@code BrowserRouter} の直下へ {@code useNavigate()} を呼ぶだけの
 * 小さな部品を置いた。ところが <b>App の描画テストでは、その位置でも
 * {@code useInRouterContext()} が false を返す</b>（実測。エラーではなく事実として
 * ログに出した）。原因は未特定だが、<b>本番だけで動いてテストでは常に落ちる仕掛け</b>を
 * 残すと、この導線は誰にも守られなくなる。</p>
 *
 * <p>そこで <b>history API を直接使う</b>形にした。{@code BrowserRouter} は
 * {@code createBrowserHistory} 経由で {@code popstate} を購読しているので、
 * 押し込んだ URL をそのまま拾う（`utils/appNavigator.test.ts` が実物の
 * {@code BrowserRouter} で「画面が本当に入れ替わる」ことを固定している）。</p>
 *
 * <p>⚠️ <b>{@code pushState} だけで済ませないこと。</b>React Router は
 * 自分で撒かない限り {@code popstate} に気づかない —— URL だけ変わって画面が
 * 変わらない状態になり、しかも戻る釦の履歴だけが増える。</p>
 */

/** いま開いている場所と同じなら何もしない（履歴に同じ項目を積まない） */
function alreadyThere(to: string): boolean {
  return window.location.pathname + window.location.search === to;
}

/**
 * 画面を移す。<b>すでにその場所なら false</b>（呼び出し側が「何も起きなかった」を
 * 区別できるように）。
 */
export function navigateApp(to: string): boolean {
  if (typeof window === 'undefined' || alreadyThere(to)) return false;
  window.history.pushState({}, '', to);
  // 🔴 これが無いとルーターは気づかない。URL だけ変わって画面はそのまま
  window.dispatchEvent(new PopStateEvent('popstate'));
  return true;
}
