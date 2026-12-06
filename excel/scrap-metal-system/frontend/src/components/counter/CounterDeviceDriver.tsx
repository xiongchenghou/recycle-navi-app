import { useEffect } from 'react';
import { startCounterDeviceDriver } from '../../stores/useCounterDeviceStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { armChimeOnFirstGesture } from '../../utils/arrivalChime';
import { isCounterDevicePath } from '../../utils/counterDevicePath';

/**
 * この PC の既定 iPad が繋がっているかを追い続けるだけの、<b>何も描かない</b>常駐部品。
 *
 * <p>🔴 <b>置き場所は {@code App} の {@code BrowserRouter} と {@code PinGate} の外</b>。
 * 手本は {@code IdScanDriver} —— 中に置くと、頁を移った・施錠された、それだけで
 * 輪詢が張り直され、「iPad を開いたのに釦が灰色のまま」が起きる。</p>
 */
export default function CounterDeviceDriver(): null {
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  // /counter は設備資格だけを使う公開画面。古い操作員 JWT が残った iPad でも、操作員用の回一覧は取らない
  // （401 ではログアウトしないので、10 秒ごとの 401 が永久に続いていた・本番 10 日で 67,709 回）。
  useEffect(() => {
    if (!isAuthenticated || isCounterDevicePath(window.location.pathname)) return;
    return startCounterDeviceDriver();
  }, [isAuthenticated]);
  // 署名到着の音は、人が一度画面に触れるまでブラウザが鳴らさせない。最初の操作で起こしておく
  useEffect(() => armChimeOnFirstGesture(), []);
  return null;
}
