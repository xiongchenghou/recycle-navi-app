// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ProfileFace, SignatureFace } from './CounterFaces';

/**
 * 🔴 車号・ナンバーは係員だけが入れる（大王 2026-10-18 問答卡）。
 *
 * <p>OCR の「どのお車で」4 択の頁は丸ごと無くした。客は OCR で車号もナンバーも入れない・直さない
 * （係員が PC で入れる・後で AI カメラ）。客が「これは私の車ではありません」を押したら
 * 「係員をお呼びください」とだけ出し、PC で直してもらう —— 営業を止める段は足さない。</p>
 */
vi.mock('../../i18n/useI18n', () => ({
  useI18n: () => ({ t: (k: string) => k, lang: 'ja-JP', setLang: () => {} }),
}));
vi.mock('../../hooks/useMeasuredBox', () => ({
  useMeasuredBox: () => [() => {}, { width: 880, height: 400 }],
}));
beforeEach(() => { Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

type Plate = { region: string; plateClass: string; kana: string; plateNo: string };
const EMPTY: Plate = { region: '', plateClass: '', kana: '', plateNo: '' };
const PC_PLATE: Plate = { region: '相模', plateClass: '300', kana: 'さ', plateNo: '8276' };

/** 係員が PC で直すと、OCR のナンバーが外から替わる（同期）。その口を `staffSets` で開けておく */
let staffSets: (p: Plate) => void = () => {};
function Harness({ initial, onConfirm = () => {} }: { initial: Plate; onConfirm?: () => void }) {
  const [plate, setPlate] = useState<Plate>(initial);
  staffSets = (p) => act(() => setPlate(p));
  return (
    <ProfileFace
      name="架空 太郎" address="架空県架空市1-2-3" phone="09000000000"
      plate={plate} fromIdDoc={false}
      onChangeName={() => {}} onChangeAddress={() => {}} onChangePhone={() => {}}
      onConfirm={onConfirm} onBack={() => {}}
    />
  );
}

describe('OCR の確認頁: 客はナンバーを入れない・直さない', () => {
  it('(a) 🔴 ナンバーが空でも「どのお車で」の頁は出ない（行を押しても入力面板も出ない・入力の釦も無い）', () => {
    render(<Harness initial={EMPTY} />);
    expect(screen.queryByTestId('counter-row-plate-edit')).toBeNull();
    fireEvent.click(screen.getByTestId('counter-row-plate'));
    expect(screen.queryByTestId('counter-vehicle-source')).toBeNull();
    expect(screen.queryByTestId('counter-plate-pad')).toBeNull();
    // 空のときは否定する物が無いので「私の車ではありません」も出さない
    expect(screen.queryByTestId('counter-row-plate-not-mine')).toBeNull();
  });

  it('(b) 🔴 「これは私の車ではありません」を押すと「係員をお呼びください」で終わる（4 択・入力面板へは行かない）', () => {
    render(<Harness initial={PC_PLATE} />);
    act(() => { fireEvent.click(screen.getByTestId('counter-row-plate-not-mine')); });
    expect(screen.getByTestId('counter-row-plate-call-staff').textContent).toBe('counterTablet.plate.callStaff');
    expect(screen.queryByTestId('counter-row-plate-not-mine')).toBeNull();
    expect(screen.queryByTestId('counter-vehicle-source')).toBeNull();
    expect(screen.queryByTestId('counter-plate-pad')).toBeNull();
  });

  it('(b) 係員が PC でナンバーを直したら、案内は消えて新しいナンバーにまた「私の車ではありません」が出る', () => {
    render(<Harness initial={PC_PLATE} />);
    act(() => { fireEvent.click(screen.getByTestId('counter-row-plate-not-mine')); });
    staffSets({ ...PC_PLATE, plateNo: '1234' });
    expect(screen.queryByTestId('counter-row-plate-call-staff')).toBeNull();
    expect(screen.getByTestId('counter-row-plate-not-mine')).toBeTruthy();
    expect(screen.getByTestId('counter-plate-plateNo').textContent).toBe('1234');
  });

  it('(c) 🔴 「私の車ではありません」を押しても、確認頁の「次へ」は止まらない（営業を止めない）', () => {
    const confirm = vi.fn();
    render(<Harness initial={PC_PLATE} onConfirm={confirm} />);
    act(() => { fireEvent.click(screen.getByTestId('counter-row-plate-not-mine')); });
    const ok = screen.getByTestId('counter-profile-ok') as HTMLButtonElement;
    expect(ok.disabled).toBe(false);
    act(() => { fireEvent.click(ok); });
    expect(confirm).toHaveBeenCalledTimes(1);
  });
});

describe('OCR の署名頁（会社の快签）: ナンバーを直す口を置かない', () => {
  it('🔴 「お車のナンバー・修正する」の釦が無く、署名はそのまま送れる', () => {
    const submit = vi.fn();
    /* 以前の呼び方（ナンバーと変更の口を渡す）のまま描いても、口は出ない。型からは消したので object として渡す */
    const legacy: object = { plate: { region: '', plateClass: '', kana: '', plateNo: '1847' }, onChangePlate: () => {} };
    render(<SignatureFace consentText="合成" busy={false} onSubmit={submit} onBack={null}
      quickSummary={{ companyName: '合成会社', plateNo: '1847' }} {...legacy} />);
    expect(screen.queryByTestId('counter-sign-edit-plate')).toBeNull();
    expect(screen.queryByTestId('counter-quick-plate-layer')).toBeNull();
    expect(screen.getByTestId('counter-sign-submit')).toBeTruthy();
  });
});

describe('OCR の署名頁（会社の快签）: 確認頁を通らないので、ここでも「私の車ではありません」を出す', () => {
  const quick = (plateNo: string) => (
    <SignatureFace consentText="合成" busy={false} onSubmit={() => {}} onBack={null}
      quickSummary={{ companyName: '合成会社', plateNo }} />
  );
  it('🔴 車号があれば「これは私の車ではありません」→「係員をお呼びください」で終わり、署名の釦は残る', () => {
    render(quick('1847'));
    act(() => { fireEvent.click(screen.getByTestId('counter-sign-plate-not-mine')); });
    expect(screen.getByTestId('counter-sign-plate-call-staff').textContent).toBe('counterTablet.plate.callStaff');
    expect(screen.queryByTestId('counter-sign-plate-not-mine')).toBeNull();
    expect(screen.queryByTestId('counter-plate-pad')).toBeNull();
    expect(screen.getByTestId('counter-sign-submit')).toBeTruthy();
  });
  it('車号が空なら否定する物が無いので出さない', () => {
    render(quick(''));
    expect(screen.queryByTestId('counter-sign-plate-not-mine')).toBeNull();
  });
  it('係員が PC で車号を直したら案内は消えて釦が戻る', () => {
    const { rerender } = render(quick('1847'));
    act(() => { fireEvent.click(screen.getByTestId('counter-sign-plate-not-mine')); });
    rerender(quick('1234'));
    expect(screen.queryByTestId('counter-sign-plate-call-staff')).toBeNull();
    expect(screen.getByTestId('counter-sign-plate-not-mine')).toBeTruthy();
  });
});
