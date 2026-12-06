import { useEffect, useRef, useState } from 'react';
import { useT } from './Locale.jsx';
import { CatalogPicker } from './CatalogPicker.jsx';
import { unitOf } from './catalog.mjs';
import { demoMassReading, demoMassSnapshot } from './demoMassAllocation.mjs';
import { NavBar } from './ui/NavBar.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';
import { Keypad } from './ui/Keypad.jsx';
import './MassAllocationEditor.css';

// Local-demo correction UI. The parent owns permission checks and commits. It
// deliberately has no HTTP transport, inferred employee or formal-order action.
export function MassAllocationEditor({ visit, edit, save, close, readOnlyReason = '' }) {
  const t = useT(), view = demoMassReading(visit, edit.sourceReadingId);
  const previous = view.entries.find(entry => entry.entryId === edit.entryId);
  const [kind, setKind] = useState(previous?.kind || edit.kind || 'garbage');
  const [amount, setAmount] = useState(previous?.amountRaw || '');
  const [targetName, setTargetName] = useState(previous?.productId?.slice('demo-name:'.length) || '');
  const [targetId, setTargetId] = useState(previous?.targetReadingId || '');
  const [choose, setChoose] = useState(false), [replace, setReplace] = useState(Boolean(previous));
  const [error, setError] = useState('');
  const [identity] = useState(() => ({ entryId: previous?.entryId || crypto.randomUUID(), eventId: crypto.randomUUID(), targetId: crypto.randomUUID(), snapshot: demoMassSnapshot(visit) }));
  const dialog = useRef(null);
  useEffect(() => {
    const previousFocus = document.activeElement;
    dialog.current?.focus();
    return () => { if (previousFocus?.isConnected) previousFocus.focus(); };
  }, []);
  const blocked = Boolean(readOnlyReason);
  const changeKind = value => { setKind(value); setAmount(''); setTargetName(''); setTargetId(''); setError(''); setReplace(false); };
  const typed = key => { const base = replace ? '' : amount; if (key === '.' && base.includes('.')) return; setAmount(base + key); setReplace(false); setError(''); };
  const existing = (visit.items || []).flatMap(row => row.weights.map((weight, index) => ({ id: row.readingIds?.[index], name: row.name, weight, deduction: row.deductions?.[index] || 0 })))
    .filter(row => row.id && row.id !== edit.sourceReadingId && row.name === targetName && !row.deduction && unitOf(row.name) === 'kg');
  const submit = () => {
    const result = save({ sourceReadingId: edit.sourceReadingId, entryId: identity.entryId, eventId: identity.eventId, kind, amountRaw: amount,
      targetReadingId: kind === 'recoverable' ? targetId || identity.targetId : null, targetName: kind === 'recoverable' ? targetName : null, expectedSnapshot: identity.snapshot });
    if (result.ok) close(); else setError(result.error);
  };
  return <section ref={dialog} tabIndex={-1} className="c-editor c-mass-editor" data-design="b" role="dialog" aria-modal="true" aria-label={t('ゴミ控除・材料分出')} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); }
    if (event.key === 'Tab') {
      const controls = [...dialog.current.querySelectorAll('button:not(:disabled),input:not(:disabled)')].filter(node => node.getClientRects().length), first = controls[0], last = controls.at(-1);
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog.current)) { event.preventDefault(); first?.focus(); }
    }
  }}>
    <NavBar title={choose ? '分出先の品目を選ぶ' : 'ゴミ控除・材料分出'} back={choose ? { label: '戻る', onClick: () => setChoose(false) } : undefined}
      right={<><VisitChip visit={visit}/><LanguageButton/><button type="button" className="b-editor-cancel" onClick={close}>{t('キャンセル')}</button></>}/>
    {choose ? <CatalogPicker design="fifth" visit={visit} unavailable={product => product.unit !== 'kg' ? '重量品目を選択してください。' : ''} select={name => { setTargetName(name); setTargetId(''); setChoose(false); setError(''); }}/>
      : <div className="c-entry-body"><div className="c-entry-main">
        <div className="c-mass-source"><strong>{t(view.sourceName)}</strong><span>{t('原実称')} <b>{view.grossRaw}</b> kg</span><small>{t('原実称は変更しません。')}</small></div>
        <div className="c-mass-kinds" role="group" aria-label={t('割り当て先')}>
          <button type="button" disabled={blocked || Boolean(previous)} aria-pressed={kind === 'garbage'} onClick={() => changeKind('garbage')}>{t('粉塵・ゴミの控除')}</button>
          <button type="button" disabled={blocked || Boolean(previous)} aria-pressed={kind === 'recoverable'} onClick={() => changeKind('recoverable')}>{t('材料を分ける')}</button>
        </div>
        {kind === 'recoverable' && <div className="c-mass-target">
          <button type="button" disabled={blocked || Boolean(previous)} onClick={() => setChoose(true)}><small>{t('分出先')}</small><strong>{t(targetName || '分出先の品目を選ぶ')}</strong></button>
          {targetName && !previous && <>
            <button type="button" aria-pressed={!targetId} disabled={blocked} onClick={() => { setTargetId(''); setError(''); }}>{t('新しい分出明細')}</button>
            {existing.map(row => <button type="button" key={row.id} aria-pressed={targetId === row.id} disabled={blocked} onClick={() => { setTargetId(row.id); setAmount(String(row.weight)); setReplace(true); setError(''); }}>
              {t('この既存計量と関連付ける')} · {t(row.name)} {row.weight} kg
            </button>)}
          </>}
          <small>{t('分出先はゴミ控除ではありません。再計量として追加しません。')}</small>
        </div>}
        <label className="c-entry-label" htmlFor="mass-allocation-amount">{t(kind === 'garbage' ? '今回のゴミ重量' : '分出する重量')}</label>
        <div className="c-entry-value" data-editing=""><input id="mass-allocation-amount" className="c-num" readOnly inputMode="none" value={amount} aria-label={t('割り当て重量')} onFocus={() => setReplace(true)}/><span>kg</span></div>
        {readOnlyReason ? <p role="status">{t(readOnlyReason)}</p> : error && <p className="c-inline-error" role="alert">{t(error)}</p>}
        <p className="c-entry-note">{t(previous ? 'この項目だけを修正し、変更前の重量を履歴に残します。' : '既存の控除とは別に追加します。元の計量と履歴は残ります。')}</p>
        <button type="button" className="c-entry-save" disabled={blocked || amount === '' || (kind === 'recoverable' && !targetName)} onClick={submit}>{t(previous ? 'この割り当てを修正' : 'この割り当てを記録')}</button>
      </div><Keypad disabled={blocked} onKey={typed} onClear={() => { setAmount(''); setReplace(false); setError(''); }} onBackspace={() => { setAmount(value => value.slice(0, -1)); setReplace(false); setError(''); }}/></div>}
  </section>;
}
