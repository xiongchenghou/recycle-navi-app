import { Fragment } from 'react';
import { useT } from '../Locale.jsx';

export const OFFICE_STEPS = ['現場記録', '精算', '本人確認', '署名', '明細確認', '正式単・印刷', '付款'];

function Check() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>;
}

// Office progress (C-O6): display only. `current` is the 1-based step number; `open` lists earlier
// steps that are not finished yet (drawn with their number, not a tick — C-O10).
export function Stepper({ steps = OFFICE_STEPS, current, open = [] }) {
  const t = useT();
  return <div className="c-stepper">
    <nav aria-label={`${t('内場手続きの段階')} ${current} / ${steps.length}`}>
      <ol>{steps.map((step, index) => {
        const n = index + 1;
        const state = n === current ? 'current' : n < current && !open.includes(n) ? 'done' : 'todo';
        return <Fragment key={step}>
          {index > 0 && <li className="c-step-link" aria-hidden="true"/>}
          <li className="c-step" data-state={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="c-step-mark c-num" aria-hidden="true">{state === 'done' ? <Check/> : n}</span>
            <span>{t(step)}</span>{state === 'done' && <span className="c-sr">{t('（済）')}</span>}
          </li>
        </Fragment>;
      })}</ol>
    </nav>
  </div>;
}
