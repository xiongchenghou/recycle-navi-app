import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Modal from '../ui/Modal';

function DetailsOverlay({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, []);
  return createPortal(<div className="entry-status-overlay">
    <Modal title={title} onClose={onClose} maxWidth="max-w-none" mobileFull>
      <div className="entry-status-details-body">{children}</div>
    </Modal>
  </div>, document.body);
}

/** Opening/closing is view-only; business acknowledgement remains an explicit child action. */
export default function EntryStatusDetails({ compact = false, title, summary, tone = 'running', testId, buttonClassName, hideSummary = false, buttonLabel, children }: {
  compact?: boolean; title: string; summary?: string; tone?: string; testId?: string; buttonClassName?: string; hideSummary?: boolean; buttonLabel?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!compact) return <>{children}</>;
  return <>
    <button type="button" className={buttonClassName ?? 'entry-status-button'} data-tone={tone} data-testid={testId}
      aria-label={title} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      title={summary ? `${title} · ${summary}` : title} onClick={() => setOpen(true)}>
      <strong>{buttonLabel ?? title}</strong>{summary && !hideSummary && <span>{summary}</span>}
    </button>
    {open && <DetailsOverlay title={title} onClose={() => setOpen(false)}><div id={id}>{children}</div></DetailsOverlay>}
  </>;
}
