import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { isTopLayer } from '../../utils/layerStack';
import FieldDialogLayer from './FieldDialogLayer';
import { useIpadKeyLabel } from '../../hooks/useIpadKeyLabel';
import { useOrderShortcutStore } from '../../stores/useOrderShortcutStore';
import { ipadKeyLabel } from '../../utils/orderShortcuts';

/**
 * 外場へ戻してあるのに「戻すを取り消す」が届かないときの赤い「署名なしで強制印刷」（D 草稿 v2 b〜c・大王 10-19 問答卡）。
 * 帯の上（band）と印刷釦の位置（bar・「署名なしで強制印刷 F8」）の 2 か所に同じ動作で出す。
 * 押すと確認の窓（中央）。🔴 既定の焦点は「キャンセル」（Enter の誤押しで刷らない）・Esc もキャンセル。
 * 出す・出さないは呼び手（utils/fieldLaunch の fieldReturnStuckOf）。車番・顧客名が空なら灰色で押せない（裁定 92 と同じ）。
 */
export default function FieldReturnForcePrint({ variant, onConfirm, disabled = false, needsInput = false, f8 = false }: {
  variant: 'band' | 'bar';
  onConfirm: () => void;
  /** 印刷中など一時的に押せない */
  disabled?: boolean;
  /** 車番か顧客名が空 —— 灰色で押せない */
  needsInput?: boolean;
  /** このタブが前に出ている間、F8 をこの釦へ向ける（焦点を置くだけ・刷らない） */
  f8?: boolean;
}) {
  const { t } = useI18n();
  const ipadKey = useIpadKeyLabel();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const off = disabled || needsInput;
  const layer = `field:forcePrint:${variant}`;
  useEffect(() => { if (off) setOpen(false); }, [off]);
  useEffect(() => {
    if (!f8) return undefined;
    // 他の F8（署名の受け取り・印刷待ちへ跳ぶ）より先に受ける。押しても刷らない —— 焦点を置くだけ（草稿 v2 b）
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F8' || e.isComposing || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
      // 大秤 ON の開単頁では F8 は読み取り（裁定 228）。この釦は押して使う
      const { bindings, gate } = useOrderShortcutStore.getState();
      if (ipadKeyLabel(bindings, gate) !== 'F8') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      button.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [f8]);

  const face = needsInput
    ? 'cursor-not-allowed bg-[#c7ccd1] text-white'
    : 'bg-[#d70015] text-white hover:bg-[#b80012] disabled:opacity-40';
  const size = variant === 'bar'
    ? 'h-11 rounded-[10px] px-[18px] text-[15px] font-extrabold'
    : 'h-[34px] rounded-lg px-3 text-[13px] font-bold';
  return (
    <>
      <button ref={button} type="button" disabled={off} data-field-force-print={variant}
        title={needsInput ? t('slip.forcePrint.needsInput') : undefined}
        onClick={() => setOpen(true)}
        className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap ${size} ${face}`}>
        {t('field.band.forcePrint')}
        {variant === 'bar' && ipadKey === 'F8' && <span className="tabular-nums">F8</span>}
      </button>
      <FieldDialogLayer token={layer} isOpen={open} onClose={() => setOpen(false)} />
      {open && <FieldForcePrintConfirm layer={layer} onCancel={() => setOpen(false)} onConfirm={() => { setOpen(false); if (!off) onConfirm(); }} />}
    </>
  );
}

/** 確認の窓（草稿 v2 c）。焦点は「キャンセル」 */
export function FieldForcePrintConfirm({ layer, onCancel, onConfirm }: { layer?: string; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  useEffect(() => { cancel.current?.focus(); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || (layer && !isTopLayer(layer))) return;   // 上に別の層があればそちらが先
      e.stopPropagation();
      onCancelRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [layer]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35" role="dialog" aria-modal="true" aria-labelledby="field-force-print-title"
      data-field-force-print-confirm>
      <div className="flex w-[min(520px,92vw)] flex-col gap-2.5 rounded-[14px] bg-white p-[18px] text-left text-gray-900 shadow-xl dark:bg-gray-900 dark:text-gray-100">
        <h2 id="field-force-print-title" className="m-0 text-[18px] font-bold text-[#d70015] dark:text-[#ff6b6b]">{t('field.band.forceTitle')}</h2>
        <ul className="m-0 list-disc pl-5 text-[14px] leading-6">
          <li>{t('field.band.forceLine1')}</li>
          <li>{t('field.band.forceLine2')}</li>
          <li>{t('field.band.forceLine3')}</li>
        </ul>
        <div className="flex flex-wrap justify-end gap-2.5">
          <button ref={cancel} type="button" onClick={onCancel} data-field-force-print-cancel
            className="h-[42px] rounded-lg border border-gray-300 bg-white px-4 text-[14px] font-bold text-gray-900 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100">
            {t('field.band.cancel')}
          </button>
          <button type="button" onClick={onConfirm} data-field-force-print-go
            className="h-11 rounded-[10px] bg-[#d70015] px-[18px] text-[15px] font-extrabold text-white hover:bg-[#b80012]">
            {t('field.band.forceGo')}
          </button>
        </div>
      </div>
    </div>
  );
}
