// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelTabReturn, notifyFieldPrinted, returnTabToField } from './fieldLaunchActions';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import type { FieldLaunchExtra } from './fieldLaunch';

const extra = (over: Partial<FieldLaunchExtra> = {}): FieldLaunchExtra => ({
  workId: 'w1', lifecycle: 'open', atCursor: { epoch: 1, seq: 3 }, fieldStatus: 'complete',
  remark: { text: 'メモ', version: 1, updatedAtMs: 1 }, returned: null, lastReturn: null, printed: null, ...over,
});
const api = { returnToField: vi.fn(), cancelReturn: vi.fn(), markPrinted: vi.fn() };
const fieldErr = (code: string) => Object.assign(new Error(code), { response: { status: 409, data: { error: { code } } } });
let tabId = '';
const fieldWork = () => useSlipTabStore.getState().tabs.find((t) => t.id === tabId)!.fieldWork!;

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  useAuthStore.setState({ token: 't', operatorId: 7, role: 'ADMIN' });
  useSlipTabStore.getState().closeAllTabs();
  tabId = useSlipTabStore.getState().openFieldWorkTab({ workId: 'w1', shiftId: 's1', plate: { number: '8', region: null, class: null, kana: null } }).tabId;
  sessionStorage.setItem('field-viewer/1:7:LIVE:s1', JSON.stringify({ deviceKey: 'pc_key' }));
});

describe('fieldLaunchActions（戻す・取消・印刷済み）', () => {
  it('🔴 戻す: この PC の deviceKey で呼び、札に戻した時刻を入れ、変更数を 0 から数え直す', async () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { changesSinceReturn: 4, returnMarks: { 'field:r1': { cells: ['gross' as const] } } });
    api.returnToField.mockResolvedValue(extra({ returned: { returnId: 'r1', returnedAtMs: 1000 } }));
    expect(await returnTabToField(tabId, api)).toBe('ok');
    expect(api.returnToField).toHaveBeenCalledWith('pc_key', 'w1');
    expect(fieldWork()).toMatchObject({ returnedAt: 1000, changesSinceReturn: 0, remark: 'メモ' });
    expect(fieldWork()?.returnMarks).toBeUndefined();   // 前の戻しの黄色を持ち越さない
  });

  it('🔴 戻す（PC 発）: もう一度回しても外場が変えた欄の黄色と変更数を捨てない（裁定 131③「印刷まで黄色」・147）', async () => {
    const marks = { 'field:r1': { cells: ['gross' as const] } };
    useSlipTabStore.getState().patchFieldWork(tabId, { origin: 'PC', changesSinceReturn: 4, returnMarks: marks });
    api.returnToField.mockResolvedValue(extra({ returned: { returnId: 'r2', returnedAtMs: 2000 } }));
    expect(await returnTabToField(tabId, api)).toBe('ok');
    expect(fieldWork()).toMatchObject({ returnedAt: 2000, changesSinceReturn: 4, returnMarks: marks });
  });

  it('戻す: 未送信／閉じた来場／その他の失敗は札を変えずに理由だけ返す', async () => {
    api.returnToField.mockRejectedValueOnce(fieldErr('NOT_SUBMITTED'));
    expect(await returnTabToField(tabId, api)).toBe('notSubmitted');
    api.returnToField.mockRejectedValueOnce(fieldErr('WORK_NOT_EDITABLE'));
    expect(await returnTabToField(tabId, api)).toBe('final');
    api.returnToField.mockRejectedValueOnce(new Error('net'));
    expect(await returnTabToField(tabId, api)).toBe('failed');
    expect(fieldWork().returnedAt).toBeUndefined();
  });

  it('この PC が外場の班次へまだ登録していなければ noDevice（後端を呼ばない）', async () => {
    sessionStorage.clear();
    expect(await returnTabToField(tabId, api)).toBe('noDevice');
    expect(await cancelTabReturn(tabId, api)).toBe('noDevice');
    expect(api.returnToField).not.toHaveBeenCalled();
    expect(await returnTabToField('no-such-tab', api)).toBe('noDevice');
  });

  it('取消: 戻した印を消して通常へ（印刷の止めが外れる）', async () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { returnedAt: 1000, returnMarks: { 'field:r1': { cells: ['gross' as const] } } });
    api.cancelReturn.mockResolvedValue(extra({ lastReturn: { returnId: 'r1', returnedAtMs: 1000, endedKind: 'CANCELLED', endedAtMs: 1100 } }));
    expect(await cancelTabReturn(tabId, api)).toBe('ok');
    expect(fieldWork()).toMatchObject({ returnedAt: null, resentAt: null });
    expect(fieldWork()?.returnMarks).toBeUndefined();
  });

  it('🔴 印刷済み: 初回印刷後だけ伝える。成功で印刷時刻・戻しを閉じる／ALREADY_FINAL で諦める／他の失敗は札を変えない（後で取り直す）', async () => {
    api.markPrinted.mockResolvedValue(extra({ printed: { slipId: 9, slipNo: 1, printedAtMs: 2000 } }));
    await notifyFieldPrinted(tabId, api);
    expect(api.markPrinted).not.toHaveBeenCalled();            // まだ印刷していない
    useSlipTabStore.getState().updateTabFields(tabId, { savedSlipId: 9 });
    useSlipTabStore.getState().setSlipStatus(tabId, 'PRINTED');
    useSlipTabStore.getState().patchFieldWork(tabId, { returnedAt: 1500, returnMarks: { 'field:r1': { cells: ['gross' as const] } } });
    await notifyFieldPrinted(tabId, api);
    expect(api.markPrinted).toHaveBeenCalledWith('pc_key', 'w1', 9);
    expect(fieldWork()).toMatchObject({ printedAt: 2000, returnedAt: null });
    expect(fieldWork()?.returnMarks).toBeUndefined();
    await notifyFieldPrinted(tabId, api);
    expect(api.markPrinted).toHaveBeenCalledTimes(1);           // 伝わった後は呼ばない

    useSlipTabStore.getState().patchFieldWork(tabId, { printedAt: null });
    api.markPrinted.mockRejectedValueOnce(new Error('net'));
    await notifyFieldPrinted(tabId, api);
    expect(fieldWork().printMarkGiveUp).toBeUndefined();
    api.markPrinted.mockRejectedValueOnce(fieldErr('ALREADY_FINAL'));
    await notifyFieldPrinted(tabId, api);
    expect(fieldWork().printMarkGiveUp).toBe(true);
  });

  it('🔴 取消が届かなければ（理由を問わず）札に残す —— 帯が赤くなり強制印刷が出る（D 草稿 v2 b）。外場が終わっていたら ended', async () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { returnedAt: 1000 });
    api.cancelReturn.mockRejectedValueOnce(new Error('net'));
    expect(await cancelTabReturn(tabId, api, () => 2000)).toBe('failed');
    expect(fieldWork().cancelReturnFailed).toEqual({ at: 2000, ended: false });
    api.cancelReturn.mockRejectedValueOnce(fieldErr('ALREADY_FINAL'));
    expect(await cancelTabReturn(tabId, api, () => 3000)).toBe('final');
    expect(fieldWork().cancelReturnFailed).toEqual({ at: 3000, ended: true });
    // 鍵が無い（PC が外場の鍵を失った・一番多い）も失敗として残す
    sessionStorage.clear();
    expect(await cancelTabReturn(tabId, api, () => 4000)).toBe('noDevice');
    expect(fieldWork().cancelReturnFailed).toEqual({ at: 4000, ended: false });
  });

  it('🔴 外場が直し始めていたら（FIELD_EDITING）editing —— 「届かなかった」の赤にはせず、札に「補録中」を残す（大王 10-22）', async () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { returnedAt: 1000 });
    api.cancelReturn.mockRejectedValueOnce(fieldErr('FIELD_EDITING'));
    expect(await cancelTabReturn(tabId, api, () => 2000)).toBe('editing');
    expect(fieldWork().returnFieldTouched).toBe(true);
    expect(fieldWork().cancelReturnFailed ?? null).toBeNull();
  });

  it('取消が届いたら・もう一度戻したら「届かなかった」を消す', async () => {
    useSlipTabStore.getState().patchFieldWork(tabId, { returnedAt: 1000, cancelReturnFailed: { at: 1, ended: false } });
    api.cancelReturn.mockResolvedValue(extra({ lastReturn: { returnId: 'r1', returnedAtMs: 1000, endedKind: 'CANCELLED', endedAtMs: 1100 } }));
    expect(await cancelTabReturn(tabId, api)).toBe('ok');
    expect(fieldWork().cancelReturnFailed).toBeNull();
    useSlipTabStore.getState().patchFieldWork(tabId, { cancelReturnFailed: { at: 1, ended: false } });
    api.returnToField.mockResolvedValue(extra({ returned: { returnId: 'r2', returnedAtMs: 2000 } }));
    expect(await returnTabToField(tabId, api)).toBe('ok');
    expect(fieldWork().cancelReturnFailed).toBeNull();
  });
});
