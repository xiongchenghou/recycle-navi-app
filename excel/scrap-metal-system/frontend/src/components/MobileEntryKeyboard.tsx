import { useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/useI18n';

interface Props {
  rootRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
}

/** Only appears when the visual viewport is actually reduced, not merely on focus.
 * Buttons commit through the inputs' existing blur handlers; never save or submit here. */
export default function MobileEntryKeyboard({ rootRef, enabled }: Props) {
  const { t } = useI18n();
  const [field, setField] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [bounds, setBounds] = useState({ top: 0, left: 0, width: 0, reduced: false });
  useEffect(() => {
    if (!enabled) return;
    const root = rootRef.current;
    const viewport = window.visualViewport;
    if (!root || !viewport) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const update = () => {
      const active = document.activeElement;
      const input = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && root.contains(active) ? active : null;
      setField(input);
      const reduced = viewport.scale === 1 && window.innerHeight - viewport.height > 120;
      setBounds({ top: viewport.offsetTop + viewport.height - 56, left: viewport.offsetLeft, width: viewport.width, reduced });
      if (input && reduced) {
        const rect = input.getBoundingClientRect();
        if (rect.bottom > viewport.offsetTop + viewport.height - 64 || rect.top < viewport.offsetTop + 8) {
          input.scrollIntoView({ block: 'center', behavior: 'auto' });
        }
      }
    };
    const afterBlur = () => { timer = setTimeout(update, 0); };
    root.addEventListener('focusin', update);
    root.addEventListener('focusout', afterBlur);
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    update();
    return () => {
      clearTimeout(timer);
      root.removeEventListener('focusin', update);
      root.removeEventListener('focusout', afterBlur);
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [enabled, rootRef]);

  if (!enabled || !field || !bounds.reduced) return null;
  const owner = field.closest('[data-mobile-editor]') ?? rootRef.current;
  const fields = [...(owner?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input:not(:disabled):not([type="hidden"]), textarea:not(:disabled)') ?? [])]
    .filter(el => el.getClientRects().length > 0 && el.type !== 'checkbox' && el.type !== 'radio');
  const index = fields.indexOf(field);
  const move = (direction: number) => fields[index + direction]?.focus();
  return createPortal(
    <div className="entry-keyboard-toolbar" role="toolbar" aria-label={t('slip.mobile.fieldNavigation')}
      style={{ top: bounds.top, left: bounds.left, width: bounds.width }}>
      <button type="button" disabled={index <= 0} onPointerDown={e => e.preventDefault()} onClick={() => move(-1)}>{t('slip.mobile.previousField')}</button>
      <button type="button" disabled={index < 0 || index >= fields.length - 1} onPointerDown={e => e.preventDefault()} onClick={() => move(1)}>{t('slip.mobile.nextField')}</button>
      <span>{Math.max(index + 1, 1)} / {fields.length}</span>
      <button type="button" onPointerDown={e => e.preventDefault()} onClick={() => field.blur()}>{t('slip.mobile.done')}</button>
    </div>, document.body,
  );
}
