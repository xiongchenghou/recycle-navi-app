import { describe, expect, it } from 'vitest';
import type { SlipTabState } from '../types';
import {
  currentVisitVehicle, forChosenCar, manualPlateEditAfterMasterUpdate, manualPlateNotice, markVisitPlateEdit, plateClearKeepingCustomer,
  plateConfirmedAfterEdit, plateDetailsGoToMaster, historyCarDisplayMark, plateEditKeepingCustomer, plateEditSwitchesCustomer, visitForCustomerPick, visitForCandidateClick,
} from './currentVisitVehicle';
it.each(['1115','1847','2367','0',''])('会社の保存車号に関係なく本来店の%sを使う', plateNo => {
  const visit = { plateNo, region: '横浜', pendingPlateRegion: '横浜', pendingPlateClass: '430', pendingPlateKana: 'ら' };
  expect(currentVisitVehicle(visit)).toEqual(visit);
});

const picked = { id: 41, name: '合成候補', plateNo: '4158', corporate: false,
  plateRegion: '相模', plateClass: '480', plateKana: 'た' };
const blank = { plateNo: '4158', region: '', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' };
it('明示選択した同車号の個人から欠けた三項だけを補う', () => {
  expect(currentVisitVehicle(blank, picked)).toMatchObject({ plateNo: '4158', region: '相模', pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た' });
});
it('本次手書き値と明示クリアは主档で上書きしない', () => {
  const manual = { ...blank, pendingPlateRegion: '横浜', visitPlateDetailEdits: { class: true } };
  expect(currentVisitVehicle(manual, picked)).toMatchObject({ plateNo: '4158', region: '横浜', pendingPlateRegion: '横浜', pendingPlateClass: '', pendingPlateKana: 'た' });
});
it('同番号の別候補も明示選択した客のデータだけを使う', () => {
  expect(currentVisitVehicle(blank, { ...picked, id: 42, plateRegion: '京都', plateClass: '100', plateKana: 'あ' })).toMatchObject({ plateNo: '4158', region: '京都', pendingPlateRegion: '京都', pendingPlateClass: '100', pendingPlateKana: 'あ' });
});

const company = { ...picked, id: 77, name: '合成運送株式会社', corporate: true };
it('🔴 選んだ客（法人・個人とも）の主档に車牌詳細があれば、空欄へ入れ、入れた欄に「取自客户档案」の印を付ける', () => {
  const filled = { plateNo: '4158', region: '相模', pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た',
    vehicleFromMaster: { region: true, class: true, kana: true } };
  expect(currentVisitVehicle(blank, company)).toEqual(filled);
  expect(currentVisitVehicle(blank, { ...picked, corporate: undefined, customerKind: 'CORPORATE' })).toEqual(filled);
  expect(currentVisitVehicle(blank, picked)).toEqual(filled);
});
it('🔴 車号が合うときだけ入れる（大王 10-08 問答カード: 本単の車号が空、または規範化して主档と同じ＝0038 と 38 は同じ。10-07 の「違っても入れる」を取り替え）', () => {
  const corp38 = { ...company, plateNo: '38' };
  expect(currentVisitVehicle({ ...blank, plateNo: '0038' }, corp38).pendingPlateRegion).toBe('相模');   // 0038＝38
  expect(currentVisitVehicle({ ...blank, plateNo: '１２３' }, { ...company, plateNo: '123' }).pendingPlateRegion).toBe('相模');   // 全角数字も同じ
  expect(currentVisitVehicle({ ...blank, plateNo: '' }, corp38).pendingPlateKana).toBe('た');             // 本単の車号が空
});
it('🔴 0 は操作員が打った「車なし」で、空ではない: 客を選んでも車号も詳細も替えない（大王 2026-11-06 問答卡「0 不换，空才补」・10-08 の「0 も空」を覆す）', () => {
  const corp38 = { ...company, plateNo: '38' };
  for (const typed of ['0', '0000', '０']) {
    const out = currentVisitVehicle({ ...blank, plateNo: typed }, corp38);
    expect(out.plateNo).toBe(typed);
    expect(out.pendingPlateRegion).toBe('');
    expect(out.pendingPlateKana).toBe('');
    expect(out.vehicleFromMaster).toBeUndefined();
  }
  // 陽性対照: 本当に空なら従来どおり入る
  expect(currentVisitVehicle({ ...blank, plateNo: '' }, corp38).plateNo).toBe('38');
  // 候補で車を押した（forChosenCar）なら 0 でも押した車になる（192）
  expect(currentVisitVehicle(forChosenCar({ ...blank, plateNo: '0' }), corp38).plateNo).toBe('38');
});
it('🔴 車号框が空で候補行の客を選ぶと、車号も候補行の車号で回写し、詳細も入れて印を付ける（Cools・相模 431 ぬ ··-38）', () => {
  const cools = { id: 5, name: '株式会社Cools', plateNo: '38', corporate: true, plateRegion: '相模', plateClass: '431', plateKana: 'ぬ', counterEvidence: { requiresContact: true } };
  const expected = { plateNo: '38', region: '相模', pendingPlateRegion: '相模', pendingPlateClass: '431', pendingPlateKana: 'ぬ',
    vehicleFromMaster: { region: true, class: true, kana: true } };
  expect(currentVisitVehicle({ ...blank, plateNo: '' }, cools)).toEqual(expected);
  // 車号が入っているときは車号を書き換えない（0038 のまま）
  expect(currentVisitVehicle({ ...blank, plateNo: '0038' }, cools).plateNo).toBe('0038');
});
it('🔴 近持 78「湘南 400 か」も同じ（車号框が 78 → 一致 → 入る）', () => {
  const chikamochi = { id: 6, name: '近持', plateNo: '78', corporate: false, plateRegion: '湘南', plateClass: '400', plateKana: 'か' };
  expect(currentVisitVehicle({ ...blank, plateNo: '78' }, chikamochi)).toMatchObject({ pendingPlateRegion: '湘南', pendingPlateClass: '400', pendingPlateKana: 'か', plateNo: '78' });
});
it('🔴 車号が違えば一項も入れない・印も付けない（法人も個人も同じ。別の車の詳細を本単の車に付けない）', () => {
  const corp38 = { ...company, plateNo: '38' };
  const tab = { ...blank, plateNo: '1234' };
  expect(currentVisitVehicle(tab, corp38)).toEqual(tab);
  expect(currentVisitVehicle(tab, corp38).vehicleFromMaster).toBeUndefined();
  expect(currentVisitVehicle(tab, { ...picked, plateNo: '38' })).toEqual(tab);
  // 主档に車号が無い客（詳細だけ在る）は照合できない＝同じ車と言えないので入れない
  expect(currentVisitVehicle(tab, { ...company, plateNo: '' })).toEqual(tab);
  // 本単の車号が空でも同じ: 候補行に車号が無ければ、詳細だけ在っても入れない（車号も書かない）
  expect(currentVisitVehicle({ ...blank, plateNo: '' }, { ...company, plateNo: '' })).toEqual({ ...blank, plateNo: '' });
  expect(currentVisitVehicle({ ...blank, plateNo: '' }, { ...company, plateNo: '0000' }).vehicleFromMaster).toBeUndefined();
});
it('候補行に車牌詳細が無ければ何も入れず、印も付けない（複数台でも行に出ていない車は取らない）', () => {
  const none = { ...company, plateRegion: '', plateClass: undefined, plateKana: '  ' };
  expect(currentVisitVehicle(blank, none)).toEqual(blank);
  expect(currentVisitVehicle(blank, none).vehicleFromMaster).toBeUndefined();
});
it('🔴 操作員が入れた欄・消した欄は主档で上書きしない（印は入れた欄だけ）', () => {
  const typed = { ...blank, pendingPlateRegion: '横浜', visitPlateDetailEdits: { class: true } };
  expect(currentVisitVehicle(typed, company)).toEqual({
    plateNo: '4158', region: '横浜', pendingPlateRegion: '横浜', pendingPlateClass: '', pendingPlateKana: 'た',
    vehicleFromMaster: { kana: true },
  });
});
it('🔴 法人（後端は法人すべてに requiresContact=true を付ける）でも候補行の車牌詳細が入り、「取自客户档案」の印が付く（Q-20261008-17・38 号の Cools）', () => {
  const corp = { ...company, counterEvidence: { requiresContact: true } };
  expect(currentVisitVehicle(blank, corp)).toEqual({
    plateNo: '4158', region: '相模', pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た',
    vehicleFromMaster: { region: true, class: true, kana: true },
  });
  // 個人でも同じ（requiresContact は電話など別の用途で、車牌詳細の可否には使わない）
  expect(currentVisitVehicle(blank, { ...picked, counterEvidence: { requiresContact: true } }).pendingPlateRegion).toBe('相模');
});

it('🔴 客が替わったら「この来店で入れた／消した」印を捨てる（前の客でクリアした欄が、次の客の主档の回填まで止めない）', () => {
  // 客 10 のもとでクリア（印に客 10 の章が付く）
  const cleared = { ...blank, customerId: 10, visitPlateDetailEdits: markVisitPlateEdit(undefined, ['region', 'class', 'kana'], 10) };
  expect(cleared.visitPlateDetailEdits).toEqual({ region: true, class: true, kana: true, by: 10 });
  // 同じ客を選び直したときは印を守る
  expect(visitForCustomerPick(cleared, { id: 10 }).visitPlateDetailEdits).toEqual({ region: true, class: true, kana: true, by: 10 });
  // 章の客と別の客を選ぶなら捨てる → 回填される（Cools の件）
  const next = visitForCustomerPick(cleared, { id: 77 });
  expect(next.visitPlateDetailEdits).toBeUndefined();
  expect(currentVisitVehicle(next, company).pendingPlateRegion).toBe('相模');
});
describe('visitForCandidateClick（候補を手で押した＝この客の車。消した欄へ档案を戻す）', () => {
  const company2 = { id: 10, plateNo: '38', plateRegion: '相模', plateClass: '400', plateKana: 'ぬ' };
  const visit = (patch: Partial<Parameters<typeof visitForCandidateClick>[0]> & { customerId?: number }) => ({ plateNo: '38', region: '', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', customerId: 10 as number | undefined, visitPlateDetailEdits: undefined as SlipTabState['visitPlateDetailEdits'], ...patch });
  const cleared = visit({ visitPlateDetailEdits: markVisitPlateEdit(undefined, ['region', 'class', 'kana'], 10) });

  it('🔴 ✕ で 3 項とも消した後に同じ客を押すと、3 項とも档案から戻り、印も消える', () => {
    const next = visitForCandidateClick(cleared, company2);
    expect(next.visitPlateDetailEdits).toBeUndefined();
    const vehicle = currentVisitVehicle(next, company2);
    expect([vehicle.pendingPlateRegion, vehicle.pendingPlateClass, vehicle.pendingPlateKana]).toEqual(['相模', '400', 'ぬ']);
  });
  it('🔴 入っている欄が档案と同じなら、空の欄だけ戻す（入っている欄の印は残す）', () => {
    const next = visitForCandidateClick({ ...cleared, pendingPlateRegion: '相模' }, company2);
    expect(next.visitPlateDetailEdits).toEqual({ region: true, by: 10 });
    const vehicle = currentVisitVehicle(next, company2);
    expect([vehicle.pendingPlateRegion, vehicle.pendingPlateClass, vehicle.pendingPlateKana]).toEqual(['相模', '400', 'ぬ']);
  });
  it('🔴 入っている欄が档案と違えば別の車: 一項も戻さず、印も守る（混ざった車牌を作らない）', () => {
    const typed = { ...cleared, pendingPlateRegion: '湘南' };
    const next = visitForCandidateClick(typed, company2);
    expect(next.visitPlateDetailEdits).toEqual(cleared.visitPlateDetailEdits);
    const vehicle = currentVisitVehicle(next, company2);
    expect([vehicle.pendingPlateRegion, vehicle.pendingPlateClass, vehicle.pendingPlateKana]).toEqual(['湘南', '', '']);
  });
  it('🔴 車号が档案と違えば何も戻さず、印も守る', () => {
    const next = visitForCandidateClick({ ...cleared, plateNo: '99' }, company2);
    expect(next.visitPlateDetailEdits).toEqual(cleared.visitPlateDetailEdits);
    expect(currentVisitVehicle(next, company2).pendingPlateRegion).toBe('');
  });
  // A の #1441 意見 M7・M8: 分類・かなだけが違う別の車でも、档案の残りを混ぜない
  it.each([
    ['分類', { pendingPlateClass: '500' }, ['', '500', '']],
    ['かな', { pendingPlateKana: 'さ' }, ['', '', 'さ']],
  ] as const)('🔴 %sが档案と違えば別の車: 一項も戻さず、印も守る', (_label, patch, expected) => {
    const typed = { ...cleared, ...patch };
    const next = visitForCandidateClick(typed, company2);
    expect(next.visitPlateDetailEdits).toEqual(cleared.visitPlateDetailEdits);
    const vehicle = currentVisitVehicle(next, company2);
    expect([vehicle.pendingPlateRegion, vehicle.pendingPlateClass, vehicle.pendingPlateKana]).toEqual(expected);
  });
  it('档案に値の無い欄の印は残す（後から档案が届いても勝手に入れない）', () => {
    const next = visitForCandidateClick(cleared, { ...company2, plateKana: '' });
    expect(next.visitPlateDetailEdits).toEqual({ kana: true, by: 10 });
  });
  it('章の無い印でも、手で押したなら空の欄は戻す', () => {
    const next = visitForCandidateClick(visit({ customerId: undefined, visitPlateDetailEdits: { class: true } }), company2);
    expect(next.visitPlateDetailEdits).toBeUndefined();
    expect(currentVisitVehicle(next, company2).pendingPlateClass).toBe('400');
  });
  it('別の客を押せば前の客の印は今まで通り捨てる', () => {
    expect(visitForCandidateClick(cleared, { ...company2, id: 77 }).visitPlateDetailEdits).toBeUndefined();
  });
  it('印が無ければ同じものを返す（余計な更新をしない）', () => {
    const plain = visit({});
    expect(visitForCandidateClick(plain, company2)).toBe(plain);
  });
  it('🔴 自動の道（visitForCustomerPick）は同じ客の印を守ったまま', () => {
    expect(visitForCustomerPick(cleared, company2).visitPlateDetailEdits).toEqual(cleared.visitPlateDetailEdits);
  });
});
it('🔴 章の無い印（この来店で手で決めた・客を選ぶ前に付いた）は、客が替わっても守る。故意に空にした分類番号を主档で埋めない（counterDispatch の用例）', () => {
  const manual = { ...blank, customerId: 41, visitPlateDetailEdits: { class: true } };               // 章なし
  expect(visitForCustomerPick(manual, { id: 77 }).visitPlateDetailEdits).toEqual({ class: true });
  expect(currentVisitVehicle(visitForCustomerPick({ ...manual, pendingPlateRegion: '横浜', pendingPlateKana: 'ら' }, { id: 77 }), picked))
    .toMatchObject({ pendingPlateRegion: '横浜', pendingPlateClass: '', pendingPlateKana: 'ら' });
  // 客を選ぶ前（customerId なし）に付いた印は章が付かない
  expect(markVisitPlateEdit(undefined, ['kana'], undefined)).toEqual({ kana: true });
  expect(markVisitPlateEdit({ region: true, by: 10 }, ['class'], 10)).toEqual({ region: true, class: true, by: 10 });
});

// 🔴 大王 2026-11-04 問答卡: 候補で車を押したら、その車だけになる（車号が違っても・前の車の詳細が残っていても）
it('forChosenCar: 押した車で入れ替える・前の車の詳細も印も残さない', () => {
  const tab = { plateNo: '4298', region: '横浜', pendingPlateRegion: '横浜', pendingPlateClass: '100', pendingPlateKana: 'あ',
    visitPlateDetailEdits: { region: true } };
  // 入れ替えなければ車号が違うので何も入らない（これが今までの動き）
  expect(currentVisitVehicle(tab, { plateNo: '2026', plateRegion: '品川', plateClass: '300', plateKana: 'さ' }))
    .toMatchObject({ plateNo: '4298', pendingPlateRegion: '横浜' });
  expect(currentVisitVehicle(forChosenCar(tab), { plateNo: '2026', plateRegion: '品川', plateClass: '300', plateKana: 'さ' }))
    .toMatchObject({ plateNo: '2026', region: '品川', pendingPlateRegion: '品川', pendingPlateClass: '300', pendingPlateKana: 'さ' });
  // 車号だけの車なら詳細は空（前の車の横浜を付けない）
  expect(currentVisitVehicle(forChosenCar(tab), { plateNo: '2026', plateRegion: '', plateClass: '', plateKana: '' }))
    .toMatchObject({ plateNo: '2026', region: '', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' });
});

describe('車牌詳細の出どころの印（「顧客台帳から」）', () => {
  const tab = { plateNo: '', region: '', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '' };
  const car = { plateNo: '31', plateRegion: '品川', plateClass: '300', plateKana: 'か' };

  it('陽性対照: 档案の車は印を付ける', () => {
    expect(currentVisitVehicle(tab, car).vehicleFromMaster).toEqual({ region: true, class: true, kana: true });
  });

  it('🔴 伝票の履歴から来た車は値を入れるが印を付けない（档案の値ではない）', () => {
    const out = currentVisitVehicle(tab, car, { detailsFromSlip: true });
    expect(out).toMatchObject({ plateNo: '31', pendingPlateRegion: '品川', pendingPlateClass: '300', pendingPlateKana: 'か' });
    expect(out.vehicleFromMaster).toBeUndefined();
  });
});

describe('plateDetailsGoToMaster（裁定 204: 履歴の車の詳細は档案へ書かない）', () => {
  it('档案の車（車号が同じ・0038＝38）は档案を更新する', () => {
    expect(plateDetailsGoToMaster('45', '45', 77)).toBe(true);
    expect(plateDetailsGoToMaster('0038', '38', 77)).toBe(true);
  });
  it('档案と別の車号は書かない', () => {
    expect(plateDetailsGoToMaster('45', '88', 77)).toBe(false);
  });
  it('本単の車号が空・档案に車号が無いときは比べる車が無いので今まで通り', () => {
    expect(plateDetailsGoToMaster('', '88', 77)).toBe(true);
    expect(plateDetailsGoToMaster('0000', '88', 77)).toBe(true);
    expect(plateDetailsGoToMaster('45', '', 77)).toBe(true);
    expect(plateDetailsGoToMaster('45', null, 77)).toBe(true);
  });
  it('候補で押した履歴の車は車号が同じでも書かない。档案に車号が無くても書かない', () => {
    const chosen = { customerId: 77, plateNo: '45' };
    expect(plateDetailsGoToMaster('45', '45', 77, chosen)).toBe(false);
    expect(plateDetailsGoToMaster('0045', '', 77, chosen)).toBe(false);
  });
  it('押した印は、客か車号が替わったら効かない（古い印で档案の更新を止めない）', () => {
    const chosen = { customerId: 77, plateNo: '45' };
    expect(plateDetailsGoToMaster('45', '45', 78, chosen)).toBe(true);
    expect(plateDetailsGoToMaster('88', '88', 77, chosen)).toBe(true);
  });
});

describe('手で直した車号（大王 2026-11-06 問答卡 A「客户留着，只改本单」）', () => {
  const car = { customerId: 77, plateNo: '1234', pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た',
    visitPlateDetailEdits: undefined, vehicleFromMaster: { region: true } };
  const mark = { customerId: 77, plateNo: '1234', region: '相模', plateClass: '480', kana: 'た',
    visitPlateDetailEdits: undefined, vehicleFromMaster: { region: true } };

  it('🔴 別の番号: もとの車を控え、車牌詳細は空にして档案の値で埋め戻させない', () => {
    const edit = plateEditKeepingCustomer(car, '5678');
    expect(edit.manualPlateEdit).toEqual(mark);
    expect(edit).toMatchObject({ pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', vehicleFromMaster: undefined });
    expect(edit.visitPlateDetailEdits).toMatchObject({ region: true, class: true, kana: true });
    expect(plateConfirmedAfterEdit(edit)).toBe(false);
  });
  it('🔴 もとの番号へ戻す（0 埋めの違いも同じ番号）: 詳細を戻し、印を消す。「未保存」にしない', () => {
    const typing = { ...car, plateNo: '5678', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '',
      manualPlateEdit: mark, visitPlateDetailEdits: { region: true, class: true, kana: true }, vehicleFromMaster: undefined };
    for (const back of ['1234', '１２３４']) {
      const edit = plateEditKeepingCustomer(typing, back);
      expect(edit).toMatchObject({ manualPlateEdit: undefined, pendingPlateRegion: '相模', pendingPlateClass: '480', pendingPlateKana: 'た',
        vehicleFromMaster: { region: true } });
      expect(plateConfirmedAfterEdit(edit)).toBe(true);
    }
  });
  it('続けて打っても控えはもとの車のまま（途中の番号を控えない）', () => {
    const typing = { ...car, plateNo: '5', pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', manualPlateEdit: mark };
    expect(plateEditKeepingCustomer(typing, '56').manualPlateEdit).toEqual(mark);
  });
  it('🔴 車号が空の客へ初めて打つのは手直しではない: 印を付けず詳細も消さない（存単で档案へ入る・Q-29）', () => {
    const first = { ...car, plateNo: '' };
    const edit = plateEditKeepingCustomer(first, '5678');
    expect(edit).toEqual({ manualPlateEdit: { ...mark, plateNo: '' } });
    expect(plateConfirmedAfterEdit(edit)).toBe(false);
    expect(manualPlateNotice({ ...first, ...edit, plateNo: '5678' })).toBeNull();
    expect(plateClearKeepingCustomer(first)).toEqual({ manualPlateEdit: { ...mark, plateNo: '' } });
  });

  it('🔴 車号が空の客へ 1 字ずつ打つ: 詳細は消えず、「5→5678」も出さない（2 字目を手直しと取らない）', () => {
    let tab: Parameters<typeof plateEditKeepingCustomer>[0] = { ...car, plateNo: '' };
    for (const typed of ['5', '56', '567', '5678']) {
      tab = { ...tab, ...plateEditKeepingCustomer(tab, typed), plateNo: typed };
      expect(tab.pendingPlateRegion).toBe('相模');
      expect(tab.pendingPlateKana).toBe('た');
      expect(manualPlateNotice(tab)).toBeNull();
    }
    // 打ち間違いを直しても同じ車（空から打ったのは手直しではない）
    tab = { ...tab, ...plateEditKeepingCustomer(tab, '567'), plateNo: '567' };
    expect(tab.pendingPlateRegion).toBe('相模');
    expect(manualPlateNotice(tab)).toBeNull();
  });

  it('車号のある客を 1 字ずつ打ち替えるときは今まで通り（空から打った印と取り違えない）', () => {
    let tab: Parameters<typeof plateEditKeepingCustomer>[0] = car;
    for (const typed of ['123', '12', '1', '', '5', '56']) {
      tab = { ...tab, ...plateEditKeepingCustomer(tab, typed), plateNo: typed };
    }
    expect(tab.manualPlateEdit).toEqual(mark);
    expect(tab.pendingPlateRegion).toBe('');
    expect(manualPlateNotice(tab)).toEqual({ from: '1234', to: '56' });
  });
  it('🔴 前の客の印は使わない・客なしは何もしない', () => {
    const other = { ...car, customerId: 78, manualPlateEdit: mark };
    expect(plateEditKeepingCustomer(other, '5678').manualPlateEdit).toMatchObject({ customerId: 78, plateNo: '1234' });
    expect(plateEditKeepingCustomer({ ...car, customerId: undefined }, '5678')).toEqual({});
    expect(manualPlateNotice({ ...car, customerId: 78, plateNo: '5678', manualPlateEdit: mark })).toBeNull();
  });
  it('✕ は車号だけ消す: 詳細に触れず、もとの車を控える（裁定 133）', () => {
    const edit = plateClearKeepingCustomer(car);
    expect(edit).toEqual({ manualPlateEdit: mark });
    expect(plateClearKeepingCustomer({ ...car, plateNo: '', manualPlateEdit: mark })).toEqual({ manualPlateEdit: mark });
  });
  it('🔴 一行は「違う番号が入っている間」だけ', () => {
    const on = { customerId: 77, plateNo: '5678', manualPlateEdit: mark };
    expect(manualPlateNotice(on)).toEqual({ from: '1234', to: '5678' });
    expect(manualPlateNotice({ ...on, plateNo: '' })).toBeNull();
    expect(manualPlateNotice({ ...on, plateNo: '１２３４' })).toBeNull();
    expect(manualPlateNotice({ ...on, manualPlateEdit: undefined })).toBeNull();
  });
  it('🔴 0 へ打ち替えても客は留まり、橙の一行が出る（0 は空ではない・大王 2026-11-06「0 不换」）', () => {
    for (const zero of ['0', '０', '0000']) {
      const edit = plateEditKeepingCustomer(car, zero);
      expect(edit.manualPlateEdit).toEqual(mark);
      expect(plateConfirmedAfterEdit(edit)).toBe(false);
      expect(manualPlateNotice({ ...car, ...edit, plateNo: zero })).toEqual({ from: '1234', to: zero });
    }
    // 陰性対照: 空に消したときは一行を出さない（0 を打ったのとは別）
    expect(manualPlateNotice({ customerId: 77, plateNo: '', manualPlateEdit: mark })).toBeNull();
  });
  it('🔴 档案の車号が 0 の客: 別の番号へ打ち替えると手直し（空から打つ扱いにしない）', () => {
    const zeroCar = { ...car, plateNo: '0' };
    const edit = plateEditKeepingCustomer(zeroCar, '5678');
    expect(edit.manualPlateEdit).toEqual({ ...mark, plateNo: '0' });
    expect(manualPlateNotice({ ...zeroCar, ...edit, plateNo: '5678' })).toEqual({ from: '0', to: '5678' });
    // 0 へ戻せば同じ車
    const back = plateEditKeepingCustomer({ ...zeroCar, plateNo: '5678', manualPlateEdit: { ...mark, plateNo: '0' } }, '0');
    expect(back.manualPlateEdit).toBeUndefined();
  });
  it('档案の車号を今の番号へ換えたら印は消える（もう「この伝票だけ」ではない）', () => {
    expect(manualPlateEditAfterMasterUpdate(mark, '5678', '5678')).toBeUndefined();
    expect(manualPlateEditAfterMasterUpdate(mark, '1234', '5678')).toEqual(mark);
    expect(manualPlateEditAfterMasterUpdate(mark, undefined, '5678')).toEqual(mark);
  });
  it('🔴 別の客へ移るかは「この客のまま車号に触ったか」で決める', () => {
    expect(plateEditSwitchesCustomer({ customerId: 77, plateEditedUnderCustomerId: 77 }, 88)).toBe(true);
    expect(plateEditSwitchesCustomer({ customerId: 77, plateEditedUnderCustomerId: 77 }, 77)).toBe(false);   // 同じ客を押し直しただけ
    expect(plateEditSwitchesCustomer({ customerId: 77 }, 88)).toBe(false);                                     // 車号に触っていない
    expect(plateEditSwitchesCustomer({ customerId: 88, plateEditedUnderCustomerId: 77 }, 99)).toBe(false);     // 前の客の印
    expect(plateEditSwitchesCustomer({ customerId: undefined, plateEditedUnderCustomerId: 77 }, 77)).toBe(false);
  });
});

/* 裁定 204（大王 11-06 問答卡「先修错，两辆并列」）: 受付へ渡す履歴の車の印 */
describe('historyCarDisplayMark', () => {
  const chosen = { customerId: 77, plateNo: '45', region: '湘南', plateClass: '131', kana: 'ら' };
  const tab = {
    customerId: 77, plateNo: '45', pendingPlateRegion: '湘南', pendingPlateClass: '131', pendingPlateKana: 'ら',
    chosenHistoryCar: chosen,
  };

  it('🔴 押したままの車なら印を渡す', () => {
    expect(historyCarDisplayMark(tab)).toEqual({ customerId: 77, plateNo: '45', plateRegion: '湘南', plateClass: '131', plateKana: 'ら' });
  });
  it('0 埋めの違いは同じ車', () => {
    expect(historyCarDisplayMark({ ...tab, plateNo: '045' })?.plateNo).toBe('045');
  });
  it('🔴 手で直した詳細は印を渡さない（裁定 3 のまま档案へ）', () => {
    expect(historyCarDisplayMark({ ...tab, pendingPlateRegion: '品川' })).toBeUndefined();
    expect(historyCarDisplayMark({ ...tab, pendingPlateClass: '300' })).toBeUndefined();
    expect(historyCarDisplayMark({ ...tab, pendingPlateKana: 'め' })).toBeUndefined();
  });
  it('🔴 客を替えた・車号を替えたら印を渡さない', () => {
    expect(historyCarDisplayMark({ ...tab, customerId: 78 })).toBeUndefined();
    expect(historyCarDisplayMark({ ...tab, plateNo: '46' })).toBeUndefined();
  });
  it('印が無い・詳細の控えが無い古いタブは今まで通り', () => {
    expect(historyCarDisplayMark({ ...tab, chosenHistoryCar: undefined })).toBeUndefined();
    expect(historyCarDisplayMark({ ...tab, chosenHistoryCar: { customerId: 77, plateNo: '45' } })).toBeUndefined();
  });
});
