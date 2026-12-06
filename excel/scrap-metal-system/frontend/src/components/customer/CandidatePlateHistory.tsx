import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode, type SyntheticEvent } from 'react';
import type { Customer, PlateHistoryCar } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import { formatPlateNo } from '../PlateCard';
import { plateAsSearched } from '../../utils/plateFace';
import {
  CAR_PANEL_SEARCH_OVER, candidatePlateView, carDateLabel, carHasDetail, carPanelPlacement, filterCars, isCurrentCar,
} from '../../utils/plateHistory';
import type { CarFacts, NewCarRowFacts } from '../../utils/candidateNewCar';
import CandidateNewCarPanel from './CandidateNewCarPanel';


export interface CandidateNewCarWiring {
  row: NewCarRowFacts; typedPlateNo?: string;
  onRegister: (car: CarFacts, from: CarFacts | null, continueToCounter: boolean) => void;
  onPickOwn: (car: CarFacts, continueToCounter: boolean) => void;
  onRestoreFocus: () => void;
}

/** 車号欄・名前欄の焦点を奪わない（奪うと親が 250ms 後に候補ごと畳む） */
const keepFocus = (event: ReactMouseEvent) => { event.preventDefault(); };

/**
 * 候補の行の上で窓を閉じた押下は、そこで終わらせる（裁定 192「外を押すと窓だけ閉じる」）。
 * 行は mousedown で客を選び、車の釦は click で選ぶので両方止める。焦点も動かさない（動くと親が候補ごと畳む）。
 */
function endPressHere(event: MouseEvent) {
  event.preventDefault();
  event.stopPropagation();
  const endClick = (click: MouseEvent) => { click.preventDefault(); click.stopPropagation(); };
  document.addEventListener('click', endClick, { capture: true, once: true });
  // 押したまま外で離すと click が来ない。次の押下へ持ち越さない
  document.addEventListener('mousedown', () => document.removeEventListener('click', endClick, true), { capture: true, once: true });
}

function CarFace({ car, visitPlateNo }: { car: PlateHistoryCar; visitPlateNo?: string }) {
  const { t } = useI18n();
  const head = [car.plateRegion, car.plateClass, car.plateKana].filter(Boolean).join(' ');
  return <span className={`cand-car ${isCurrentCar(car, visitPlateNo) ? 'cand-car--on' : ''}`}>
    {carHasDetail(car)
      ? <span className="cand-car__head" title={head}>{head}</span>
      : <span className="cand-car__none">{t('ui.customerSearch.car.noDetail')}</span>}
    <span className="cand-car__no">{formatPlateNo(car.plateNo)}</span>
  </span>;
}

function CarPanel({ customer, cars, total, visitPlateNo, style, onPick, onHold, onClose }: {
  customer: Customer; cars: PlateHistoryCar[]; total: number; visitPlateNo?: string;
  style: ReturnType<typeof carPanelPlacement>;
  onPick: (car: PlateHistoryCar) => void; onHold: (open: boolean) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  const [query, setQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const outside = (event: MouseEvent) => {
      if ((event.target as Element | null)?.closest?.('[data-candidate-car-all]')) return;
      if (ref.current?.contains(event.target as Node)) return;
      onClose();
      if ((event.target as Element | null)?.closest?.('.customer-candidate-row')) endPressHere(event);
    };
    // 候補の一覧も document の捕獲相で Escape を取るが、この窓が在る間は子の層として譲る
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    // fixed の窓は滾ると釦から離れるので、外が滾ったら畳む（押し直せば今の位置に出る）
    const drop = (event: Event) => { if (!ref.current?.contains(event.target as Node)) onClose(); };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', escape, true);
    document.addEventListener('scroll', drop, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', outside, true);
      document.removeEventListener('keydown', escape, true);
      document.removeEventListener('scroll', drop, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);
  const shown = filterCars(cars, query);
  return <div ref={ref} role="group" aria-label={t('ui.customerSearch.car.panelTitle', { name: customer.name, n: total })}
    className="cand-car-panel" style={style} data-testid="candidate-car-panel"
    data-candidate-car-panel="" data-candidate-no-select="">
    <div className="cand-car-panel__head">{t('ui.customerSearch.car.panelTitle', { name: customer.name, n: total })}
      <span>{t('ui.customerSearch.car.panelHint')}</span></div>
    {total > CAR_PANEL_SEARCH_OVER && <input className="cand-car-panel__search" inputMode="numeric" value={query}
      data-testid="candidate-car-search" aria-label={t('ui.customerSearch.car.search')} placeholder={t('ui.customerSearch.car.search')}
      onChange={event => setQuery(event.target.value)} onFocus={() => onHold(true)} />}
    <div className="cand-car-panel__grid">
      {shown.map(car => <button key={`${car.plateNo}|${car.plateRegion}|${car.plateClass}|${car.plateKana}`} type="button"
        className="cand-car-panel__item" data-testid="candidate-car-panel-item"
        aria-label={t('ui.customerSearch.car.pickAria', { name: customer.name, plate: formatPlateNo(car.plateNo) })}
        onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); onPick(car); }}>
        <CarFace car={car} visitPlateNo={visitPlateNo} />
        <small>{carDateLabel(car.lastUsedAt)}<br />{car.useCount > 0 ? t('ui.customerSearch.car.count', { n: car.useCount }) : ''}</small>
      </button>)}
    </div>
    {shown.length === 0 && <div className="cand-car-panel__note">{t('ui.customerSearch.car.noMatch')}</div>}
    {total > cars.length && <div className="cand-car-panel__note">{t('ui.customerSearch.car.capped', { n: cars.length })}</div>}
  </div>;
}

/** 「＋ 車を追加」の釦と窓。押しても何も書かない（Esc・取消・何も打たずに外を押す で閉じ、焦点は検索欄へ戻る） */
function NewCarButton({ customer, square, wiring, onHold }: {
  customer: Customer; square: boolean; wiring: CandidateNewCarWiring; onHold: (owner: string, open: boolean) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const holdKey = `new-car:${customer.id}`;
  const holdRef = useRef(onHold);
  const holdKeyRef = useRef(holdKey);
  const restoreRef = useRef(wiring.onRestoreFocus);
  useEffect(() => { holdRef.current = onHold; holdKeyRef.current = holdKey; restoreRef.current = wiring.onRestoreFocus; });
  useEffect(() => () => holdRef.current(holdKey, false), [holdKey]);
  const close = useRef((): void => {
    restoreRef.current();
    setOpen(false);
    holdRef.current(holdKeyRef.current, false);
  }).current;
  useEffect(() => {
    if (!open) return;
    // 候補の一覧も document の捕獲相で Escape を取るが、この窓が在る間は子の層として譲る
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [open, close]);
  const getAnchor = useRef(() => buttonRef.current).current;
  const finish = (act: () => void) => { close(); act(); };
  const label = t('ui.customerSearch.newCar.add');
  // 窓は body へ出るが、React の押下は行まで伝わる。背景を押して客を選ばず、窓の Enter が伝票の欄送りへ流れないようここで止める
  const stop = (event: SyntheticEvent) => event.stopPropagation();
  return <>
    <button ref={buttonRef} type="button" className={`cand-add ${square ? 'cand-add--square' : ''}`} data-testid="candidate-new-car" data-candidate-new-car={holdKey}
      title={square ? label : undefined} aria-label={label} aria-expanded={open} onMouseDown={keepFocus}
      onClick={event => {
        event.stopPropagation();
        // 窓へ焦点が移る前に保持する。遅れると親が 250ms 後に候補ごと畳む
        onHold(holdKey, true);
        setOpen(true);
      }}>{square ? '＋' : label}</button>
    {open && <span className="contents" onMouseDown={stop} onMouseUp={stop} onClick={stop} onDoubleClick={stop} onKeyDown={stop}>
      <CandidateNewCarPanel customer={customer} row={wiring.row} typedPlateNo={wiring.typedPlateNo} getAnchor={getAnchor} onClose={close}
        onRegister={(car, from, go) => finish(() => wiring.onRegister(car, from, go))}
        onPickOwn={(car, go) => finish(() => wiring.onPickOwn(car, go))} /></span>}
  </>;
}

/**
 * 候補の車牌の席（大王 2026-11-04 問答卡・D 草稿 PU3HRmBHbqbGJeFVXvphbA ④）。
 * 車を押す＝客とこの車を選ぶ（档案は変えない）。行の他の所は今まで通り客だけ。
 */
export default function CandidatePlateSlot({ customer, visitPlateNo, renderCard, onPick, onHold, newCar }: {
  customer: Customer; visitPlateNo?: string;
  renderCard: (shown: Customer, action?: ReactNode) => ReactNode;
  onPick: (car: PlateHistoryCar) => void;
  onHold: (owner: string, open: boolean) => void;
  /** 「＋ 車を追加」（大王 2026-11-06 問答卡）。無い呼び手には釦を出さない */
  newCar?: CandidateNewCarWiring;
}) {
  const { t } = useI18n();
  const view = candidatePlateView(customer, visitPlateNo);
  const [panelAt, setPanelAt] = useState<ReturnType<typeof carPanelPlacement> | null>(null);
  const allRef = useRef<HTMLButtonElement>(null);
  const holdKey = `car-panel:${customer.id}`;
  const holdPanel = (open: boolean) => onHold(holdKey, open);
  const holdRef = useRef(onHold);
  const holdKeyRef = useRef(holdKey);
  useEffect(() => { holdRef.current = onHold; holdKeyRef.current = holdKey; });
  // 窓が消える（行が消える・客が替わる）ときも保持を解く
  useEffect(() => () => holdRef.current(holdKey, false), [holdKey]);
  const closePanel = useRef(() => {
    // 探す欄に焦点があったまま消えると焦点の行き場が無くなり、候補ごと畳まれる。開いた釦へ返す
    if ((document.activeElement as Element | null)?.closest?.('[data-candidate-car-panel]')) allRef.current?.focus();
    setPanelAt(null);
    holdRef.current(holdKeyRef.current, false);
  }).current;

  // 釦は最後の段の右（裁定 111: 行の高さも他の列も動かさない）。3 台ちょうどの行だけ字が入らないので「＋」
  const newCarButton = (square = false) => newCar && <NewCarButton customer={customer} square={square} wiring={newCar} onHold={onHold} />;
  if (view.mode === 'card') return <>{renderCard(plateAsSearched(customer), newCarButton())}</>;
  if (view.mode === 'none') return <span className="cand-cars-none" data-testid="candidate-cars-none">
    <em>{t('ui.customerSearch.car.none')}</em>
    {newCar && <span className="cand-foot">{newCarButton()}</span>}
  </span>;
  const pick = (car: PlateHistoryCar) => { setPanelAt(null); holdPanel(false); onPick(car); };
  const carButton = (car: PlateHistoryCar) => <button key={`${car.plateNo}|${car.plateRegion}|${car.plateClass}|${car.plateKana}`} type="button"
    className="contents" data-testid="candidate-car"
    aria-label={t('ui.customerSearch.car.pickAria', { name: customer.name, plate: formatPlateNo(car.plateNo) })}
    onMouseDown={keepFocus} onClick={event => { event.stopPropagation(); pick(car); }}>
    <CarFace car={car} visitPlateNo={visitPlateNo} />
  </button>;
  const allButton = view.more && <button ref={allRef} type="button" className="cand-cars__all" data-testid="candidate-cars-all" data-candidate-car-all=""
    aria-expanded={panelAt !== null} onMouseDown={keepFocus}
    onClick={event => {
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      setPanelAt(at => at ? null : carPanelPlacement(rect, window.innerWidth, window.innerHeight));
    }}>{t('ui.customerSearch.car.all', { n: view.total })}</button>;
  // 3 段目の席: 2 台＋全部 → 「全部」と釦／3 台ちょうど → 3 台目と「＋」／それ以下 → 釦だけの段
  const threeCars = newCar && !view.more && view.shown.length === 3;
  const leading = threeCars ? view.shown.slice(0, 2) : view.shown;
  return <span className="cand-cars" data-testid="candidate-cars">
    {leading.map(carButton)}
    {newCar ? <span className="cand-foot">
      {threeCars ? carButton(view.shown[2]) : allButton}
      {newCarButton(!!threeCars)}
    </span> : allButton}
    {panelAt && <CarPanel customer={customer} cars={view.cars} total={view.total} visitPlateNo={visitPlateNo} style={panelAt}
      onPick={pick} onHold={holdPanel} onClose={closePanel} />}
  </span>;
}
