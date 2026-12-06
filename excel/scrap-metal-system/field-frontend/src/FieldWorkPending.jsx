import { FieldLiveNotice } from './FieldLiveCompact.jsx';
import { liveCopy } from './FieldLiveCopy.mjs';

// What the person sees while a visit is being created, a work is being opened, or either could not complete. Plain sentences and the
// shared answer bar (check / resend / give up); never an old page, never identifiers.
export function FieldWorkPending({ work, notice, actions, locale = 'ja', onBack }) {
  const t = liveCopy[locale] || liveCopy.ja;
  const busy = work.status === 'creating' || work.status === 'loading';
  const line = work.status === 'creating' ? t.workCreating : work.status === 'loading' ? t.workLoading : work.status === 'create-unknown' ? '' : t.workOpenFailed;
  return <main className="c-detail live-pending" data-work-pending={work.status} lang={locale === 'zh' ? 'zh-Hans' : locale}>
    {notice.kind !== 'ready' && notice.kind !== 'pending' && <FieldLiveNotice notice={notice} locale={locale} actions={actions.status}/>}
    {line && <p className="live-pending-line" role="status">{line}</p>}
    {!busy && typeof onBack === 'function' && <button type="button" className="c-field-home-back" data-pending-back="true" onClick={onBack}>← {t.workBack}</button>}
  </main>;
}
