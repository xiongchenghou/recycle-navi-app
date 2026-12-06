import type { ReactNode } from 'react';
import FieldTruckCard from './FieldTruckCard';
import type { FieldCopy } from './fieldCopy';
import type { FieldTruckCardView } from './fieldTruck';

/**
 * v2 車の段（裁定 278〔仮番〕・D 定稿 J3TefZ9opoLLkNSu9gMsxq）：5 つの固定格 車番 252｜車両詳細 320｜お客様 156｜大秤 312｜＋ゴミ 112・高さ 104。
 * 格は状態で出たり消えたりしない（裁定 111）—— 中身だけ替わる。差し戻しの帯は大秤の格に入り、客の格は残る。
 * 大秤の開関が OFF の店でも大秤の格は空けて残す（＋ゴミが左へ寄らない）。
 */
export type VehicleNoView =
  /** 「新しい車」で車番を打っている間（打った字） */
  | { kind: 'typing'; value: string }
  /** 来場がまだ無い空の新規札：「車番を入れる」を押すと車番の鍵盤。next＝次に押す 1 か所 */
  | { kind: 'blank'; next: boolean; glow: boolean }
  /** 車番はあとで（空）：黄色の札を押せば車番の鍵盤 */
  | { kind: 'notYet' }
  /** 車番がある（0＝ナンバーなしも含む）。text は見せる字、cls は字の種類 */
  | { kind: 'has'; text: string; cls: string }
  /** 来場が無い（読み込み中など） */
  | { kind: 'none' };

export interface FieldVehicleBandProps {
  copy: FieldCopy;
  no: VehicleNoView;
  /** 車番・車両詳細・＋ゴミを押せるか（空の新規札は online、来場ありは !locked） */
  editable: boolean;
  /** ✕ を出すか（来場あり・押せる時だけ。✕ は格の中の絶対位置なので出入りで他は動かない・111） */
  canClearNo: boolean;
  canClearPlate: boolean;
  plateText: ReactNode | null;
  customerName: string | null;
  back: boolean;
  truck: FieldTruckCardView | null;
  onNo: () => void;
  onNoGlowEnd: () => void;
  onClearNo: () => void;
  onPlate: () => void;
  onClearPlate: () => void;
  onTruck: () => void;
  onGomi: () => void;
}

export default function FieldVehicleBand(p: FieldVehicleBandProps) {
  const { copy, no } = p;
  return (
    <div className="fm-box fm-veh">
      <div className="fm-vc no" data-vcell="no">
        <span className="fm-lab">{copy.vehicleNo}</span>
        {no.kind === 'typing' ? <span className="fm-noin fm-num">{no.value}</span>
          : no.kind === 'notYet' ? (
            <button className="fm-big fm-noyet" disabled={!p.editable} onClick={p.onNo} data-testid="field-plate-not-yet">
              {copy.plateNotYet}{p.editable && <span className="ed">{copy.enterPlateNo} ›</span>}
            </button>
          ) : no.kind === 'blank' ? (
            // 0 は本物の車番（ナンバーなし・249）なので「0000」を見せず「車番を入れる」と書く。光るのは次に押す時だけ（3 回で止まる）
            <button className={`fm-vno${no.next ? ` nx${no.glow ? ' nxa' : ''}` : ''}`} disabled={!p.editable} onClick={p.onNo} onAnimationEnd={no.next ? p.onNoGlowEnd : undefined} data-next={no.next || undefined} data-testid="field-blank-vehicle">
              {copy.enterPlateNo}
            </button>
          ) : (
            <span className="fm-vbx">
              <span className={`fm-big ${no.kind === 'has' ? no.cls : 'fm-num'}`}>{no.kind === 'has' ? no.text : '—'}</span>
            </span>
          )}
        {p.canClearNo && <button className="fm-vbxx" aria-label={copy.clearPlateNo} onClick={p.onClearNo} data-testid="field-vehicle-clear">✕</button>}
      </div>

      <div className="fm-vc plate" data-vcell="plate">
        <span className="fm-lab">{copy.plate}</span>
        <span className="fm-platewrap">
          <button className="fm-platebtn" disabled={!p.editable} onClick={p.onPlate} data-testid="field-plate-btn">
            <span className="tx">{p.plateText ?? <span className="ph">{copy.tapToChoose}</span>}</span>
            {p.editable && <span className="dd" aria-hidden="true">▾</span>}
          </button>
        </span>
        {p.canClearPlate && <button className="fm-platex" aria-label={copy.clearPlateDetail} onClick={p.onClearPlate} data-testid="field-plate-clear">✕</button>}
      </div>

      {/* 客の名（任務 3・内場が PC で付けた客・名前だけ）。格はいつも在り、名が無ければ「—」 */}
      <div className="fm-vc cust fm-cust" data-vcell="cust" data-testid="field-customer">
        <span className="fm-lab">{copy.customer}</span>
        <span className="nm">{p.customerName
          ? <span className="t" data-testid="field-customer-name">{p.customerName}</span>
          : <span className="t ph">—</span>}</span>
      </div>

      <div className="fm-vc scale" data-vcell="scale">
        {p.back ? (
          <div className="fm-alert"><span className="ic">↩</span><span>{copy.returned}<small>{copy.returned2}</small></span></div>
        ) : p.truck ? <FieldTruckCard view={p.truck} name={copy.scaleTruck} onPress={p.onTruck} /> : null}
      </div>

      {/* 「＋ ゴミ」はいつもこの場所（条件で出し入れしない・裁定 111）。売り・買いは外場に無い（2.0 10-31） */}
      <div className="fm-vc gomi" data-vcell="gomi">
        <button className="fm-gomib" disabled={!p.editable} onClick={p.onGomi} data-testid="field-add-gomi">{copy.addGomi}</button>
      </div>
    </div>
  );
}
