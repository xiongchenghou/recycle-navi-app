import { Fragment, useEffect, useRef, useState } from 'react';
import Modal from '../ui/Modal';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { getApiErrorMessage } from '../../api/client';
import { quickRequirements, recordVisitVerification, type QuickRequirements, type QuickVerificationItem, type VisitVerificationFact } from '../../api/counterVisit';
import ReservedSlot from '../ui/ReservedSlot';
import { DateField } from '../ui';
import SelectField from '../ui/SelectField';
interface Props { customerId: number; companyName: string; companyAddress: string; plateNo: string; pcTabKey: string;
  operatorName: string; items: QuickVerificationItem[]; onSend: (verificationId?: string) => Promise<void>; onClose: () => void }
type Draft = Omit<VisitVerificationFact, 'outcome'> & { confirmed: boolean };
const blank = (name = '', address = '', who = ''): Draft => ({ subjectName: name, subjectAddress: address,
  method: 'DOCUMENT_PRESENTED', verifiedAt: '', verifiedBy: who, presentedToday: false, confirmed: false,
  evidence: { type: 'PAPER_RECORD_REF', paperLocation: '', paperRecordNo: '', copyComplete: false } });
export default function CorporateQuickDialog(p: Props) {
  const { t } = useI18n(); const sendingRef = useRef(false); const [requirements, setRequirements] = useState<QuickRequirements | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [company, setCompany] = useState(() => blank(p.companyName, p.companyAddress, p.operatorName));
  const [recipient, setRecipient] = useState(() => blank('', '', p.operatorName));
  const [verificationId, setVerificationId] = useState<string>();
  useEffect(() => {
    let live = true;
    setRequirements(null); setError('');
    void quickRequirements(p.customerId, p.items).then(r => { if (live) setRequirements(r); })
      .catch(e => { if (live) setError(getApiErrorMessage(e, t('counterQuick.checkFailed'))); });
    return () => { live = false; };
  }, [p.customerId, p.items, t]);
  const edit = (setter: typeof setCompany, change: Partial<Draft>) => { setter(old => ({ ...old, ...change })); setVerificationId(undefined); };
  const fieldset = (title: string, value: Draft, setter: typeof setCompany) => <fieldset disabled={busy} className="space-y-2 rounded-xl border border-line p-3">
    <legend className="px-2 font-semibold">{title}</legend>
    <div className="grid gap-2 md:grid-cols-2">
      <label>{t('counterQuick.subjectName')}<input required value={value.subjectName} onChange={e => edit(setter, { subjectName: e.target.value })} className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-content-heading focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60" /></label>
      <label>{t('counterQuick.subjectAddress')}<input required value={value.subjectAddress} onChange={e => edit(setter, { subjectAddress: e.target.value })} className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-content-heading focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60" /></label>
      <label>{t('counterQuick.method')}<SelectField value={value.method} onChange={e => edit(setter, { method: e.target.value as Draft['method'] })} className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-content-heading focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60"><option value="DOCUMENT_PRESENTED">{t('counterQuick.presentedMethod')}</option><option value="PAPER_RECORD">{t('counterQuick.priorMethod')}</option></SelectField></label>
      <label>{t('counterQuick.actualTime')}<DateField kind="datetime" required full size="l" disabled={busy} className="mt-1 flex" ariaLabel={t('counterQuick.actualTime')} value={value.verifiedAt} onChange={v => edit(setter, { verifiedAt: v })} /></label>
      <label>{t('counterQuick.actualVerifier')}<input required value={value.verifiedBy} onChange={e => edit(setter, { verifiedBy: e.target.value })} className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-content-heading focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60" /></label>
      <label>{t('counterQuick.expiry')}<DateField full size="l" disabled={busy} className="mt-1 flex" ariaLabel={t('counterQuick.expiry')} value={value.documentExpiresOn ?? ''} onChange={v => edit(setter, { documentExpiresOn: v || undefined })} /></label>
      <label>{t('counterQuick.paperLocation')}<input required value={value.evidence.paperLocation} onChange={e => edit(setter, { evidence: { ...value.evidence, paperLocation: e.target.value } })} className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-content-heading focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60" /></label>
      <label>{t('counterQuick.paperNumber')}<input required value={value.evidence.paperRecordNo} onChange={e => edit(setter, { evidence: { ...value.evidence, paperRecordNo: e.target.value } })} className="mt-1 block min-h-11 w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-content-heading focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 disabled:opacity-60" /></label>
    </div>
    <label className="flex items-center gap-2"><input type="checkbox" checked={value.presentedToday} onChange={e => edit(setter, { presentedToday: e.target.checked })} />{t('counterQuick.presentedToday')}</label>
    <label className="flex items-center gap-2"><input type="checkbox" required checked={value.evidence.copyComplete} onChange={e => edit(setter, { evidence: { ...value.evidence, copyComplete: e.target.checked } })} />{t('counterQuick.copyComplete')}</label>
    <label className="flex items-center gap-2"><input type="checkbox" required checked={value.confirmed} onChange={e => edit(setter, { confirmed: e.target.checked })} />{t('counterQuick.confirmActual')}</label>
  </fieldset>;
  const fact = (v: Draft): VisitVerificationFact => ({ subjectName: v.subjectName.trim(), subjectAddress: v.subjectAddress.trim(), method: v.method, verifiedAt: v.verifiedAt, verifiedBy: v.verifiedBy.trim(), documentExpiresOn: v.documentExpiresOn, presentedToday: v.presentedToday, evidence: { ...v.evidence, paperLocation: v.evidence.paperLocation.trim(), paperRecordNo: v.evidence.paperRecordNo.trim() }, outcome: 'CONFIRMED' });
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); if (sendingRef.current || !requirements || requirements.status === 'PENDING') return;
    sendingRef.current = true; setBusy(true); setError('');
    try {
      let id = verificationId;
      if (requirements.status === 'REQUIRED' && !id) {
        if (![company, recipient].every(v => v.confirmed && v.evidence.copyComplete && v.subjectName.trim() && v.subjectAddress.trim() && v.verifiedAt && v.verifiedBy.trim() && v.evidence.paperLocation.trim() && v.evidence.paperRecordNo.trim())) throw new Error(t('counterQuick.completeFacts'));
        if (requirements.theftApplicable && (!recipient.presentedToday || recipient.method !== 'DOCUMENT_PRESENTED' || !recipient.documentExpiresOn)) throw new Error(t('counterQuick.presentedRequired'));
        id = await recordVisitVerification({ customerId: p.customerId, pcTabKey: p.pcTabKey, plateNo: p.plateNo, company: fact(company), recipient: fact(recipient) });
        setVerificationId(id);
      }
      await p.onSend(id);
    } catch (e) { setError(getApiErrorMessage(e, e instanceof Error ? e.message : t('counterQuick.sendFailed'))); }
    finally { sendingRef.current = false; setBusy(false); }
  };
  const status = requirements?.status;
  const reasons = [requirements?.theftApplicable && 'counterQuick.reasonTheft', requirements?.antiqueApplicable && 'counterQuick.reasonAntique'].filter((k): k is string => !!k);
  const title = <span className="flex items-center gap-3">
    <span aria-hidden="true" className="flex h-11 w-11 flex-none items-center justify-center rounded-xl bg-blue-500/10 text-blue-600 dark:text-blue-300">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>
    </span>
    <span className="flex flex-col"><span className="text-xl leading-tight">{t('counterQuick.title')}</span><span className="text-[13px] font-medium text-content-tertiary">{t('counterQuick.subtitle')}</span></span>
  </span>;
  return <Modal title={title} ariaLabel={t('counterQuick.title')} onClose={() => { if (!busy) p.onClose(); }} maxWidth={status === 'REQUIRED' ? 'max-w-4xl' : 'max-w-[560px]'} mobileFull>
    <form onSubmit={e => { void send(e); }} className="flex flex-col gap-3 px-6 pb-5 pt-3" data-testid="quick-dialog">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] overflow-hidden rounded-xl border border-line" data-testid="quick-who">
        <div className="flex min-w-0 flex-col gap-0.5 px-3.5 py-2.5"><span className="text-xs font-bold text-content-tertiary">{t('counterQuick.company')}</span><b className="truncate text-[19px] text-content-heading">{p.companyName}</b></div>
        <div className="flex min-w-[120px] flex-col gap-0.5 border-l border-line px-3.5 py-2.5"><span className="text-xs font-bold text-content-tertiary">{t('counterQuick.plate')}</span><b className="whitespace-nowrap text-[19px] text-content-heading">{p.plateNo}</b></div>
      </div>
      {!requirements && !error && <p data-no-jump="replace" role="status" className="rounded-xl bg-surface-hover px-3.5 py-2.5 text-sm text-content-secondary">{t('counterQuick.checking')}</p>}
      {status === 'PENDING' && <p data-no-jump="replace" role="alert" className="rounded-xl bg-amber-500/15 px-3.5 py-2.5 text-sm text-amber-900 dark:text-amber-200" data-testid="quick-pending">{t('counterQuick.itemsPending')}</p>}
      {status === 'NOT_REQUIRED' && <div className="flex items-start gap-2.5 rounded-xl bg-emerald-500/15 px-3.5 py-2.5 text-sm text-emerald-800 dark:text-emerald-200" data-testid="quick-not-required">
        <span aria-hidden="true" className="text-base font-extrabold leading-snug">✓</span>
        <div><b className="block text-[15px]">{t('counterQuick.okTitle')}</b><span className="text-content-secondary">{t('counterQuick.okBody')}</span></div>
      </div>}
      {status === 'REQUIRED' && <>
        <div className="flex items-start gap-2.5 rounded-xl bg-amber-500/15 px-3.5 py-2.5 text-sm text-amber-900 dark:text-amber-200" data-testid="quick-required">
          <span aria-hidden="true" className="text-base font-extrabold leading-snug">!</span>
          <div><b className="block text-[15px]">{t('counterQuick.reqTitle')}</b>
            {reasons.length > 0 && <span className="flex flex-wrap"><span>{t('counterQuick.reqReason')}</span>{reasons.map((k, i) => <Fragment key={k}>{i > 0 && <span>{t('counterQuick.listSep')}</span>}<b>{t(k as TranslationKey)}</b></Fragment>)}</span>}
            <span className="text-content-secondary">{t('counterQuick.reqBody')}</span></div>
        </div>
        <div className="space-y-3">{fieldset(t('counterQuick.companyFact'), company, setCompany)}{fieldset(t('counterQuick.recipientFact'), recipient, setRecipient)}</div>
      </>}
      <div className="flex flex-wrap items-center gap-2 text-[13.5px] text-content-secondary" data-testid="quick-flow">
        <span>{t('counterQuick.flowLabel')}</span>
        {(['counterQuick.flowCompanyPlate', 'counterQuick.flowSign', 'counterQuick.flowConfirm'] as const).map((k, i) => <Fragment key={k}>
          {i > 0 && <span aria-hidden="true" className="text-content-tertiary">→</span>}
          <b className="whitespace-nowrap rounded-lg bg-surface-hover px-2.5 py-1 text-content-heading">{t(k)}</b>
        </Fragment>)}
      </div>
      <ReservedSlot heightClass="h-6">{error && <p data-no-jump="reserved" role="alert" className="text-red-600">{error}</p>}</ReservedSlot>
      <div className="sticky bottom-0 -mx-6 -mb-5 flex justify-end gap-2.5 border-t border-line bg-surface-card px-6 py-3"><button type="button" disabled={busy} onClick={p.onClose} className="min-h-11 rounded-[10px] border border-line px-5 py-2 font-bold text-content-heading hover:bg-surface-hover disabled:opacity-50">{t('ui.common.cancel')}</button><button type="submit" disabled={busy || !requirements || requirements.status === 'PENDING'} className="min-h-11 min-w-[200px] rounded-[10px] bg-blue-600 px-5 py-2 font-bold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50">{busy ? t('counterQuick.preparing') : t('counterQuick.send')}</button></div>
    </form>
  </Modal>;
}
