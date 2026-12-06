import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { emptySlipFormItem } from '../types';
import type { SlipFormItem, SlipTabState } from '../types';

const api = {
  create: vi.fn(), update: vi.fn(), wait: vi.fn(), take: vi.fn(), cancelPending: vi.fn(), remove: vi.fn(), pending: vi.fn(), state: vi.fn(),
};
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: new Proxy({}, { get: (_t, k: string) => (api as Record<string, unknown>)[k] }) }));

import { useSlipTabStore } from '../stores/useSlipTabStore';
import { backupTabToServer, cancelPendingDraft, checkWaitTab, markMovedIfSo, movedTitle, resumeOwnWait, saveTabAsServerDraft, takePendingDraft, waitTabForNextWeigh } from './slipDraftSave';

/**
 * 「⏸ 第2回待ち」の保存口（V179）。守りたい性質:
 * ① 待ちにすると行へ回の印・タブへ待ちの印が付き、未保存ではなくなる
 * ② 黙って取る控えは未保存の印（閉じる確認）を動かさない
 * ③ 別の PC が続けて入れた 409 でタブが読み取り専用になる
 * ④ 続けて入れるときは新しい持ち主の印で開く（元のタブと同じ印を持たない）
 * ⑤ 同じタブで打ち始めたら待ちの印が外れる・取りやめで下書きの紐付けが外れる（打った内容は残る）
 */

function items(...rows: Partial<SlipFormItem>[]): SlipFormItem[] {
  const base = Array.from({ length: 7 }, () => emptySlipFormItem());
  rows.forEach((r, i) => { base[i] = { ...base[i], ...r }; });
  return base;
}
const base = (patch: Partial<SlipTabState> = {}): SlipTabState => ({
  id: 't1', plateNo: '1234', customerName: '', remarks: '', items: items({ productName: '鉄', grossWeight: '120', amount: '4200' }),
  savedSlipId: null, serverDraftId: null, serverDraftVersion: null, isDirty: true, totalAmount: 4200,
  pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', ...patch,
} as SlipTabState);
const cur = (id = 't1') => useSlipTabStore.getState().tabs.find(t => t.id === id)!;
const moved409 = () => new AxiosError('conflict', '409', undefined, undefined, {
  status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() },
  data: { code: 'SLIP_DRAFT_MOVED', holderName: '佐藤' },
});
const finalized409 = () => new AxiosError('conflict', '409', undefined, undefined, {
  status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() },
  data: { code: 'SLIP_DRAFT_FINALIZED', finalizedByName: '塚田', finalizedAt: '2026-10-24T11:05:00', finalizedSlipNo: 100321 },
});
const manualKept409 = () => new AxiosError('conflict', '409', undefined, undefined, {
  status: 409, statusText: 'Conflict', headers: {}, config: { headers: new AxiosHeaders() }, data: { code: 'SLIP_DRAFT_MANUAL_KEPT' },
});
const notFound404 = () => new AxiosError('not found', '404', undefined, undefined, {
  status: 404, statusText: 'Not Found', headers: {}, config: { headers: new AxiosHeaders() }, data: {},
});

beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset());
  api.pending.mockResolvedValue({ data: [] });
  useSlipTabStore.setState({ tabs: [base()], tabOrder: ['t1'], activeTabId: 't1' });
});

describe('⏸ 第2回待ち', () => {
  it('入力済みの行へ 1 回目の印、タブは「第2回待ち」・未保存ではなくなる', async () => {
    api.wait.mockResolvedValue({ data: { id: 50, version: 1, pendingAt: '2026-10-24T10:32:00' } });
    const res = await waitTabForNextWeigh('t1');
    expect(res).toEqual({ ok: true, round: 2 });
    expect(api.wait).toHaveBeenCalledWith(2, expect.objectContaining({ kind: 'MANUAL', plateNo: '1234', id: null }));
    const t = cur();
    expect(t.items[0].weighRound).toBe(1);
    expect(t.items[1].weighRound).toBeUndefined();
    expect(t).toMatchObject({ weighRound: 2, visitsDone: 1, pendingWait: { round: 2 }, serverDraftId: 50, isDirty: false });
    expect(JSON.parse(api.wait.mock.calls[0][1].payloadJson).tab.visitsDone).toBe(1);
    expect(t.holderToken).toBeTruthy();
  });

  it('2 回目を入れてもう一度押すと「第3回待ち」、前の印は 1 のまま', async () => {
    useSlipTabStore.setState({ tabs: [base({ weighRound: 2, serverDraftId: 50, holderToken: 'me',
      items: items({ productName: '鉄', amount: '4200', weighRound: 1 }, { productName: '銅', amount: '9000' }) })] });
    api.wait.mockResolvedValue({ data: { id: 50, version: 2, pendingAt: '2026-10-24T11:00:00' } });
    await waitTabForNextWeigh('t1');
    expect(api.wait).toHaveBeenCalledWith(3, expect.objectContaining({ id: 50, holderToken: 'me' }));
    expect(cur().items.slice(0, 2).map(i => i.weighRound)).toEqual([1, 2]);
    expect(cur().visitsDone).toBe(2);
  });
});

describe('黙って取る控え', () => {
  it('AUTO で送り、未保存の印は動かさない', async () => {
    api.create.mockResolvedValue({ data: { id: 70, version: 0 } });
    await backupTabToServer('t1');
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'AUTO' }));
    expect(cur()).toMatchObject({ serverDraftId: 70, serverDraftAuto: true, isDirty: true });
  });

  it('入力のある行が無ければ送らない', async () => {
    useSlipTabStore.setState({ tabs: [base({ items: items() })] });
    await backupTabToServer('t1');
    expect(api.create).not.toHaveBeenCalled();
  });

  it('別の PC が続けて入れていたら、このタブを読み取り専用にする', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 50, holderToken: 'me', pendingWait: { round: 2, at: 'x' } })] });
    api.create.mockRejectedValue(moved409());
    await backupTabToServer('t1');
    expect(cur().draftMoved).toEqual({ holderName: '佐藤' });
    expect(cur().pendingWait).toBeUndefined();
  });
});

/** 総司令 10-24 ③: 人が保存した下書き（待ちを含む）は自動の控えで上書きしない */
describe('人の保存は控えで上書きしない', () => {
  it('人の保存を持つタブの控えは、そのタブ自身の別の行へ取る（人の保存の行には書かない）', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 50, serverDraftVersion: 3, holderToken: 'me' })] });
    api.create.mockResolvedValue({ data: { id: 81, version: 0 } });
    await backupTabToServer('t1');
    expect(api.update).not.toHaveBeenCalled();
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'AUTO', autoOfDraftId: 50, holderToken: 'me', version: undefined }));
    expect(cur()).toMatchObject({ serverDraftId: 50, serverDraftVersion: 3, autoDraftId: 81, autoDraftVersion: 0, isDirty: true });

    api.update.mockResolvedValue({ data: { id: 81, version: 1 } });
    await backupTabToServer('t1');
    expect(api.update).toHaveBeenCalledWith(81, expect.objectContaining({ kind: 'AUTO', autoOfDraftId: 50, version: 0 }));
    expect(cur()).toMatchObject({ serverDraftId: 50, autoDraftVersion: 1 });
  });

  it('控えの行だと思っていたのが人の保存だった（MANUAL_KEPT）→ 印を直し、次から別の行へ取る', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 70, serverDraftAuto: true, holderToken: 'me' })] });
    api.update.mockRejectedValue(manualKept409());
    await backupTabToServer('t1');
    expect(cur()).toMatchObject({ serverDraftId: 70, serverDraftAuto: false });
    api.create.mockResolvedValue({ data: { id: 82, version: 0 } });
    await backupTabToServer('t1');
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ autoOfDraftId: 70 }));
  });

  it('人が保存したら控えの行は片付け、その行を人の保存として持つ', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 50, holderToken: 'me', autoDraftId: 81, autoDraftVersion: 2 })] });
    api.update.mockResolvedValue({ data: { id: 50, version: 4 } });
    api.remove.mockResolvedValue({});
    expect((await saveTabAsServerDraft('t1')).ok).toBe(true);
    expect(api.remove).toHaveBeenCalledWith(81);
    expect(cur()).toMatchObject({ serverDraftId: 50, serverDraftAuto: false, autoDraftId: null, isDirty: false });
  });

  it('取りやめで人の保存の紐付けが外れたら、控えの行をこのタブの下書きにする', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 50, autoDraftId: 81, autoDraftVersion: 2, pendingWait: { round: 2, at: 'x' } })] });
    api.cancelPending.mockResolvedValue({});
    await cancelPendingDraft(50);
    expect(cur()).toMatchObject({ serverDraftId: 81, serverDraftVersion: 2, serverDraftAuto: true, autoDraftId: null });
  });

  it('下書きから開き直したタブは、payload に残った控えの紐付けを持ち込まない', () => {
    const payload = JSON.stringify({ tab: base({ id: 'old', autoDraftId: 81, serverDraftAuto: true, draftMoved: { gone: true } }) });
    useSlipTabStore.getState().addTabFromDraft(90, 1, payload, 'MANUAL');
    const t = useSlipTabStore.getState().tabs.find(x => x.serverDraftId === 90)!;
    expect(t).toMatchObject({ serverDraftAuto: false, autoDraftId: null });
    expect(t.draftMoved).toBeUndefined();
  });
});

describe('続けて入れる・取りやめ', () => {
  it('新しい持ち主の印で開き、待ちの印は外す（元のタブの印を引き継がない）', async () => {
    useSlipTabStore.setState({ tabs: [base({ id: 'empty', items: items(), plateNo: '1234' })], tabOrder: ['empty'], activeTabId: 'empty' });
    const payload = JSON.stringify({ tab: base({ id: 'orig', holderToken: 'old', weighRound: 2, pendingWait: { round: 2, at: 'x' } }) });
    api.take.mockResolvedValue({ data: { id: 50, version: 3, pendingRound: 2, payloadJson: payload } });
    const res = await takePendingDraft({ id: 50 } as never, 'empty');
    expect(res.ok).toBe(true);
    const opened = useSlipTabStore.getState().tabs.find(t => t.serverDraftId === 50)!;
    const token = api.take.mock.calls[0][1];
    expect(token).not.toBe('old');
    expect(opened).toMatchObject({ holderToken: token, weighRound: 2, isDirty: false });
    expect(opened.pendingWait).toBeUndefined();
    // 知らせを出した空のタブは差し替える
    expect(useSlipTabStore.getState().tabs.some(t => t.id === 'empty')).toBe(false);
  });

  it('このブラウザで開いている待ちはそのタブへ切り替え、知らせを出した空のタブは閉じる（取り直さない）', async () => {
    useSlipTabStore.setState({
      tabs: [base({ id: 'orig', serverDraftId: 50, holderToken: 'me', pendingWait: { round: 2, at: 'x' } }), base({ id: 'empty', items: items() })],
      tabOrder: ['orig', 'empty'], activeTabId: 'empty',
    });
    const res = await takePendingDraft({ id: 50 } as never, 'empty');
    expect(res.ok).toBe(true);
    expect(api.take).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().activeTabId).toBe('orig');
    expect(useSlipTabStore.getState().tabs.map(t => t.id)).toEqual(['orig']);
  });

  it('同じタブで打ち始めたら自分の印で取り、待ちの印を外す（未保存の印は残す）', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 50, holderToken: 'me', pendingWait: { round: 2, at: 'x' }, isDirty: true })] });
    api.take.mockResolvedValue({ data: { id: 50, version: 4 } });
    await resumeOwnWait('t1');
    expect(api.take).toHaveBeenCalledWith(50, 'me');
    expect(cur()).toMatchObject({ serverDraftVersion: 4, isDirty: true });
    expect(cur().pendingWait).toBeUndefined();
  });

  it('取りやめると下書きの紐付けを外し、打った内容は残して未保存にする', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 50, pendingWait: { round: 2, at: 'x' }, isDirty: false })] });
    api.cancelPending.mockResolvedValue({});
    await cancelPendingDraft(50);
    expect(cur()).toMatchObject({ serverDraftId: null, isDirty: true });
    expect(cur().items[0].productName).toBe('鉄');
  });
});

/**
 * A 審査 #1088 ②: PC B が続けて入れて伝票にした（行が消えた）後、PC A の古いタブが
 * 次の輪詢の前に 404 を受けた／一覧から消えた —— 読み取り専用にして 1 回目を二度刷らせない。
 */
describe('別の PC で伝票になった・取りやめられた待ち', () => {
  const waitTab = (patch: Partial<SlipTabState> = {}) =>
    base({ serverDraftId: 50, holderToken: 'me', pendingWait: { round: 2, at: 'x' }, weighRound: 2, ...patch });

  it('伝票になった待ちの控えは後端が断る（FINALIZED）→ 誰が・いつ・何番で読み取り専用', async () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    api.create.mockRejectedValue(finalized409());
    await backupTabToServer('t1');
    expect(cur().draftMoved).toEqual({ finalized: { byName: '塚田', at: '2026-10-24T11:05:00', slipNo: 100321 } });
    expect(cur().pendingWait).toBeUndefined();
    expect(movedTitle('t1')).toContain('100321');
  });

  it('伝票の保存が後端に断られた（FINALIZED／MOVED）も同じ印で読み取り専用', () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    expect(markMovedIfSo('t1', finalized409())).toBe(true);
    expect(cur().draftMoved?.finalized?.slipNo).toBe(100321);
    expect(markMovedIfSo('t1', notFound404())).toBe(false);
  });

  it('問い合わせで伝票になっていた（FINALIZED）と分かれば、誰が・いつ・何番を持って読み取り専用', async () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    api.state.mockResolvedValue({ data: { state: 'FINALIZED', finalizedByName: '塚田', finalizedAt: '2026-10-24T11:05:00', finalizedSlipNo: 100321 } });
    expect(await checkWaitTab('t1')).toBe('finalized');
    expect(cur().draftMoved).toEqual({ finalized: { byName: '塚田', at: '2026-10-24T11:05:00', slipNo: 100321 } });
  });

  it('行が無い（GONE）なら読み取り専用', async () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    api.state.mockResolvedValue({ data: { state: 'GONE' } });
    expect(await checkWaitTab('t1')).toBe('gone');
    expect(api.state).toHaveBeenCalledWith(50);
    expect(cur().draftMoved).toEqual({ gone: true });
    expect(cur().pendingWait).toBeUndefined();
  });

  it('同じタブで打ち始めたときの取り直しが 404 でも、行が無ければ読み取り専用', async () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    api.take.mockRejectedValue(notFound404());
    api.state.mockResolvedValue({ data: { state: 'GONE' } });
    await resumeOwnWait('t1');
    expect(cur().draftMoved).toEqual({ gone: true });
  });

  it('「⏸ 待ち」を押し直して 404 でも、行が無ければ置き直さない', async () => {
    useSlipTabStore.setState({ tabs: [waitTab({ pendingWait: undefined })] });
    api.wait.mockRejectedValue(notFound404());
    api.state.mockResolvedValue({ data: { state: 'GONE' } });
    const res = await waitTabForNextWeigh('t1');
    expect(res.ok).toBe(false);
    expect(api.wait).toHaveBeenCalledTimes(1);
    expect(cur().draftMoved).toEqual({ gone: true });
  });

  it('取りやめられていた（CANCELLED）なら紐付けだけ外し、打った内容は残す', async () => {
    useSlipTabStore.setState({ tabs: [waitTab({ isDirty: false })] });
    api.state.mockResolvedValue({ data: { state: 'CANCELLED' } });
    expect(await checkWaitTab('t1')).toBe('cancelled');
    expect(cur()).toMatchObject({ serverDraftId: null, isDirty: true });
    expect(cur().draftMoved).toBeUndefined();
    expect(cur().items[0].productName).toBe('鉄');
  });

  it('別の PC が持っている（PENDING・印が違う）なら「別の PC へ移りました」', async () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    api.state.mockResolvedValue({ data: { state: 'PENDING', holderToken: 'other', holderName: '佐藤' } });
    expect(await checkWaitTab('t1')).toBe('moved');
    expect(cur().draftMoved).toEqual({ holderName: '佐藤' });
  });

  it('自分が持っている・問い合わせに失敗したときは何も変えない（営業を止めない）', async () => {
    useSlipTabStore.setState({ tabs: [waitTab()] });
    api.state.mockResolvedValue({ data: { state: 'PENDING', holderToken: 'me' } });
    expect(await checkWaitTab('t1')).toBe('alive');
    api.state.mockRejectedValue(new Error('network'));
    expect(await checkWaitTab('t1')).toBe('alive');
    expect(cur().draftMoved).toBeUndefined();
    expect(cur().serverDraftId).toBe(50);
  });

  it('待ちに関わらない控えは従来どおり 404 で作り直す（問い合わせない）', async () => {
    useSlipTabStore.setState({ tabs: [base({ serverDraftId: 70, serverDraftAuto: true, holderToken: 'me' })] });
    api.update.mockRejectedValue(notFound404());
    api.create.mockResolvedValue({ data: { id: 71, version: 0 } });
    await backupTabToServer('t1');
    expect(api.state).not.toHaveBeenCalled();
    expect(cur().serverDraftId).toBe(71);
  });
});
