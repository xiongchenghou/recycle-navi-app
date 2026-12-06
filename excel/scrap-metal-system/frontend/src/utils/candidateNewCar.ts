import type { Customer, PlateHistoryCar } from '../types';
import type { TranslationKey } from '../i18n';
import { normalizePlateNo } from './currentVisitVehicle';
import { toHalfWidthNum } from './toHalfWidth';

/**
 * 候補行の「＋ 車を追加」（大王 2026-11-06 問答卡・D 草稿 v2 JVSV3fLUaavpBRdpgrrakq）の判断。
 * 新しい車は伝票が保存されて初めてこの客の車になる（表も列も足さない・作廃すれば数えない・档案は変えない）。
 */
export type CandidateActionKey = 'select' | 'selectScan' | 'selectConfirm';
export interface NewCarRowFacts { actionKey: CandidateActionKey; corporate: boolean; salesMode: boolean; }
export interface CarFacts { plateNo: string; plateRegion: string; plateClass: string; plateKana: string; registered?: boolean; }

export type NewCarNote =
  | { key: 'empty' | 'same' | 'ownOther' | 'scan' | 'corp' | 'sale'; tone: 'plain' | 'info' | 'warn' }
  | { key: 'prefilled'; tone: 'info'; plate: string }
  | { key: 'other'; tone: 'warn'; plate: string; name: string; date: string };

const carOf = (plateNo: string, region?: string | null, plateClass?: string | null, kana?: string | null, registered = false): CarFacts =>
  ({ plateNo, plateRegion: region ?? '', plateClass: plateClass ?? '', plateKana: kana ?? '', registered });

/** 車号の欄に入れてよい形: 全角→半角・数字だけ・4 桁まで */
export function sanitizeNewCarPlate(raw: string): string {
  return toHalfWidthNum(raw).replace(/\D/g, '').slice(0, 4);
}

/** 1〜9999 か（0・00 は「車なし」の番号なので新しい車にしない） */
export function isValidNewCarPlate(plate: string): boolean {
  return normalizePlateNo(plate) !== '';
}

/** この行が今見せている車（探した車号→档案→最新の履歴）。橙の一行の「元」と窓の右上の札に使う。0 号は車が無いのと同じ */
export function rowCurrentCar(customer: Customer): CarFacts | null {
  if (normalizePlateNo(customer.slipPlateNo) !== '') {
    return carOf(customer.slipPlateNo!.trim(), customer.slipPlateRegion, customer.slipPlateClass, customer.slipPlateKana,
      normalizePlateNo(customer.slipPlateNo) === normalizePlateNo(customer.plateNo));
  }
  if (normalizePlateNo(customer.plateNo) !== '') {
    return carOf(customer.plateNo!.trim(), customer.plateRegion, customer.plateClass, customer.plateKana, true);
  }
  const latest = customer.plateHistory?.[0];
  return latest ? carOf(latest.plateNo, latest.plateRegion, latest.plateClass, latest.plateKana, latest.registered === true) : null;
}

/** 打った番号がこの客の既に知っている車か（履歴→档案→探した車号）。新しく登記せず、その車として選ぶ */
export function ownCarOf(customer: Customer, plate: string): CarFacts | null {
  const wanted = normalizePlateNo(plate);
  if (wanted === '') return null;
  const inHistory: PlateHistoryCar | undefined = customer.plateHistory?.find(car => normalizePlateNo(car.plateNo) === wanted);
  if (inHistory) return carOf(inHistory.plateNo, inHistory.plateRegion, inHistory.plateClass, inHistory.plateKana, inHistory.registered === true);
  if (normalizePlateNo(customer.plateNo) === wanted) return carOf(customer.plateNo!.trim(), customer.plateRegion, customer.plateClass, customer.plateKana, true);
  if (normalizePlateNo(customer.slipPlateNo) === wanted) return carOf(customer.slipPlateNo!.trim(), customer.slipPlateRegion, customer.slipPlateClass, customer.slipPlateKana);
  return null;
}

/**
 * 既知の車として選ぶときの車。窓で詳細を選んでいれば、その伝票の値として先に立てる。
 * 档案の車でも詳細を変えたら「履歴の車」扱いにして档案へ書かせない（裁定 204）。
 */
export function ownCarWithPickedDetails(car: CarFacts, picked: Pick<CarFacts, 'plateRegion' | 'plateClass' | 'plateKana'>): CarFacts {
  const merged = { ...car, plateRegion: picked.plateRegion || car.plateRegion,
    plateClass: picked.plateClass || car.plateClass, plateKana: picked.plateKana || car.plateKana };
  const changed = merged.plateRegion !== car.plateRegion || merged.plateClass !== car.plateClass || merged.plateKana !== car.plateKana;
  return changed ? { ...merged, registered: false } : merged;
}

/** 車号欄に打ってあった番号を窓へ持ち込むか（0・この客の既知の車・数字でない物は持ち込まない） */
export function prefilledNewCarPlate(customer: Customer, typedPlateNo: string | undefined): string {
  const typed = (typedPlateNo ?? '').normalize('NFKC').replace(/\s+/g, '');
  if (!/^\d{1,4}$/.test(typed) || !isValidNewCarPlate(typed) || ownCarOf(customer, typed)) return '';
  return normalizePlateNo(typed);
}

/** 主釦の i18n キー。既知の車なら行の釦と同じ言葉、新しい車なら「登録して〜」 */
export function newCarPrimaryKey(isOwnCar: boolean, actionKey: CandidateActionKey): TranslationKey {
  return `ui.customerSearch.${isOwnCar ? 'candidate' : 'newCar.primary'}.${actionKey}`;
}

/** 予約した 1 行に何を出すか。優先順はこの並び（空→既知→他の客→持ち込み→行の状態） */
export function newCarNote({ plate, isOwnCar, isCurrentCar = false, otherDriver, prefilled, row }: {
  plate: string; isOwnCar: boolean; isCurrentCar?: boolean; otherDriver: { name: string; date: string } | null; prefilled: string; row: NewCarRowFacts;
}): NewCarNote | null {
  if (!isValidNewCarPlate(plate)) return { key: 'empty', tone: 'plain' };
  if (isOwnCar) return { key: isCurrentCar ? 'same' : 'ownOther', tone: 'info' };
  if (otherDriver) return { key: 'other', tone: 'warn', plate, ...otherDriver };
  if (prefilled && prefilled === plate) return { key: 'prefilled', tone: 'info', plate };
  if (row.actionKey === 'selectScan') return { key: 'scan', tone: 'warn' };
  if (row.salesMode) return { key: 'sale', tone: 'info' };
  if (row.corporate) return { key: 'corp', tone: 'info' };
  return null;
}

/** 同じ車号で別の客が来た記録（10-15 v7: 止めない・裁定 96: 合併しない）。自分は除く・最初の 1 人だけ */
export function otherDriverFrom(results: Customer[], selfId: number | undefined, dateLabel: (at: string | null | undefined) => string): { name: string; date: string } | null {
  const other = results.find(row => row.id !== selfId && row.name?.trim());
  return other ? { name: other.name, date: dateLabel(other.slipPlateLastUsedAt) } : null;
}
