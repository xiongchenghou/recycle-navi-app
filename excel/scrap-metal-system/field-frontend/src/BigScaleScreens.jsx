import { useState } from 'react';
import { useT } from './Locale.jsx';
import { IdentityCard } from './VisitIdentity.jsx';
import { CatalogPicker } from './CatalogPicker.jsx';
import { NavBar } from './ui/NavBar.jsx';
import { Keypad } from './ui/Keypad.jsx';
import { WeightReadout } from './ui/WeightReadout.jsx';
import { OfflineBanner } from './ui/OfflineBanner.jsx';
import { SettledButton, useSettledGate } from './ui/QuickReturn.jsx';
import { addWeighing, assignItem, closeWithEmpty, defaultDustRate, loadKg, loadStatus, markGarbage, startBigScale } from './bigScale.mjs';
import {
  applyDeduct, assignable, bigSequenceRows, deductPreview, deductShown, detailBlock, detailTotals, formatKg, formatKgInput, formatNetKg,
  JUDGED_REASONS, typeWeightKey, weighPage,
} from './bigScaleView.mjs';
import { formatAmount } from './visitRecords.mjs';
import { AlertIcon, CheckIcon, ChevronRight, InfoIcon, ListIcon, LockIcon, PencilIcon, PlusIcon, TrashIcon, TruckIcon } from './ui/icons.jsx';
import './BigScale.css';

// 大秤（トラックスケール）の外場画面 (task-22, docs/design/round2-drafts/S3-Big-*). Every decision lives in
// bigScaleView.mjs / bigScale.mjs; `op(fn)` is App's single write path: fn(visit, actor) → next visit, and it
// answers { ok, error } (offline / conflict / read-only / what the model rejects — shown inline, input kept).

const LoadChip = ({ number, muted }) => { const t = useT(); return <span className="c-big-chip" data-tone={muted ? 'muted' : 'load'}>{t(`荷下ろし ${number}`)}</span>; };
const Kg = ({ text }) => <span className="c-big-kg"><span className="c-num">{text}</span> kg</span>;
const ReadOnlyNote = ({ reason, id }) => { const t = useT(); return reason ? <p id={id} className="c-readonly-note" role="status"><LockIcon/>{t(reason)}</p> : null; };

// S3-Big-Start and the two later weighings (next drop-off / final empty truck). Whole kg, page keypad with 00.
export function BigWeighPage({ visit, page, kg, setKg, op, back, lead, right, offline, readOnly, reason, reasonId, saved }) {
  const t = useT();
  const [error, setError] = useState('');
  const w = weighPage(visit.bigScale, page, kg);
  const title = w.mode === 'start' ? '大秤の計量を始める' : w.mode === 'empty' ? '空車の重量を入れる' : '次の計量を入れる';
  const save = () => {
    const record = w.mode === 'start' ? startBigScale : w.mode === 'empty' ? closeWithEmpty : addWeighing;
    const result = op((v, actor) => record(v, Number(kg), actor));
    setError(result.error || '');
    if (result.ok) { setKg(''); saved(); }
  };
  const type = key => { setError(''); setKg(value => typeWeightKey(value, key)); };
  return <main className="c-subpage" aria-label={t(title)}>
    <NavBar back={back} lead={lead} title={title} right={right}/>
    {offline && <OfflineBanner/>}
    <ReadOnlyNote reason={reason} id={reasonId}/>
    <div className="c-entry-body">
      <section className="c-entry-main" aria-label={t('大秤（トラック計量）')}>
        <div className="c-big-head">
          <span className="c-big-head-icon"><TruckIcon size={24}/></span>
          <h2>{t('大秤（トラック計量）')}</h2>
          <span className="c-reading-chip c-num" data-tone="action">{t(`${w.reading} 回目`)}</span>
        </div>
        <output className="c-entry-value" data-editing="" aria-label={`${t(w.label)} ${kg || '0'} kg`}>
          <span className="c-reading-chip" data-tone="action">{t(w.label)}</span>
          <WeightReadout text={formatKgInput(kg)} unit="kg" empty={!kg}/>
        </output>
        {w.mode === 'start'
          ? <p className="c-big-note"><InfoIcon/><span>{t('品目はまだ選びません。荷下ろしのたびに計量し、あとで割り当てます。')}</span></p>
          : <p className="c-entry-preview">{t('前回')} <span className="c-num">{formatKg(w.previous)}</span> <b>kg</b>
            {w.loadKg != null && <><span aria-hidden="true">→</span>{t(`荷下ろし ${w.loadNumber}`)} <span className="c-num">{formatKg(w.loadKg)}</span> <b>kg</b></>}</p>}
        {error && <p className="c-inline-error" role="alert"><AlertIcon/>{t(error)}</p>}
        <SettledButton className="c-entry-save" disabled={readOnly} aria-describedby={readOnly ? reasonId : undefined} onClick={save}><CheckIcon size={24}/><span>{t('この重量を記録')}</span></SettledButton>
      </section>
      <Keypad zeros disabled={readOnly} onKey={type} onClear={() => { setError(''); setKg(''); }} onBackspace={() => { setError(''); setKg(value => value.slice(0, -1)); }}/>
    </div>
  </main>;
}

// One load of the sequence / the detail block: the whole row is the target (glove-sized), the pill says what it does.
function LoadRow({ row, readOnly, open, compact }) {
  const t = useT();
  const kgText = row.status === 'item' && compact ? formatNetKg(row.kg) : formatKg(row.kg);
  const name = row.status === 'item' ? t(row.item) : row.status === 'garbage' ? t('ゴミ') : t('品目 未定');
  const action = readOnly ? '確認' : row.status === 'unassigned' ? '割り当てる' : '修正';
  const off = row.status === 'garbage' ? `・${t('伝票に入れない')}` : '';
  return <SettledButton className="c-big-load" data-status={row.status} data-compact={compact ? '' : undefined}
    aria-label={`${t(`荷下ろし ${row.number}`)} ${name} ${kgText} kg${off} ${t(action)}`} onClick={() => open(row.i)}>
    <LoadChip number={row.number} muted={row.status === 'garbage'}/>
    {compact ? <>
      <span className="c-big-load-name">{name}</span>
      <span className="c-big-load-kg"><Kg text={kgText}/>{off && <span className="c-big-off">{off}</span>}</span>
    </> : <>
      <Kg text={kgText}/>
      <span className="c-big-status" data-status={row.status}>{name}</span>
    </>}
    <span className="c-big-go" data-primary={!readOnly && row.status === 'unassigned' ? '' : undefined} aria-hidden="true">{t(action)}<ChevronRight/></span>
  </SettledButton>;
}

// S3-Big-Sequence: 計量 1/2/3… with the derived 荷下ろし n between them.
export function BigSequencePage({ visit, back, lead, go, openLoad, editPlate, offline, readOnly, reason, reasonId, reasonDetail }) {
  const t = useT();
  const bigScale = visit.bigScale;
  const rows = bigSequenceRows(bigScale);
  const count = bigScale.weighings.length, last = bigScale.weighings[count - 1];
  const tally = <span className="c-big-tally"><span className="c-big-tally-free">{t('順序は自由')} ·</span>{t('これまで')} <span className="c-num">{count}</span> {t('回計量')}</span>;
  return <main className="c-detail c-big-seq" data-readonly={readOnly ? '' : undefined}>
    <NavBar back={back} lead={lead} title="大秤の計量" right={<span className="c-navbar-menu-slot" aria-hidden="true"/>}/>
    {offline && <OfflineBanner/>}
    <IdentityCard visit={visit} editPlate={editPlate} readOnly={readOnly} reasonId={reasonId} reason={reason} reasonDetail={reasonDetail} action={tally} showVehicle={false}/>
    <div className="c-detail-body">
      <section className="c-detail-items" aria-label={t('計量と荷下ろし')}>
        <div className="c-list-head"><h2>{t('計量と荷下ろし')}</h2><span className="c-big-latest">{t(bigScale.closed ? '空車' : '最新')} <span className="c-num">{formatKg(last.kg)}</span> kg</span></div>
        <ul className="c-list c-big-list">{rows.map(row => row.kind === 'weighing'
          ? <li key={`w${row.n}`} className="c-big-weighing">
            <span className="c-big-chip" data-tone={row.tag ? 'load' : 'plain'}>{t(`計量 ${row.n}`)}{row.tag && <>・{t(row.tag)}</>}</span>
            <Kg text={formatKg(row.kg)}/>
            <span className="c-big-time c-num">{row.time}</span>
          </li>
          : <li key={`l${row.i}`} className="c-big-load-item"><LoadRow row={row} readOnly={readOnly} open={openLoad}/></li>)}</ul>
      </section>
      <nav className="c-detail-rail c-big-rail" aria-label={t('操作')}>
        {bigScale.closed ? <>
          <div className="c-big-closed"><TruckIcon size={24}/><span><strong>{t('空車で終了')}</strong><small>{t('総重量')} <span className="c-num">{formatKg(bigScale.weighings[0].kg)}</span> → {t('空車')} <span className="c-num">{formatKg(last.kg)}</span> kg</small></span></div>
          <BigRailButton icon={<ListIcon size={26}/>} label="品目・重量へ" tint onClick={back.onClick}/>
        </> : <>
          <BigRailButton icon={<PlusIcon size={28}/>} label="次の計量を入れる" tint={!readOnly} readOnly={readOnly} reasonId={reasonId} onClick={() => go('big-next')}/>
          <BigRailButton icon={<TruckIcon/>} label="空車で終わる" readOnly={readOnly} reasonId={reasonId} onClick={() => go('big-empty')}/>
          <p className="c-big-rail-note">{t(`「空車で終わる」を押すと、最後の計量を入れる画面が開きます。入力した重量が空車重量になり、荷下ろし ${count} が確定して計量を終了します。`)}</p>
        </>}
      </nav>
    </div>
  </main>;
}

// The detail rail button (RailButton look) with the I2 settle: it appears where the detail's own rail was pressed.
export function BigRailButton({ icon, label, note, onClick, readOnly, tint, reasonId }) {
  const t = useT();
  return <SettledButton className="c-rail-button" data-tint={tint ? '' : undefined} disabled={readOnly} aria-describedby={readOnly ? reasonId : undefined} onClick={onClick}>
    <span className="c-rail-icon">{icon}</span>
    <span className="c-rail-label"><span>{t(label)}</span>{readOnly ? <small>{t('閲覧のみ')}</small> : note && <small data-note="">{t(note)}</small>}</span>
    {readOnly ? <LockIcon size={20}/> : <ChevronRight size={20}/>}
  </SettledButton>;
}

// S3-Big-Done: the 大秤 block inside the detail item list. Garbage reads 「ゴミ 220 kg・伝票に入れない」 — its fee is
// taken at payment by the order system, never shown as a weight deduction here.
export function BigDetailBlock({ bigScale, readOnly, openLoad }) {
  const t = useT();
  const block = detailBlock(bigScale);
  return <li className="c-big-block">
    <div className="c-big-block-head">
      <span className="c-big-tag">{t('大秤')}</span>
      <strong><span className="c-num">{block.count}</span> {t('回計量')}・{t(block.closed ? '空車終了' : '空車未計量')}</strong>
      <small>{t('総重量')} <span className="c-num">{formatKg(block.gross)}</span>{block.empty != null && <> → {t('空車')} <span className="c-num">{formatKg(block.empty)}</span></>}</small>
    </div>
    {block.rows.length > 0 && <div className="c-big-block-rows">{block.rows.map(row => <LoadRow key={row.i} row={row} readOnly={readOnly} open={openLoad} compact/>)}</div>}
  </li>;
}

// Item-list heading with the truck-scale loads counted in; garbage only named beside it.
export function BigTotals({ visit, prefix = '合計' }) {
  const t = useT();
  const { count, units, garbageKg } = detailTotals(visit);
  return <div className="c-list-total c-big-total">{prefix && `${t(prefix)} `}<span className="c-num">{count}</span> {t('品目')}
    {units.map(({ unit, total }) => <span key={unit}> · <span className="c-num">{formatAmount(total, unit)}</span> {t(unit)}</span>)}
    {garbageKg > 0 && <small>（{t('ゴミ')} <span className="c-num">{formatKg(garbageKg)}</span> kg {t('は含まず')}）</small>}
  </div>;
}

// S3-Big-AssignItem: the small-scale catalog with the load's kg, plus the garbage choice.
export function BigAssignPage({ visit, load: i, op, back, lead, right, offline, assigned, garbaged }) {
  const t = useT();
  const [error, setError] = useState('');
  const settled = useSettledGate();
  const load = visit.bigScale.loads[i];
  const kg = loadKg(visit.bigScale, i);
  const pick = (name, event) => {
    if (!settled(event)) return;
    if (name === load.item && !load.garbage) { assigned(false); return; }
    const result = op((v, actor) => assignItem(v, i, name, actor));
    setError(result.error || '');
    if (result.ok) assigned(true);
  };
  const garbage = () => {
    if (load.garbage) { garbaged(); return; }
    const result = op((v, actor) => markGarbage(v, i, true, actor));
    setError(result.error || '');
    if (result.ok) garbaged();
  };
  return <main className="c-subpage c-big-assign" aria-label={t('品目を割り当てる')}>
    <NavBar back={back} lead={lead} title="品目を割り当てる" right={right}/>
    {offline && <OfflineBanner/>}
    <div className="c-big-assign-top">
      <div className="c-big-loadcard"><LoadChip number={i + 1}/><Kg text={formatKg(kg)}/></div>
      <SettledButton className="c-big-garbage" aria-pressed={load.garbage} onClick={garbage}>{load.garbage ? <CheckIcon size={22}/> : <TrashIcon size={22}/>}<span>{t('ゴミ（伝票に入れない・別途控除）')}</span></SettledButton>
      <p className="c-big-later">{t('品目は後からでも変更できます')}</p>
    </div>
    {error && <p className="c-inline-error" role="alert"><AlertIcon/>{t(error)}</p>}
    <CatalogPicker selected={load.item || null} select={pick}
      foot={p => <span className="c-catalog-unit">{t('ダスト')} {defaultDustRate(p.name)}%</span>}
      unavailable={p => assignable(p.name) ? '' : '大秤では選べません'}/>
  </main>;
}

// S3-Big-Deduct: dust (item default, editable, recorded) + optional judged deduction with optional reason / note;
// the net is live. `form` is the per-visit draft (App), so ＋ 新しい来場 keeps a half-typed breakdown.
export function BigDeductPage({ visit, load: i, form: stored, setForm, op, back, lead, right, offline, readOnly, reason, reasonId, changeItem, done }) {
  const t = useT();
  const [error, setError] = useState('');
  const [noteOpen, setNoteOpen] = useState(Boolean(stored?.note));
  const bigScale = visit.bigScale, load = bigScale.loads[i];
  const form = deductShown(stored, bigScale, i, readOnly);
  const patch = values => { setError(''); setForm({ ...form, ...values }); };
  const preview = deductPreview(bigScale, i, form);
  const rateField = form.field === 'rate';
  const type = key => patch(rateField ? { rate: typeWeightKey(form.rate, key, { decimals: 1 }).slice(0, 5) } : { judged: typeWeightKey(form.judged, key, { decimals: 1 }) });
  const confirm = () => {
    const result = op((v, actor) => applyDeduct(v, i, form, actor));
    setError(result.error || '');
    if (result.ok) done();
  };
  const name = t(loadStatus(load));
  const valueLabel = rateField ? 'ダスト率' : '控除する重量（任意）';
  const shown = rateField ? (form.rate || '0') : formatKgInput(form.judged);
  return <main className="c-subpage c-big-deduct" aria-label={t(`荷下ろし ${i + 1} · 控除を確認`)}>
    <NavBar back={back} lead={lead} title={`荷下ろし ${i + 1} · 控除を確認`} right={right}/>
    {offline && <OfflineBanner/>}
    <div className="c-entry-body">
      <section className="c-entry-main">
        <div className="c-big-breakdown" aria-label={`${name} · ${t('控除を確認')}`}>
          <div className="c-big-bd-head"><LoadChip number={i + 1}/><h2>{name}</h2>{!readOnly && <SettledButton className="c-weight-change" onClick={changeItem}>{t('品目を変える')}</SettledButton>}</div>
          <div className="c-big-bd-row"><span>{t('荷下ろし重量')}</span><Kg text={formatKg(preview.loadKg)}/></div>
          <div className="c-big-bd-group">
            <div className="c-big-bd-row">
              <span>{t('ダスト引')}（<span className="c-num">{preview.rate}</span>%）</span>
              <span className="c-big-minus">− <Kg text={formatNetKg(preview.dust)}/></span>
              {!readOnly && <button type="button" className="c-big-pencil" aria-pressed={rateField} aria-label={t('ダスト引を修正')} onClick={() => patch({ field: rateField ? 'judged' : 'rate' })}><PencilIcon/></button>}
            </div>
            <p className="c-big-bd-note">{t('品目の既定率（誰でも変更可・変更は記録されます）')}</p>
          </div>
          <div className="c-big-bd-group">
            <div className="c-big-bd-row">
              {readOnly ? <span>{t('認定控除（任意）')}</span>
                : <button type="button" className="c-big-bd-pick" aria-pressed={!rateField} onClick={() => patch({ field: 'judged' })}>{t('認定控除（任意）')}</button>}
              <span className="c-big-minus">− <Kg text={formatNetKg(preview.judged)}/></span>
            </div>
            <div className="c-big-reasons" role="group" aria-label={t('理由（任意）')}>
              {JUDGED_REASONS.map(r => <button key={r} type="button" className="c-big-reason" aria-pressed={form.reason === r} disabled={readOnly} onClick={() => patch({ reason: form.reason === r ? null : r })}>{t(r)}</button>)}
              <button type="button" className="c-big-pencil" data-filled={form.note ? '' : undefined} aria-pressed={noteOpen} aria-label={t('メモを書く')} disabled={readOnly && !form.note} onClick={() => setNoteOpen(open => !open)}><PencilIcon/></button>
            </div>
            {noteOpen && <input className="c-big-note-input" aria-label={t('メモ')} placeholder={t('メモ')} value={form.note} readOnly={readOnly} onChange={event => patch({ note: event.target.value })}/>}
            <p className="c-big-bd-note">{t('理由・メモは任意です。金額はこの後、内場が最終確認します。')}</p>
          </div>
          <div className="c-big-net"><span>{t('正味重量')}</span><span className="c-big-net-kg"><span className="c-num">{formatNetKg(preview.net)}</span> kg</span></div>
        </div>
        {(error || preview.error) && <p className="c-inline-error" role="alert"><AlertIcon/>{t(error || preview.error)}</p>}
        <SettledButton className="c-entry-save" disabled={readOnly || !load.item} aria-describedby={readOnly ? reasonId : undefined} onClick={confirm}><CheckIcon size={24}/><span>{t('この内訳で確定')}</span></SettledButton>
      </section>
      <div className="c-big-keys">
        <ReadOnlyNote reason={reason} id={reasonId}/>
        {!readOnly && <>
          <output className="c-big-value" aria-label={`${t(valueLabel)} ${shown} ${rateField ? '%' : 'kg'}`}>
            <span className="c-big-value-label">{t(valueLabel)}</span>
            <span className="c-num">{shown}</span><span className="c-big-value-unit">{rateField ? '%' : 'kg'}</span>
          </output>
          <Keypad onKey={type} onClear={() => patch(rateField ? { rate: '' } : { judged: '' })} onBackspace={() => patch(rateField ? { rate: form.rate.slice(0, -1) } : { judged: form.judged.slice(0, -1) })}/>
        </>}
      </div>
    </div>
  </main>;
}
