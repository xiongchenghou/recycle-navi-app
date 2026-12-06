import { useT } from '../Locale.jsx';
import { JapanesePlate } from '../JapanesePlate.jsx';
import { callLabel } from '../visitCallNumber.mjs';

// 来場 N 番 (+ date) (+ chip plate). Pill in toolbars; `bare` inside dialogs (C-S5/S6/S7).
// `activeField` marks the plate field being edited (C-V4〜V7 toolbars).
export function VisitChip({ visit, showDate = false, showPlate = true, bare = false, activeField }) {
  const t = useT();
  return <div role="group" aria-label={t(callLabel(visit))} className="c-visit-chip" data-pill={bare ? undefined : ''} data-plate={showPlate ? '' : undefined}>
    <span className="c-visit-chip-call"><span>{t('来場')}</span><span className="c-num">{visit.callNumber}</span>{t('番') && <span>{t('番')}</span>}</span>
    {showDate && <span className="c-visit-chip-date c-num">{visit.callDate}</span>}
    {showPlate && <JapanesePlate plate={visit.plate} size="chip" activeField={activeField}/>}
  </div>;
}
