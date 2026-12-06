import { useT } from './Locale.jsx';
import { demoMassReading } from './demoMassAllocation.mjs';
import './MassReadingDetails.css';

export function MassReadingDetails({ visit, readingId, open, readOnly = false }) {
  const t = useT(), ledger = visit.massAllocations?.[readingId];
  const view = ledger ? demoMassReading(visit, readingId) : null;
  return <div className="b-mass-details" data-mass-source={readingId}>
    {view && <>
      <div className="b-mass-balance"><span>{t('原実称')} <b>{view.grossRaw}</b> kg</span>
        <span>{t('ゴミ控除')} <b>{view.garbageDecimal}</b> kg</span>
        <span>{t('材料分出')} <b>{view.recoverableDecimal}</b> kg</span>
        <strong>{t('元品目の正味')} <b>{view.originalNetDecimal}</b> kg</strong></div>
      <ul className="b-mass-entries">{view.entries.map(entry => <li key={entry.entryId} data-allocation-entry={entry.entryId}>
        <span>{t(entry.kind === 'garbage' ? 'ゴミ控除' : '材料分出')}{entry.kind === 'recoverable' && <> → {t(entry.productId.slice('demo-name:'.length))}</>} <b>{entry.amountRaw}</b> kg</span>
        <button type="button" disabled={readOnly} onClick={() => open({ sourceReadingId: readingId, entryId: entry.entryId })}>{t('この項目を修正')}</button>
      </li>)}</ul>
      {view.children.map(child => <div className="b-mass-child" key={child.id} data-derived-reading-id={child.id} data-derived-measured={String(child.measured)}>
        <span>{t('分出先')} <strong>{t(child.name)}</strong></span><b>{child.amountRaw} kg</b>
        <small>{t(child.measured ? '既存の計量と関連付け済み・二重加算なし' : '元の計量から分出・新しい実称ではありません')}</small>
      </div>)}
      <details className="b-mass-history"><summary>{t('控除・分出の履歴')}</summary><ol>{view.history.filter((entry, index, rows) => rows.findIndex(row => row.eventId === entry.eventId) === index).map(entry => <li key={entry.eventId}>
        {t(entry.kind === 'garbage' ? 'ゴミ控除' : '材料分出')} {entry.kind === 'recoverable' && t(entry.productId.slice('demo-name:'.length))} · {entry.amountRaw} kg · {t(entry.supersedes ? '修正' : '追加')}
      </li>)}</ol></details>
    </>}
    {!readOnly && <div className="b-mass-actions">
      <button type="button" onClick={() => open({ sourceReadingId: readingId, kind: 'garbage' })}>{t('ゴミ控除を追加')}</button>
      <button type="button" onClick={() => open({ sourceReadingId: readingId, kind: 'recoverable' })}>{t('材料を分ける')}</button>
    </div>}
  </div>;
}
