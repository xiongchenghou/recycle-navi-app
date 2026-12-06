import type { CounterDisplay } from './counterTablet';
import type { CounterDetailConfirmation, CounterSession } from '../api/counter';

/**
 * 販売の「明細の確認＋署名」と、確認後に iPad を残すかの判断（大王 2026-10-06 Q-20260926-05）。
 *
 * <p>🔴 確認は<b>同じ版・同じ合計</b>でだけ有効。PC が明細を直して版が変わったら、客は新しい合計で確認し直す
 * （「客人确认的金额必须和最终金额一致」・09-27 と同じ向き）。判断はこのファイルの純関数に置く —— JSX の中に埋めない。</p>
 */
export interface SaleConfirmState {
  /** 客に見せている版（PC が送った）。無ければ確認を求められない */
  rev: string | null;
  total: number | null;
  /** 客がこの版で確認済み（後端の印。iPad を再読込しても残る） */
  confirmed: boolean;
}

export function saleConfirmState(display: CounterDisplay, optimisticRev?: string | null): SaleConfirmState {
  const d = display.details;
  const rev = d?.rev ?? null;
  const total = d?.total ?? null;
  const serverConfirmed = rev != null && d?.confirmedRev === rev && total != null && d?.confirmedTotal === total;
  // 送った直後の一瞬（後端の応答が display へ届く前）だけ、この画面で確認した版を使う。版が変わればもう効かない
  const optimistic = rev != null && optimisticRev === rev;
  return { rev, total, confirmed: serverConfirmed || optimistic };
}

/** 確認（署名）を始められるか: 明細が届いていて（版と合計がある）、まだこの版で確認していない */
export function canConfirmSale(display: CounterDisplay, state: SaleConfirmState): boolean {
  return (display.items?.length ?? 0) > 0 && state.rev != null && state.total != null && !state.confirmed;
}

/**
 * PC 側: iPad に確認済みの明細が出たままか（「iPad を閉じる」を出す条件）。
 * 販売は IN_PROGRESS のまま、買取は COMPLETED。取消・終了した受付は出さない。
 */
export function ipadResident(session: Pick<CounterSession, 'status' | 'details' | 'mode'> | null | undefined): boolean {
  if (!session || !['IN_PROGRESS', 'COMPLETED'].includes(session.status ?? '')) return false;
  const d = session.details;
  return Boolean(d?.rev && d.confirmedRev === d.rev && Number.isFinite(d.total) && d.confirmedTotal === d.total);
}

/**
 * PC の受付条の「お客様確認」表示（大王 2026-10-06）。印刷は<b>どの状態でも</b>止めない —— ここは表示だけ。
 * <ul>
 *   <li>hidden … まだ明細を送っていない（言うことが無い）</li>
 *   <li>pending … 送ったが客は未確認（古くなった確認もここ）</li>
 *   <li>showing … 確認済みで iPad に明細が出たまま（「iPad を閉じる」が出る）</li>
 *   <li>closed … 確認済みで、PC（または日終い）が閉じた</li>
 * </ul>
 * 確認の事実は後端の view が正（再読込・別の PC でも同じ）。view を取れていない間は、受付の details だけで
 * 「未／済」を言い、閉じる釦は出さない（閉じられるかが判らないので）。
 */
export type ConfirmBarState =
  | { kind: 'hidden' }
  | { kind: 'pending' }
  | { kind: 'showing'; confirmedAt: string; hasSignature: boolean }
  | { kind: 'closed'; confirmedAt: string; hasSignature: boolean };

export function confirmBarState(
  session: Pick<CounterSession, 'status' | 'details' | 'mode'> | null | undefined,
  view: CounterDetailConfirmation | null | undefined,
): ConfirmBarState {
  if (!session?.details?.rev) return { kind: 'hidden' };
  if (!['IN_PROGRESS', 'COMPLETED', 'EXPIRED'].includes(session.status ?? '')) return { kind: 'hidden' };
  if (!view || view.stale) return { kind: 'pending' };
  if (view.ipadShowing) return { kind: 'showing', confirmedAt: view.confirmedAt, hasSignature: view.hasSignature };
  return { kind: 'closed', confirmedAt: view.confirmedAt, hasSignature: view.hasSignature };
}

/**
 * 客名の行（発票の小札の並び）に出す確認の小札（大王 2026-10-14・RULINGS 92 ③）。
 * 以前は「更多 ▾」の中にしか無く、署名されても PC が黙って見えた。<b>印刷して閉じた後も残す</b>（closed も緑）。
 * 行の高さは増やさない —— 小札 1 つ＋署名の縮小図だけ。閉じる釦は「更多」に残す。
 */
export interface ConfirmChipFace {
  tone: 'pending' | 'done';
  textKey: 'counter.confirm.chipPending' | 'counter.confirm.chipSigned' | 'counter.confirm.chipConfirmed';
  time: string | null;
  /** 署名の縮小図を出す */
  signed: boolean;
  /** OCR に明細が出たまま */
  showing: boolean;
}

export function confirmChipFace(state: ConfirmBarState): ConfirmChipFace | null {
  if (state.kind === 'hidden') return null;
  if (state.kind === 'pending') return { tone: 'pending', textKey: 'counter.confirm.chipPending', time: null, signed: false, showing: false };
  return {
    tone: 'done',
    textKey: state.hasSignature ? 'counter.confirm.chipSigned' : 'counter.confirm.chipConfirmed',
    time: confirmClock(state.confirmedAt),
    signed: state.hasSignature,
    showing: state.kind === 'showing',
  };
}

/** 「10:12」（確認した時刻・JST の壁時計。後端は JST の LocalDateTime を返す） */
export function confirmClock(iso: string): string {
  const m = /T(\d{2}):(\d{2})/.exec(iso);
  return m ? `${m[1]}:${m[2]}` : '';
}

/**
 * PC の客名の行にある 64×20 の枠（裁定 253〔仮番〕・D 草稿 FrWUjRy5PBLEERgrViShpr）。枠の大きさは変えず中身だけ替える（111）。
 * <ul>
 *   <li>none … 確認が無い・古い／閉じた後に再表示もできない（枠は空のまま）</li>
 *   <li>showing … iPad に出ている・印刷はまだ（青い点だけ）</li>
 *   <li>countdown … 印刷を出した。あと seconds 秒で閉じる（再表示中も同じ）</li>
 *   <li>reshow … 閉じた。押せばもう一度見せられる</li>
 *   <li>busy … 閉じた後、iPad は次のお客様の接客中（押しても送らない）</li>
 * </ul>
 */
export type IpadSlotState =
  | { kind: 'none' }
  | { kind: 'showing' }
  | { kind: 'countdown'; seconds: number }
  | { kind: 'reshow' }
  | { kind: 'busy' };

export function ipadSlotState(bar: ConfirmBarState, view: CounterDetailConfirmation | null | undefined, msLeft: number | null): IpadSlotState {
  if (bar.kind === 'showing') {
    return msLeft == null ? { kind: 'showing' } : { kind: 'countdown', seconds: Math.max(0, Math.ceil(msLeft / 1_000)) };
  }
  if (bar.kind === 'closed' && view?.reshowable) return view.ipadBusy ? { kind: 'busy' } : { kind: 'reshow' };
  return { kind: 'none' };
}

/** 枠の秒読み「0:24」 */
export function slotClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
