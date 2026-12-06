import {useRef} from 'react';
import {useT} from './Locale.jsx';
import {formatPlateNumber} from './plateNumber.mjs';
import {LanguageButton} from './ui/LanguageButton.jsx';
import {featureText,withFeatureFields} from './vehicleFeatures.mjs';
import './FieldWorkflowFifth.css';

// The compact approved toolbar retains the visit/date, quick interruption,
// language, history and cancellation without the previous large vehicle card.
export function FieldWorkflowHeader({visit,back,newArrival,editPlate,history,cancel,cancelDisabled,reason,settings}) {
  const t=useT(),menu=useRef(null);
  const feature=featureText(withFeatureFields(visit));
  const run=action=>()=>{menu.current?.removeAttribute('open');action?.();};
  return <header className="b-flow-header">
    <div className="b-flow-back"><button type="button" aria-label={t(back.label)} onClick={back.onClick}>‹</button><span>{t('来場')} <b>{visit.callNumber}</b><small>{visit.callDate}</small></span></div>
    <h1>{t('計量業務')}</h1>
    <div className="b-flow-header-right"><button type="button" className="b-flow-vehicle" aria-label={t('車牌を補足')} onClick={editPlate}><small>{t('車番')}</small><strong>{formatPlateNumber(visit.plate.number)||t('未入力')}</strong></button>
      <details ref={menu} className="b-flow-menu"><summary aria-label={t('操作メニュー')}>☰</summary><div>
        <button type="button" onClick={run(newArrival)}>{t('新しい来場')}</button>
        {history&&<button type="button" onClick={run(history)}>{t('計量・修正履歴')}</button>}
        <LanguageButton/>
        {settings&&<button type="button" onClick={run(settings)}>{t('メニューを開く')}</button>}
        {cancel&&<button type="button" disabled={cancelDisabled} onClick={run(cancel)}>{t('取り消し')}</button>}
        <small>{t(visit.status)}{feature&&<> · {t(feature)}</>}{reason&&<> · {t(reason)}</>}</small>
      </div></details>
    </div>
  </header>;
}
