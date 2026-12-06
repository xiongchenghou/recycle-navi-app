import { translate, resolveLocale } from '../i18n';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 印刷ダイアログの「実際のサイズ」案内の toast。画面の案内であって紙の内容ではないので、言語設定に従う。
 * 🔴 ここに分けてある理由: `printPdf.ts`（客が受け取る紙）は i18n を import してはいけない
 * （`businessOutputIsolation.guard.test.ts`）。案内の文だけをこの別モジュールが持つ。
 */
export function showActualSizeToast(): void {
  import('sonner').then(({ toast }) =>
    toast.info(translate(resolveLocale(useLayoutStore.getState().locale), 'printPdf.actualSizeHint'), { duration: 10000 }),
  );
}
