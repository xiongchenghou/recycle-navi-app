import { describe, expect, it, vi } from 'vitest';
import type { CounterShift } from '../api/counter';
import { canLaunchOcrTest, ocrTestBlockReason, prepareOcrTest, reusableTestDevice, type OcrTestLaunchDeps, type OcrTestLocalState } from './ocrTestLaunch';

const EMPTY: OcrTestLocalState = { terminalKey: null, credential: null, mode: null, deviceName: null, launch: null };

function shift(over: Partial<CounterShift> = {}): CounterShift {
  return { id: 's-test', mode: 'TEST', code: '123456', openedBy: '大王', openedAt: '2026-11-02T10:00:00', devices: [], ...over };
}

function deps(over: Partial<OcrTestLaunchDeps> = {}, shifts: CounterShift[][] = [[shift()], [shift({ devices: [{ id: 'd-1', name: '1 台目' }] })]]) {
  let call = 0;
  const d: OcrTestLaunchDeps = {
    readLocal: () => EMPTY,
    openShift: vi.fn(async () => shift()),
    listShifts: vi.fn(async () => shifts[Math.min(call++, shifts.length - 1)]),
    submitCode: vi.fn(async () => ({ status: 'OPEN', credential: 'cred-1', deviceName: '1 台目', mode: 'TEST' as const })),
    saveCredential: vi.fn(),
    saveLaunch: vi.fn(),
    chooseDevice: vi.fn(),
    refresh: vi.fn(async () => {}),
    ...over,
  };
  return d;
}

describe('canLaunchOcrTest（管理員だけ・PC だけ）', () => {
  it('ADMIN の PC だけ', () => {
    expect(canLaunchOcrTest('ADMIN', false)).toBe(true);
    expect(canLaunchOcrTest('OPERATOR', false)).toBe(false);
    expect(canLaunchOcrTest('ADMIN', true)).toBe(false);
    expect(canLaunchOcrTest(null, false)).toBe(false);
  });
});

describe('ocrTestBlockReason（本番の受付端末を上書きしない）', () => {
  it('何も無いブラウザ・前のテストの資格は通す', () => {
    expect(ocrTestBlockReason(EMPTY)).toBeNull();
    expect(ocrTestBlockReason({ ...EMPTY, credential: 'c', mode: 'TEST' })).toBeNull();
  });
  it('登録端末の鍵・営業の資格・mode の無い旧い資格は止める', () => {
    expect(ocrTestBlockReason({ ...EMPTY, terminalKey: 'k' })).toBe('PRODUCTION_TABLET');
    expect(ocrTestBlockReason({ ...EMPTY, credential: 'c', mode: 'LIVE' })).toBe('PRODUCTION_TABLET');
    expect(ocrTestBlockReason({ ...EMPTY, credential: 'c', mode: null })).toBe('PRODUCTION_TABLET');
  });
});

describe('reusableTestDevice（名前ではなく 回 id・端末 id・資格 で照合する）', () => {
  const launch = { shiftId: 's-test', deviceId: 'd-2', credential: 'c' };
  const local = { ...EMPTY, credential: 'c', mode: 'TEST' as const, deviceName: '2 台目', launch };
  it('控えの端末がいまのテストの回に居れば使う', () => {
    expect(reusableTestDevice(local, shift({ devices: [{ id: 'd-2', name: '2 台目' }] }))).toEqual({ id: 'd-2', name: '2 台目' });
  });
  it('居ない・回が無い・資格が無い・控えが無いなら使わない', () => {
    expect(reusableTestDevice(local, shift({ devices: [{ id: 'd-1', name: '1 台目' }] }))).toBeNull();
    expect(reusableTestDevice(local, undefined)).toBeNull();
    expect(reusableTestDevice({ ...local, credential: null }, shift({ devices: [{ id: 'd-2', name: '2 台目' }] }))).toBeNull();
    expect(reusableTestDevice({ ...local, launch: null }, shift({ devices: [{ id: 'd-2', name: '2 台目' }] }))).toBeNull();
  });
  it('🔴 新しい回に同じ名前の端末が居ても、回が違えば使わない（別のブラウザの「1 台目」）', () => {
    const old = { ...local, deviceName: '1 台目', launch: { shiftId: 's-old', deviceId: 'd-old', credential: 'c' } };
    expect(reusableTestDevice(old, shift({ devices: [{ id: 'd-other', name: '1 台目' }] }))).toBeNull();
  });
  it('🔴 端末 id が合っても、控えの回がいまの回でなければ使わない', () => {
    expect(reusableTestDevice({ ...local, launch: { ...launch, shiftId: 's-old' } }, shift({ devices: [{ id: 'd-2', name: '2 台目' }] }))).toBeNull();
  });
  it('🔴 同じ回でも、名前が同じで id が違えば使わない', () => {
    expect(reusableTestDevice({ ...local, deviceName: '1 台目' }, shift({ devices: [{ id: 'd-other', name: '1 台目' }] }))).toBeNull();
  });
  it('🔴 資格が入れ替わっていれば（/counter がコードで入り直した）使わない', () => {
    expect(reusableTestDevice({ ...local, credential: 'c-new' }, shift({ devices: [{ id: 'd-2', name: '2 台目' }] }))).toBeNull();
  });
});

describe('prepareOcrTest', () => {
  it('初めて: テストの回を開き、コードで入り、資格を TEST で保存し、送り先をその端末にする', async () => {
    const d = deps();
    const res = await prepareOcrTest(d);
    expect(res).toEqual({ ok: true, deviceName: '1 台目', reused: false });
    expect(d.openShift).toHaveBeenCalledWith('TEST');
    expect(d.submitCode).toHaveBeenCalledWith('123456');
    expect(d.saveCredential).toHaveBeenCalledWith('cred-1', '1 台目', 'TEST');
    expect(d.saveLaunch).toHaveBeenCalledWith({ shiftId: 's-test', deviceId: 'd-1', credential: 'cred-1' });
    expect(d.chooseDevice).toHaveBeenCalledWith({ id: 'd-1', registeredTerminalId: null, testMode: true });
    expect(d.refresh).toHaveBeenCalled();
  });

  it('2 回目: 前の端末が回に居ればコードを打たない（「N 台目」を増やさない）', async () => {
    const d = deps({ readLocal: () => ({ ...EMPTY, credential: 'c', mode: 'TEST', deviceName: '1 台目',
      launch: { shiftId: 's-test', deviceId: 'd-1', credential: 'c' } }) },
      [[shift({ devices: [{ id: 'd-1', name: '1 台目' }] })]]);
    const res = await prepareOcrTest(d);
    expect(res).toEqual({ ok: true, deviceName: '1 台目', reused: true });
    expect(d.submitCode).not.toHaveBeenCalled();
    expect(d.saveCredential).not.toHaveBeenCalled();
    expect(d.chooseDevice).toHaveBeenCalledWith({ id: 'd-1', registeredTerminalId: null, testMode: true });
  });

  it('🔴 古い回の資格が残り、新しい回に別のブラウザの「1 台目」が居る → 使い回さずコードで入り直す', async () => {
    const d = deps({ readLocal: () => ({ ...EMPTY, credential: 'c-old', mode: 'TEST', deviceName: '1 台目',
      launch: { shiftId: 's-old', deviceId: 'd-old', credential: 'c-old' } }) },
      [[shift({ devices: [{ id: 'd-other', name: '1 台目' }] })],
       [shift({ devices: [{ id: 'd-other', name: '1 台目' }, { id: 'd-mine', name: '2 台目' }] })]]);
    d.submitCode = vi.fn(async () => ({ status: 'OPEN', credential: 'c-new', deviceName: '2 台目', mode: 'TEST' as const }));
    const res = await prepareOcrTest(d);
    expect(res).toEqual({ ok: true, deviceName: '2 台目', reused: false });
    expect(d.chooseDevice).toHaveBeenCalledWith({ id: 'd-mine', registeredTerminalId: null, testMode: true });
    expect(d.chooseDevice).not.toHaveBeenCalledWith(expect.objectContaining({ id: 'd-other' }));
    expect(d.saveLaunch).toHaveBeenCalledWith({ shiftId: 's-test', deviceId: 'd-mine', credential: 'c-new' });
  });

  it('本番の端末のブラウザでは回も開かず、何も書かない', async () => {
    const d = deps({ readLocal: () => ({ ...EMPTY, terminalKey: 'k' }) });
    expect(await prepareOcrTest(d)).toEqual({ ok: false, reason: 'PRODUCTION_TABLET' });
    expect(d.openShift).not.toHaveBeenCalled();
    expect(d.saveCredential).not.toHaveBeenCalled();
    expect(d.chooseDevice).not.toHaveBeenCalled();
  });

  it('コードで入れなかったら資格も送り先も変えない', async () => {
    const d = deps({ submitCode: vi.fn(async () => ({ status: 'WAITING' })) });
    expect(await prepareOcrTest(d)).toEqual({ ok: false, reason: 'NOT_JOINED' });
    expect(d.saveCredential).not.toHaveBeenCalled();
    expect(d.chooseDevice).not.toHaveBeenCalled();
  });

  it('営業の回のコードは使わない（開くのは TEST だけ）', async () => {
    const d = deps();
    await prepareOcrTest(d);
    expect(vi.mocked(d.openShift).mock.calls.every(([m]) => m === 'TEST')).toBe(true);
  });
});
