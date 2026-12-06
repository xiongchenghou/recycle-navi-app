import { useCallback, useEffect, useState } from 'react';

/**
 * 「カメラの案内を押して試し直した」印（#1565・裁定 268〔仮番〕）。画面の「係員がご案内します。このままお待ちください」と
 * 声 p07_again が同じ印を読む。
 *
 * <p>🔴 印は<b>読み取りの頁に居る間だけ</b>生きる。頁を離れたら消す —— 残すと、同じ受付で読み取りへ戻った客に
 * 最初から「お待ちください」を言い、試す機会を奪う。受付が替われば（session id が違えば）印は効かない。</p>
 */
export function useScanPageCameraRetried(onScanPage: boolean, sessionId: string | null): { retried: boolean; markRetried: () => void } {
  const [retriedFor, setRetriedFor] = useState<string | null>(null);
  useEffect(() => { if (!onScanPage) setRetriedFor(null); }, [onScanPage]);
  const markRetried = useCallback(() => { if (sessionId) setRetriedFor(sessionId); }, [sessionId]);
  return { retried: onScanPage && sessionId != null && retriedFor === sessionId, markRetried };
}
