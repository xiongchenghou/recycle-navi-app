import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { useI18n } from '../i18n/useI18n';
import {
  PLATE_REGIONS, VALID_PLATE_CLASS_LETTERS,
  filterPlateClass, explainPlateClassInput, validatePlateClass, validatePlateKana,
  type PlateMessage,
} from '../utils/plateValidation';
import { usePlateSuggestions } from '../hooks/usePlateSuggestions';
import { KANA_ROWS_FIXED } from '../utils/kanaTable';
import { usePlateCombos, useRegionClasses } from '../hooks/usePlateCombos';
import {
  formatPlateNumber, historyItems, isApplicableCombo, plateFieldStatus, currentPlateField, sameCombo, shortComboDate,
  type CameraCombo, type HistoryItem, type PlateField,
} from '../utils/plateCombos';
import { clockOf } from '../utils/yardArrival';
import { PLATE_ENTRY_SUGGESTION_LIMITS, matchKanaRomaji, searchRegions, toHiraganaKana } from '../utils/plateSearch';
import '../styles/PlateQuickEntry.css';

type Field = 'region' | 'plateClass' | 'kana';
const REGIONS = new Set(PLATE_REGIONS.flatMap(group => group.regions));
const CLASS_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

export interface PlateQuickEntryHandle { finish: () => void; focusRegion: () => void; focusField: (field: 'region' | 'plateClass' | 'kana') => void; }

export interface PlateQuickEntryProps {
  region: string;
  plateClass: string;
  kana: string;
  initialRegion?: string;
  initialPlateClass?: string;
  initialKana?: string;
  onRegionChange: (value: string) => void;
  onClassChange: (value: string) => void;
  onKanaChange: (value: string) => void;
  onConfirm: () => void | Promise<boolean | void>;
  /** false: 主档の値を変えるときの上書き確認を出さない（呼び出し側が「空の欄だけ書く」ので上書きが起きない） */
  askOverwrite?: boolean;
  onClearAll: () => void;
  onClose: () => void;
  onValidityChange?: (valid: boolean) => void;
  /** ローマ字を打ちかけて字が決まっていない間も「無効」と報告する（主釦で確かめる窓用。打った字を黙って捨てないため） */
  reportPendingKana?: boolean;
  embedded?: boolean;
  disabled?: boolean;
  customerLabel?: string;
  plateNo?: string;
  /** 保存先の顧客。「よく使う」をその客自身の値から並べる（BOARD #45）。無ければ店全体 */
  customerId?: number | null;
  /** 既定の見出し・説明の代わりに置く（車を足す窓の車番と大きな車牌） */
  header?: ReactNode;
  /** 下の帯の「クリア」より前に置く釦 */
  actionsStart?: ReactNode;
  /** 下の帯の「完了」の代わりに置く物 */
  actionsEnd?: ReactNode;
  /** 開いたとき最初の欄へ焦点を置くか（外に先の入力欄があるときは false） */
  autoFocus?: boolean;
  /**
   * 選んだら次の欄へ進む流れ（Tab は 地域→分類→かな→focusNext で、札の列を通らない）。
   * focusNext はかなの次、submit はかなの欄の Enter。
   */
  /** blocked: reportPendingKana のとき、打ちかけが残っていて保存を止めた（確認の保存など、呼び手の主釦を通らない入口から） */
  flow?: { focusNext: () => void; submit: () => void; blocked?: () => void; overwritePrompt?: (open: boolean) => void };
  /**
   * 開単の車牌詳細（大王 2026-11-19「B 一键整套」）: 車番 plateNo で以前登記した 3 つの組を 1 行に並べ、押すとまとめて入る。
   * camera は入場カメラが読んだ組（揃っていれば先頭）。渡したときだけ、選んだ地域でよく使う分類番号にも点が付く。
   */
  history?: { camera?: CameraCombo | null };
}

/** Three-part plate editor. Choices stay visible together so mouse users never have to open three fields. */
const PlateQuickEntry = forwardRef<PlateQuickEntryHandle, PlateQuickEntryProps>(function PlateQuickEntry({
  region, plateClass, kana,
  initialRegion = region, initialPlateClass = plateClass, initialKana = kana,
  onRegionChange, onClassChange, onKanaChange, onConfirm, askOverwrite = true, onClearAll, onClose,
  onValidityChange, reportPendingKana = false, embedded = false, disabled = false, customerLabel, plateNo, customerId,
  header, actionsStart, actionsEnd, autoFocus = true, flow, history,
}, ref) {
  const { t } = useI18n();
  const id = useId();
  const firstField = useRef<Field>(!region ? 'region' : !plateClass ? 'plateClass' : !kana ? 'kana' : 'region');
  const [active, setActive] = useState<Field | null>(null);
  const [regionDraft, setRegionDraft] = useState(region);
  const [regionEditing, setRegionEditing] = useState(false);
  const [showAllRegions, setShowAllRegions] = useState(false);
  const [kanaDraft, setKanaDraft] = useState(kana);
  const [kanaComposing, setKanaComposing] = useState(false);
  const [classHint, setClassHint] = useState<PlateMessage | null>(null);
  const [regionHint, setRegionHint] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [partialSaved, setPartialSaved] = useState(false);
  const [confirmOverwrite, setConfirmOverwrite] = useState(false);
  // 上書きの確認が出ている間、呼び手の主釦は止める（保存の口を確認の中の 1 つにする）
  const overwritePrompt = flow?.overwritePrompt;
  const overwriteSaveRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    overwritePrompt?.(confirmOverwrite);
    // 押した主釦が止まると焦点が BODY へ落ちるので、確認の中の保存へ移す
    if (confirmOverwrite) overwriteSaveRef.current?.focus();
  }, [confirmOverwrite, overwritePrompt]);
  // 🔴 「よく使う」は真のデータから（その客 → 店全体の「最近よく使う」順・BOARD #45）。以前は写し込みの 8 つと端末の localStorage だった。
  // 三区画の車牌詳細は枠を増やす（分類 18・地域 20・大王 2026-10-11）
  const suggestions = usePlateSuggestions(customerId, undefined, PLATE_ENTRY_SUGGESTION_LIMITS);
  const withHistory = !!history;
  const comboState = usePlateCombos(plateNo, withHistory);
  const regionClasses = useRegionClasses(withHistory ? region : '');
  const regionClassSet = new Set(regionClasses);
  const [appliedCombo, setAppliedCombo] = useState<HistoryItem | null>(null);
  const regionRef = useRef<HTMLInputElement>(null);
  const classRef = useRef<HTMLInputElement>(null);
  const kanaRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const focused = useRef(false);
  const submitting = useRef(false);
  const composingKana = useRef(false);
  const lastClassEdit = useRef<string | null>(null);
  const swipeStart = useRef<number | null>(null);
  const blocked = disabled || saving;

  useEffect(() => { setRegionDraft(region); }, [region]);
  useEffect(() => { setKanaDraft(kana); }, [kana]);
  useEffect(() => {
    if (lastClassEdit.current !== plateClass) setClassHint(null);
    lastClassEdit.current = null;
  }, [plateClass]);
  useEffect(() => {
    if (!autoFocus || embedded || disabled || focused.current || window.innerWidth < 768 || !window.matchMedia?.('(pointer: fine)').matches) return;
    const frame = requestAnimationFrame(() => {
      if (focused.current) return;
      focused.current = true;
      const target = firstField.current === 'region' ? regionRef : firstField.current === 'plateClass' ? classRef : kanaRef;
      target.current?.focus();
      target.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, embedded, disabled]);

  const query = regionEditing ? regionDraft.trim() : '';
  // 🔴 探し方は utils/plateSearch.ts の 1 本（漢字・読み・ローマ字「yoko」→横浜。iPad と共有）
  const regionMatches = new Set(searchRegions(query));
  const filteredGroups = PLATE_REGIONS.map(group => ({
    ...group,
    regions: group.regions.filter(value => !query || regionMatches.has(value) || group.area.includes(query)),
  })).filter(group => group.regions.length > 0);
  const filteredRegions = filteredGroups.flatMap(group => group.regions);
  const regionInvalid = regionEditing && !!regionDraft.trim() && !REGIONS.has(regionDraft.trim());
  // 「値が間違っている」（赤・完了を塞ぐ）と「今の打鍵は落とした」（説明だけ）は別物。
  // 300 が入っていて 4 桁目を叩いたときの「3桁までです」を前者と同じ見た目・同じ門で
  // 扱うと、正しい値のまま赤く出て完了も押せない（大王 2026-09-16）
  const classInvalid = validatePlateClass(plateClass);
  const classError = classInvalid ? t(classInvalid.key, classInvalid.params) : null;
  const classNote = classError || !classHint ? null : t(classHint.key, classHint.params);
  // ローマ字で打っている途中（「r」→ ら行だけ残す）。候補が在る間は誤りと言わない（大王 2026-09-26）
  const kanaRomaji = /^[a-z]+$/i.test(kanaDraft) ? matchKanaRomaji(kanaDraft) : null;
  // 既に持っている値（「へ」が外れる前の記録など）は赤くしない —— 断るのは新しく書く値だけ
  const kanaError = !kanaComposing && kanaDraft !== initialKana && validatePlateKana(kanaDraft) && !(kanaRomaji && kanaRomaji.candidates.length > 0)
    ? t('plateQuick.kanaInvalid') : null;
  const hasInvalid = regionInvalid || !!classError || !!kanaError || kanaComposing;
  const overwriteRows = [
    initialRegion && region !== initialRegion ? [t('plateUi.region'), initialRegion, region || '—'] : null,
    initialPlateClass && plateClass !== initialPlateClass ? [t('plateUi.classShort'), initialPlateClass, plateClass || '—'] : null,
    initialKana && kana !== initialKana ? [t('plateUi.kana'), initialKana, kana || '—'] : null,
  ].filter((row): row is string[] => !!row);

  const kanaPending = !!kanaRomaji && kanaRomaji.candidates.length > 0 && kanaDraft !== kana;
  const reportedValid = !hasInvalid && !(reportPendingKana && kanaPending);
  useEffect(() => { onValidityChange?.(reportedValid); }, [onValidityChange, reportedValid]);
  useEffect(() => { setConfirmOverwrite(false); setPartialSaved(false); setSaveFailed(false); }, [region, plateClass, kana]);

  const focusField = (field: Field) => {
    if (blocked) return;
    setActive(field);
    const target = field === 'region' ? regionRef : field === 'plateClass' ? classRef : kanaRef;
    target.current?.focus();
    target.current?.select();
  };
  const chooseRegion = (value: string) => {
    if (blocked) return;
    onRegionChange(value);
    setRegionDraft(value);
    setRegionEditing(false);
    setRegionHint(false);
  };
  /** 札を押す: 同じ札をもう一度押すと外す（押し間違いを戻す口）。選んだときだけ次へ進む */
  const pressRegion = (value: string) => {
    if (region === value) { chooseRegion(''); return; }
    chooseRegion(value);
    if (flow) focusField('plateClass');
  };
  const pressClass = (value: string) => {
    if (plateClass === value) { changeClass(''); return; }
    changeClass(value);
    if (flow) focusField('kana');
  };
  const pressKana = (value: string) => {
    if (kana === value) { updateKana(''); return; }
    updateKana(value);
    flow?.focusNext();
  };
  /** 以前の組を押す: 3 つまとめて入れ、焦点は「完了」へ（見て合っていれば押すだけ） */
  const applyCombo = (item: HistoryItem) => {
    // 一部だけ入って混ざった組にならないよう、書く前に 3 つとも確かめる（historyItems でも外してある）
    if (blocked || !isApplicableCombo(item)) return;
    chooseRegion(item.region);
    changeClass(item.plateClass);
    setKanaDraft(item.kana);
    updateKana(item.kana);
    setAppliedCombo(item);
    if (flow) flow.focusNext();
    else if (!embedded) requestAnimationFrame(() => confirmRef.current?.focus());
  };
  const advanceRegion = () => {
    if (regionInvalid) {
      if (filteredRegions.length === 1) {
        chooseRegion(filteredRegions[0]);
        focusField('plateClass');
      }
      else setRegionHint(true);
      return;
    }
    focusField('plateClass');
  };
  const changeClass = (value: string) => {
    const next = filterPlateClass(value);
    lastClassEdit.current = next;
    onClassChange(next);
    setClassHint(explainPlateClassInput(value));
  };
  const updateKana = (value: string) => {
    setKanaDraft(value);
    if (!validatePlateKana(value)) onKanaChange(value);
  };
  /**
   * かな欄に直接打った字。ローマ字なら格子を絞り、1 字に決まったらその字にして次へ（完了の釦）。
   * カタカナはひらがなへ。IME で打ったひらがなは従来どおり。
   */
  const typeKana = (raw: string) => {
    if (/^[a-z]+$/i.test(raw)) {
      const m = matchKanaRomaji(raw);
      if (m.determined) {
        updateKana(m.determined);
        if (flow) flow.focusNext();
        else if (!embedded) requestAnimationFrame(() => confirmRef.current?.focus());
        return;
      }
      setKanaDraft(raw);
      return;
    }
    const typed = toHiraganaKana(raw);
    updateKana(typed);
    if (flow && typed && !validatePlateKana(typed)) flow.focusNext();
  };
  const finish = async (overwriteApproved = false) => {
    if (blocked || submitting.current) return;
    // 確認を出した後でも打ちかけは足せるので、呼び手の主釦だけでなく保存の入口そのものでも止める
    if (reportPendingKana && !reportedValid) {
      setConfirmOverwrite(false);
      flow?.blocked?.();
      return;
    }
    if (askOverwrite && overwriteRows.length > 0 && !overwriteApproved) {
      setConfirmOverwrite(true);
      return;
    }
    submitting.current = true;
    setSaving(true);
    setSaveFailed(false);
    setPartialSaved(false);
    try {
      const result = await onConfirm();
      if (result === false) { setSaveFailed(true); return; }
      if (hasInvalid) {
        setPartialSaved(true);
        setRegionHint(regionInvalid);
        return;
      }
      onClose();
    } catch {
      setSaveFailed(true);
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  };
  useImperativeHandle(ref, () => ({ finish: () => { void finish(); }, focusRegion: () => focusField('region'), focusField }));

  const handleEnter = (event: KeyboardEvent<HTMLInputElement>, field: Field) => {
    if (flow && event.key === 'Tab') {
      const order: Field[] = ['region', 'plateClass', 'kana'];
      const next = order.indexOf(field) + (event.shiftKey ? -1 : 1);
      if (next < 0) return; // 地域の Shift+Tab は外の欄へ（既定の動き）
      event.preventDefault();
      if (next < order.length) focusField(order[next]);
      else flow.focusNext();
      return;
    }
    if (!embedded && field === 'kana' && event.key === 'Tab' && !event.shiftKey) {
      event.preventDefault();
      confirmRef.current?.focus();
      return;
    }
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    event.stopPropagation();
    if (blocked) return;
    if (field === 'region') advanceRegion();
    else if (field === 'plateClass') { if (!classError) focusField('kana'); }
    else if (flow) flow.submit();
    else if (!embedded) void finish();
  };

  const fullPlate = [region || '—', plateClass || '—', kana || '—', plateNo || ''].filter(Boolean).join(' ');
  const values = { region, plateClass, kana };
  const currentField = currentPlateField(values, active);
  const filledCount = [region, plateClass, kana].filter(Boolean).length;
  const statusPill = (field: PlateField, value: string) => {
    const status = plateFieldStatus(field, values, active);
    return <span className={`plate-quick-entry__status is-${status}`} data-status={status}>
      {status === 'done' ? `✓ ${value}` : t(status === 'current' ? 'plateQuick.statusCurrent' : 'plateQuick.statusEmpty')}</span>;
  };
  const panelClass = (field: PlateField) => `plate-quick-entry__panel${currentField === field ? ' is-current' : ''}`;
  const plateSlot = (field: PlateField, value: string, label: string, extra: string) => (
    <button type="button" className={`plate-quick-entry__slot plate-quick-entry__slot--${extra}${value ? '' : ' is-empty'}${currentField === field ? ' is-current' : ''}`}
      aria-label={t('plateQuick.slotLabel', { field: label, value: value || t('plateQuick.statusEmpty') })}
      disabled={blocked} onClick={() => focusField(field)}>{value || label}</button>);
  const items = comboState.status === 'ready' ? historyItems(comboState.combos, history?.camera) : historyItems([], history?.camera);
  const historyNote = items.length > 0 ? null
    : comboState.status === 'idle' ? t('plateQuick.historyIdle')
      : comboState.status === 'loading' ? t('plateQuick.historyLoading')
        : comboState.status === 'failed' ? t('plateQuick.historyFailed') : t('plateQuick.historyEmpty');
  const comboFilled = !!appliedCombo && sameCombo(values, appliedCombo);
  const actionsNote = !withHistory || partialSaved || saveFailed ? null
    : comboFilled ? t('plateQuick.comboFilled') : filledCount === 3 ? t('plateQuick.allFilled') : null;
  return (
    <section className={`plate-quick-entry${embedded ? ' plate-quick-entry--embedded' : ''}${withHistory ? ' plate-quick-entry--history' : ''}`} aria-label={t('plateUi.details')} aria-busy={saving}>
      {!embedded && !header && <div className="plate-quick-entry__drag-handle"
        onTouchStart={event => { swipeStart.current = event.touches[0]?.clientY ?? null; }}
        onTouchEnd={event => {
          const start = swipeStart.current;
          swipeStart.current = null;
          if (start != null && (event.changedTouches[0]?.clientY ?? start) - start > 64) void finish();
        }}><span /></div>}
      {header ?? <><header className="plate-quick-entry__heading">
        {/* 実物の車牌の形で見せる（大王 2026-11-19「B」①）。空の枠は点線・押すとその欄へ。読み上げは全体の一文 */}
        <div className="plate-quick-entry__plate" role="group" aria-label={t('plateQuick.previewLabel', { plate: fullPlate })} data-plate-preview={fullPlate}>
          <div className="plate-quick-entry__plate-top">{plateSlot('region', region, t('plateUi.region'), 'region')}{plateSlot('plateClass', plateClass, t('plateUi.classShort'), 'class')}</div>
          <div className="plate-quick-entry__plate-bottom">{plateSlot('kana', kana, t('plateUi.kana'), 'kana')}<span className="plate-quick-entry__plate-no" aria-hidden="true">{formatPlateNumber(plateNo) || '・・・・'}</span></div>
        </div>
        <div className="plate-quick-entry__identity">
          <span className="plate-quick-entry__eyebrow">{t('plateUi.details')}</span>
          <span className="plate-quick-entry__filled">{t('plateQuick.filledCount', { n: filledCount })}</span>
          {customerLabel && <span className="plate-quick-entry__customer">{t('plateQuick.customer', { name: customerLabel })}</span>}
          <p className="plate-quick-entry__help" id={`${id}-help`}>{t(embedded ? 'plateQuick.embeddedHelp' : 'plateQuick.help')}</p>
        </div>
        {!embedded && !header && <button type="button" className="plate-quick-entry__close" disabled={blocked} onClick={() => void finish()} aria-label={t('plateUi.close')}>×</button>}
      </header></>}
      {/* 🔴 最高指示 111: 行は常に 50px。読み込み中・失敗・記録なしも同じ席に灰字で（中身が来ても下を動かさない） */}
      {withHistory && <div className="plate-quick-entry__history" role="group" aria-label={t('plateQuick.historyTitle', { no: plateNo || '—' })} data-history-state={items.length > 0 ? 'items' : comboState.status}>
        <span className="plate-quick-entry__history-label">{t('plateQuick.historyTitle', { no: plateNo || '—' })}</span>
        {/* 1 行固定・札は HISTORY_LIMIT（3）個まで（1080 幅で実測して切れずに入る数） */}
        <div className="plate-quick-entry__combos">{items.map(item => {
          const on = sameCombo(values, item);
          const sub = item.kind === 'camera'
            ? t('plateQuick.historyCamera', { time: clockOf(item.seenAt) }).trim()
            : item.uses > 0 ? t('plateQuick.historyUses', { n: item.uses, date: shortComboDate(item.lastUsed) }) : t('plateQuick.historyMaster');
          return <button key={`${item.kind}-${item.region}-${item.plateClass}-${item.kana}`} type="button" aria-pressed={on} disabled={blocked}
            className={`plate-quick-entry__combo${item.kind === 'camera' ? ' is-camera' : ''}`} data-combo={item.kind}
            onClick={() => applyCombo(item)}>
            {item.kind === 'camera' && <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><rect x="1.5" y="4" width="13" height="9" rx="2" /><circle cx="8" cy="8.5" r="2.4" /><path d="M5.5 4l1-1.8h3l1 1.8" /></svg>}
            <span>{item.region} {item.plateClass} {item.kana}</span><small>{sub}</small></button>;
        })}</div>
        {historyNote && <span className="plate-quick-entry__history-note">{historyNote}</span>}
        {items.length > 0 && <span className="plate-quick-entry__history-hint">{t('plateQuick.historyHint')}</span>}
      </div>}
      <fieldset disabled={blocked} className="plate-quick-entry__fieldset">
        <legend className="sr-only">{t('plateUi.details')}</legend>
        <div className="plate-quick-entry__workspace">
          <section className={panelClass('region')} aria-labelledby={`${id}-region-title`}>
            <div className="plate-quick-entry__panel-title"><strong id={`${id}-region-title`}>1. {t('plateUi.region')}</strong>{statusPill('region', region)}</div>
            <div className="plate-quick-entry__field-wrap">
            <label className={active === 'region' ? 'plate-quick-entry__field is-active' : 'plate-quick-entry__field'}>
              <span className="sr-only">{t('plateUi.region')}</span>
              <input ref={regionRef} value={regionDraft} autoComplete="off" enterKeyHint="next"
                aria-label={t('plateUi.region')} aria-describedby={`${id}-help${regionHint && regionInvalid ? ` ${id}-region-error` : ''}`}
                aria-invalid={regionHint && regionInvalid}
                onFocus={event => { focused.current = true; setActive('region'); event.currentTarget.select(); }}
                onChange={event => {
                  const value = event.target.value;
                  setRegionDraft(value); setRegionEditing(true); setRegionHint(false);
                  if (!value.trim() || REGIONS.has(value.trim())) onRegionChange(value.trim());
                }} onKeyDown={event => handleEnter(event, 'region')} placeholder={t('plateUi.regionSearch')} />
            </label>
            {regionHint && regionInvalid && <p id={`${id}-region-error`} className="plate-quick-entry__error plate-quick-entry__error--float" role="alert" data-no-jump="float">{t('plateQuick.regionInvalid')}</p>}</div>
            <div className="plate-quick-entry__panel-scroll">
              {!query && <div className="plate-quick-entry__group"><span>{t('plateUi.frequentlyUsed')}</span><div className="plate-quick-entry__chips plate-quick-entry__frequent-regions">{suggestions.regions.map(value => <button key={value} type="button" aria-pressed={region === value} onClick={() => pressRegion(value)}>{value}</button>)}</div><button type="button" className="plate-quick-entry__more" aria-expanded={showAllRegions} onClick={() => setShowAllRegions(value => !value)}>{t('plateQuick.allRegions')} {showAllRegions ? '−' : '+'}</button></div>}
              {(query || showAllRegions) && filteredGroups.map(group => <div key={group.area} className="plate-quick-entry__group"><span>{group.area}</span><div className="plate-quick-entry__chips">{group.regions.map(value => <button key={value} type="button" aria-pressed={region === value} onClick={() => pressRegion(value)}>{value}</button>)}</div></div>)}
              {query && filteredRegions.length === 0 && <p className="plate-quick-entry__help">{t('plateUi.noMatch')}</p>}
            </div>
          </section>

          <section className={panelClass('plateClass')} aria-labelledby={`${id}-class-title`}>
            <div className="plate-quick-entry__panel-title"><strong id={`${id}-class-title`}>2. {t('plateUi.classNumber')}</strong>{statusPill('plateClass', plateClass)}</div>
            <div className="plate-quick-entry__field-wrap">
            <label className={active === 'plateClass' ? 'plate-quick-entry__field is-active' : 'plate-quick-entry__field'}>
              <span className="sr-only">{t('plateUi.classShort')}</span>
              <input ref={classRef} value={plateClass} inputMode="numeric" autoComplete="off" autoCapitalize="characters" spellCheck={false} enterKeyHint="next"
                aria-label={t('plateUi.classNumber')} aria-invalid={!!classError} aria-describedby={classError ? `${id}-class-error` : classNote ? `${id}-class-note` : `${id}-help`}
                maxLength={3}
                onFocus={event => { focused.current = true; setActive('plateClass'); event.currentTarget.select(); }}
                onChange={event => changeClass(event.target.value)} onKeyDown={event => handleEnter(event, 'plateClass')} placeholder="300" />
            </label>
            {classError && <p id={`${id}-class-error`} className="plate-quick-entry__error plate-quick-entry__error--float" role="alert" data-no-jump="float">{classError}</p>}
            {/* 最高指示 111: 「3桁までです」も浮かせる（出入りで下の札を押し下げない） */}
            {classNote && <p id={`${id}-class-note`} className="plate-quick-entry__note plate-quick-entry__error--float" data-no-jump="float">{classNote}</p>}</div>
            <div className="plate-quick-entry__panel-scroll">
              <div className="plate-quick-entry__group"><span className="plate-quick-entry__group-head">{t('plateQuick.commonClasses')}{withHistory && region && suggestions.classes.some(value => regionClassSet.has(value)) && <em className="plate-quick-entry__dot-legend">{t('plateQuick.regionDot', { region })}</em>}</span><div className="plate-quick-entry__chips plate-quick-entry__common-classes">{suggestions.classes.map(value => <button key={value} type="button" aria-pressed={plateClass === value}
                className={withHistory && regionClassSet.has(value) ? 'has-region-dot' : undefined}
                title={withHistory && regionClassSet.has(value) ? t('plateQuick.regionDot', { region }) : undefined}
                onClick={() => pressClass(value)}>{value}</button>)}</div></div>
              <div className="plate-quick-entry__class-tools"><div className="plate-quick-entry__group"><span>{t('plateQuick.numberPad')}</span><div className="plate-quick-entry__numpad">{CLASS_KEYS.map(value => <button key={value} type="button" disabled={plateClass.length >= 3} onClick={() => changeClass(plateClass + value)}>{value}</button>)}<button type="button" aria-label={t('plateQuick.backspace')} onClick={() => changeClass(plateClass.slice(0, -1))}>⌫</button><button type="button" onClick={() => changeClass('')}>{t('plateUi.clear')}</button></div></div>
                <div className="plate-quick-entry__group plate-quick-entry__letters"><span>{t('plateUi.classLetters')}</span><div className="plate-quick-entry__chips">{VALID_PLATE_CLASS_LETTERS.split('').map(value => <button key={value} type="button" disabled={!plateClass || plateClass.length >= 3} onClick={() => changeClass(plateClass + value)}>{value}</button>)}</div></div></div>
            </div>
          </section>

          <section className={panelClass('kana')} aria-labelledby={`${id}-kana-title`}>
            <div className="plate-quick-entry__panel-title"><strong id={`${id}-kana-title`}>3. {t('plateUi.kana')}</strong>{statusPill('kana', kana)}</div>
            <div className="plate-quick-entry__field-wrap">
            <label className={active === 'kana' ? 'plate-quick-entry__field is-active' : 'plate-quick-entry__field'}>
              <span className="sr-only">{t('plateUi.kana')}</span>
              <input ref={kanaRef} value={kanaDraft} autoComplete="off" enterKeyHint="done"
                aria-label={t('plateUi.kana')} aria-invalid={!!kanaError} aria-describedby={kanaError ? `${id}-kana-error` : `${id}-help`}
                onFocus={event => { focused.current = true; setActive('kana'); event.currentTarget.select(); }}
                onCompositionStart={() => { composingKana.current = true; setKanaComposing(true); }}
                onCompositionEnd={event => { composingKana.current = false; setKanaComposing(false); updateKana(event.currentTarget.value); }}
                onChange={event => { if (composingKana.current) setKanaDraft(event.target.value); else typeKana(event.target.value); }}
                onKeyDown={event => handleEnter(event, 'kana')} placeholder="さ" />
            </label>
            {kanaError && <p id={`${id}-kana-error`} className="plate-quick-entry__error plate-quick-entry__error--float" role="alert" data-no-jump="float">{kanaError}</p>}</div>
            {/* 五十音の席は詰めない（使えない字・空席は点線の空き枠・B③）。押せない枠は読み上げにも出さない */}
            <div className="plate-quick-entry__panel-scroll plate-quick-entry__kana-grid">{KANA_ROWS_FIXED.map(row => <div key={row.label} className="plate-quick-entry__kana-row"><span>{row.label}</span>{row.cells.map((value, index) => value ? <button key={value} type="button" aria-pressed={kana === value}
              className={kanaRomaji ? (kanaRomaji.candidates.includes(value) ? 'is-romaji-hit' : 'is-romaji-dim') : undefined}
              onClick={() => pressKana(value)}>{value}</button> : <i key={`gap-${index}`} className="plate-quick-entry__kana-gap" aria-hidden="true" />)}</div>)}</div>
          </section>
        </div>

        {confirmOverwrite && <div className="plate-quick-entry__overwrite" role="alertdialog" aria-label={t('plateQuick.overwriteTitle')}><strong>{t('plateQuick.overwriteTitle')}</strong><div>{overwriteRows.map(([label, before, after]) => <p key={label}><span>{label}</span><b>{before}</b><i>→</i><b>{after}</b></p>)}</div><div><button type="button" onClick={() => setConfirmOverwrite(false)}>{t('ui.common.cancel')}</button><button ref={overwriteSaveRef} type="button" className="plate-quick-entry__confirm" onClick={() => void finish(true)}>{t('plateQuick.overwriteConfirm')}</button></div></div>}
        <div className="plate-quick-entry__actions">
          {actionsStart}
          <button type="button" className="plate-quick-entry__clear" onClick={() => { if (!region) { setRegionDraft(''); setRegionEditing(false); } if (!plateClass) setClassHint(null); if (!kana) setKanaDraft(''); setRegionHint(false); setSaveFailed(false); setPartialSaved(false); onClearAll(); }}>{t('plateUi.clear')}</button>
          {/* 最高指示 111: 保存の結果は釦の間の空き（釦と同じ高さ）に出す。三栏も仮名の札も動かさない・覆わない */}
          {partialSaved && <p className="plate-quick-entry__partial plate-quick-entry__actions-msg" role="status" title={t('plateQuick.partialSaved')} data-no-jump="replace">{t('plateQuick.partialSaved')}</p>}
          {saveFailed && <p className="plate-quick-entry__error plate-quick-entry__actions-msg" role="alert" title={t('slip.plate.saveFailedShort')} data-no-jump="replace">{t('slip.plate.saveFailedShort')}</p>}
          {/* 開単の窓だけ: 釦の間の空き（常に在る・111）に「3 つ入った」を出す */}
          {withHistory && !partialSaved && !saveFailed && <p className="plate-quick-entry__ready plate-quick-entry__actions-msg" role="status" data-no-jump="replace">{actionsNote ?? ''}</p>}
          {actionsEnd ?? (!embedded && <button ref={confirmRef} type="button" className="plate-quick-entry__confirm" onKeyDown={event => { if (event.key === 'Tab' && event.shiftKey) { event.preventDefault(); focusField('kana'); } }} onClick={() => void finish()}>{saving ? t('ui.dialog.saving') : t('plateQuick.done')}</button>)}
        </div>
      </fieldset>
    </section>
  );
});

export default PlateQuickEntry;
