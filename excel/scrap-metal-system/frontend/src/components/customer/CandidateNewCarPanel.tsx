import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Customer } from '../../types';
import { customerApi } from '../../api/customers';
import { useI18n } from '../../i18n/useI18n';
import AnchoredOverlay from '../common/AnchoredOverlay';
import { formatPlateNo } from '../PlateCard';
import PlateQuickEntry, { type PlateQuickEntryHandle } from '../PlateQuickEntry';
import { normalizePlateNo } from '../../utils/currentVisitVehicle';
import { carDateLabel } from '../../utils/plateHistory';
import {
  isValidNewCarPlate, newCarNote, newCarPrimaryKey, otherDriverFrom, ownCarOf, ownCarWithPickedDetails,
  prefilledNewCarPlate, rowCurrentCar, sanitizeNewCarPlate, type CarFacts, type NewCarRowFacts,
} from '../../utils/candidateNewCar';

/** 打ち終わりを待って他の客の記録を引く間隔。主釦は待たせない（止めないので結果を待つ必要が無い） */
const OTHER_DRIVER_DEBOUNCE_MS = 300;

/**
 * 候補の行から老客の新しい車を足す窓（D 草稿 TfHtejYD4sgvd6jWTEdPnP・大王 11-07「全开」）。
 * 468×520 の細い浮き窓をやめ、車牌詳細と同じ 1080×730 の窓に同じ三欄を出す。頭の帯だけがこの窓のもの。
 */
export default function CandidateNewCarPanel({ customer, row, typedPlateNo, getAnchor, onRegister, onPickOwn, onClose }: {
  customer: Customer; row: NewCarRowFacts; typedPlateNo?: string;
  getAnchor: () => HTMLElement | null;
  onRegister: (car: CarFacts, from: CarFacts | null, continueToCounter: boolean) => void;
  onPickOwn: (car: CarFacts, continueToCounter: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [prefilled] = useState(() => prefilledNewCarPlate(customer, typedPlateNo));
  const [plate, setPlate] = useState(prefilled);
  const [region, setRegion] = useState('');
  const [plateClass, setPlateClass] = useState('');
  const [kana, setKana] = useState('');
  const [other, setOther] = useState<{ plate: string; driver: { name: string; date: string } | null }>({ plate: '', driver: null });
  const [plateError, setPlateError] = useState(false);
  const [detailsValid, setDetailsValid] = useState(true);
  const [footMessage, setFootMessage] = useState<'outside' | 'invalid' | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const entryRef = useRef<PlateQuickEntryHandle>(null);
  const focusPlate = () => { inputRef.current?.focus(); inputRef.current?.select(); };
  useEffect(() => {
    focusPlate();
    // 窓は位置が決まるまで隠れていて焦点を受けないので、出た直後の 1 コマでもう一度置く
    const frame = requestAnimationFrame(() => { if (document.activeElement !== inputRef.current) focusPlate(); });
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => { setFootMessage(null); }, [plate, region, plateClass, kana]);

  const dirty = plate !== prefilled || !!(region || plateClass || kana) || !detailsValid;
  const valid = isValidNewCarPlate(plate);
  const own = ownCarOf(customer, plate);
  const current = rowCurrentCar(customer);

  // 同じ車号で別の客が来ていたら知らせるだけ（10-15 v7）。取れなくても黙って進める
  useEffect(() => {
    if (!valid || own) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void customerApi.searchByPlateExact(plate, controller.signal, true).then(({ data }) => {
        setOther({ plate, driver: otherDriverFrom(Array.isArray(data) ? data : [], customer.id, carDateLabel) });
      }).catch(() => { /* 知らせは無くても登記はできる */ });
    }, OTHER_DRIVER_DEBOUNCE_MS);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [plate, valid, own, customer.id]);

  const isCurrentCar = !!current && normalizePlateNo(current.plateNo) === normalizePlateNo(plate);
  const note = newCarNote({ plate, isOwnCar: !!own, isCurrentCar, otherDriver: other.plate === plate ? other.driver : null, prefilled, row });
  // 車番が空なのは下の帯が言う。押してから初めて赤く言う（開いた瞬間から叱らない）
  const noteHidden = note?.key === 'empty' && !plateError;
  const noteText = !note || noteHidden ? '' : note.key === 'other'
    ? t(note.date ? 'ui.customerSearch.newCar.note.other' : 'ui.customerSearch.newCar.note.otherNoDate', { plate: formatPlateNo(note.plate), name: note.name, date: note.date })
    : note.key === 'prefilled' ? t('ui.customerSearch.newCar.note.prefilled', { plate: formatPlateNo(note.plate) })
    : t(`ui.customerSearch.newCar.note.${note.key}`);
  const noteTone = note?.key === 'empty' ? 'error' : note?.tone;

  const picked = { plateRegion: region, plateClass, plateKana: kana };
  const shown = own ? ownCarWithPickedDetails(own, picked) : picked;
  const continuesToCounter = row.actionKey !== 'select';
  const commit = (continueToCounter: boolean) => {
    if (!valid) { setPlateError(true); focusPlate(); return; }
    // 打ちかけの地域・かなを黙って捨てない。クリアか打ち直しで進める
    if (!detailsValid) { setFootMessage('invalid'); return; }
    if (own) onPickOwn(ownCarWithPickedDetails(own, picked), continueToCounter);
    else onRegister({ plateNo: normalizePlateNo(plate), ...picked }, current, continueToCounter);
  };
  const primary = () => commit(continuesToCounter);

  const onPlateKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Tab' && !event.shiftKey) { event.preventDefault(); entryRef.current?.focusRegion(); return; }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    if (!valid) { setPlateError(true); return; }
    entryRef.current?.focusRegion();
  };

  const footText = footMessage === 'outside' ? t('ui.customerSearch.newCar.outsideHint')
    : footMessage === 'invalid' ? t('plateQuick.invalid')
    : !valid ? t('ui.customerSearch.newCar.needPlate')
    : !(shown.plateRegion || shown.plateClass || shown.plateKana) ? t('ui.customerSearch.newCar.emptyOk') : '';
  const part = (value: string, placeholder: string) => value ? <>{value}</> : <i>{placeholder}</i>;
  const title = t('ui.customerSearch.newCar.title', { name: customer.name });
  const target = t(own ? 'ui.customerSearch.newCar.forOwn' : 'ui.customerSearch.newCar.forNew', { name: customer.name });

  return <AnchoredOverlay getAnchor={getAnchor} width={1080} maxHeight={730} viewportModal backdrop backdropClassName="bg-black/35"
    className="customer-search-panel entry-plate-overlay" label={title}
    onDismiss={() => { if (dirty) setFootMessage('outside'); else onClose(); }}>
    <div className="cand-new-car" data-testid="candidate-new-car-panel" data-candidate-car-panel="" data-candidate-no-select="">
      <PlateQuickEntry ref={entryRef} customerId={customer.id} askOverwrite={false} autoFocus={false}
        region={region} plateClass={plateClass} kana={kana}
        onRegionChange={setRegion} onClassChange={setPlateClass} onKanaChange={setKana}
        onValidityChange={setDetailsValid} reportPendingKana onConfirm={primary} onClose={() => { /* 閉じるのは主釦の結果に任せる */ }}
        onClearAll={() => { setRegion(''); setPlateClass(''); setKana(''); entryRef.current?.focusRegion(); }}
        flow={{ focusNext: () => primaryRef.current?.focus(), submit: primary }}
        header={<>
          <div className="cand-new-car__top">
            <div className="cand-new-car__plate">
              <label htmlFor={`cand-new-car-${customer.id}`}>{t('ui.customerSearch.newCar.plate')}<small>1〜9999</small></label>
              <input id={`cand-new-car-${customer.id}`} ref={inputRef} className="cand-new-car__input" data-testid="candidate-new-car-plate"
                inputMode="numeric" autoComplete="off" value={plate} placeholder={t('ui.customerSearch.newCar.placeholder')}
                aria-invalid={plateError && !valid} onKeyDown={onPlateKeyDown}
                onChange={event => { setPlate(sanitizeNewCarPlate(event.target.value)); setPlateError(false); }} />
            </div>
            <div className="cand-new-car__preview">
              <strong data-testid="candidate-new-car-preview">{part(shown.plateRegion, t('plateUi.region'))} {part(shown.plateClass, t('plateUi.classShort'))} {part(shown.plateKana, t('plateUi.kana'))} {part(plate, t('ui.customerSearch.newCar.plate'))}</strong>
              <span title={target}>{target}</span>
            </div>
            <div className="cand-new-car__current">
              {t('ui.customerSearch.newCar.oldLabel')}
              {current ? <>
                <span className="cand-new-car__old" data-testid="candidate-new-car-old">
                  {[current.plateRegion, current.plateClass, current.plateKana].filter(Boolean).join(' ')}
                  <u>{formatPlateNo(current.plateNo)}</u>
                </span>
                {t('ui.customerSearch.newCar.oldKeep')}
              </> : <span>{t('ui.customerSearch.newCar.oldNone')}</span>}
            </div>
          </div>
          <div className={`cand-new-car__note ${noteText ? `cand-new-car__note--${noteTone}` : ''}`} data-testid="candidate-new-car-note"
            data-note={note?.key ?? ''} title={noteText} aria-live="polite">{noteText}</div>
        </>}
        actionsStart={<button type="button" className="cand-new-car__cancel" data-testid="candidate-new-car-cancel" onClick={onClose}>{t('ui.customerSearch.newCar.cancel')}</button>}
        actionsEnd={<>
          <p className={`cand-new-car__msg ${footMessage ? 'cand-new-car__msg--warn' : ''}`} data-testid="candidate-new-car-foot" data-no-jump="replace">{footText}</p>
          <button type="button" className="cand-new-car__secondary" data-testid="candidate-new-car-secondary" aria-disabled={!valid || !!own}
            onClick={() => { if (!own) commit(false); }}>{t('ui.customerSearch.newCar.secondary')}</button>
          <button ref={primaryRef} type="button" className="cand-new-car__primary" data-testid="candidate-new-car-primary" aria-disabled={!valid}
            onClick={primary}>{t(newCarPrimaryKey(!!own, row.actionKey))}</button>
        </>} />
    </div>
  </AnchoredOverlay>;
}
