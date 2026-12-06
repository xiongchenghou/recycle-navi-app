import { useEffect, useId } from 'react';
import { useT } from '../Locale.jsx';

// Centred iOS alert (C-S5 / C-S6 / C-S7). `head` is the top row (visit chip + 言語), `children`
// sits between it and the title. Cancel takes the initial focus; Esc cancels. `error` is the inline
// reason the action cannot go ahead (role=alert); without `confirm` only the cancel button remains.
// `label` names the dialog itself (e.g. 来場取消の確認) when the title alone would not.
export function AlertDialog({ title, body, error, confirm, cancel, tone = 'action', head, label, children, dismissOnBackdrop = false }) {
  const t = useT();
  const titleId = useId(), bodyId = useId(), errorId = useId();
  useEffect(() => {
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); cancel.onClick(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cancel]);
  return <div className="c-alert-scrim" onClick={dismissOnBackdrop?event=>{if(event.target===event.currentTarget)cancel.onClick();}:undefined}>
    <div className="c-alert" role="alertdialog" aria-modal="true" aria-label={label ? t(label) : undefined} aria-labelledby={label ? undefined : titleId} aria-describedby={[body && bodyId, error && errorId].filter(Boolean).join(' ') || undefined}>
      {head && <div className="c-alert-head">{head}</div>}
      {children}
      <h2 id={titleId}>{t(title)}</h2>
      {body && <p id={bodyId}>{t(body)}</p>}
      {error && <p id={errorId} className="c-alert-error" role="alert">{t(error)}</p>}
      <div className="c-alert-actions">
        <button type="button" className="c-alert-cancel" autoFocus onClick={cancel.onClick}>{t(cancel.label ?? 'キャンセル')}</button>
        {confirm && <button type="button" className="c-alert-confirm" data-tone={tone} onClick={confirm.onClick} disabled={confirm.disabled}>{confirm.icon}<span>{t(confirm.label)}</span></button>}
      </div>
    </div>
  </div>;
}
