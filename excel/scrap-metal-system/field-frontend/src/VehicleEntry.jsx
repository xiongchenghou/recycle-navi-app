import { useEffect, useRef, useState } from 'react';
import { useT } from './Locale.jsx';
import { JapanesePlate } from './JapanesePlate.jsx';
import { PlateQuickBoard } from './PlateQuickBoard.jsx';
import { vehicleGroups, vehicleColors, setFeatureTag } from './vehicleFeatures.mjs';
import { formatPlateNumber } from './plateNumber.mjs';
import { candidateReviewRequired, plateCandidates } from './plateHistory.mjs';
import { plateNumberOrEmpty as numberOf } from './plateRules.mjs';
import { vehicleEntryLead, vehicleEntryNote } from './returnPoint.mjs';
import { fastPress } from './fastPress.mjs';
import { plateKana, plateRegionGroups } from './plateLists.mjs';
import { CapsuleButton } from './ui/CapsuleButton.jsx';
import { ChevronLeft } from './ui/NavBar.jsx';
import { Backspace, Keypad } from './ui/Keypad.jsx';
import { LanguageButton } from './ui/LanguageButton.jsx';
import { VisitChip } from './ui/VisitChip.jsx';
import { AlertIcon, CheckIcon, ChevronRight, CloseIcon, InfoIcon, PlusIcon } from './ui/icons.jsx';
import { NavLead, PauseNote, QuickNewButton, ReturnPill, useSettledPress } from './ui/QuickReturn.jsx';
import './VehicleEntry.css';
import './VehicleEntryP10.css';

// C-V1〜V7: 車号・候補・補足・地名・かな・分類番号・車の特徴. Candidates are local demo plate
// snapshots only. A number is required for intake; 0 explicitly means no motor vehicle.
const plateFields = [['region', '地名'], ['kind', '分類番号'], ['kana', 'かな']];
const pickerPages = ['region', 'kana', 'kind', 'feature'];
// Gojuon table, one column per consonant row; cells not in plateKana (お・し・へ, gaps) stay empty.
const gojuon = [...'あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもや_ゆ_よらりるれろわ___を'];
const kindPresets = ['00', '01', '30'].flatMap(tail => ['1', '3', '4', '5', '8'].map(head => head + tail));
const blankFeature = { featureTags: {}, featureNote: '' };

// H2-Quick: `returnTo` ({title, detail, note, callNumber}) turns the new visit's top-left control into the
// return pill; `onReturn(plate, vehicle)` goes back (App creates the visit first when anything was entered).
// Editing a visit: `quickNew(snapshot)` leaves this page half-done for a new visit; `resume` re-opens it.
// `pendingCheck` (field only): a visit created on the way back still needs its candidate check before saving.
export function VehicleEntry({ initialPlate, history = [], initialFeature = blankFeature, initialField = 'details', isNew, bubbles, activeId, close, save, error = '', returnTo, onReturn, quickNew, resume, pendingCheck = false }) {
  const t = useT();
  const visit = isNew ? null : bubbles.find(b => b.id === activeId);
  const quickEntry = !isNew && ['region', 'kind', 'kana'].includes(initialField);
  // 'number' = the B12 「車号を入れる」 marker: open straight on the number page.
  const firstPage = isNew || initialField === 'number' ? 'number' : 'details';
  const [candidateMessage, setCandidateMessage] = useState('');
  const [copiedNumber, setCopiedNumber] = useState(resume?.copiedNumber || '');
  const [candidateDecision, setCandidateDecision] = useState(resume?.candidateDecision || null);
  const [plate, setPlate] = useState({ region: '', kind: '', kana: '', number: '', ...initialPlate });
  const [vehicle, setVehicle] = useState(() => ({ featureTags: { ...(initialFeature.featureTags || {}) }, featureNote: initialFeature.featureNote || '' }));
  const [page, setPage] = useState(resume?.page || firstPage);
  const [returnPage, setReturnPage] = useState(resume?.returnPage || (isNew ? 'number' : 'details'));
  const [regionGroup, setRegionGroup] = useState(() => resume?.regionGroup ?? Math.max(0, plateRegionGroups.findIndex(group => group.names.includes(initialPlate.region))));
  const candidateTrigger = useRef(null);
  const dismissCandidates = () => { setPage('number'); requestAnimationFrame(() => candidateTrigger.current?.focus()); };
  useEffect(() => {
    if (page !== 'candidates') return;
    const escape = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismissCandidates(); } };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [page]);

  // B13: the number is compared and shown as its numeric value; what was typed stays in the box.
  const number = numberOf(plate.number);
  const shown = { ...plate, number };
  const update = (key, value) => {
    setCandidateMessage('');
    if (key === 'number') setCandidateDecision(null);
    if (key === 'number' && copiedNumber && value !== copiedNumber) { setCopiedNumber(''); setPlate({ number: value, region: '', kind: '', kana: '' }); }
    else setPlate(v => ({ ...v, [key]: value }));
  };
  const candidates = plateCandidates(history, plate.number);
  const reviewRequired = candidateReviewRequired({ isNew, pendingCheck }, plate.number, candidates, candidateDecision);
  const submit = () => { if (reviewRequired) { setPage('candidates'); return; } save(plate, vehicle); };
  const checkCandidates = () => { if (candidates.length) setPage('candidates'); else setCandidateMessage('同じ車号の候補はありません。そのまま入力を続けられます。'); };
  const open = (key, from) => { setReturnPage(from); setPage(key); };
  const back = () => setPage(returnPage);
  const pick = (key, value) => { update(key, value); if (!quickEntry) back(); };
  const toggleTag = (category, value) => setVehicle(v => setFeatureTag(v, category, v.featureTags?.[category] === value ? '' : value));
  const typeKind = key => update('kind', (plate.kind + key).slice(0, 3));
  const plateWords = value => [...plateFields.map(([key, label]) => value[key] || `${t(label)} ${t('未入力')}`), formatPlateNumber(value.number) || t('車号 未入力')].join(' ');

  // I2: on a new visit's number page the top-left control sits where the board's 新しい来場 / the page's ＋ was
  // pressed to open it. Picker and edit pages (V2–V7) are not guarded.
  const backAction = useRef(null);
  const settledBack = useSettledPress(event => backAction.current?.(event), isNew && page === 'number');
  const bar = ({ backLabel, backIcon, onBack, title, titleId, onClose = close, closeLabel = '入力を閉じる', chip = true, autoFocusBack = false }) => {
    const picker = pickerPages.includes(page);
    backAction.current = onBack;
    const backButton = <CapsuleButton variant="plain" icon={backIcon ? <ChevronLeft/> : undefined} onClick={settledBack} autoFocus={autoFocusBack}>{t(backLabel)}</CapsuleButton>;
    const lead = vehicleEntryLead({ isNew, returnTo, page, quickNew });
    const leading = lead === 'pill' ? <ReturnPill back={returnTo} onClick={() => onReturn(plate, vehicle, candidateDecision)}/>
      : lead === 'quick-new' ? <NavLead>{backButton}<QuickNewButton onClick={() => quickNew({ plate, vehicle, page, returnPage, regionGroup, field: initialField, candidateDecision, copiedNumber })}/></NavLead>
      : backButton;
    return <header className="c-navbar c-vehicle-bar">
      {leading}
      <div className="c-navbar-title">
        <h1 id={titleId}>{title}</h1>
        {isNew && <p className="c-vehicle-sub">{t('来場番号は作成時に発行')}</p>}
      </div>
      <div className="c-navbar-right">
        {chip && visit && <VisitChip visit={{ ...visit, plate: shown }} showDate={!picker} showPlate={picker} activeField={picker ? page : undefined}/>}
        {chip && !visit && picker && <div className="c-vehicle-platepill"><JapanesePlate plate={shown} size="chip" activeField={page}/></div>}
        <LanguageButton/>
        <button type="button" className="c-vehicle-close" aria-label={t(closeLabel)} onClick={onClose}><CloseIcon size={20}/></button>
      </div>
    </header>;
  };

  if (page === 'candidates') {
    const serial = formatPlateNumber(number);
    const missing = candidate => plateFields.filter(([key]) => !candidate[key]).map(([, label]) => label);
    return <section className="c-vehicle" data-vehicle-p10="" role="dialog" aria-modal="true" aria-labelledby="candidate-title">
      {bar({ backLabel: '入力へ戻る', backIcon: true, onBack: dismissCandidates, onClose: dismissCandidates, closeLabel: '候補を閉じる', chip: false, autoFocusBack: true, titleId: 'candidate-title',
        title: <><span className="c-v2-title"><span className="c-num">{serial}</span>{t(' の車牌候補')}</span><span className="c-v2-count"><span className="c-num">{candidates.length}</span>{'\u00a0'}{t('件')}</span></> })}
      <main className="c-vehicle-main c-v2">
        <div className="c-v2-caption">
          <p>{t('実際の車牌と一致するものを選んでください。未入力の項目は後から補えます。')}</p>
          <p>{t('このデモ内の車牌記録のみ・顧客管理には未接続')}</p>
        </div>
        <section className="c-v2-grid" aria-label={t('車牌候補')}>
          {candidates.map(candidate => <button type="button" key={JSON.stringify(candidate)} className="c-v2-card" aria-label={`${t('この車牌を使う')} ${plateWords(candidate)}`}
            onClick={() => { setPlate({ ...candidate }); setCopiedNumber(candidate.number); setCandidateDecision({ number: candidate.number, action: 'selected' }); setCandidateMessage(isNew ? '車牌だけを反映しました。今回の来場は新しく作成します。' : ''); dismissCandidates(); }}>
            {missing(candidate).length
              ? <span className="c-v2-badge" data-tone="missing">{missing(candidate).map(label => t(label)).join('・')} {t('未入力')}</span>
              : <span className="c-v2-badge" data-tone="ok"><CheckIcon size={16}/>{t('すべて入力済み')}</span>}
            <span className="c-v2-plate"><JapanesePlate plate={candidate} size="identity"/></span>
            <span className="c-v2-use"><CheckIcon size={20}/>{t('この車牌を使う')}</span>
          </button>)}
          <button type="button" className="c-v2-card" data-none="" onClick={() => { setCandidateDecision({ number: plate.number, action: 'skip' }); setCandidateMessage(isNew ? '候補を使わず、新しい来場として作成します。' : ''); dismissCandidates(); }}>
            <span className="c-v2-badge">{t('どれも違う')}</span>
            <span className="c-v2-none">
              <span className="c-v2-plus" aria-hidden="true"><PlusIcon size={28}/></span>
              <span>{t('車号')} <b className="c-num">{serial}</b> {t('だけで続けます。')}<br/>{t('ほかの項目は後から補えます。')}</span>
            </span>
            <span className="c-v2-skip">{t('候補を使わず新規入力')}</span>
          </button>
        </section>
      </main>
      <footer className="c-vehicle-foot c-v2-foot">
        <InfoIcon size={20}/>
        <p role="status">{t(isNew ? '選択しても、来場はまだ作成されません。' : `選んだ車牌を この来場（来場 ${visit.callNumber} 番）に反映します。`)}</p>
      </footer>
    </section>;
  }

  const picker = pickerPages.includes(page);
  const title = { number: isNew ? '車号を入れて、新しい来場' : '車号を変更', details: '車両の補足', region: '地名を選ぶ', kana: 'かなを選ぶ', kind: '分類番号を入れる', feature: '車の特徴を選ぶ' }[page];
  const closing = quickEntry || !picker;
  const errorLine = error && <p className="c-inline-error c-vehicle-error" role="alert"><AlertIcon/>{t(error)}</p>;
  const helper = '車号は必須です。車でない場合は 0 を入れてください。';
  const tags = vehicle.featureTags || {};
  const group = plateRegionGroups[regionGroup];
  const chosenTags = [tags['色'], tags['車種']].filter(Boolean);

  return <section className="c-vehicle" data-vehicle-p10="" role="dialog" aria-modal="true" aria-labelledby="vehicle-entry-title">
    {bar({ backLabel: closing ? 'キャンセル' : '戻る', backIcon: !closing, onBack: closing ? close : back, title: t(title), titleId: 'vehicle-entry-title' })}

    {['number','details'].includes(page) && <div className="c-vehicle-main c-p10-plate">
      <section className="c-p10-plate-left" aria-label={t('車号と車牌')}>
        <div className="c-vehicle-value">
          <div className="c-vehicle-value-head"><label htmlFor="visit-number">{t('車号')}</label><span className="c-vehicle-badge" data-tone="action">{t('必須 · 1〜4桁')}</span></div>
          <input id="visit-number" className="c-num" aria-label={t('車号')} readOnly inputMode="none" autoComplete="off" value={plate.number} placeholder={t('車号')} maxLength={4}/>
        </div>
        <div className="c-p10-plate-preview"><JapanesePlate plate={shown} size="identity" activeField="number"/></div>
        <Keypad decimal={false} onKey={key=>update('number',(plate.number+key).slice(0,4))} onClear={()=>update('number','')} onBackspace={()=>update('number',plate.number.slice(0,-1))}/>
        {vehicleEntryNote({isNew,returnTo,candidateMessage})==='pause'?<PauseNote text={returnTo.note}/>:candidateMessage&&<p className="c-p10-plate-note" role="status">{t(candidateMessage)}</p>}
      </section>
      <PlateQuickBoard plate={plate} setField={update} openFeature={()=>open('feature',page)}/>
    </div>}

    {page === 'region' && <div className="c-vehicle-main c-v4">
      <nav className="c-v4-tabs" aria-label={t('地方')}>{plateRegionGroups.map((item, index) =>
        <button type="button" key={item.label} aria-pressed={index === regionGroup} onClick={() => setRegionGroup(index)}>{index === regionGroup && <CheckIcon/>}<span>{t(item.label)}</span></button>)}</nav>
      <section className="c-vehicle-pick" aria-label={t(group.label)}>
        <div className="c-vehicle-pick-head">
          <h2>{t(group.label)}</h2><span className="c-vehicle-count c-num">{group.names.length}</span>
          <span className="c-vehicle-hint">{regionGroup === 0 ? t('よく来る地名から並べています') : ''}</span>
          <button type="button" className="c-vehicle-clear" onClick={() => pick('region', '')}><CloseIcon/>{t('選択を解除')}</button>
        </div>
        <div className="c-v4-names">{group.names.map(name => <button type="button" key={name} aria-pressed={plate.region === name} onClick={() => pick('region', name)}>{plate.region === name && <CheckIcon size={20}/>}{name}</button>)}</div>
      </section>
    </div>}

    {page === 'kana' && <div className="c-vehicle-main c-v5">
      <section className="c-vehicle-pick" aria-label={t('かな')}>
        <div className="c-vehicle-pick-head">
          <h2>{t('かな')}</h2><span className="c-vehicle-count c-num">{plateKana.length}</span>
          <span className="c-vehicle-hint">{t('五十音表と同じ並び')}</span>
          <button type="button" className="c-vehicle-clear" onClick={() => pick('kana', '')}><CloseIcon/>{t('選択を解除')}</button>
        </div>
        <div className="c-v5-table">{gojuon.map((kana, index) => plateKana.includes(kana)
          ? <button type="button" key={kana} aria-pressed={plate.kana === kana} onClick={() => pick('kana', kana)}>{kana}</button>
          : <span key={`gap-${index}`} aria-hidden="true"/>)}</div>
      </section>
    </div>}

    {page === 'kind' && <div className="c-vehicle-main c-v6">
      <section className="c-v6-left" aria-label={t('分類番号')}>
        <div className="c-vehicle-value">
          <div className="c-vehicle-value-head"><label htmlFor="visit-kind">{t('分類番号')}</label><span className="c-vehicle-badge">{t('任意')}</span></div>
          <input id="visit-kind" className="c-num" aria-label={t('分類番号')} readOnly inputMode="none" autoComplete="off" value={plate.kind} maxLength={3} placeholder={t('例 300')} onChange={e => update('kind', e.target.value.toUpperCase().replace(/[^0-9ACFHKLMPXY]/g, '').slice(0, 3))}/>
        </div>
        <h2>{t('番号をタップして選択')}</h2>
        <div className="c-v6-presets">{kindPresets.map(value => <button type="button" key={value} className="c-num" aria-pressed={plate.kind === value} onClick={() => pick('kind', value)}>{plate.kind === value && <CheckIcon/>}{value}</button>)}</div>
      </section>
      <section className="c-v6-keys" aria-label={t('分類番号のキー')}>
        <div role="group" aria-label={t('数字')} className="c-v6-digits">
          {'789456123'.split('').map(key => <button type="button" key={key} className="c-key" {...fastPress(() => typeKind(key))}>{key}</button>)}
          <button type="button" className="c-key" data-fn="" data-clear="" {...fastPress(() => update('kind', ''))}>{t('すべて消す')}</button>
          <button type="button" className="c-key" {...fastPress(() => typeKind('0'))}>0</button>
          <button type="button" className="c-key" data-fn="" aria-label={t('1文字消す')} {...fastPress(() => update('kind', plate.kind.slice(0, -1)))}><Backspace size={36}/></button>
        </div>
        <div role="group" aria-label={t('分類番号の英字')} className="c-v6-letters">
          <span aria-hidden="true">{t('英字')}</span>
          <div>{'ACFHKLMPXY'.split('').map(key => <button type="button" key={key} className="c-key" {...fastPress(() => typeKind(key))}>{key}</button>)}</div>
        </div>
      </section>
    </div>}

    {page === 'feature' && <div className="c-vehicle-main c-v7">
      <div className="c-v7-summary">
        <div role="status"><small>{t('選択中')}</small><strong>{chosenTags.length ? chosenTags.map(tag => t(tag)).join(' · ') : '—'}</strong></div>
        <span className="c-v7-rule" aria-hidden="true"/>
        <label className="c-v7-note"><small>{t('元の特徴文 · タグを選んでも消えません')}</small>
          <input type="text" value={vehicle.featureNote} placeholder={t('自由に書けます（任意）')} onChange={e => setVehicle(v => ({ ...v, featureNote: e.target.value }))}/>
        </label>
      </div>
      <section className="c-v7-colors" aria-label={t('色')}>
        <h2>{t('色')}</h2>
        <div>{vehicleColors.map(([name]) => <button type="button" key={name} aria-pressed={tags['色'] === name} onClick={() => toggleTag('色', name)}>
          <span className="c-v7-swatch" data-color={name} aria-hidden="true"/>{t(name)}{tags['色'] === name && <CheckIcon/>}
        </button>)}</div>
      </section>
      <section className="c-v7-types" aria-label={t('車種')}>{vehicleGroups.map(item => <div key={item.labels[0]} role="group" aria-label={t(item.labels[0])}>
        <h3>{t(item.labels[0])}</h3>
        <div data-columns={item.types.length > 4 ? 3 : 2}>{item.types.map(([name]) => <button type="button" key={name} aria-pressed={tags['車種'] === name} onClick={() => toggleTag('車種', name)}>
          {tags['車種'] === name && <CheckIcon/>}{t(name)}
        </button>)}</div>
      </div>)}</section>
    </div>}

    {errorLine}
    <footer className="c-vehicle-foot">
      {['number','details'].includes(page) ? <div className="c-vehicle-foot-left">
        {!isNew && <CapsuleButton variant="plain" disabled={!number} onClick={checkCandidates}>{t('候補を確認')}</CapsuleButton>}
        <p id="vehicle-no-number-help">{t(helper)}</p>
      </div> : <p className="c-vehicle-foot-note">{t(page === 'details' ? '補足は後から変更できます' : quickEntry ? '選択後に保存・キャンセルで変更なし' : '任意の補足')}</p>}
      {picker && !quickEntry
        ? <CapsuleButton variant="primary" size={64} icon={<CheckIcon size={22}/>} onClick={back}>{t('入力画面へ戻る')}</CapsuleButton>
        : <CapsuleButton ref={candidateTrigger} variant="primary" size={64} icon={<CheckIcon size={22}/>} disabled={!number} onClick={submit}>
          {t(quickEntry ? '保存して戻る' : isNew ? (reviewRequired ? '車号の入力完了・候補を確認' : 'この車号で来場を作る') : '変更を保存')}
        </CapsuleButton>}
    </footer>
  </section>;
}
