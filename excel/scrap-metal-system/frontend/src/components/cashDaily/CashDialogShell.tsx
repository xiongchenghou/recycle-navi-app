import { useEffect, useRef, type ReactNode } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer, layerTokens } from '../../utils/layerStack';
import { isPlainEscape } from '../../utils/cashDailyDialogs';

interface Props {
  /** 層の帳簿（utils/layerStack）に載せる名前。Esc はこの層が最前面のときだけ閉じる */
  token: string;
  /** data-testid の頭（例 cash-dlg-1 → cash-dlg-1-total / -close / -done） */
  testId: string;
  /** 見出しの丸い番号（①②）。決算台は持たない */
  no?: string;
  title: string;
  /** 見出しの右の合計（今の値）。決算台は持たない（算式が見出しにある） */
  total?: string;
  /** m＝① 初期資金（860px）／l＝② 途中の出し入れ（1180px・高さ固定で中だけ送る）／xl＝決算台（2000px×1100px・PR3）。手機幅は全画面 */
  size: 'm' | 'l' | 'xl';
  /** 見出しの下の小さい算式（CashMiniFormula） */
  mini: ReactNode;
  /** 下の帯の左（保存の状態） */
  footerStatus?: ReactNode;
  /** 下の帯の中身を丸ごと差し替える（決算台の備考・「決算する」）。渡すと保存の状態と「完了」は出さない */
  footer?: ReactNode;
  /** 外（暗い所）を押したら閉じてよいか（utils/cashDailyDialogs の dialogBackdropCloses） */
  backdropCloses: boolean;
  /** 下の帯のすぐ上に出す一段（② の「記録していない入力があります」）。中身を送っても隠れない */
  alert?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

/** 開いている殻の層の名前（決算台・①・②）。焦点を引き戻すのは、自分より上に別の殻が無いときだけ */
const openShells = new Set<string>();
/** 自分より上に別の殻が載っていないか（② の「記録を追加」のような殻の中の層は数えない —— 自分の中なので引き戻してよい） */
function isTopShell(token: string): boolean {
  const tokens = layerTokens();
  const at = tokens.lastIndexOf(token);
  return at >= 0 && !tokens.slice(at + 1).some(x => openShells.has(x));
}

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/**
 * 現金日結 v4 PR2 の小窓の殻（D 草稿 v5）: 見出し（番号・名前・合計・小さい算式・×）／中身（送れる）／下の帯（保存の状態・「完了」）。
 * ui/Modal は層の帳簿を見ないので使わない —— ② は小窓の中に「記録を追加」の層を持ち、Esc 1 回で 2 段閉じてはいけない。
 * 閉じ方は 3 つとも見える所に置く（× ・「完了」・最前面なら Esc）。3 つとも onClose を呼ぶので、書きかけを守るのは呼び側（② は dialogCloseAction）。外を押して閉じるのは backdropCloses のときだけ。
 * 開いたら <code>[data-dialog-autofocus]</code> の中の最初の入力欄（無ければ ×）へ、閉じたら開く前の場所へ焦点を返す。Tab は小窓の中で回す。
 */
export default function CashDialogShell({ token, testId, no, title, total, size, mini, footerStatus, footer, backdropCloses, alert, onClose, children }: Props) {
  const { t } = useI18n();
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
  useLayer(token, true);
  useEffect(() => {
    openShells.add(token);
    return () => { openShells.delete(token); };
  }, [token]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = returnFocusRef.current;
    const first = dialog?.querySelector<HTMLElement>('[data-dialog-autofocus] input:not(:disabled)');
    (first ?? closeRef.current)?.focus({ preventScroll: true });
    return () => {
      if (previous?.isConnected && (!document.activeElement || document.activeElement === document.body || dialog?.contains(document.activeElement))) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isPlainEscape(e)) {
        if (isTopLayer(token)) onClose();
        return;
      }
      const dialog = dialogRef.current;
      if (e.key !== 'Tab' || e.defaultPrevented || !dialog) return;
      const target = e.target instanceof Element ? e.target : null;
      // 小窓の外（体・後ろの画面）に焦点が落ちていたら、小窓の頭へ戻す。別の小窓の中なら手を出さない。
      // 🔴 引き戻すのは最前面の窓だけ（PR3 で決算台の上に ①② が重なる。下の決算台が先に聞くと、焦点を覆いの後ろへ攫う）
      if (!target || !dialog.contains(target)) {
        if (!isTopShell(token)) return;
        if (target?.closest('[role="dialog"]')) return;
        e.preventDefault();
        closeRef.current?.focus();
        return;
      }
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(el => el.tabIndex >= 0 && !el.closest('[hidden], [aria-hidden="true"]'));
      const firstC = controls[0];
      const lastC = controls[controls.length - 1];
      if (!firstC) return;
      if (e.shiftKey && document.activeElement === firstC) { e.preventDefault(); lastC.focus(); }
      else if (!e.shiftKey && document.activeElement === lastC) { e.preventDefault(); firstC.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [token, onClose]);

  const sizeCls = size === 'xl'
    ? 'w-[min(2000px,97vw)] h-[min(1100px,95vh)]'
    : size === 'l'
      ? 'w-[min(1180px,96vw)] h-[min(820px,92vh)]'
      : 'w-[min(860px,96vw)]';
  return (
    <div role="presentation" data-testid={`${testId}-backdrop`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-2.5 max-sm:p-0"
      onMouseDown={e => { if (e.target === e.currentTarget && backdropCloses && isTopLayer(token)) onClose(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={no ? `${no} ${title}` : title} data-testid={testId}
        className={`flex max-h-full flex-col overflow-hidden rounded-2xl bg-surface-card text-content shadow-2xl ${sizeCls} max-sm:h-[100dvh] max-sm:w-screen max-sm:rounded-none`}>
        <header className="relative flex flex-wrap items-center gap-x-3.5 gap-y-2 border-b border-line px-4 py-2.5 max-sm:pr-14">
          <h2 className="flex min-w-0 items-center gap-2 text-[19px] font-bold">
            {no && <span aria-hidden="true" className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-blue-600 text-[13px] font-extrabold text-white">{no}</span>}
            <span className="min-w-0">{title}</span>
            {total !== undefined && <b className="tabular-nums" data-testid={`${testId}-total`}>{total}</b>}
          </h2>
          {mini}
          <button ref={closeRef} type="button" onClick={onClose} aria-label={t('cashDaily.b2d.close')} data-testid={`${testId}-close`}
            className="ml-auto grid h-9 w-9 flex-none place-items-center rounded-lg text-[22px] text-content-secondary hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 max-sm:absolute max-sm:right-2 max-sm:top-2">×</button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3.5">{children}</div>
        {alert}
        <footer className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line bg-surface-alt px-4 py-2.5">
          {footer ?? (
            <>
              {footerStatus}
              <span className="flex-1" />
              <button type="button" onClick={onClose} data-testid={`${testId}-done`}
                className="h-10 rounded-lg bg-blue-600 px-5 text-sm font-bold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">{t('cashDaily.dlg.done')}</button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
