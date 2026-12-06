import { projectFieldReadings } from './fieldReadingOrder.mjs';
import { PencilSimple, Trash, ArrowRight } from '@phosphor-icons/react';
import { useT } from './Locale.jsx';
import { unitOf } from './catalog.mjs';
import { formatAmount } from './visitRecords.mjs';
import { demoMassAmounts, demoMassBound } from './demoMassAllocation.mjs';
import { MassReadingDetails } from './MassReadingDetails.jsx';
import './FieldDetailCards.css';

function GroupTotal({ row, visit }) {
  const t = useT(), unit = unitOf(row.name), totals = demoMassAmounts(visit, row);
  return <span className="b-group-total"><small>{row.weights.length} {t('回の計量')} · {t('実称合計')}</small>
    <strong>{formatAmount(totals.gross, unit)} <span>{t(unit)}</span></strong>
    {unit === 'kg' && totals.deduction > 0 && <small className="b-group-net">{t('控除')} {formatAmount(totals.deduction, unit)} kg · {t('正味')} {formatAmount(totals.net, unit)} kg</small>}
  </span>;
}

function ReadingFields({ row, visit, index, open, openMass, readOnly }) {
  const t = useT(), unit = unitOf(row.name);
  const { gross, deduction, net } = demoMassAmounts(visit, row, index);
  const allocated = Boolean(visit.massAllocations?.[row.readingIds?.[index]]);
  const edit = target => open(row, index, { target });
  return <div className="b-reading-fields" data-reading-index={index} data-reading-id={row.readingIds?.[index] || undefined}>
    <button type="button" className="b-field-value" onClick={() => edit('weight')} aria-label={`${t(row.name)} ${index + 1} ${t('回')} ${t(readOnly ? '確認' : '実称を修正')}`}>
      <small>{t(unit === 'kg' ? '実称' : '数量')}</small>
      <strong>{formatAmount(gross, unit)} <span>{t(unit)}</span></strong>
      <span className="b-field-edit">{readOnly ? t('確認') : <PencilSimple size={18}/>}</span>
    </button>
    {unit === 'kg' && <>
      <button type="button" className="b-field-value b-field-deduction" disabled={readOnly && !deduction} onClick={() => allocated && openMass && !readOnly ? openMass({sourceReadingId:row.readingIds[index],kind:'garbage'}) : edit('deduction')} aria-label={`${t(row.name)} ${index + 1} ${t('回')} ${t('控除')}`}>
        <small>{t('控除')}</small>
        {deduction ? <strong>{formatAmount(deduction, unit)} <span>kg</span></strong> : <span className="b-optional">{t(readOnly ? '入力なし' : '控除を入力')}</span>}
        {!readOnly && <PencilSimple className="b-field-edit" size={18}/>}
      </button>
      <output className="b-field-net"><small>{t('正味')}</small><strong>{formatAmount(net, unit)} <span>kg</span></strong></output>
    </>}
  </div>;
}

// A card is a product grouping, not an aggregate reading to overwrite. Multi-reading
// groups keep the original indices and the existing whole-product deletion confirmation.
export function FieldDetailCards({ visit, openDraft, discardDraft, openEdit, openMass, removeItem, requestReadingRemoval, canRequestReadingRemoval, readOnly = false, design }) {
  const t = useT(), items = visit.items || [], drafts = visit.fieldDraftReadings || [];
  if(design === 'fifth') return <FifthDetailCards {...{visit,openDraft,discardDraft,openEdit,openMass,removeItem,requestReadingRemoval,canRequestReadingRemoval,readOnly}}/>;
  if (!items.length && !drafts.length) return <div className="b-detail-empty"><strong>{t('まだ品目はありません。')}</strong><span>{t('品目または重量を入力してください。')}</span></div>;
  return <ul className="b-detail-cards" aria-label={t('品目・重量')} data-visit-id={visit.id}>
    {items.map((row, index) => <li className="b-detail-card" key={`${row.name}-${index}`} data-recorded-name={row.name}>
      <span className="b-detail-number" aria-label={t('明細')}>{index + 1}</span>
      {row.weights.length === 1 ? <>
        <button type="button" className="b-field-name" onClick={() => openEdit(row, 0, { choose: !readOnly })}><small>{t('品目')}</small><strong>{t(row.name)}</strong><span className="b-field-edit">{readOnly ? t('確認') : <PencilSimple size={18}/>}</span></button>
        <ReadingFields row={row} visit={visit} index={0} open={openEdit} openMass={openMass} readOnly={readOnly}/>
        {openMass && unitOf(row.name)==='kg' && row.readingIds?.[0] && <button type="button" className="b-field-allocation" disabled={readOnly} onClick={()=>openMass({sourceReadingId:row.readingIds[0],kind:'garbage'})}>{t('控除・分出')}</button>}
        {openMass && visit.massAllocations?.[row.readingIds?.[0]] && <details className="b-allocation-expand"><summary>{t('控除・分出の履歴')}</summary><MassReadingDetails visit={visit} readingId={row.readingIds[0]} open={openMass} readOnly={readOnly}/></details>}
      </> : <details className="b-reading-group">
        <summary><span className="b-group-name"><small>{t('品目')}</small><strong>{t(row.name)}</strong></span><GroupTotal row={row} visit={visit}/><span className="b-group-action">{t('計量を選ぶ')}<ArrowRight size={18}/></span></summary>
        {row.weights.map((_, readingIndex) => <div className="b-group-reading" key={readingIndex}>
          <button type="button" className="b-reading-label" onClick={() => openEdit(row, readingIndex, { choose: !readOnly })}>{t(`${readingIndex + 1} 回目`)}<span>{t(readOnly ? '確認' : '品目を変える')}</span></button>
          <ReadingFields row={row} visit={visit} index={readingIndex} open={openEdit} openMass={openMass} readOnly={readOnly}/>
          {openMass && unitOf(row.name)==='kg' && row.readingIds?.[readingIndex] && <button type="button" className="b-field-allocation" disabled={readOnly} onClick={()=>openMass({sourceReadingId:row.readingIds[readingIndex],kind:'garbage'})}>{t('控除・分出')}</button>}
          {openMass && visit.massAllocations?.[row.readingIds?.[readingIndex]] && <details className="b-allocation-expand"><summary>{t('控除・分出の履歴')}</summary><MassReadingDetails visit={visit} readingId={row.readingIds[readingIndex]} open={openMass} readOnly={readOnly}/></details>}
        </div>)}
      </details>}
      {!readOnly && <button type="button" className="b-field-delete" aria-label={t(`${row.name} を削除`)} onClick={() => removeItem(row)}><Trash size={20}/><span>{t('削除')}</span></button>}
    </li>)}
    {drafts.map((row, index) => <li className="b-detail-card b-detail-draft" key={row.id} data-draft-id={row.id}>
      <span className="b-detail-number" aria-label={t('明細')}>{items.length + index + 1}</span>
      <button type="button" className={`b-field-name ${!row.name && !readOnly ? 'b-missing' : ''}`} data-missing={!row.name && !readOnly ? 'item' : undefined} disabled={readOnly} onClick={() => openDraft(row.id, 'item')}>
        <small>{t('品目')}</small><strong>{t(row.name || (readOnly ? '品目未選択' : '品目を選ぶ'))}</strong>{!readOnly && (!row.name ? <ArrowRight size={22}/> : <PencilSimple className="b-field-edit" size={18}/>)}
      </button>
      <div className="b-reading-fields">
        <button type="button" className={`b-field-value ${row.weight === '' && !readOnly ? 'b-missing' : ''}`} data-missing={row.weight === '' && !readOnly ? 'weight' : undefined} disabled={readOnly} onClick={() => openDraft(row.id, 'weight')}>
          <small>{t(row.name && unitOf(row.name) !== 'kg' ? '数量' : '実称')}</small>
          <strong>{row.weight === '' ? t(readOnly ? '重量未入力' : row.name && unitOf(row.name) !== 'kg' ? '数量を入力' : '重量を入力') : <>{row.weight} <span>{t(row.name ? unitOf(row.name) : '単位未選択')}</span></>}</strong>
          {!readOnly && (row.weight === '' ? <ArrowRight size={22}/> : <PencilSimple className="b-field-edit" size={18}/>)}
        </button>
        {row.deduction !== '' && <span className="b-draft-deduction"><small>{t('控除')}</small><strong>{row.deduction} {row.name && unitOf(row.name) === 'kg' ? 'kg' : ''}</strong></span>}
      </div>
      {!readOnly && <button type="button" className="b-field-delete" aria-label={`${t(row.name || '明細')} ${items.length + index + 1} ${t('取り消し')}`} onClick={() => discardDraft(row)}><Trash size={20}/><span>{t('取り消し')}</span></button>}
    </li>)}
  </ul>;
}

function FifthReading({visit,row,index,openEdit,openMass,readOnly}) {
  const t=useT(),unit=unitOf(row.name),id=row.readingIds?.[index],ledger=visit.massAllocations?.[id];
  const amounts=demoMassAmounts(visit,row,index),bound=Boolean(id&&demoMassBound(visit,id));
  const hasAdjustment=unit==='kg' && (amounts.deduction>0 || Boolean(ledger));
  return <div className="b-fifth-reading" data-reading-id={id||undefined} data-reading-index={index}>
    <div className="b-fifth-reading-values" data-adjusted={hasAdjustment||undefined}>
      {hasAdjustment ? <>
        {!bound ? <button type="button" className="b-fifth-gross" aria-label={`${t(row.name)} ${index+1} ${t('回')} ${t(readOnly?'確認':'実称を修正')}`} onClick={()=>openEdit(row,index,{target:'weight'})}><span className="b-fifth-field-label">{t('実称')}</span><span className="b-fifth-amount"><strong>{formatAmount(amounts.gross,unit)}</strong> {t(unit)}</span></button>
          : <span className="b-fifth-gross"><span className="b-fifth-field-label">{t('実称')}</span><span className="b-fifth-amount"><strong>{formatAmount(amounts.gross,unit)}</strong> {t(unit)}</span></span>}
        {!ledger ? <button type="button" className="b-fifth-deduct" aria-label={`${t(row.name)} ${index+1} ${t('回')} ${t('控除を変更')}`} disabled={readOnly} onClick={()=>openEdit(row,index,{target:'deduction'})}><span className="b-fifth-field-label">{t('控除')}</span><span className="b-fifth-amount"><b>{formatAmount(amounts.deduction,unit)}</b> {t(unit)}</span></button>
          : <span className="b-fifth-deduct"><span className="b-fifth-field-label">{t('控除')}</span><span className="b-fifth-amount"><b>{formatAmount(amounts.deduction,unit)}</b> {t(unit)}</span></span>}
        <output className="b-fifth-net"><span className="b-fifth-field-label">{t('正味')}</span><span className="b-fifth-amount"><strong>{formatAmount(amounts.net,unit)}</strong> {t(unit)}</span></output>
      </>
        : <button type="button" className="b-fifth-gross" aria-label={`${t(row.name)} ${index+1} ${t('回')} ${t(readOnly?'確認':'実称を修正')}`} onClick={()=>openEdit(row,index,{target:'weight'})}>{t(unit==='kg'?'実称':'数量')} <strong>{formatAmount(amounts.gross,unit)}</strong> {t(unit)}</button>}
      {!hasAdjustment && unit==='kg' && <button type="button" disabled={readOnly} className="b-fifth-deduct" onClick={()=>openEdit(row,index,{target:'deduction'})}>{t('控除')}</button>}
    </div>
    {openMass && unit==='kg' && id && <details className="b-fifth-more"><summary aria-label={`${t(row.name)} ${index+1} ${t('回')} ${t('控除・分出')}`}>{t('控除・分出')}</summary>
      <MassReadingDetails visit={visit} readingId={id} open={openMass} readOnly={readOnly}/>
    </details>}
  </div>;
}

function FifthDetailCards({visit,openDraft,discardDraft,openEdit,openMass,removeItem,requestReadingRemoval,canRequestReadingRemoval,readOnly}) {
  const t=useT(), entries=projectFieldReadings(visit);
  return <ul className="b-detail-cards b-fifth-table" data-layout="fifth" aria-label={t('品目・重量')} data-visit-id={visit.id}>
    {entries.map(entry=>{
      const {row,ordinal}=entry;
      if(entry.kind==='recorded') {
        const grouped=row.weights.length>1;
        const intent=entry.id?{visitId:visit.id,readingId:entry.id}:null;
        const singleRemoval=Boolean(intent&&typeof requestReadingRemoval==='function');
        return <li className="b-detail-card b-fifth-row" data-recorded-name={row.name} data-display-reading-id={entry.id||undefined} key={entry.key}>
          <span className="b-detail-number" aria-label={t('明細')}>{ordinal}</span>
          <button type="button" className="b-fifth-name" aria-label={`${t('品目')} ${t(row.name)} ${ordinal}`} onClick={()=>openEdit(row,entry.index,{choose:!readOnly})} disabled={Boolean(entry.id&&demoMassBound(visit,entry.id))}>{t(row.name)}</button>
          <FifthReading {...{visit,row,openEdit,openMass,readOnly}} index={entry.index}/>
          {!readOnly&&(singleRemoval||entry.firstForProduct)&&<div className="b-fifth-actions">
            {entry.firstForProduct&&(!singleRemoval||grouped)&&<button type="button" className="b-field-delete" data-remove-scope="product" data-grouped={grouped?"true":undefined} aria-label={grouped?`${t(row.name)}: ${t('この品目の全計量を削除')} (${row.weights.length})`:t(`${row.name} を削除`)} onClick={()=>removeItem(row)}>{grouped?`${t('この品目の全計量を削除')} (${row.weights.length})`:t('削除')}</button>}
            {singleRemoval&&<button type="button" className="b-field-delete b-reading-delete" data-remove-scope="reading" aria-label={`${t(row.name)} ${t('明細')} ${ordinal} ${t('削除')}`} disabled={!canRequestReadingRemoval?.(intent)||Boolean(demoMassBound(visit,entry.id))} onClick={()=>requestReadingRemoval(intent)}>{t('削除')}</button>}
          </div>}
        </li>;
      }
      return <li className="b-detail-card b-fifth-row" data-draft-id={row.id} data-display-reading-id={row.id} key={entry.key}>
        <span className="b-detail-number" aria-label={t('明細')}>{ordinal}</span>
        <button type="button" className={`b-fifth-name ${!row.name&&!readOnly?'b-missing':''}`} data-missing={!row.name&&!readOnly?'item':undefined} disabled={readOnly} onClick={()=>openDraft(row.id,'item')}>{t(row.name||(readOnly?'品目未選択':'品目を選ぶ'))}</button>
        <div className="b-fifth-reading"><button type="button" className={`b-fifth-gross ${row.weight===''&&!readOnly?'b-missing':''}`} data-missing={row.weight===''&&!readOnly?'weight':undefined} disabled={readOnly} onClick={()=>openDraft(row.id,'weight')}>
          {row.weight===''?t(readOnly?'重量未入力':row.name&&unitOf(row.name)!=='kg'?'数量を入力':'重量を入力'):<>{t(row.name&&unitOf(row.name)!=='kg'?'数量':'実称')} <strong>{row.weight}</strong> {t(row.name?unitOf(row.name):'単位未選択')}</>}
        </button>{row.deduction!==''&&<span>{t('控除')} {row.deduction} {row.name&&unitOf(row.name)==='kg'?'kg':''}</span>}</div>
        {!readOnly&&<button type="button" className="b-field-delete" data-remove-scope="draft" aria-label={`${t(row.name||'明細')} ${ordinal} ${t('削除')}`} onClick={()=>discardDraft(row)}>{t('削除')}</button>}
      </li>;
    })}
  </ul>;
}
