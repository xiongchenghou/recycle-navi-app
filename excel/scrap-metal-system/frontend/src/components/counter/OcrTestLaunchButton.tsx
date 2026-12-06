import { useState } from 'react';
import { toast } from 'sonner';
import { listCounterShifts, openCounterShift } from '../../api/counter';
import {
  getCounterCredential, getCounterDeviceName, getCounterShiftMode, getCounterTerminalKey,
  saveCounterCredential, submitCounterCode,
} from '../../api/counterAgent';
import { chooseDispatchDevice, refreshCounterDispatch } from '../../stores/useCounterDeviceStore';
import { prepareOcrTest, readOcrTestLaunch, saveOcrTestLaunch } from '../../utils/ocrTestLaunch';
import { useI18n } from '../../i18n/useI18n';

/** OCR テストの窓は 1 枚だけ（名前付き）。2 回押しても同じ窓が前に出る */
const WINDOW_NAME = 'ocr-test';

/**
 * 開単の「更多」の「OCR テスト」（大王 2026-11-02）。段取りは `utils/ocrTestLaunch.ts`。
 * ここは窓を開く・閉じる・知らせるだけ。
 */
export default function OcrTestLaunchButton() {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  const launch = async () => {
    if (busy) return;
    // 🔴 クリックの同期の内に窓を開く（await の後だとポップアップとして止められる）。中身は段取りが済んでから入れる
    const win = window.open('', WINDOW_NAME, 'popup,width=1180,height=860');
    setBusy(true);
    try {
      const res = await prepareOcrTest({
        readLocal: () => ({
          terminalKey: getCounterTerminalKey(), credential: getCounterCredential(),
          mode: getCounterShiftMode(), deviceName: getCounterDeviceName(), launch: readOcrTestLaunch(),
        }),
        openShift: openCounterShift,
        listShifts: listCounterShifts,
        submitCode: submitCounterCode,
        saveCredential: saveCounterCredential,
        saveLaunch: saveOcrTestLaunch,
        chooseDevice: chooseDispatchDevice,
        refresh: refreshCounterDispatch,
      });
      if (!res.ok) {
        win?.close();
        toast.error(t(res.reason === 'PRODUCTION_TABLET' ? 'ocrTest.productionTablet' : 'ocrTest.failed'));
        return;
      }
      if (win) {
        win.location.href = '/counter';
        win.focus();
      } else {
        toast.warning(t('ocrTest.popupBlocked'));
        return;
      }
      toast.success(t('ocrTest.ready', { name: res.deviceName ?? '' }));
    } catch {
      win?.close();
      toast.error(t('ocrTest.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" data-testid="zone-ocr-test" title={t('ocrTest.hint')} disabled={busy}
      className="text-xs text-amber-700 underline disabled:opacity-50 dark:text-amber-300" onClick={() => void launch()}>
      {t('ocrTest.launch')}
    </button>
  );
}
