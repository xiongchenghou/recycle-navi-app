import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { usePinPolicyStore } from '../stores/usePinPolicyStore';
import { isPinProtected, ALWAYS_PIN_PROTECTED } from '../pinProtectedRoutes';
import { isPaused } from '../utils/pinPause';
import { safeExitPath } from '../utils/pinExit';
import PinPromptModal from './PinPromptModal';
import { useDemoModeKnown } from '../hooks/useDemoMode';
import { pinSetupStep, demoSkipsPinPrompt } from '../utils/demoMode';

/** 「人がまだそこに居る」と見なす操作。passive で拾えるものだけ */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;

/**
 * PIN の関所。**App.tsx の変更はここ 1 箇所だけ**で済むよう、集中で判定する。
 *
 * <p>大王裁定 2026-08-22 夜:「无论何时，只要点击我设置的相关页面，都需要输入 pin，
 * 实时保护的…没有任何情况可以不输入 pin 码，包括 admin 管理员也一定要输入的」。
 * V49 の「一度通せば 24〜72 時間は聞かない」免除方式は<b>本意ではなかった</b>ので、
 * 免除の仕組みごと廃止した。</p>
 *
 * <h3>いま何が「通った」状態を保持しているか</h3>
 * <p>{@link unlockedPath} は <b>React の state（メモリ）だけ</b>。
 * localStorage にも sessionStorage にも書かない。だから:</p>
 * <ul>
 *   <li>再読み込み・タブを閉じる → 消える（＝また聞く）</li>
 *   <li>別の受保護画面へ移る → パスが違うので一致せず、また聞く</li>
 *   <li>無操作が続く → タイマーで消す（既定 3 分。会社の方針で変えられる）</li>
 *   <li>端末に残らないので、9/01 のリセットで operators.id が振り直されても
 *       <b>引き継がれる状態が存在しない</b></li>
 * </ul>
 *
 * ⚠️ 未検証のとき children を描画しない。モーダルで覆うだけだと、
 * 下の画面は API を叩いてデータを描画済みになり、DevTools やスクリーンショットから読める。
 * 目的は「データを取りに行かせないこと」。
 */
export default function PinGate({ children }: { children: React.ReactNode }) {
  const hasPin = useAuthStore(s => s.hasPin);
  const pinExpired = useAuthStore(s => s.pinExpired);
  const role = useAuthStore(s => s.role);
  const location = useLocation();
  const navigate = useNavigate();

  const demo = useDemoModeKnown();
  const policy = usePinPolicyStore(s => s.policy);
  const loadPolicy = usePinPolicyStore(s => s.load);

  /** 直前に PIN を通した画面のパス（小文字）。null = 施錠中 */
  const [unlockedPath, setUnlockedPath] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * 🔴 <b>画面が変わったら、その場で施錠する。</b>
   *
   * <p>⚠️ これが無いと「/cash で PIN を通す → 保護対象外の /new-slip へ寄り道 →
   * /cash へ戻る」で<b>聞かれない</b>（unlockedPath が '/cash' のまま残るため）。
   * 席を外した隙に触られる、という大王が挙げた場面そのものなので塞ぐ。</p>
   *
   * <p>useEffect ではなく<b>描画中</b>に倒すのは、effect だと「解錠済みの状態で
   * 1 フレーム描画してから閉める」ことになり、その 1 フレームで子が API を叩くから。
   * React 公式の「前回の描画の情報から state を調整する」形（描画中の setState は
   * 即座に再描画され、途中の状態は画面に出ない）。</p>
   */
  const currentPath = location.pathname.toLowerCase();

  /**
   * 関所の一時停止（V52）。
   *
   * 🔴 <b>停止していても、方針を決める画面だけは必ず PIN を聞く。</b>
   * そこが停止スイッチの置き場所だから —— 停止中に誰でも入れると、
   * 座った人が「もっと長く止める」を押せてしまい、期限つきにした意味が消える。
   *
   * ⚠️ 期限の正はサーバの時計。ここは表示とつなぎの判定で、`load()` を
   * 画面遷移のたびに呼んでいるので、期限切れは次の遷移で必ず反映される。
   */
  const pausedNow = isPaused(policy.pausedUntil);
  const isPolicyScreen = ALWAYS_PIN_PROTECTED.some(
    p => currentPath === p || currentPath.startsWith(p + '/'));
  const [seenPath, setSeenPath] = useState(currentPath);
  if (seenPath !== currentPath) {
    setSeenPath(currentPath);
    if (unlockedPath !== null) setUnlockedPath(null);
  }

  /**
   * 🔴 <b>画面が変わるたびに取り直す（force）。</b>
   *
   * <p>⚠️ ここは最初 `loadPolicy()`（force 無し）だった。store の `load()` は
   * 一度成功すると `loaded` を立てて以後は空振りするので、<b>方針がこのタブで
   * 二度と更新されなかった</b>。実機で踏んだ症状は最悪の形:
   * 一時停止の期限が過ぎてサーバは `paused=false` を返しているのに、
   * このタブは停止中のままの方針を握り続け、<b>保護が自動復帰しなかった</b>。</p>
   *
   * <p>方針は安全設定なので、古い方針＝古い保護範囲。別の ADMIN が守る画面を
   * 増やした場合も同じ理由で取り直す必要がある。GET 1 本の軽い呼び出しで、
   * `load()` 側に同時実行の抑止がある。</p>
   */
  useEffect(() => { void loadPolicy(true); }, [loadPolicy, location.pathname]);

  const lock = useCallback(() => setUnlockedPath(null), []);

  /**
   * 「PIN を入れずに閉じる」の行き先。<b>直前に実際に開けていた画面</b>を覚えておく。
   *
   * <p>⚠️ `navigate(-1)` では駄目 —— ADMIN の着地先 `/dashboard` は保護対象なので
   * ログイン直後にいきなり関所に出る。そこで履歴を戻ると `/login` → 認証済みなので `/` →
   * `RoleLanding` → `/dashboard` と回って<b>関所に帰ってくる</b>。</p>
   */
  const lastOpenPathRef = useRef<string | null>(null);
  const protectedNow = isPinProtected(location.pathname, policy.protectedPaths);
  useEffect(() => {
    // ⚠️ `/` は<b>画面ではなく転送器</b>（`RoleLanding` がロール別の着地先へ送る）。
    // 保護対象ではないので素通しの条件は満たすが、ここを「開けていた画面」として
    // 覚えると、閉じたときに `/` → RoleLanding → `/dashboard`（ADMIN の着地先・保護対象）
    // と回って<b>関所に帰ってくる</b>。実機で「閉じるボタンが効かない」に見えた原因がこれ。
    if (!protectedNow && location.pathname !== '/') {
      lastOpenPathRef.current = location.pathname;
    }
  }, [protectedNow, location.pathname]);

  const handleCancel = useCallback(() => {
    const to = lastOpenPathRef.current ?? safeExitPath(policy.protectedPaths, role);
    // replace: true — 閉じた画面を履歴に残さない。残すとブラウザの「戻る」で
    // 関所へ舞い戻り、閉じたつもりがまた聞かれる。
    navigate(to, { replace: true });
  }, [navigate, policy.protectedPaths, role]);

  // 無操作で施錠し直す。⚠️ 依存に idleLockSeconds を入れておかないと、
  // 方針を変えても次の再読み込みまで古い秒数のまま走り続ける。
  const idleMs = Math.max(30, policy.idleLockSeconds) * 1000;
  useEffect(() => {
    if (unlockedPath === null) return;

    const arm = () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(lock, idleMs);
    };
    /**
     * 🔴 <b>タブが見えなくなったら、待たずにその場で施錠する。</b>
     *
     * <p>⚠️ ここは最初 `visibilitychange` → `arm()`（数え直し）と書いていて、
     * <b>本番で 205 秒経っても施錠されなかった</b>。理由は 2 つ:</p>
     * <ol>
     *   <li><b>裏に回った瞬間にも visibilitychange は起きる</b>ので、
     *       「席を離れて別のアプリへ切り替えた」＝まさに守りたい場面で
     *       タイマーが<b>リセットされていた</b></li>
     *   <li>裏に回ったタブの `setTimeout` はブラウザに絞られる（最小間隔が延び、
     *       凍結されることもある）。<b>裏に居る間はタイマーを信用できない</b></li>
     * </ol>
     * <p>どちらも「裏に回ったら即施錠」にすれば消える。戻ってきたときは
     * どのみち PIN を聞かれるので、数え直しは要らない。</p>
     */
    const onVisibility = () => {
      if (document.hidden) lock();
      else arm();
    };

    arm();
    ACTIVITY_EVENTS.forEach(e => window.addEventListener(e, arm, { passive: true }));
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      ACTIVITY_EVENTS.forEach(e => window.removeEventListener(e, arm));
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [unlockedPath, idleMs, lock]);

  // ① PIN 未設定 — 全員必須（ADMIN も例外にしない。大王裁定）
  // ⚠️ 停止中は強制設定もしない。止めた目的が「検証で手を止めない」ことなので、
  //    新しく作った検証用アカウントが設定画面で足止めされては意味がない。
  // ⚠️ デモ環境だけは送らない（判断は utils/demoMode.ts の pinSetupStep・本番は従来どおり 'set-pin'）
  const setupStep = pinSetupStep(hasPin, pausedNow, demo);
  if (setupStep === 'set-pin') return <Navigate to="/set-pin" replace />;
  if (setupStep === 'wait') return null;

  // ② 期限切れ（既定 10 日）— 受保護画面かどうかに関係なく、まず変えてもらう
  if (pinExpired && !pausedNow && !location.pathname.toLowerCase().startsWith('/settings/pin')) {
    return <Navigate to="/settings/pin?expired=1" replace />;
  }

  // ③ 守る対象でなければ素通し
  if (!protectedNow) return <>{children}</>;

  // ③' デモ環境で PIN を持たない人は聞かない（答えられる PIN が無い。本番では常に false）
  if (demoSkipsPinPrompt(hasPin, demo)) return <>{children}</>;

  // ④ 停止中は素通し。ただし<b>方針画面だけは別</b>（上のコメント参照）
  if (pausedNow && !isPolicyScreen) return <>{children}</>;

  // ⑤ いまこの画面の鍵が開いているか。
  // ⚠️ パスの一致も見る（上の「画面が変わったら閉める」との二重の守り）。
  // 片方だけにすると、片方が壊れたときに黙って素通しになる。
  if (unlockedPath !== null && unlockedPath === currentPath) {
    return <>{children}</>;
  }

  // ⑥ 聞く。children は描画しない（データを取りに行かせない）
  return <PinPromptModal onSuccess={() => setUnlockedPath(currentPath)} onCancel={handleCancel} />;
}
