import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { localeLang, localeNames, useLocale } from '../Locale.jsx';
import { allowedLocales } from '../i18n.mjs';

function Globe() {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17"/><path d="M12 3.5c2.4 2.4 3.6 5.2 3.6 8.5s-1.2 6.1-3.6 8.5c-2.4-2.4-3.6-5.2-3.6-8.5s1.2-6.1 3.6-8.5z"/></svg>;
}
function Check() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>;
}

// 「言語」 button with the C-S2 popover (light scrim, arrow under the button). Choosing a language
// or tapping outside closes it; whatever is being typed stays as it is.
export function LanguageButton() {
  const { role, locale, select, t } = useLocale();
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const button = useRef(null), menu = useRef(null);
  const close = () => { setOpen(false); setPlace(null); button.current?.focus(); };
  useLayoutEffect(() => {
    if (!open) return;
    const r = button.current.getBoundingClientRect();
    setPlace({ top: r.bottom + 10, right: Math.max(8, innerWidth - r.right), arrow: r.width / 2 - 8 });
  }, [open]);
  // Focus the current language once the popover is placed (a hidden popover cannot take focus).
  useEffect(() => { if (open && place) menu.current?.querySelector('[aria-checked="true"]')?.focus(); }, [open, place]);
  const onMenuKey = event => {
    const items = [...menu.current.querySelectorAll('[role=menuitemradio]')];
    const at = items.indexOf(document.activeElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }
  };
  return <>
    <button ref={button} type="button" className="c-lang-button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}><Globe/><span>{t('言語')}</span></button>
    {open && createPortal(<>
      <div className="c-popover-scrim" aria-hidden="true" onClick={close}/>
      <div className="c-popover" style={place ? { top: place.top, right: place.right } : { visibility: 'hidden' }} onKeyDown={onMenuKey}>
        <span className="c-popover-arrow" aria-hidden="true" style={{ right: place?.arrow ?? 42 }}/>
        <div ref={menu} className="c-popover-menu" role="menu" aria-label={t('言語')}>
          <div className="c-popover-items">{allowedLocales(role).map(value =>
            <button key={value} type="button" role="menuitemradio" aria-checked={locale === value} lang={localeLang(value)} className="c-lang-item" onClick={() => { select(value); close(); }}>
              <span className="c-lang-check" aria-hidden="true">{locale === value && <Check/>}</span><span>{localeNames[value]}</span>
            </button>)}
          </div>
          <p className="c-popover-note">{t('入力中の内容はそのまま残ります。')}</p>
        </div>
      </div>
    </>, document.body)}
  </>;
}
