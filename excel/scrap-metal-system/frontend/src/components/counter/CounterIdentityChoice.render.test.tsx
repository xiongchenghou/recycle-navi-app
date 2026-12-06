// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../../stores/useLayoutStore';
import CounterIdentityChoice from './CounterIdentityChoice';

/*
 * 🔴 P0 A（大王 2026-10-10 08:19・草稿 D ② https://claude.ai/artifact/SFdDFnExKRYoMjt1RaWBaw 大王批准）:
 * 署名後、PC が「どなたの伝票か」を決める。受付条の卡片と印刷の門の対話框は同じ部品。
 * 「新しいお客様として登録」は必ず押せる・焦点は決して新規登録に置かない・「認人してからお支払いください」。
 */
const api = vi.hoisted(() => ({ get: vi.fn(), decide: vi.fn(), image: vi.fn() }));
vi.mock('../../api/counter', () => ({ getCounterIdentity: api.get, decideCounterIdentity: api.decide }));
vi.mock('../../api/idDocuments', () => ({ idDocumentApi: { getSideImage: api.image } }));
vi.mock('../../hooks/useCounterIdThumb', () => ({ useCounterIdThumb: () => null }));

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const candidate = (id: number, over: Record<string, unknown> = {}) =>
  ({ customerId: id, name: `山田 ${id}`, plateNo: '1234', lastVisit: '2026-10-02', hasStoredFront: false, conflict: false, ...over });
const context = (candidates: unknown[]) => ({ sessionId: 'visit', version: 'v1', status: 'COMPLETED', reason: '', intakeId: 9,
  person: { name: '山田 太郎' }, candidates });

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
  for (const f of Object.values(api)) f.mockReset();
  api.decide.mockResolvedValue({ customerId: 11, created: false, documentId: 5 });
  api.image.mockResolvedValue({ data: { mime: 'image/png', imageBase64: PNG } });
});
afterEach(cleanup);

const card = (props: Partial<Parameters<typeof CounterIdentityChoice>[0]> = {}) =>
  render(<CounterIdentityChoice sessionId="visit" pcTabKey="tab" variant="card" onDecided={vi.fn()} onSearch={vi.fn()} {...props} />);

describe('受付条の卡片', () => {
  it('候補ごとに「この方です」・新規登録・検索、支払いの前の一言。食い違う候補は選べず理由を出す', async () => {
    api.get.mockResolvedValue(context([candidate(11, { hasStoredFront: true }), candidate(12), candidate(13, { conflict: true })]));
    card();
    expect(await screen.findByText('お客様の確認待ち（署名は済んでいます）')).toBeTruthy();
    expect(screen.getByText('認人してからお支払いください')).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('visit', 'tab');
    const pick = screen.getAllByRole('button', { name: /この方です/ });
    expect(pick).toHaveLength(2);
    const blocked = screen.getByRole('button', { name: /選べません/ }) as HTMLButtonElement;
    expect(blocked.disabled).toBe(true);
    expect(screen.getByText('このお客様の登録証明書と今回の証明書が別人を示しています')).toBeTruthy();
    expect((screen.getByRole('button', { name: '新しいお客様として登録' }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'ほかのお客様を検索して選ぶ' })).toBeTruthy();
    // 写しのある候補だけ写真を読む（閲覧監査）。卡片の写真は最大 120×76（2 倍密度でも 240px）なので縮小版（長辺 320px）で足りる
    // —— 原図（平均約 335KB・性能体検 #3）を候補の人数ぶん読まない
    await waitFor(() => expect(api.image).toHaveBeenCalledWith(11, 'FRONT', undefined, expect.anything(), true));
    expect(api.image).toHaveBeenCalledTimes(1);
    expect(screen.getAllByText(/車号 1234・前回 10\/02/).length).toBeGreaterThan(0);
  });

  it('「この方です」は SAME、「新しいお客様として登録」は NEW。決めたら親へ知らせる', async () => {
    api.get.mockResolvedValue(context([candidate(11)]));
    const decided = vi.fn();
    card({ onDecided: decided });
    fireEvent.click(await screen.findByRole('button', { name: /この方です/ }));
    await waitFor(() => expect(decided).toHaveBeenCalledWith({ customerId: 11, created: false }));
    expect(api.decide).toHaveBeenCalledWith('visit', { pcTabKey: 'tab', version: 'v1', choice: 'SAME', customerId: 11 });

    api.decide.mockResolvedValue({ customerId: 99, created: true, documentId: 6 });
    fireEvent.click(screen.getByRole('button', { name: '新しいお客様として登録' }));
    await waitFor(() => expect(decided).toHaveBeenCalledWith({ customerId: 99, created: true }));
    expect(api.decide).toHaveBeenLastCalledWith('visit', { pcTabKey: 'tab', version: 'v1', choice: 'NEW' });
  });

  it('候補が 4 人以上なら 3 人と「ほか N 人」—— 押すと全員を並べる対話框を開く（横に並べ足さない・D 審）', async () => {
    api.get.mockResolvedValue(context([candidate(1), candidate(2), candidate(3), candidate(4), candidate(5)]));
    const more = vi.fn();
    card({ onMore: more });
    fireEvent.click(await screen.findByRole('button', { name: 'ほか 2 人' }));
    expect(more).toHaveBeenCalledTimes(1);
    expect(screen.getAllByRole('button', { name: /この方です/ })).toHaveLength(3);
  });

  it('対話框は全員を並べる（「ほか N 人」で隠さない）', async () => {
    api.get.mockResolvedValue(context([candidate(1), candidate(2), candidate(3), candidate(4), candidate(5)]));
    render(<CounterIdentityChoice sessionId="visit" pcTabKey="tab" variant="dialog" onDecided={vi.fn()} onSearch={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByRole('dialog');
    expect(screen.getAllByRole('button', { name: /この方です/ })).toHaveLength(5);
    expect(screen.queryByRole('button', { name: /^ほか \d+ 人$/ })).toBeNull();
  });

  it('候補が 0 人でも新規登録と検索は残る', async () => {
    api.get.mockResolvedValue(context([]));
    const search = vi.fn();
    card({ onSearch: search });
    expect(await screen.findByText('候補のお客様がいません。新しく登録するか、検索して選んでください。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'ほかのお客様を検索して選ぶ' }));
    expect(search).toHaveBeenCalled();
  });

  it('決められなかった（例: 409 食い違い）ときは理由を出し、出口は残す', async () => {
    api.get.mockResolvedValue(context([candidate(11)]));
    api.decide.mockRejectedValue({ response: { status: 409, data: { code: 'COUNTER_IDENTITY_SAME_CONFLICT', message: 'このお客様の登録証明書と今回の証明書が別人を示しています。新しいお客様として登録してください' } } });
    card();
    fireEvent.click(await screen.findByRole('button', { name: /この方です/ }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((screen.getByRole('button', { name: '新しいお客様として登録' }) as HTMLButtonElement).disabled).toBe(false);
  });
});

describe('印刷の門の対話框', () => {
  it('焦点は最初の選べる「この方です」（新規登録には置かない）・取消で閉じる', async () => {
    api.get.mockResolvedValue(context([candidate(13, { conflict: true }), candidate(11)]));
    const cancel = vi.fn();
    render(<CounterIdentityChoice sessionId="visit" pcTabKey="tab" variant="dialog" onDecided={vi.fn()} onSearch={vi.fn()} onCancel={cancel} />);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    expect(screen.getByText('印刷の前に、どなたの伝票か決めてください')).toBeTruthy();
    expect(screen.getByText('認人してからお支払いください')).toBeTruthy();
    await waitFor(() => expect((document.activeElement as HTMLElement | null)?.textContent).toContain('この方です'));
    expect(document.activeElement?.textContent).toContain('山田 11');
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル（印刷しない）' }));
    expect(cancel).toHaveBeenCalled();
  });

  it('🔴 足元の左（取消の隣）に呼び手の「署名なしで強制印刷」を置く（大王 2026-10-14・草稿 D）', async () => {
    api.get.mockResolvedValue(context([candidate(11)]));
    render(<CounterIdentityChoice sessionId="visit" pcTabKey="tab" variant="dialog" onDecided={vi.fn()} onSearch={vi.fn()} onCancel={vi.fn()}
      forcePrint={<button type="button" data-testid="slot">強制</button>} />);
    await screen.findByRole('dialog');
    const cancel = screen.getByRole('button', { name: 'キャンセル（印刷しない）' });
    expect(cancel.nextElementSibling).toBe(screen.getByTestId('slot'));
  });

  it('候補が 0 人なら焦点は検索（新規登録ではない）', async () => {
    api.get.mockResolvedValue(context([]));
    render(<CounterIdentityChoice sessionId="visit" pcTabKey="tab" variant="dialog" onDecided={vi.fn()} onSearch={vi.fn()} onCancel={vi.fn()} />);
    await screen.findByRole('dialog');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('ほかのお客様を検索して選ぶ'));
  });
});
