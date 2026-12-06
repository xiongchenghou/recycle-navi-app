import type { Customer, PlateHistoryCar } from '../types';
import { normalizePlateNo } from './currentVisitVehicle';

/** 候補の行にそのまま並べる上限。これを超えたら 2 台＋「全部 N 台」（3 段で車牌の枠と同じ高さ） */
const LIST_ALL_UP_TO = 3;
/** これを超えたら「全部」の窓に車号で探す欄を出す */
export const CAR_PANEL_SEARCH_OVER = 12;

export type CandidatePlateView =
  | { mode: 'card' }
  | { mode: 'none' }
  | { mode: 'list'; cars: PlateHistoryCar[]; shown: PlateHistoryCar[]; total: number; more: boolean };

export function isCurrentCar(car: PlateHistoryCar, visitPlateNo: string | undefined): boolean {
  const visit = normalizePlateNo(visitPlateNo);
  return visit !== '' && visit === normalizePlateNo(car.plateNo);
}

/**
 * 候補の車牌の席に何を出すか（大王 2026-11-04 問答卡・D 草稿 PU3HRmBHbqbGJeFVXvphbA ④）。
 * 調べていない経路・車号で探した行（裁定 191）・档案の 1 台だけ・0 号だけの客は今までの車牌。
 * それ以外は車を並べ、いま打ってある車号の車を先頭へ。
 */
export function candidatePlateView(customer: Customer, visitPlateNo: string | undefined): CandidatePlateView {
  const history = customer.plateHistory;
  if (!history || customer.slipPlateNo) return { mode: 'card' };
  if (history.length === 0) return (customer.plateNo ?? '').trim() === '' ? { mode: 'none' } : { mode: 'card' };
  const total = customer.plateHistoryTotal ?? history.length;
  if (total === 1 && history[0].registered) return { mode: 'card' };
  const cars = [...history.filter(car => isCurrentCar(car, visitPlateNo)), ...history.filter(car => !isCurrentCar(car, visitPlateNo))];
  const more = total > LIST_ALL_UP_TO;
  return { mode: 'list', cars, shown: more ? cars.slice(0, LIST_ALL_UP_TO - 1) : cars, total, more };
}

/**
 * 顧客一覧の「+N」（裁定 192）: 行に出している档案の車を除いた台数。0＝出さない。
 * 調べていない経路・車号で探した行（191）は 0。档案の車号が無い（0 号も）客は開いた車が全部「他の車」。
 */
export function otherCarCount(customer: Customer): number {
  if (!customer.plateHistory || customer.slipPlateNo) return 0;
  const total = customer.plateHistoryTotal ?? customer.plateHistory.length;
  return Math.max(0, total - (normalizePlateNo(customer.plateNo) === '' ? 0 : 1));
}

export function carHasDetail(car: PlateHistoryCar): boolean {
  return !!(car.plateRegion || car.plateClass || car.plateKana);
}

/** 「全部」の窓の車号検索。打った数字を車号に含む車（窓の中の絞り込みなので部分一致でよい） */
export function filterCars(cars: PlateHistoryCar[], query: string): PlateHistoryCar[] {
  const digits = query.normalize('NFKC').replace(/\D/g, '');
  return digits ? cars.filter(car => car.plateNo.includes(digits)) : cars;
}

/** 11/02 の形（伝票が無い档案の車は空） */
export function carDateLabel(lastUsedAt: string | null | undefined): string {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(lastUsedAt ?? '');
  return m ? `${m[1]}/${m[2]}` : '';
}

const PANEL_WIDTH = 468;

/** 「全部」の窓の置き場。釦の下に入らなければ上へ。幅も高さも画面に収める。wantedHeight はこの高さが下に入るなら迷わず下 */
export function carPanelPlacement(button: Pick<DOMRect, 'left' | 'top' | 'bottom'>, viewportWidth: number, viewportHeight: number, wantedHeight = 240) {
  const width = Math.min(PANEL_WIDTH, viewportWidth - 16);
  const left = Math.max(8, Math.min(button.left, viewportWidth - width - 8));
  const below = viewportHeight - button.bottom - 12;
  const above = button.top - 12;
  return below >= wantedHeight || below >= above
    ? { left, width, top: button.bottom + 4, maxHeight: below }
    : { left, width, bottom: viewportHeight - button.top + 4, maxHeight: above };
}
