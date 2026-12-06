import { describe, expect, it } from 'vitest';
import type { YardScaleNow } from '../api/yardArrivals';
import { arrivalOfScale, cameraWriteIntact, scaleCameraAction, scaleKeepAsking, scalePressMoving, SCALE_READING_GIVE_UP_MS, writtenOf, yardFloatOf, yardTagState, type ScalePressTab } from './yardScale';

const solid: YardScaleNow = {
  state: 'SOLID', eventId: 9, plateNo: '1234', region: '湘南', classNo: '330', kana: 'す', full: true,
  imageEventId: 8, seenAt: '2026-11-24T10:00:00', cameras: 2,
};
const weak: YardScaleNow = { ...solid, state: 'WEAK', cameras: 1 };
const empty: ScalePressTab = {
  plateNo: '', hasPlateDetail: false, hasCustomer: false, locked: false, pendingKey: null, otherKey: null, declinedKeys: [],
};

describe('scaleCameraAction：F8／F9 を押したとき車号をどうするか', () => {
  it('車号が空で、2 台のカメラが同じ番号・四要素も揃っていれば直接書く', () => {
    expect(scaleCameraAction(solid, empty, [])).toEqual({ do: 'write', key: '1234', replacedKey: null });
  });

  it('青の未確定で別の車を選んでいたら、大秤の上の車で書き換え、何から替えたかを返す（Q5）', () => {
    expect(scaleCameraAction(solid, { ...empty, pendingKey: '5678' }, []))
      .toEqual({ do: 'write', key: '1234', replacedKey: '5678' });
    // 同じ車を選んでいたなら「替えた」とは言わない
    expect(scaleCameraAction(solid, { ...empty, pendingKey: '1234' }, []))
      .toEqual({ do: 'write', key: '1234', replacedKey: null });
  });

  it('読みが弱い（1 台だけ・詳細が欠ける）なら青の未確定にするだけ', () => {
    expect(scaleCameraAction(weak, empty, [])).toEqual({ do: 'pending', key: '1234' });
    expect(scaleCameraAction({ ...solid, kana: null }, empty, [])).toEqual({ do: 'pending', key: '1234' });
    expect(scaleCameraAction({ ...solid, full: false }, empty, [])).toEqual({ do: 'pending', key: '1234' });
  });

  it('読んでいる最中なら聞き直す', () => {
    expect(scaleCameraAction({ state: 'READING' }, empty, [])).toEqual({ do: 'reading' });
  });

  it('居ない・曖昧・聞けなかった・書けないタブなら何もしない', () => {
    expect(scaleCameraAction({ state: 'NONE' }, { ...empty, plateNo: '5678' }, [])).toEqual({ do: 'none' });
    expect(scaleCameraAction({ state: 'AMBIGUOUS' }, empty, [])).toEqual({ do: 'none' });
    expect(scaleCameraAction(null, empty, [])).toEqual({ do: 'none' });
    expect(scaleCameraAction(solid, { ...empty, locked: true }, [])).toEqual({ do: 'none' });
    expect(scaleCameraAction({ ...solid, plateNo: '' }, empty, [])).toEqual({ do: 'none' });
  });

  it('車号がもう入っていれば決して書き換えない：同じなら一致、違えば注意だけ（Q2）', () => {
    expect(scaleCameraAction(solid, { ...empty, plateNo: '1234' }, [])).toEqual({ do: 'match', key: '1234' });
    expect(scaleCameraAction(solid, { ...empty, plateNo: '１２-３４' }, [])).toEqual({ do: 'match', key: '1234' });
    expect(scaleCameraAction(solid, { ...empty, plateNo: '5678' }, [])).toEqual({ do: 'hint', kind: 'mismatch', key: '1234' });
    // 数字でない文字だけでも「打ってある」
    expect(scaleCameraAction(solid, { ...empty, plateNo: 'あ' }, [])).toEqual({ do: 'hint', kind: 'mismatch', key: '1234' });
  });

  it('その車が別のタブで開いていれば書かない（Q1）', () => {
    expect(scaleCameraAction(solid, empty, ['12-34'])).toEqual({ do: 'hint', kind: 'otherTab', key: '1234' });
  });

  it('「元に戻す」をした車は、このタブへはもう自動で書かない', () => {
    expect(scaleCameraAction(solid, { ...empty, declinedKeys: ['1234'] }, [])).toEqual({ do: 'none' });
  });

  it('客か車牌詳細が先に入っていれば書かず、大秤の上の車を見せるだけ', () => {
    expect(scaleCameraAction(solid, { ...empty, hasCustomer: true }, [])).toEqual({ do: 'hint', kind: 'scaleCar', key: '1234' });
    expect(scaleCameraAction(solid, { ...empty, hasPlateDetail: true }, [])).toEqual({ do: 'hint', kind: 'scaleCar', key: '1234' });
  });

  it('総重量と皮重で大秤の上の車が違えば注意だけ（車号・重量はそのまま・販売の皮重が先でも）', () => {
    expect(scaleCameraAction(solid, { ...empty, plateNo: '5678', otherKey: '5678' }, []))
      .toEqual({ do: 'hint', kind: 'tareDiff', key: '1234' });
    // 車号が空でも、反対の格の車と違えば書かない
    expect(scaleCameraAction(solid, { ...empty, otherKey: '5678' }, []))
      .toEqual({ do: 'hint', kind: 'tareDiff', key: '1234' });
    // 同じ車なら一致
    expect(scaleCameraAction(solid, { ...empty, plateNo: '1234', otherKey: '1234' }, []))
      .toEqual({ do: 'match', key: '1234' });
    // 反対の格で読めていなければ比べない
    expect(scaleCameraAction(solid, { ...empty, plateNo: '1234', otherKey: null }, []))
      .toEqual({ do: 'match', key: '1234' });
  });
});

describe('arrivalOfScale／writtenOf／cameraWriteIntact', () => {
  it('大秤の答えを預填と同じ形にする（場所は大秤の上）', () => {
    const a = arrivalOfScale(solid);
    expect(a).toMatchObject({ id: 9, plateNo: '1234', region: '湘南', classNo: '330', kana: 'す', full: true, imageEventId: 8, location: 'SCALE' });
    expect(writtenOf(a)).toEqual({ key: '1234', region: '湘南', classNo: '330', kana: 'す' });
  });

  it('書いた値のままなら角標を出し続け、1 字でも直したら外す', () => {
    const w = { key: '1234', region: '湘南', classNo: '330', kana: 'す' };
    expect(cameraWriteIntact(w, { plateNo: '1234', region: '湘南', classNo: '330', kana: 'す' })).toBe(true);
    expect(cameraWriteIntact(w, { plateNo: '1235', region: '湘南', classNo: '330', kana: 'す' })).toBe(false);
    expect(cameraWriteIntact(w, { plateNo: '1234', region: '品川', classNo: '330', kana: 'す' })).toBe(false);
    expect(cameraWriteIntact(null, { plateNo: '1234' })).toBe(false);
  });
});

describe('yardTagState：角標の 1 枠', () => {
  const base = { reading: false, cameraIntact: false, matchKey: null, plateNo: '', prefillShown: false };
  it('読取中 ＞ カメラ ＞ カメラ一致 ＞ 未確定', () => {
    expect(yardTagState({ ...base, reading: true, cameraIntact: true, prefillShown: true })).toBe('reading');
    expect(yardTagState({ ...base, cameraIntact: true, matchKey: '1234', plateNo: '1234' })).toBe('camera');
    expect(yardTagState({ ...base, matchKey: '1234', plateNo: '12-34' })).toBe('match');
    expect(yardTagState({ ...base, prefillShown: true })).toBe('pending');
  });
  it('車号が替わればカメラ一致は消える・車号があれば未確定は出さない・何も無ければ空', () => {
    expect(yardTagState({ ...base, matchKey: '1234', plateNo: '5678' })).toBeNull();
    expect(yardTagState({ ...base, prefillShown: true, plateNo: '5' })).toBeNull();
    expect(yardTagState(base)).toBeNull();
  });
});

describe('yardFloatOf：欄の下に浮かせるのは 1 つ', () => {
  const base = { hint: null, plateNo: '', chip: false, cameraIntact: false, card: false };
  it('黄の注意 ＞ 書いた後の札 ＞ 来車の札', () => {
    expect(yardFloatOf({ ...base, hint: { plateAt: '' }, chip: true, cameraIntact: true, card: true })).toBe('hint');
    expect(yardFloatOf({ ...base, chip: true, cameraIntact: true, card: true })).toBe('chip');
    expect(yardFloatOf({ ...base, card: true })).toBe('card');
    expect(yardFloatOf(base)).toBeNull();
  });
  it('注意は車号が替わったら消え、札は書いた値を直したら消える', () => {
    expect(yardFloatOf({ ...base, hint: { plateAt: '5678' }, plateNo: '1234' })).toBeNull();
    expect(yardFloatOf({ ...base, chip: true, cameraIntact: false })).toBeNull();
  });
});

describe('写りがまだ無い（NONE）は待つ・聞き続けるか（大王 2026-11-24 問答卡「等最多 40 秒，到了自动填」）', () => {
  it('車号が空なら待つ・打ってあれば待たない', () => {
    expect(scaleCameraAction({ state: 'NONE' }, empty, [])).toEqual({ do: 'wait' });
    expect(scaleCameraAction({ state: 'NONE' }, { ...empty, plateNo: '12' }, [])).toEqual({ do: 'none' });
    expect(scaleCameraAction({ state: 'NONE' }, { ...empty, locked: true }, [])).toEqual({ do: 'none' });
  });

  it('読んでいる・写りが無い・弱い読みは聞き続け、書いた・注意・一致・何もしないは終わる', () => {
    expect(scaleKeepAsking({ do: 'reading' })).toBe(true);
    expect(scaleKeepAsking({ do: 'wait' })).toBe(true);
    expect(scaleKeepAsking({ do: 'pending', key: '1234' })).toBe(true);
    expect(scaleKeepAsking({ do: 'write', key: '1234', replacedKey: null })).toBe(false);
    expect(scaleKeepAsking({ do: 'match', key: '1234' })).toBe(false);
    expect(scaleKeepAsking({ do: 'hint', kind: 'mismatch', key: '1234' })).toBe(false);
    expect(scaleKeepAsking({ do: 'none' })).toBe(false);
  });

  it('諦めるまでは 40 秒', () => {
    expect(SCALE_READING_GIVE_UP_MS).toBe(40_000);
  });
});

describe('scalePressMoving: 秤が止まる前の押し方か（A 審 #1880 RETURN）', () => {
  it('予約（揺れている間の F8）と揺れの値は止まる前', () => {
    expect(scalePressMoving({ do: 'reserve' })).toBe(true);
    expect(scalePressMoving({ do: 'take', recent: { mode: 'UNSTABLE', value: 4200, text: '4200', minText: '4180', maxText: '4220' } })).toBe(true);
  });
  it('安定した取り入れと「直前」（降りた車の止まった値）は止まった後', () => {
    expect(scalePressMoving({ do: 'take' })).toBe(false);
    expect(scalePressMoving({ do: 'take', recent: { mode: 'JUST_LEFT', seq: 3, value: 4200, text: '4200', agoMs: 20_000 } })).toBe(false);
    expect(scalePressMoving({ do: 'none' })).toBe(false);
  });
});
