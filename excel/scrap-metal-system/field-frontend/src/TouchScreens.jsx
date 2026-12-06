import { useT } from './Locale.jsx';
import { FieldDetailCards } from './FieldDetailCards.jsx';
import { FieldMassTotals } from './FieldMassTotals.jsx';
import { MassAllocationEditor } from './MassAllocationEditor.jsx';
import { FieldStartChoice } from './FieldStartChoice.jsx';
import { FieldWorkflowHeader } from './FieldWorkflowHeader.jsx';
import { useEffect, useRef, useState } from 'react';
import { ENTRY_TRANSITION_GUARD_MS, shouldIgnoreEntryTransitionClick } from './fieldEntryNavigation.mjs';
import { ReadingEditor, RecordHistory } from './ReadingEditor.jsx';
import { SmallDeduction, DeductionSummary } from './SmallDeduction.jsx';
import { FieldHomeP10 } from './BubbleBoard.jsx';
import { CatalogPicker } from './CatalogPicker.jsx';
import { unitOf } from './catalog.mjs';
import { formatPlateNumber } from './plateNumber.mjs';
import { editBlockedReason, formatAmount, itemReadings, nextReading, unitTotals } from './visitRecords.mjs';
import { detailRowAction } from './rowActions.mjs';
import { NavBar } from './ui/NavBar.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { Keypad } from './ui/Keypad.jsx';
import { WeightReadout } from './ui/WeightReadout.jsx';
import { OfflineBanner } from './ui/OfflineBanner.jsx';
import { QuickNewButton } from './ui/QuickReturn.jsx';
import { boardTapResumes, fieldResume } from './returnPoint.mjs';
import { BigDetailBlock, BigTotals } from './BigScaleScreens.jsx';
import { AddItemIcon, AlertIcon, CalendarIcon, ChevronDown, ChevronRight, ChevronUp, InfoIcon, LockIcon, ScaleIcon, TrashIcon } from './ui/icons.jsx';

const weightOf = row => row.weights.reduce((sum, value) => sum + Number(value), 0);
export const REASON_ID = 'field-readonly-reason';
export const Weight = ({ value, unit, size }) => { const t = useT(); return <span className="c-weight" data-size={size}><span className="c-num">{formatAmount(value, unit)}</span> {t(unit)}</span>; };
export function Totals({ items, prefix = '合計' }) {
  const t = useT();
  return <div className="c-list-total">{prefix && `${t(prefix)} `}<span className="c-num">{items.length}</span> {t('品目')}{unitTotals(items).map(({ unit, total }) => <span key={unit}> · <span className="c-num">{formatAmount(total, unit)}</span> {t(unit)}</span>)}</div>;
}

export function FieldDraftList({drafts=[],open,discard,readOnly=false,numberOffset=0}) {
  const t=useT();
  if(!drafts.length)return null;
  return <section className="c-field-drafts" aria-label={t('未入力明細')}><h2>{t('未入力明細')}</h2>
    <ul className="c-list">{drafts.map((row,index)=><li className="c-item-row c-draft-row" key={row.id} data-draft-id={row.id}>
      <span className="c-row-number" aria-label={t('明細')}>{numberOffset+index+1}</span>
      <div className="c-draft-fields">
        <button type="button" className="c-draft-entry" disabled={readOnly} onClick={()=>open(row.id,'item')}>
          <strong>{t(row.name||'品目未選択')}</strong><span className="c-draft-action"><AddItemIcon size={18}/>{t('品目を選ぶ')}<ChevronRight/></span>
        </button>
        <button type="button" className="c-draft-entry" disabled={readOnly} onClick={()=>open(row.id,'weight')}>
          <strong>{row.weight===''?t('重量未入力'):row.weight}{row.weight!==''&&<> <small>{t(row.name?unitOf(row.name):'単位未選択')}</small></>}</strong>
          {row.deduction!==''&&<small>{t('控除')} {row.deduction}</small>}<span className="c-draft-action"><ScaleIcon size={18}/>{t('重量を入れる')}<ChevronRight/></span>
        </button>
      </div>
      {discard&&!readOnly&&<button type="button" className="c-draft-cancel" onClick={()=>discard(row)}>{t('取り消し')}</button>}
    </li>)}</ul>
  </section>;
}
function DeleteButton({ row, readOnly, onClick }) {
  const t = useT();
  return <button type="button" className="c-row-delete" disabled={readOnly} aria-describedby={readOnly ? REASON_ID : undefined} aria-label={t(`${row.name} を削除`)} onClick={onClick}>{readOnly ? <LockIcon size={15}/> : <TrashIcon/>}{t('削除')}</button>;
}
// C4 (Task 17), field C-Detail only: full-height red column, 108 wide, separated by a divider. Never
// rendered read-only — the caller only mounts it when `detailRowAction` says the row is deletable.
function SplitDeleteButton({ row, onClick }) {
  const t = useT();
  return <button type="button" className="c-row-delete-split" aria-label={t(`${row.name} を削除`)} onClick={onClick}><TrashIcon size={22}/><span>{t('削除')}</span></button>;
}

// Readings of one item, listed in place (C-F2c detail / C-F5 records). Each opens its own correction.
function ReadingList({ row, id, open, readOnly, variant }) {
  const t = useT();
  const unit = unitOf(row.name);
  const readings = itemReadings(row).map(reading => {
    const label = `${t(`${reading.number} 回目`)} ${formatAmount(reading.weight, unit)} ${t(unit)}（${t(reading.recorder)}）${t(readOnly ? 'を確認' : 'を修正')}`;
    return <button key={reading.number} type="button" className="c-reading" aria-label={label} onClick={() => open(row, reading.number - 1)}>
      {variant === 'detail'
        ? <><span className="c-reading-chip c-num">{t(`${reading.number} 回目`)}</span><span className="c-reading-by">{t(reading.recorder)}</span></>
        : <span className="c-reading-text"><strong>{t(`${reading.number} 回目`)}</strong><small>{t(reading.recorder)}</small></span>}
      <span><Weight value={reading.weight} unit={unit} size="m"/><DeductionSummary row={row} index={reading.number - 1}/></span>
      {variant === 'detail' ? <span className="c-reading-go" aria-hidden="true">{t(readOnly ? '確認' : '修正')}<ChevronRight/></span>
        : <span className="c-item-go" aria-hidden="true">{t(readOnly ? '確認' : '修正')}<ChevronRight/></span>}
    </button>;
  });
  if (variant !== 'detail') return <div id={id} className="c-readings">{readings}</div>;
  return <div id={id} className="c-readings-group" role="group" aria-label={t('修正する回を選んでください')}>
    <p>{t(readOnly ? '確認する回を選んでください' : '修正する回を選んでください')}</p>
    <div className="c-readings">{readings}</div>
  </div>;
}

// C-Detail item row: one reading → the correction screen; several → expand in place (C-F2c).
// Also the office detail (C-O2). `variant="split"` (Task 17 / C4, field C-Detail only — 0 ruled
// 09-26 the office stays as-is) swaps the inline pill delete for a full-height, 108-wide red
// column separated by a divider; office keeps this exact legacy markup unchanged.
export function DetailRow({ row, expanded, toggle, open, readOnly, remove, variant, number }) {
  const t = useT();
  const multi = row.weights.length > 1, isOpen = multi && expanded;
  const id = `readings-${row.name}`;
  if (variant === 'split') {
    const action = detailRowAction(row, readOnly);
    const unit = unitOf(row.name);
    // Built from individually translated tokens (like ReadingList's `label` below), never by
    // wrapping the whole interpolated string in t() — the item name and count stay raw per token.
    const editLabel = action === 'choose'
      ? `${t(row.name)}、${t('計量')} ${row.weights.length} ${t('回')}、${t(readOnly ? '確認する回を選んでください' : '修正する回を選んでください')}`
      : `${t(row.name)} ${formatAmount(weightOf(row), unit)} ${t(unit)} ${t(action === 'edit' ? 'を修正' : 'を確認')}`;
    return <li className="c-item-row" data-split="" data-open={isOpen ? '' : undefined}>
      <div className="c-item-split">
        <button type="button" className="c-item-editzone" aria-label={editLabel} aria-expanded={multi ? isOpen : undefined} aria-controls={isOpen ? id : undefined} onClick={() => multi ? toggle(row.name) : open(row, 0)}>
          {number!=null&&<span className="c-row-number" aria-label={t('明細')}>{number}</span>}
          <span className="c-item-name"><strong>{t(row.name)}</strong>{multi && <small>{t(`${row.weights.length} 回の合計 · タップで回を選ぶ`)}</small>}<DeductionSummary row={row}/></span>
          <Weight value={weightOf(row)} unit={unit}/>
          {isOpen ? <span className="c-item-close" aria-hidden="true">{t('閉じる')}<ChevronUp/></span>
            : action === 'choose' ? <span className="c-item-count" aria-hidden="true">{row.weights.length} {t('回')}<ChevronRight/></span>
            : action === 'edit' ? <span className="c-item-go" aria-hidden="true">{t('修正')}<ChevronRight/></span>
            : <span className="c-item-view" aria-hidden="true">{t('確認')}<ChevronRight/></span>}
        </button>
        {action !== 'readonly' && <><div className="c-row-divider" aria-hidden="true"/><SplitDeleteButton row={row} onClick={() => remove(row)}/></>}
      </div>
      {isOpen && <ReadingList row={row} id={id} open={open} readOnly={readOnly} variant="detail"/>}
    </li>;
  }
  return <li className="c-item-row" data-open={isOpen ? '' : undefined}>
    <div className="c-item-line">
      <button type="button" className="c-item-main" aria-expanded={multi ? isOpen : undefined} aria-controls={isOpen ? id : undefined} onClick={() => multi ? toggle(row.name) : open(row, 0)}>
        <span className="c-item-name"><strong>{t(row.name)}</strong>{multi && <small>{t(`${row.weights.length} 回の合計`)}</small>}<DeductionSummary row={row}/></span>
        <Weight value={weightOf(row)} unit={unitOf(row.name)}/>
        {isOpen ? <span className="c-item-close">{t('閉じる')}<ChevronUp/></span>
          : <span className="c-item-go">{t(readOnly ? '確認' : '修正')}{multi ? <ChevronDown/> : <ChevronRight/>}</span>}
      </button>
      <DeleteButton row={row} readOnly={readOnly} onClick={() => remove(row)}/>
    </div>
    {isOpen && <ReadingList row={row} id={id} open={open} readOnly={readOnly} variant="detail"/>}
  </li>;
}

// `note` is the grey second line of C-O2's 重量を入れる.
export function RailButton({ icon, label, note, onClick, readOnly, tint }) {
  const t = useT();
  return <button type="button" className="c-rail-button" data-tint={tint ? '' : undefined} disabled={readOnly} aria-describedby={readOnly ? REASON_ID : undefined} onClick={onClick}>
    <span className="c-rail-icon">{icon}</span>
    <span className="c-rail-label"><span>{t(label)}</span>{readOnly ? <small>{t('閲覧のみ')}</small> : note && <small data-note="">{t(note)}</small>}</span>
    {readOnly ? <LockIcon size={20}/> : <ChevronRight size={20}/>}
  </button>;
}

// H2-Quick: `quickNew(place)` leaves this page half-done for a new visit; `resume` ({board, page, editing})
// is App's request to show the board or to come back to such a place; `quickReturn` is the board's return pill.
export function TouchField({ recovery, openNavigation, saveMassEntry, preserveCurrentReading, inputTarget = 'weight', setInputTarget, deduction = '', setDeduction, openDraftReading, startNewReading, discardDraft, actionError, requestTransfer, active, bubbles, activeId, select, create, editPlate, item, setItem, weight, setWeight, record, handoff, done, offline, correctReading, editBlocked, fieldReadOnly, blockedReason, removeBubble, canRemoveBubble, removeItem, requestReadingRemoval, canRequestReadingRemoval, quickNew, resume, resumed, quickReturn }) {
  const t = useT();
  const [page, setPage] = useState('home');
  const [board, setBoard] = useState(true);
  const [positions, setPositions] = useState({});
  const [expanded, setExpanded] = useState('');
  const [editing, setEditing] = useState(null);
  const [massEditing, setMassEditing] = useState(null);
  const [saveError, setSaveError] = useState('');
  const detailClickGuard = useRef({ blockedUntil: 0, pressedTarget: null });
  useEffect(() => { setPage('home'); setExpanded(''); setEditing(null); setMassEditing(null); }, [activeId]);
  useEffect(() => { setSaveError(''); setExpanded(''); }, [page]);
  // Declared after the activeId reset so that, when both change together, the resumed place wins.
  useEffect(() => {
    if (!resume) return;
    setBoard(resume.board);
    if (!resume.board) { const target = fieldResume(resume); setPage(target.page); setEditing(target.editing || null); }
    resumed();
  }, [resume]);
  const reason = blockedReason || editBlockedReason({ fieldReadOnly, editBlocked });
  const openEdit = (row, index, options = {}) => setEditing({ sourceName: row.name, index, originalWeight: row.weights[index], expectedItems: JSON.stringify(active.items), ...options });
  const toggle = name => setExpanded(value => value === name ? '' : name);
  const returnAfterEntry = () => {
    detailClickGuard.current = { blockedUntil: Date.now() + ENTRY_TRANSITION_GUARD_MS, pressedTarget: null };
    setPage('home');
  };
  const leaveWeight = () => {
    const result=preserveCurrentReading?.();
    if(!result?.ok){setSaveError(result?.error||'入力内容を保持しています。現在の明細を確認してください。');return;}
    returnAfterEntry();
  };
  const captureDetailPointerDown = event => {
    detailClickGuard.current = { ...detailClickGuard.current, pressedTarget: event.target };
  };
  const clearDetailPointer = () => {
    detailClickGuard.current = { ...detailClickGuard.current, pressedTarget: null };
  };
  const captureDetailClick = event => {
    const { blockedUntil, pressedTarget } = detailClickGuard.current;
    clearDetailPointer();
    if (shouldIgnoreEntryTransitionClick(event.detail, blockedUntil, Date.now(), pressedTarget === event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const saveAndContinue = () => {
    const result=record();setSaveError(result.error||'');
    if(!result.ok)return;
    // record already clears the local draft. Reusing startNewReading in this
    // React batch would still see the previous closure and recreate that reading.
    setInputTarget('weight');setPage('weight');
  };
  const openDraft=(id,page)=>{if(openDraftReading?.(id))setPage(page);};
  const newReading = nextPage => {
    const result = startNewReading?.();
    if (result && !result.ok) { setSaveError(result.error); return; }
    setSaveError(''); setPage(nextPage);
  };
  const chip = <VisitChip visit={active}/>;
  // C-S2 / G2: the field full-screen input steps carry the same 言語 button as the other full-screen forms.
  const back = { label: '戻る', onClick: () => page==='weight'?leaveWeight():setPage('home') };
  const leave = place => quickNew({ page, ...place });
  const plus = <QuickNewButton onClick={() => leave({})}/>;
  const workflowHeader = home => <FieldWorkflowHeader settings={openNavigation} visit={active} back={home?{label:'作業一覧へ戻る',onClick:()=>setBoard(true)}:back} newArrival={()=>leave({})} editPlate={()=>editPlate('number',page)} history={()=>setPage('records')} cancel={()=>removeBubble(active)} cancelDisabled={!canRemoveBubble(active)} reason={reason}/>;
  const editor = editing && <ReadingEditor design="b" key={JSON.stringify(editing)} edit={editing} visit={active} save={correctReading} close={() => setEditing(null)} readOnlyReason={reason} quickNew={draft => leave({ editing: { ...editing, draft } })}/>;

  if (board) return <>
    {offline && <OfflineBanner/>}
    <FieldHomeP10 recovery={recovery} actionError={actionError} requestTransfer={requestTransfer} removeBubble={removeBubble} canRemoveBubble={canRemoveBubble} bubbles={bubbles} create={create} positions={positions} setPositions={setPositions} quickReturn={quickReturn}
      open={id => { if (boardTapResumes(quickReturn, id)) { quickReturn.go(); return; } select(id); setBoard(false); setPage('home'); }}/>
  </>;

  if (page === 'item') return <main className="c-subpage" data-flow="fifth" aria-label={t('品目を選ぶ')}>
    {workflowHeader(false)}
    {offline && <OfflineBanner/>}
    {saveError&&<p className="c-inline-error" role="alert">{t(saveError)}</p>}
    <h2 className="b-flow-title"><span>2</span>{t('品目を選ぶ')}</h2>
    <CatalogPicker design="fifth" visit={active} selected={item || undefined} select={name => { const result=record({name});setSaveError(result.error||'');if(result.ok)returnAfterEntry(); }}/>
  </main>;

  if (page === 'weight') {
    const unit = item ? unitOf(item) : '', isWeight = !item || unit === 'kg', next = nextReading(active.items, item, weight);
    const target = item && unit === 'kg' ? inputTarget : 'weight';
    const input = target === 'deduction' ? deduction : weight;
    const setInput = value => { setSaveError(''); (target === 'deduction' ? setDeduction : setWeight)(value); };
    return <main className="c-subpage" data-flow="fifth" aria-label={t(isWeight ? '重量を入れる' : '数量を入れる')}>
      {workflowHeader(false)}
      {offline && <OfflineBanner/>}
      <h2 className="b-flow-title"><span>3</span>{t(isWeight ? '重量を入力' : '数量を入力')}</h2>
      <div className="c-entry-body">
        <section className="c-entry-main" aria-label={t(item || '品目は後から選べます')}>
          <output className="c-entry-value" data-editing="" aria-label={`${t(`${next.number} 回目`)} ${t(target === 'deduction' ? '控除' : '実称')} ${input || '0'} ${t(unit || '単位未選択')}`}>
            <span className="c-reading-chip c-num" data-tone="action">{t(`${next.number} 回目`)}</span>
            {target === 'deduction' && <span>{t('粉塵・ゴミの控除')}</span>}
            <WeightReadout text={input || '0'} unit={t(unit || '単位未選択')} empty={!input}/>
          </output>
          {item ? <div className="c-weight-item">
            <div className="c-weight-item-head"><h2>{t(item)}</h2><span className="c-unit">{t(unit)}</span><button type="button" className="c-weight-change" onClick={() => setPage('item')}>{t('品目を変える')}</button></div>
          </div> : <button type="button" className="c-weight-pick" onClick={() => setPage('item')}><AddItemIcon size={24}/><span>{t('品目は後から選べます')}</span><ChevronRight size={20}/></button>}
          {item && unit === 'kg' && <SmallDeduction weight={weight} deduction={deduction}
            setDeduction={value => { setSaveError(''); setDeduction(value); }} target={target}
            setTarget={value => { setSaveError(''); setInputTarget(value); }}/>}
          {item && <p className="c-entry-preview">{t('記録すると合計')} <span className="c-num">{formatAmount(next.total, unit)}</span> <b>{t(unit)}</b></p>}
          {saveError && <p className="c-inline-error" role="alert"><AlertIcon/>{t(saveError)}</p>}
        </section>
        <Keypad onKey={key => setInput(v => key === '.' && v.includes('.') ? v : v === '0' && key !== '.' ? key : v + key)} onClear={() => setInput('')} onBackspace={() => setInput(v => v.slice(0, -1))}/>
      </div>
      <nav className="b-weight-footer" aria-label={t('操作')}><button type="button" className="b-back-details" onClick={leaveWeight}>{t('明細へ戻る')}</button>
        <button type="button" className="b-record-continue" disabled={editBlocked} onClick={saveAndContinue}>{t('記録して次の計量')}</button></nav>
    </main>;
  }

  // Truck-scale history remains visible; new truck-scale input belongs to the existing order PC.
  const bigScale = active.bigScale;

  if (page === 'records') return <main className="c-subpage" aria-label={t('計量・修正履歴')}>
    <NavBar back={back} lead={plus} title="計量・修正履歴" right={chip}/>
    {offline && <OfflineBanner/>}
    {reason && <p id={REASON_ID} className="c-readonly-note" role="status"><LockIcon/>{t(reason)}</p>}
    <p className="c-records-context"><CalendarIcon/><span className="c-num">{active.callDate}</span><span aria-hidden="true">·</span><span>{t('計量が 1 回の品目は直接修正 · 2 回以上は何回目かを選んで修正')}</span></p>
    <div className="c-records-body">
      <section className="c-records-list" aria-label={t('品目・重量')}>
        <div className="c-list-head"><h2>{t('品目・重量')}</h2>{active.bigScale ? <BigTotals visit={active} prefix=""/> : <FieldMassTotals visit={active}/>}</div>
        {active.items.length ? <ul className="c-list">{active.items.map(row => {
          const multi = row.weights.length > 1, isOpen = multi && expanded === row.name, id = `records-${row.name}`;
          return <li key={row.name} className="c-item-row" data-open={isOpen ? '' : undefined} data-tall="">
            <div className="c-item-line">
              <button type="button" className="c-item-main" aria-expanded={multi ? isOpen : undefined} aria-controls={isOpen ? id : undefined} onClick={() => multi ? toggle(row.name) : openEdit(row, 0)}>
                <span className="c-item-name"><strong>{t(row.name)}</strong><small>{multi ? `${t('今回の来場')} · ${row.weights.length} ${t('回の計量')}` : `1 ${t('回の計量')} · ${t(itemReadings(row)[0].recorder)}`}</small><DeductionSummary row={row}/></span>
                <Weight value={weightOf(row)} unit={unitOf(row.name)}/>
                {multi ? <span className="c-item-toggle" aria-hidden="true">{isOpen ? <ChevronUp size={18}/> : <ChevronDown size={18}/>}</span>
                  : <span className="c-item-go">{t(editBlocked ? '確認' : '修正')}<ChevronRight/></span>}
              </button>
              <DeleteButton row={row} readOnly={editBlocked} onClick={() => removeItem(row)}/>
            </div>
            {isOpen && <ReadingList row={row} id={id} open={openEdit} readOnly={editBlocked}/>}
          </li>;
        })}</ul> : <p className="c-empty">{t('まだ記録がありません。')}</p>}
      </section>
      <RecordHistory visit={active}/>
    </div>
    {editor}
  </main>;

  // C-Detail / C-F2b / C-F2c / C-SB
  const sendDisabled = done || editBlocked || active.status === '内場待ち';
  const noNumber = !formatPlateNumber(active.plate.number);
  const empty = !active.items.length && !(active.fieldDraftReadings || []).length;
  return <main className="c-detail" data-design="b" data-flow="fifth" data-readonly={editBlocked ? '' : undefined} onPointerDownCapture={captureDetailPointerDown} onPointerCancelCapture={clearDetailPointer} onClickCapture={captureDetailClick}>
    {workflowHeader(true)}
    {offline && <OfflineBanner/>}
    {reason&&<p id={REASON_ID} className="c-readonly-note" role="status">{t(reason)}</p>}
    {actionError ? <div className="c-send-feedback"><p className="c-inline-error" data-arrow="" role="alert"><AlertIcon/>{t(actionError)}</p></div>
      : noNumber && !sendDisabled && <p id="field-send-note" className="c-send-note"><InfoIcon/>{t('車号がなくても内場へ送れます')}</p>}
    <div className="c-detail-body">
      {empty ? <FieldStartChoice choose={newReading} readOnly={editBlocked}/> : <>
      <section className="c-detail-items" aria-label={t('品目')}>
        <div className="c-list-head"><h2 className="b-flow-title"><span>4</span>{t('計量明細')}{editBlocked && <small> · {t('明細を確認')}</small>}</h2>{bigScale ? <BigTotals visit={active}/> : <FieldMassTotals visit={active}/>}</div>
        <FieldDetailCards design="fifth" visit={active} openDraft={openDraft} discardDraft={discardDraft} openEdit={openEdit} openMass={setMassEditing} removeItem={removeItem} requestReadingRemoval={requestReadingRemoval} canRequestReadingRemoval={canRequestReadingRemoval} readOnly={editBlocked}/>
        {Object.keys(active.massAllocations || {}).length > 0 && <p className="b-mass-demo-note">{t('材料分出は本機デモのみです。正式採用・精算には未接続です。')}</p>}
        {bigScale && <ul className="c-list"><BigDetailBlock bigScale={bigScale} readOnly openLoad={() => setPage('records')}/></ul>}
      </section>
      </>}
      {saveError && <p className="c-inline-error" role="alert">{t(saveError)}</p>}
      {!empty && <nav className="b-detail-footer" aria-label={t('操作')}>
        <button type="button" disabled={editBlocked} aria-describedby={editBlocked ? REASON_ID : undefined} onClick={() => newReading('item')}><AddItemIcon/>{t('品目を追加')}</button>
        <button type="button" disabled={editBlocked} aria-describedby={editBlocked ? REASON_ID : undefined} onClick={() => newReading('weight')}><ScaleIcon/>{t('重量を追加')}</button>
        {!editBlocked && <button type="button" className="b-field-send" disabled={sendDisabled} onClick={()=>{if(handoff())setBoard(true);}}>{t('内場へ送る')}</button>}
      </nav>}
    </div>
    {editor}
    {massEditing && <MassAllocationEditor key={JSON.stringify(massEditing)} visit={active} edit={massEditing} save={saveMassEntry} close={()=>setMassEditing(null)} readOnlyReason={reason}/>}
  </main>;
}
