import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import { AxiosError, AxiosHeaders } from 'axios';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { slipDraftApi } from '../api/slipDrafts';
import { toast } from 'sonner';
import { discardServerDraft } from './serverDraft';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 伝票を確定した後にサーバー下書き(V18)が残ると、それは一覧では普通の下書きと
 * 見分けが付かない。開き直して確定すれば同じ取引に 2 枚目の伝票番号が振られ、
 * 買掛金も支払も二重になる。欠番監視は重複を見ないので誰も気付かない。
 * ここはその後始末の唯一の実装を固定する。
 */

vi.mock('../api/slipDrafts', () => ({
  slipDraftApi: { remove: vi.fn() },
}));

// sonner は React コンポーネントを引き込む。テストは jsdom を持たない node 環境なので差し替える
vi.mock('sonner', () => ({
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

const removeMock = slipDraftApi.remove as unknown as Mock;
const warnMock = toast.warning as unknown as Mock;

function axiosErrorWithStatus(status: number, message?: string): AxiosError {
  const err = new AxiosError('boom');
  err.response = {
    status,
    statusText: '',
    data: message ? { message } : {},
    headers: new AxiosHeaders(),
    config: { headers: new AxiosHeaders() },
  };
  return err;
}

function activeTab() {
  const s = useSlipTabStore.getState();
  return s.tabs.find(t => t.id === s.activeTabId)!;
}

function tabById(id: string) {
  return useSlipTabStore.getState().tabs.find(t => t.id === id)!;
}

/** 下書き一覧から開いた直後の状態を作る（DraftListDialog → addTabFromDraft と同じ入口） */
function openDraftTab(draftId: number): string {
  useSlipTabStore.getState().closeAllTabs();
  const base = activeTab();
  useSlipTabStore.getState().addTabFromDraft(
    draftId,
    3,
    JSON.stringify({ tab: { ...base, plateNo: '12-34', customerName: '山田商店' } }),
  );
  return activeTab().id;
}

beforeEach(() => {
    // 文言は locale 経由になった。断言は日本語のまま守る（既定は zh-CN なので固定する — 既定作法）
    useLayoutStore.setState({ locale: 'ja-JP' });
  removeMock.mockReset();
  removeMock.mockResolvedValue({ data: undefined });
  warnMock.mockReset();
  useSlipTabStore.getState().closeAllTabs();
});

describe('discardServerDraft — 確定後の下書き片付け', () => {
  it('確定したタブの下書きをサーバーからも消し、紐付けを外す', async () => {
    const id = openDraftTab(101);
    // 伝票として確定した直後の状態
    useSlipTabStore.getState().markTabSaved(id, 555, 90001);

    await discardServerDraft(id);

    expect(removeMock).toHaveBeenCalledTimes(1);
    expect(removeMock).toHaveBeenCalledWith(101);
    expect(tabById(id).serverDraftId).toBeNull();
    expect(tabById(id).serverDraftVersion).toBeNull();
  });

it('確定直後のタブを dirty に戻さない（保存済みなのに閉じる確認が出ない）', async () => {
    const id = openDraftTab(102);
    useSlipTabStore.getState().markTabSaved(id, 556, 90002);
    expect(tabById(id).isDirty).toBe(false);

    await discardServerDraft(id);

    // updateTabFields は isDirty を省略すると無条件に true を立てる。
    // ここで dirty に戻ると、保存済みのタブにも beforeunload 警告と
    // 「未保存の変更があります」が出て、本当に未保存のタブと区別できなくなる。
    expect(tabById(id).isDirty).toBe(false);
  });

it('下書きを持たないタブでは削除 API を呼ばない（確定処理の末尾に無条件で置ける）', async () => {
    const id = useSlipTabStore.getState().activeTabId;
    expect(tabById(id).serverDraftId).toBeNull();

    await discardServerDraft(id);

    expect(removeMock).not.toHaveBeenCalled();
    expect(warnMock).not.toHaveBeenCalled();
  });

it('既に消えている(404)なら黙って成功扱いにする', async () => {
    const id = openDraftTab(103);
    removeMock.mockRejectedValue(axiosErrorWithStatus(404));

    await discardServerDraft(id);

    // 一覧から破棄済み／30日の掃除で消滅済み — 目的は既に達成されている。
    // ここで警告を出すと本物の失敗が埋もれる。
    expect(warnMock).not.toHaveBeenCalled();
    expect(tabById(id).serverDraftId).toBeNull();
  });

it('他の担当者の下書き(409)は握り潰さず、後端の理由と対処を添えて警告する', async () => {
    const id = openDraftTab(104);
    // 共用端末で担当者が入れ替わると後端 SlipDraftService.assertOwner が
    // IllegalStateException → GlobalExceptionHandler が 409 + message で返す
    removeMock.mockRejectedValue(
      axiosErrorWithStatus(409, '他の担当者の下書きは操作できません。'),
    );

    await discardServerDraft(id);

    expect(warnMock).toHaveBeenCalledTimes(1);
    // 後端の文言をそのまま出す — 前端に所有者を持たせなくても原因が特定できる
    expect(String(warnMock.mock.calls[0][0])).toContain('他の担当者の下書きは操作できません。');
    // 放置すると何が起きるかを必ず伝える
    expect(String(warnMock.mock.calls[0][1].description)).toContain('もう1枚');
  });
});
