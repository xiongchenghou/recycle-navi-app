import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { demoApi } from '../../api/demo';
import { getApiErrorMessage } from '../../api/client';
import { useDemoMode } from '../../hooks/useDemoMode';
import { useI18n } from '../../i18n/useI18n';
import { canDemoTestScan } from '../../utils/demoMode';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';

/**
 * 「仮スキャン（デモ）」（演示套件・2026-12-09）。スキャナーが使えない時、受付中の iPad に架空の証明書を 1 枚読ませる。
 *
 * <p>置き場は客人確認の区の「更多」（「OCR へ渡す」の隣の ▾）—— 主釦の枠へ足すと区の幅・高さが変わる（裁定 111）。
 * デモ環境・受付中だけ描く。後端 {@code POST /demo/test-scan} もデモ以外は 404。快捷键 {@code demoTestScan}（裁定 234・既定なし）。</p>
 */
export default function DemoTestScanButton({ sessionId, active }: { sessionId: string | null | undefined; active: boolean }) {
  const demo = useDemoMode();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const show = canDemoTestScan(demo, sessionId);

  const run = async () => {
    if (!show || busy || !sessionId) return;
    setBusy(true);
    try {
      await demoApi.testScan(sessionId);
      toast.success(t('demo.testScanDone'));
    } catch (e) { toast.error(getApiErrorMessage(e)); }
    finally { setBusy(false); }
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    if (!active) return;
    const onShortcut = (e: Event) => { if ((e as CustomEvent).detail === 'demoTestScan') void runRef.current(); };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, [active]);

  if (!show) return null;
  return (
    <button type="button" data-testid="demo-test-scan" title={t('demo.testScanHint')} disabled={busy}
      className="text-xs text-blue-700 underline disabled:opacity-50 dark:text-blue-300 max-md:min-h-touch"
      onClick={() => { void run(); }}>{t('demo.testScan')}</button>
  );
}
