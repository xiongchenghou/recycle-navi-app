import { useT } from './Locale.jsx';
import { CatalogPicker } from './CatalogPicker.jsx';
import { unitOf } from './catalog.mjs';
import { formatAmount, itemReadings } from './visitRecords.mjs';
import { useEffect, useRef, useState } from 'react';
import { NavBar } from './ui/NavBar.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { Keypad } from './ui/Keypad.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';
import { AlertIcon, CheckIcon, ChevronRight, LockIcon, PencilIcon, PersonIcon, TrashIcon, TruckIcon } from './ui/icons.jsx';
import { bigTrailRows } from './bigScaleView.mjs';
import { QuickNewButton } from './ui/QuickReturn.jsx';
import { SmallDeduction, DeductionSummary } from './SmallDeduction.jsx';

// C-S8: correct one reading (item and/or value). The first key replaces the old value.
// `readOnlyReason` (C-F2b) keeps the screen open for checking but disables saving.
// `edit.draft` = the half-done state kept by a return point (H2-Quick); `quickNew(draft)` leaves it for a new visit.
export function ReadingEditor({ edit, visit, save, close, readOnlyReason = '', quickNew, design }) {
  const t = useT();
  const [name, setName] = useState(edit.draft?.name ?? edit.sourceName);
  const [weight, setWeight] = useState(edit.draft?.weight ?? String(edit.originalWeight));
  const source = visit.items.find(row => row.name === edit.sourceName);
  const [deduction, setDeduction] = useState(edit.draft?.deduction ?? String(source?.deductions?.[edit.index] || 0));
  const [target, setTarget] = useState(edit.draft?.target ?? edit.target ?? 'weight');
  const [choose, setChoose] = useState(edit.draft?.choose ?? edit.choose ?? false);
  const [replace, setReplace] = useState(edit.draft?.replace ?? true);
  const [error, setError] = useState('');
  const dialog = useRef(null);
  useEffect(() => {
    if (design !== 'b') return;
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => { if (previous?.isConnected) previous.focus(); };
  }, []);
  const recorder = source && itemReadings(source)[edit.index]?.recorder;
  const input = target === 'deduction' ? deduction : weight;
  const setInput = target === 'deduction' ? setDeduction : setWeight;
  const typed = key => { setError(''); const base = replace ? '' : input; if (key === '.' && base.includes('.')) return; setInput(base + key); setReplace(false); };
  const submit = () => { const result = save({ ...edit, name, weight, deduction }); if (result.ok) close(); else setError(result.error); };
  return <section ref={dialog} tabIndex={design === 'b' ? -1 : undefined} className="c-editor" data-design={design} role="dialog" aria-modal="true" aria-label={t('記録を修正')} onKeyDown={event => {
    if (design !== 'b') return;
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
    if (event.key === 'Tab') {
      const controls = [...dialog.current.querySelectorAll('button:not(:disabled), input:not(:disabled), [tabindex="0"]')].filter(node => node.getClientRects().length);
      const first = controls[0], last = controls.at(-1);
      if (!first) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first.focus(); }
    }
  }}>
    <NavBar back={choose ? { label: '修正へ戻る', onClick: () => setChoose(false) } : design === 'b' ? undefined : { label:'キャンセル', onClick:close }} lead={quickNew && <QuickNewButton onClick={() => quickNew({ name, weight, deduction, target, replace, choose })}/>} title={choose ? '正しい品目を選ぶ' : '記録を修正'}
      right={<><VisitChip visit={visit}/><LanguageButton/>{design === 'b' && <button type="button" className="b-editor-cancel" onClick={close}>{t('キャンセル')}</button>}</>}/>
    {choose ? <CatalogPicker visit={visit} select={value => { setName(value); if (unitOf(value) !== 'kg') { setDeduction('0'); setTarget('weight'); } setChoose(false); }}/> : <div className="c-entry-body">
      <div className="c-entry-main">
        <div className="c-editor-before">
          <div><span className="c-reading-chip c-num" data-tone="action">{t(`${edit.index + 1} 回目`)}</span><span>{t('変更前：')}<b>{t(edit.sourceName)}</b>　<b className="c-num">{formatAmount(edit.originalWeight, unitOf(edit.sourceName))}</b> <b>{t(unitOf(edit.sourceName))}</b></span></div>
          {recorder && <div className="c-editor-recorder"><PersonIcon/>{t('記録者：')}<b>{t(recorder)}</b></div>}
          {source && <DeductionSummary row={source} index={edit.index}/>}
        </div>
        <button type="button" className="c-editor-item" onClick={() => setChoose(true)}><span><small>{t('品目')}</small><strong>{t(name)}</strong></span><span className="c-editor-change">{t('品目を変える')}<ChevronRight size={18}/></span></button>
        <label className="c-entry-label" htmlFor="corrected-weight">{t(target === 'deduction' ? '粉塵・ゴミの控除' : '正しい重量・数量')}</label>
        <div className="c-entry-value" data-editing="">
          <input id="corrected-weight" className="c-num" aria-label={t(target === 'deduction' ? '粉塵・ゴミの控除' : '修正後の重量')} readOnly inputMode="none" value={input} onFocus={event => { event.target.select(); setReplace(true); }}/>
          <span>{t(unitOf(name))}</span>
        </div>
        {unitOf(name) === 'kg' && <SmallDeduction weight={weight} deduction={deduction} setDeduction={setDeduction} target={target} setTarget={value => { setTarget(value); setReplace(true); setError(''); }}/>}
        <p className="c-entry-note">{t('変更前の内容は修正履歴に残ります。')}{!readOnlyReason && <> {t(visit.status === '内場待ち' ? '内場待ちのまま、修正ありと表示します。' : 'この1回の計量を修正します。')}</>}</p>
        {readOnlyReason ? <p className="c-readonly-note" role="status"><LockIcon/>{t(readOnlyReason)}</p>
          : error && <p className="c-inline-error" role="alert"><AlertIcon/>{t(error)}</p>}
        <button type="button" className="c-entry-save" disabled={Boolean(readOnlyReason)} onClick={submit}><CheckIcon size={24}/><span>{t('修正を保存')}</span></button>
      </div>
      <Keypad onKey={typed} onClear={() => { setError(''); setInput(''); setReplace(false); }} onBackspace={() => { setError(''); setInput(v => v.slice(0, -1)); setReplace(false); }}/>
    </div>}
  </section>;
}

// Legacy-styled history list under an opened completed visit (C-S10 / C-S10b); rules in Locale.css.
export function CorrectionHistory({ visit }) {
  const t = useT();
  return <>{!!visit.removedItems?.length&&<section className="correction-history"><h2>{t("削除履歴")}</h2>{visit.removedItems.map((entry,index)=><div key={index}><strong>{t(entry.item.name)}{t(" · ")}{t(entry.item.weights.join(' ＋ '))} {t(unitOf(entry.item.name))}{t("（削除）")}</strong><DeductionSummary row={entry.item}/><small>{t(entry.actor)}{t(" · ")}{t(entry.time)}</small></div>)}</section>}{!!visit.corrections?.length && <section className="correction-history"><h2>{t("修正履歴")}</h2>{visit.corrections.map((entry,index)=><div key={index}><strong>{t(entry.before.name)} {t(entry.before.weight)} {t(unitOf(entry.before.name))}{t(" → ")}{t(entry.after.name)} {t(entry.after.weight)} {t(unitOf(entry.after.name))}</strong>{(entry.before.deduction != null || entry.after.deduction != null) && <span>{t('控除')} {formatAmount(entry.before.deduction || 0,'kg')} → {formatAmount(entry.after.deduction || 0,'kg')} kg</span>}<small>{t(entry.actor)}{t(" · ")}{t(entry.time)}</small></div>)}</section>}</>;
}

// C-F5 right column: deleted items and corrections, each with a count; then every saved 大秤 change (task-22,
// field only — the office has no 大秤 UI): weighings incl. corrections with the original value, item / garbage,
// dust rate, judged deduction, each with who and when.
export function RecordHistory({ visit }) {
  const t = useT();
  const removed = visit.removedItems || [], corrected = visit.corrections || [], big = bigTrailRows(visit.trail);
  return <aside className="c-history" aria-label={t('削除・修正の履歴')}>
    {removed.length > 0 && <section aria-labelledby="c-history-removed">
      <div className="c-history-head"><h2 id="c-history-removed">{t('削除履歴')}</h2><span className="c-count c-num">{removed.length}</span></div>
      <ul>{removed.map((entry, index) => <li key={index}><span className="c-history-icon" data-tone="danger" aria-hidden="true"><TrashIcon size={20}/></span><span className="c-history-entry">
        <strong>{t(entry.item.name)} · <span className="c-num">{entry.item.weights.map(w => formatAmount(w, unitOf(entry.item.name))).join(' ＋ ')}</span> {t(unitOf(entry.item.name))}{t('（削除）')}</strong>
        <DeductionSummary row={entry.item}/>
        <small>{t(entry.actor)} · <span className="c-num">{entry.time}</span></small>
      </span></li>)}</ul>
    </section>}
    {corrected.length > 0 && <section aria-labelledby="c-history-corrected">
      <div className="c-history-head"><h2 id="c-history-corrected">{t('修正履歴')}</h2><span className="c-count c-num">{corrected.length}</span></div>
      <ul>{corrected.map((entry, index) => <li key={index}><span className="c-history-icon" aria-hidden="true"><PencilIcon/></span><span className="c-history-entry">
        <span className="c-sr">{`${t(entry.before.name)} ${formatAmount(entry.before.weight, unitOf(entry.before.name))} ${t(unitOf(entry.before.name))} → ${t(entry.after.name)} ${formatAmount(entry.after.weight, unitOf(entry.after.name))} ${t(unitOf(entry.after.name))}`}</span>
        <span className="c-history-change" aria-hidden="true"><span className="c-history-tag">{t('変更前')}</span><span>{t(entry.before.name)} <span className="c-num">{formatAmount(entry.before.weight, unitOf(entry.before.name))}</span> {t(unitOf(entry.before.name))}</span></span>
        <span className="c-history-change" data-after="" aria-hidden="true"><span className="c-history-tag">{t('変更後')}</span><span>{t(entry.after.name)} <span className="c-num">{formatAmount(entry.after.weight, unitOf(entry.after.name))}</span> {t(unitOf(entry.after.name))}</span></span>
        {(entry.before.deduction != null || entry.after.deduction != null) && <span>{t('控除')} {formatAmount(entry.before.deduction || 0,'kg')} → {formatAmount(entry.after.deduction || 0,'kg')} kg</span>}
        <small>{t(entry.actor)} · <span className="c-num">{entry.time}</span></small>
      </span></li>)}</ul>
    </section>}
    {big.length > 0 && <section aria-labelledby="c-history-big">
      <div className="c-history-head"><h2 id="c-history-big">{t('大秤の履歴')}</h2><span className="c-count c-num">{big.length}</span></div>
      <ul>{big.map((row, index) => <li key={index}><span className="c-history-icon" aria-hidden="true"><TruckIcon size={20}/></span><span className="c-history-entry">
        <strong>{t(row.title)} · {t(row.target)}</strong>
        {row.before != null && <span className="c-history-change"><span className="c-history-tag">{t('変更前')}</span><span>{t(row.before)}</span></span>}
        <span className="c-history-change" data-after=""><span className="c-history-tag">{t(row.before != null ? '変更後' : '記録')}</span><span>{t(row.after)}</span></span>
        <small>{t(row.by)} · <span className="c-num">{row.at}</span></small>
      </span></li>)}</ul>
    </section>}
    {!removed.length && !corrected.length && !big.length && <p className="c-history-empty">{t('削除・修正はまだありません。')}</p>}
    <p className="c-history-note">{t('変更前の内容は修正履歴に残ります。')}</p>
  </aside>;
}
