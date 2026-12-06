import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type SyntheticEvent } from 'react';
import { useI18n } from '../i18n/useI18n';
import AnchoredOverlay from './common/AnchoredOverlay';
import PlateQuickEntry, { type PlateQuickEntryHandle } from './PlateQuickEntry';

export interface PlateDetailDraft { region: string; plateClass: string; kana: string; plateNo: string }

/**
 * 車牌詳細を直す大きい窓（裁定 233・D 草稿 TfHtejYD4sgvd6jWTEdPnP）。候補行の編集・顧客管理・顧客の欄が同じ形を使う。
 * 下書きはこの窓の中だけ: 押すたびに書かず、主釦で onSave、取消・Esc で捨てる。
 */
export default function PlateDetailModal({ title, customerId, initial, plateNoEditable = false, focusField, askOverwrite = true, saveLabel, onSave, onCancel, getAnchor }: {
  title: string;
  customerId?: number | null;
  initial: PlateDetailDraft;
  plateNoEditable?: boolean;
  focusField?: 'region' | 'plateClass' | 'kana';
  askOverwrite?: boolean;
  saveLabel: string;
  /** false を返すと窓は閉じず、下の帯に失敗を出す */
  onSave: (draft: PlateDetailDraft) => void | boolean | Promise<boolean | void>;
  onCancel: () => void;
  getAnchor: () => HTMLElement | null;
}) {
  const { t } = useI18n();
  const [region, setRegion] = useState(initial.region);
  const [plateClass, setPlateClass] = useState(initial.plateClass);
  const [kana, setKana] = useState(initial.kana);
  const [plateNo, setPlateNo] = useState(initial.plateNo);
  const [valid, setValid] = useState(true);
  const [footMessage, setFootMessage] = useState<'outside' | 'invalid' | null>(null);
  const [confirming, setConfirming] = useState(false);
  const entryRef = useRef<PlateQuickEntryHandle>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  // 操作員が窓の中を押した・打った。遅れて来る「焦点をもう一度置く」はもう焦点を動かさない
  const touchedRef = useRef(false);
  const dirty = region !== initial.region || plateClass !== initial.plateClass || kana !== initial.kana || plateNo !== initial.plateNo || !valid;

  useEffect(() => {
    const place = () => {
      if (focusField) entryRef.current?.focusField(focusField);
      else if (plateNoEditable) { inputRef.current?.focus(); inputRef.current?.select(); }
      else entryRef.current?.focusField('region');
    };
    place();
    // 窓は位置が決まるまで隠れていて焦点を受けないので、出た直後の 1 コマでもう一度置く。
    // 🔴 その 1 コマの間に操作員が押していたら置かない（地名へ引き戻して、上書きの確認の保存から焦点を奪っていた・2026-12-06）
    const frame = requestAnimationFrame(() => { if (!touchedRef.current) place(); });
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときの 1 回だけ
  }, []);
  useEffect(() => { setFootMessage(null); }, [region, plateClass, kana, plateNo]);
  // 下の層（候補の一覧・顧客の窓）より先に受ける。打ち変え中でも Esc はいつでも閉じる
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      onCancel();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [onCancel]);

  const submit = () => {
    if (!valid) { setFootMessage('invalid'); return; }
    entryRef.current?.finish();
  };
  const onPlateKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) {
      event.preventDefault();
      entryRef.current?.focusField('region');
    }
  };
  // 窓は body へ出るが React の押下・打鍵は親へ伝わる。下の行や欄を動かさないようここで止める
  const stop = (event: SyntheticEvent) => { touchedRef.current = true; event.stopPropagation(); };
  const part = (value: string, placeholder: string) => value ? <>{value}</> : <i>{placeholder}</i>;
  const footText = footMessage === 'outside' ? t('ui.customerSearch.newCar.outsideHint')
    : footMessage === 'invalid' ? t('plateQuick.invalid') : '';

  return <span role="presentation" className="contents" onMouseDown={stop} onMouseUp={stop} onClick={stop} onDoubleClick={stop} onKeyDown={stop}>
    <AnchoredOverlay getAnchor={getAnchor} width={1080} maxHeight={730} viewportModal backdrop backdropClassName="bg-black/35"
      className="customer-search-panel entry-plate-overlay" label={title}
      onDismiss={() => { if (dirty) setFootMessage('outside'); else onCancel(); }}>
      <div className="cand-new-car" data-testid="plate-detail-modal" data-candidate-car-panel="" data-candidate-no-select="">
        <PlateQuickEntry ref={entryRef} customerId={customerId} askOverwrite={askOverwrite} autoFocus={false} reportPendingKana
          region={region} plateClass={plateClass} kana={kana} plateNo={plateNo} customerLabel={title}
          initialRegion={initial.region} initialPlateClass={initial.plateClass} initialKana={initial.kana}
          onRegionChange={setRegion} onClassChange={setPlateClass} onKanaChange={setKana} onValidityChange={setValid}
          onConfirm={() => Promise.resolve(onSave({ region, plateClass, kana, plateNo })).then(result => result !== false)}
          onClose={() => { /* 閉じるのは onSave の呼び手 */ }}
          onClearAll={() => { setRegion(''); setPlateClass(''); setKana(''); entryRef.current?.focusField('region'); }}
          flow={{ focusNext: () => primaryRef.current?.focus(), submit, blocked: () => setFootMessage('invalid'), overwritePrompt: setConfirming }}
          header={<div className="cand-new-car__top cand-new-car__top--edit">
            <div className="cand-new-car__plate">
              {plateNoEditable
                ? <><label htmlFor="plate-detail-modal-no">{t('ui.customerSearch.newCar.plate')}<small>1〜9999</small></label>
                  <input id="plate-detail-modal-no" ref={inputRef} className="cand-new-car__input" data-testid="plate-detail-modal-no" inputMode="numeric" autoComplete="off" placeholder="1234"
                    value={plateNo} onKeyDown={onPlateKeyDown}
                    onChange={event => setPlateNo(event.target.value.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/[^0-9]/g, '').slice(0, 4))} /></>
                : null}
            </div>
            <div className={`cand-new-car__preview ${plateNoEditable ? '' : 'cand-new-car__preview--flush'}`}>
              <strong data-testid="plate-detail-modal-preview">{part(region, t('plateUi.region'))} {part(plateClass, t('plateUi.classShort'))} {part(kana, t('plateUi.kana'))} {part(plateNo, t('ui.customerSearch.newCar.plate'))}</strong>
              <span title={title}>{title}</span>
            </div>
          </div>}
          actionsStart={<button type="button" className="cand-new-car__cancel" data-testid="plate-detail-modal-cancel" onClick={onCancel}>{t('ui.customerSearch.newCar.cancel')}</button>}
          actionsEnd={<>
            <p className={`cand-new-car__msg ${footMessage ? 'cand-new-car__msg--warn' : ''}`} data-testid="plate-detail-modal-foot" data-no-jump="replace">{footText}</p>
            <button ref={primaryRef} type="button" className="cand-new-car__primary" data-testid="plate-detail-modal-save" disabled={confirming} onClick={submit}>{saveLabel}</button>
          </>} />
      </div>
    </AnchoredOverlay>
  </span>;
}
