import { Suspense, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useLayoutStore } from '../stores/useLayoutStore';
import { pageTransitionClass } from '../utils/pageTransition';
import { Spinner } from './ui';

/**
 * lazy チャンク待ちの共用フォールバック。
 * App.tsx もこれを使う — Spinner の見た目の定義を1つに保つため。
 */
export const PAGE_FALLBACK = (
  <div className="flex items-center justify-center h-full text-content-tertiary">
    <Spinner className="w-8 h-8" />
  </div>
);

/**
 * 触る端末の底の導線（64px・Layout.tsx の TOUCH_NAV_ONLY）の分を、頁の<b>流れの末尾</b>に空ける。
 *
 * <p>Layout の main にも同じ高さの pb があるが、入れ物が h-full なので、<b>入れ物からはみ出す長い頁には
 * 効かない</b>（はみ出した分は main の余白を食う）。2026-11-25 に 375×812 で 27 画面の最後が隠れていた。
 * 末尾に置けば、長い頁は 64px 伸び、一屏に収まる頁は main の余白とちょうど重なって 1px も増えない。
 * 導線の無い PC では出さない。値と条件は main の pb と揃える（pageBottomNavSpace.guard.test.ts）。</p>
 */
export const PAGE_BOTTOM_NAV_SPACE = "after:block after:content-[''] after:h-[calc(64px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:after:hidden";

/**
 * ページ遷移エフェクトの入れ物。Layout の &lt;main&gt; の内側で &lt;Outlet /&gt; を包む。
 *
 * <p>効果の定義・既定値・消毒は utils/pageTransition.ts に置いてある。
 * この画面群は描画テストを持たないので、判定をここに書かないこと。</p>
 *
 * <h3>この2行の並びには理由がある。入れ替えないこと</h3>
 * <ul>
 *   <li><b>Suspense が外、key 付き div が内。</b> 逆にすると、初回訪問時は
 *       チャンクが届くまで Suspense が fallback を出すため、<b>アニメーションが
 *       Spinner に乗り</b>、本体は無音で差し替わる。19ページ全部が lazy で
 *       NewSlip のチャンクは 277KB あるので、この窓は肉眼で見える。</li>
 *   <li><b>div は h-full。min-h-full にしてはいけない。</b> 親の &lt;main&gt; は
 *       flex-1 + overflow-auto で高さが確定している。h-full ならその高さが
 *       百分率の連鎖で NewSlip.tsx の h-full → flex-1 min-h-0 → SlipForm.tsx へ
 *       伝わる。min-height では height が auto のままなので子の百分率高さが
 *       auto に退化し、<b>開単画面の一屏レイアウトが潰れる</b>。</li>
 * </ul>
 *
 * <h3>key は pathname だけ</h3>
 * <p>location.key や location.search を混ぜてはいけない。TransactionHistory は
 * 自分がマウントした直後に setSearchParams(..., replace) で URL を書き換えるので、
 * それらを key に含めると<b>自分自身を即座に再マウント</b>して本地 state を捨て、
 * 失敗印刷の件数取得を撃ち直す。ルート表は全 20 条が静的パスで :param が無く、
 * pathname と描画されるコンポーネントは 1 対 1 に対応している。</p>
 */
export default function PageTransition({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const cls = useLayoutStore(s => pageTransitionClass(s.pageTransition));

  return (
    <Suspense fallback={PAGE_FALLBACK}>
      <div key={pathname} className={`h-full ${PAGE_BOTTOM_NAV_SPACE}${cls ? ` ${cls}` : ''}`}>
        {children}
      </div>
    </Suspense>
  );
}
