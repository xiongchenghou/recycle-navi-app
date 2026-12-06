import { useT } from './Locale.jsx';
import { JapanesePlate } from './JapanesePlate.jsx';
import { plateReminder } from './plateCompletion.mjs';
import { formatPlateNumber } from './plateNumber.mjs';
import { featureText, withFeatureFields } from './vehicleFeatures.mjs';
import { StateBar } from './ui/StateBar.jsx';
import { CalendarIcon, CheckIcon, ChevronRight, LockIcon, PencilIcon, PlusCircleIcon } from './ui/icons.jsx';
import './VisitIdentity.css';

// C-Detail identity card: plate · 来場 N 番 + state · feature · date · vehicle button · primary action.
// `action` is the screen's primary button; `reason` (read-only, C-F2b) is attached under the card and
// every disabled control points at it through aria-describedby=`reasonId`. `showVehicle={false}` (大秤 sequence,
// S3-Big-Sequence) leaves the vehicle button to the visit detail.
export function IdentityCard({ visit, role = 'field', editPlate, readOnly = false, reasonId, reason, reasonDetail, action, showVehicle = true }) {
  const t = useT();
  const serial = formatPlateNumber(visit.plate.number);
  const reminder = plateReminder(visit.plate);
  const feature = featureText(withFeatureFields(visit));
  let vehicle = null;
  if (readOnly) vehicle = <button type="button" className="c-identity-vehicle" disabled aria-label={t('車両情報を補う')} aria-describedby={reasonId}><LockIcon/><span>{t('車両情報 · 閲覧のみ')}</span></button>;
  else if (!serial) vehicle = null; // B12: the plate's own 車号を入れる marker is the entry.
  else if (reminder) vehicle = <button type="button" className="c-identity-vehicle" data-reminder="" onClick={() => editPlate(reminder.field)}><PlusCircleIcon/><span>{t(reminder.label)}{reminder.count > 1 && <> · {t('あと')} <span className="c-num">{reminder.count}</span> {t('項目')}</>}</span></button>;
  else vehicle = <button type="button" className="c-identity-vehicle" onClick={() => editPlate()}><span className="c-identity-vehicle-icon" aria-hidden="true"><PencilIcon size={22}/></span><span>{t('車両情報を編集')}</span><ChevronRight size={18}/></button>;
  return <section className="c-identity" aria-label={t(`来場 ${visit.callNumber} 番`)}>
    <div className="c-identity-row">
      <JapanesePlate plate={visit.plate} size="identity" onMissingNumber={readOnly ? undefined : () => editPlate('number')}/>
      <div className="c-identity-info">
        <div className="c-identity-call">
          <span className="c-identity-number"><span>{t('来場')}</span><span className="c-num">{visit.callNumber}</span><span>{t('番')}</span></span>
          <StateBar visit={visit} role={role} badge/>
          {visit.changedAfterHandoff && <span className="c-identity-flag">{t('修正あり')}</span>}
        </div>
        <div className="c-identity-feature">{t(feature || '車の特徴未入力')}</div>
        <div className="c-identity-date"><CalendarIcon/><span className="c-num">{visit.callDate}</span>{serial && !reminder && <><span aria-hidden="true">·</span><span className="c-identity-complete"><CheckIcon size={16}/>{t('車牌情報 入力済み')}</span></>}</div>
      </div>
      {showVehicle && vehicle}
      {action}
    </div>
    {reason && <div id={reasonId} className="c-identity-reason" role="status"><LockIcon/><strong>{t(reason)}</strong>{reasonDetail && <span>{t(reasonDetail)}</span>}</div>}
  </section>;
}
