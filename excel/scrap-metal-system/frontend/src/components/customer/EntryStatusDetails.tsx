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
export default function EntryStatusDetails({ compact = false, title, summary, tone = 'running', testId, buttonClassName, hideSummary = false, buttonLabel, takeover, children }: {
  compact?: boolean; title: string; summary?: string; tone?: string; testId?: string; buttonClassName?: string; hideSummary?: boolean; buttonLabel?: string;
  /** 同じ枠に別の釦を出す間だけ渡す（行を足さず、周りを動かさない・裁定 111）。`compact` のときだけ効く */
  takeover?: { label: ReactNode; title: string; testId: string; disabled: boolean; onClick: () => void } | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!compact) return <>{children}</>;
  if (takeover && !open) return <button type="button" className={buttonClassName ?? 'entry-status-button'} data-tone="action"
    data-testid={takeover.testId} title={takeover.title} disabled={takeover.disabled} onClick={takeover.onClick}>{takeover.label}</button>;
  return <>
    <button type="button" className={buttonClassName ?? 'entry-status-button'} data-tone={tone} data-testid={testId}
      aria-label={title} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      title={summary ? `${title} · ${summary}` : title} onClick={() => setOpen(true)}>
      <strong>{buttonLabel ?? title}</strong>{summary && !hideSummary && <span>{summary}</span>}
    </button>
    {open && <DetailsOverlay title={title} onClose={() => setOpen(false)}><div id={id}>{children}</div></DetailsOverlay>}
  </>;
}
