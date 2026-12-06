import { useT } from './Locale.jsx';
import { boardTransferCopy } from './boardTransfer.mjs';
import { AlertDialog } from './ui/AlertDialog.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';

const SendIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 3L10.5 13.5"/><path d="M21 3l-6.5 18-4-7.5L3 9.5z"/></svg>;
const BackIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/></svg>;
const ArrowIcon = () => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>;

// C-S5: confirm a card dropped on the other zone. The zone names are the board's own titles.
export function BoardTransferDialog({pending,error,close,confirm,locale='ja'}) {
  const t = useT();
  const copy=boardTransferCopy[locale]||boardTransferCopy.ja;
  const submit=pending.destination==='waiting';
  const action=copy[submit?'submit':'withdraw'];
  const zones={work:'現場作業中',waiting:pending.role==='office'?'受付・対応':'内場待ち'};
  const from=zones[submit?'work':'waiting'],to=zones[pending.destination];
  return <AlertDialog
    head={<><VisitChip visit={pending.visit} bare showDate/><LanguageButton/></>}
    title={error?copy.blocked:action.title}
    body={error?undefined:action.description}
    error={error||undefined}
    cancel={{label:error?copy.close:copy.cancel,onClick:close}}
    confirm={error?undefined:{label:action.action,icon:submit?<SendIcon/>:<BackIcon/>,onClick:confirm}}>
    <div className="c-transfer-route" role="group" aria-label={`${t(from)} → ${t(to)}`}><span>{t(from)}</span><ArrowIcon/><span data-to="">{t(to)}</span></div>
  </AlertDialog>;
}
