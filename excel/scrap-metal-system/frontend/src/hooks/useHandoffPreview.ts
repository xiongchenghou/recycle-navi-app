import { useEffect, useState } from 'react';
import { getCounterHandoffPreview } from '../api/counter';
import type { HandoffPreview } from '../utils/counterHandoffRoute';

/**
 * 「OCR へ渡す」を押す前に iPad の道を読む（裁定349〔仮番〕・大王 2026-12-06「像开盲盒」・D 草稿 ULHYW7Eg）。
 * 答えは後端の同じ判断（GET /counter/handoff-preview）。取れない間・失敗は null ＝ 釦は今までの字（止めない）。
 *
 * <p>読み直すのは: 客・回（テスト）が変わったとき、受付が終わったとき（読み直した写しで道が変わる）、
 * {@code revision} が進んだとき（主档の住所・電話を直した —— A 審査 c349: 直しても「住所なし」「電話なし」が残っていた）。</p>
 */
export function useHandoffPreview(
  customerId: number | null, testMode: boolean, sessionOpen: boolean, revision: number,
): HandoffPreview | null {
  const [preview, setPreview] = useState<HandoffPreview | null>(null);
  useEffect(() => {
    if (customerId == null || sessionOpen) return;
    const controller = new AbortController();
    // 同期の throw（取り出しの失敗等）も「判らない」へ倒す
    void Promise.resolve().then(() => getCounterHandoffPreview(customerId, testMode, controller.signal))
      .then(data => { if (!controller.signal.aborted) setPreview(data); })
      .catch(() => { if (!controller.signal.aborted) setPreview(null); });
    return () => controller.abort();
  }, [customerId, testMode, sessionOpen, revision]);
  return preview;
}
