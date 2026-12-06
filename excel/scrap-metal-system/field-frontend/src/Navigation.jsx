import { localeLang, localeNames, useLocale } from './Locale.jsx';
import { allowedLocales } from './i18n.mjs';
import { useBubbleSize } from './BubbleSize.jsx';
import { useEffect, useRef } from 'react';
import { CheckIcon, ChevronRight, CloseIcon } from './ui/icons.jsx';

const sizes = [['small', '小'], ['medium', '中'], ['large', '大']];
const roles = [['field', '外場'], ['office', '内場']];

function MenuIcon() {
  return <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>;
}
function DoneIcon() {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.2l2.6 2.6 5-5.2"/></svg>;
}
// Selected pill of a choice row (language / card size / role): blue with a check, never colour alone.
function Choice({ pressed, onClick, lang, children }) {
  return <button type="button" className="c-menu-choice" aria-pressed={pressed} lang={lang} onClick={onClick}>{pressed && <CheckIcon size={20}/>}<span>{children}</span></button>;
}

// C-S1: right sheet over the dimmed board. A native modal <dialog> keeps focus inside and makes
// the board inert; tapping the dim area or Esc closes it. The role switch is demo-only and lives
// in the デモ専用 group (and the demo bar of C-S4), never as a normal menu item.
export function Navigation({ role, setRole, openPage, openSettings, openRequest=0 }) {
  const { locale, select, t } = useLocale();
  const { size, changeSize } = useBubbleSize();
  const dialog = useRef(null);
  useEffect(() => () => dialog.current?.close(), []);
  useEffect(()=>{if(openRequest)dialog.current?.showModal();},[openRequest]);
  const close = () => dialog.current.close();
  const choose = action => { close(); action(); };
  return <>
    <button className="navigation-toggle" aria-label={t('メニューを開く')} aria-haspopup="dialog" onClick={() => dialog.current.showModal()}><MenuIcon/></button>
    <dialog ref={dialog} className="c-menu" aria-label={t('メニュー')} onClick={event => { if (event.target === dialog.current) close(); }}>
      <div className="c-menu-sheet">
        <header className="c-menu-head">
          <h2>{t('メニュー')}</h2>
          <button type="button" className="c-menu-close" autoFocus aria-label={t('メニューを閉じる')} onClick={close}><CloseIcon size={22}/></button>
        </header>
        <section className="c-menu-group" aria-label={t('言語')}>
          <h3>{t('言語')}</h3>
          <div className="c-menu-grid">{allowedLocales(role).map(value =>
            <Choice key={value} lang={localeLang(value)} pressed={locale === value} onClick={() => choose(() => select(value))}>{localeNames[value]}</Choice>)}
          </div>
        </section>
        <button type="button" className="c-menu-row c-menu-card" onClick={() => choose(() => openPage('completed'))}>
          <span className="c-menu-row-icon"><DoneIcon/></span><span className="c-menu-row-label">{t('完了した来場')}</span><ChevronRight size={20}/>
        </button>
        <fieldset className="c-menu-group">
          <legend>{t('表示カードのサイズ')}</legend>
          <div className="c-menu-sizes">{sizes.map(([value, label]) =>
            <Choice key={value} pressed={size === value} onClick={() => changeSize(value)}>{t(label)}</Choice>)}
          </div>
          <p>{t('この端末に保存 · 変更すると配置を整えます')}</p>
        </fieldset>
        <section className="c-menu-group" aria-label={t('デモ専用')}>
          <h3><span className="c-demo-badge">{t('デモ専用')}</span></h3>
          <div className="c-menu-card">
            <div className="c-menu-role" role="group" aria-label={t('役割')}>
              <span>{t('役割')}</span>
              {roles.map(([value, label]) => <Choice key={value} pressed={role === value} onClick={() => choose(() => setRole(value))}>{t(label)}</Choice>)}
            </div>
            <button type="button" className="c-menu-row" onClick={() => choose(openSettings)}><span className="c-menu-row-label">{t('デモ設定')}</span><ChevronRight size={20}/></button>
          </div>
        </section>
        <p className="c-menu-foot"><b>{t('作業連携システム')}</b>{' · '}{t('画面プロトタイプ · 実接続なし')}</p>
      </div>
    </dialog>
  </>;
}
