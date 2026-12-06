import { useEffect, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';

/**
 * 🔴 最高指示 111 の「④ 等齐再画」（大王 2026-10-23・D 窓で対照稿 https://claude.ai/artifact/RDAVrCqomfHB2fhhyfQcRZ を見て直答）。
 *
 * 頁・弾窓を開いた直後、首屏に要る要求（警告を出すかどうかを決める要求も含む）が<b>全部</b>返るまで
 * 真の頁と同じ形の灰色の骨架（`skeleton`）を出し、揃ったら一度で中身へ換える。半分だけ先に画かない。
 * - `settled` が一度でも真になったら以後は中身を出し続ける（後の再読込で骨架へ戻すと見ていた内容が消える。
 *   表示後の局部的な再読込で出る警告は `LoadNoticeSlot` で場所を取る）
 * - `resetKey` が変わったら最初からやり直す（「再読み込み」で頁ごと骨架へ戻すとき）
 * - 2 秒を超えたら骨架の左上に小さく「読み込み中…」を重ねる（absolute なので骨架の形は変わらない）
 * - 失敗も「返った」に数える。失敗の表示は中身の側で、警告と同じ場所に出す（頁が跳ねない）
 */
export default function LoadGate({ settled, skeleton, children, resetKey, slowMs = 2000, testId }: {
  settled: boolean;
  skeleton: ReactNode;
  children: ReactNode;
  resetKey?: unknown;
  slowMs?: number;
  testId?: string;
}) {
  const { t } = useI18n();
  const [done, setDone] = useState(settled);
  const [slow, setSlow] = useState(false);
  const [gateKey, setGateKey] = useState(resetKey);

  // resetKey の変化は描画中に判定する（useEffect だと換わった 1 フレームだけ旧い中身が出てから骨架へ落ちる・A 査読 #1058）。
  // React の「描画中に state を合わせる」型: 同じ描画で骨架を返す。
  const keyChanged = gateKey !== resetKey;
  if (keyChanged) {
    setGateKey(resetKey);
    setDone(settled);
    setSlow(false);
  } else if (settled && !done) {
    setDone(true);
  }
  const shown = keyChanged ? settled : done || settled;

  useEffect(() => {
    if (done) return undefined;
    const timer = window.setTimeout(() => setSlow(true), slowMs);
    return () => window.clearTimeout(timer);
  }, [done, slowMs, resetKey]);

  if (shown) return <>{children}</>;
  return (
    <div className="relative" data-load-gate="skeleton" data-testid={testId} aria-busy="true">
      {skeleton}
      {slow && (
        <span role="status" data-no-jump="float" data-load-gate-slow=""
          className="pointer-events-none absolute left-3 top-2 text-xs text-content-secondary">
          {t('ui.loadGate.slow')}
        </span>
      )}
    </div>
  );
}
