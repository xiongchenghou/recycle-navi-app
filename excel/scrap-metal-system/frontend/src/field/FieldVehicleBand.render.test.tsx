// @vitest-environment jsdom
//
// v2 車の段（裁定 278〔仮番〕）の部品だけを描いて、押せる／押せない・光る／止まるの判断を釘で留める。
// 11-18 変異検査で、FieldPage 経由の試験では「押せない時の 車番あとで・▾・＋ゴミ」と「車番の光り方」が誰にも見られていなかった（V1/V2/V5/V7/V8）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FieldVehicleBand, { type FieldVehicleBandProps } from './FieldVehicleBand';
import { FIELD_COPY } from './fieldCopy';

afterEach(cleanup);

const props = (more: Partial<FieldVehicleBandProps> = {}): FieldVehicleBandProps => ({
  copy: FIELD_COPY.ja, no: { kind: 'has', text: '9997', cls: 'fm-num' }, editable: true, canClearNo: false, canClearPlate: false,
  plateText: null, customerName: null, back: false, truck: null,
  onNo: vi.fn(), onNoGlowEnd: vi.fn(), onClearNo: vi.fn(), onPlate: vi.fn(), onClearPlate: vi.fn(), onTruck: vi.fn(), onGomi: vi.fn(),
  ...more,
});
const btn = (id: string) => screen.getByTestId(id) as HTMLButtonElement;

describe('押せない来場（送信済み・採用済み）では車の段の釦は全部押せない', () => {
  it('🔴 車番あとで・車両詳細・＋ゴミは disabled・車両詳細の ▾ は出さない', () => {
    render(<FieldVehicleBand {...props({ editable: false, no: { kind: 'notYet' } })} />);
    expect(btn('field-plate-not-yet').disabled).toBe(true);
    expect(btn('field-plate-btn').disabled).toBe(true);
    expect(btn('field-add-gomi').disabled).toBe(true);
    expect(btn('field-plate-btn').querySelector('.dd')).toBeNull();
    expect(btn('field-plate-not-yet').querySelector('.ed')).toBeNull();
  });
  it('押せる来場では同じ釦が押せて ▾ が出る（上の試験の陽性対照）', () => {
    render(<FieldVehicleBand {...props({ no: { kind: 'notYet' } })} />);
    expect(btn('field-plate-not-yet').disabled).toBe(false);
    expect(btn('field-add-gomi').disabled).toBe(false);
    expect(btn('field-plate-btn').querySelector('.dd')).not.toBeNull();
  });
});

describe('空の新規札の「車番を入れる」の光り方（次に押す 1 か所・3 回で止まる）', () => {
  const veh = () => btn('field-blank-vehicle');
  it('🔴 次に押す所で光っている間は nx＋nxa・光り終わったら nx だけ・次でなければどちらも無い', () => {
    const { rerender } = render(<FieldVehicleBand {...props({ no: { kind: 'blank', next: true, glow: true } })} />);
    expect([...veh().classList]).toEqual(['fm-vno', 'nx', 'nxa']);
    rerender(<FieldVehicleBand {...props({ no: { kind: 'blank', next: true, glow: false } })} />);
    expect([...veh().classList]).toEqual(['fm-vno', 'nx']);
    rerender(<FieldVehicleBand {...props({ no: { kind: 'blank', next: false, glow: true } })} />);
    expect([...veh().classList]).toEqual(['fm-vno']);
  });
  it('🔴 光り終わり（animationend）を親へ知らせる —— 知らせないと無限に光り直す', () => {
    const p = props({ no: { kind: 'blank', next: true, glow: true } });
    render(<FieldVehicleBand {...p} />);
    // jsdom は WebkitAnimation を持つので React は webkitAnimationEnd を聴く（実機は animationend）
    fireEvent(veh(), new Event('webkitAnimationEnd', { bubbles: true }));
    expect(p.onNoGlowEnd).toHaveBeenCalledTimes(1);
  });
  it('押せない（切れている）空の札は押せない', () => {
    render(<FieldVehicleBand {...props({ editable: false, no: { kind: 'blank', next: false, glow: false } })} />);
    expect(veh().disabled).toBe(true);
  });
});
