// @vitest-environment jsdom
//
// 未送信の来場を外場で削除（大王 10-22「标签越来越多」・草稿 A QmUDdaQeqgWWz2i7E6ocUP：下の帯の左端・確認框）の描画テスト（偽ポート）。
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import FieldPage from './FieldPage';
import { createFakeFieldPort, fakeTabsFor } from './fakeFieldPort';
import { FieldPortError, type FieldPort, type FieldPortEvent } from './fieldPort';

// この jsdom には localStorage が無いことがある。端末の記憶は Map で代える
const mem = new Map<string, string>();
Object.defineProperty(window, 'localStorage', {
  configurable: true,
  value: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), clear: () => mem.clear() },
});
afterEach(() => { cleanup(); mem.clear(); });

/** 偽ポートの購読へ後から事件を流す口 */
function withEmit(port: FieldPort): (e: FieldPortEvent) => void {
  let l: ((e: FieldPortEvent) => void) | null = null;
  const orig = port.subscribe.bind(port);
  port.subscribe = (listener, onOnline) => { l = listener; return orig(listener, onOnline); };
  return (e) => act(() => l!(e));
}
const activeTab = () => screen.getAllByTestId('field-tab').find((t) => t.className.includes(' on'))?.textContent ?? '';

const tabNames = () => screen.getAllByTestId('field-tab').map((t) => t.textContent ?? '');
const dialog = () => within(screen.getByTestId('field-discard-dialog'));
/** 削除は右上の ⋯ の中（外場改動清单 第 5 条）。差し戻しの間は下の帯の「削除する」 */
const openDiscard = () => {
  if (!screen.queryByTestId('field-discard')) fireEvent.click(screen.getByTestId('field-menu'));
  fireEvent.click(screen.getByTestId('field-discard'));
};

describe('未送信の来場を外場で削除', () => {
  it('🔴 削除は下の帯に出さず右上の ⋯ の中・赤・「確認の画面が出ます」（外場改動清单 第 5 条）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.queryByTestId('field-discard')).toBeNull();
    expect(document.querySelector('.fm-acts .fm-del')).toBeNull();
    fireEvent.click(screen.getByTestId('field-menu'));
    const item = within(screen.getByTestId('field-menu-list')).getByTestId('field-discard');
    expect(item.textContent).toBe('この来場を削除');
    expect(item.className).toContain('rd');
    expect(item.nextElementSibling?.textContent).toBe('確認の画面が出ます');
  });

  it('送れる来場は送信の横に「できました。送信してください」を青で（🔴 紙のメモ版 11-12 の 4 句・合計 kg・品目数は言わない）', async () => {
    render(<FieldPage port={createFakeFieldPort('input')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const line = screen.getByTestId('field-status-line');
    expect(line.textContent).toBe('できました。\n送信してください');
    expect(line.textContent).not.toMatch(/kg|品目/);
    expect(line.className).toContain(' b');
  });

  it('🔴 入力中の来場だけ下の帯に「この来場を削除」→ 確認框（車番・品目数）→「削除する」でタブが消える', async () => {
    const port = createFakeFieldPort('input');
    // 本物のポートは削除の直後に一覧を流さない（次の読み直しまで来ない）。画面が自分でタブを外すこと
    const discard = vi.spyOn(port, 'discard').mockResolvedValue(undefined);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(tabNames().some((t) => t.includes('1234'))).toBe(true);
    openDiscard();
    expect(dialog().getByRole('heading').textContent).toBe('車番 1234 の来場を削除しますか？');
    // ⚠ の項目（D 草稿 v5）。入力中なので品目数だけ
    expect(screen.getAllByTestId('field-discard-risk').map((r) => r.textContent)).toEqual(['⚠入力した 3 品目があります']);
    // 「やめる」は何も変えない
    fireEvent.click(screen.getByTestId('field-discard-no'));
    expect(screen.queryByTestId('field-discard-dialog')).toBeNull();
    expect(discard).not.toHaveBeenCalled();
    openDiscard();
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    await waitFor(() => expect(screen.queryByTestId('field-discard-dialog')).toBeNull());
    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard.mock.calls[0][0].workId).toBe('w1234');
    expect(tabNames().some((t) => t.includes('1234'))).toBe(false);
    // 隣（右）のタブへ移り、黒い通知（移るのはタブ一覧が変わった後の effect）
    await waitFor(() => expect(activeTab()).toContain('56'));
    expect(screen.getByTestId('field-toast').textContent).toBe('1234 の来場を削除しました');
  });

  it('🔴 送信済みの来場は ⚠ に「内場へ送信済みです」・内場が開いていれば「内場で開かれました」も', async () => {
    const port = createFakeFieldPort('sent');
    const open = port.openTabs.bind(port);
    port.openTabs = async () => (await open()).map((t) => (t.key === 'w1234' ? { ...t, pcOpened: true } : t));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openDiscard();
    expect(screen.getAllByTestId('field-discard-risk').map((r) => r.textContent)).toEqual(['⚠入力した 3 品目があります', '⚠内場へ送信済みです', '⚠内場で開かれました']);
  });

  it('🔴 内場から回ってきた来場（外場へ回す）：札は「内場から」・削除は「外場から外す」＋「伝票は内場に残ります」', async () => {
    const port = createFakeFieldPort('input');
    const open = port.openTabs.bind(port);
    port.openTabs = async () => (await open()).map((t) => (t.key === 'w1234' ? { ...t, fromOffice: true, pcOpened: true } : t));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const chip = within(screen.getAllByTestId('field-tab').find((t) => t.textContent?.includes('1234'))!).getByTestId('field-tab-chip');
    expect(chip.textContent).toBe('内場から');
    expect(chip.dataset.tone).toBe('office');
    openDiscard();
    expect(dialog().getByRole('heading').textContent).toBe('車番 1234 を外場から外しますか？');
    expect(screen.getAllByTestId('field-discard-risk').map((r) => r.textContent)).toEqual(['⚠伝票は内場に残ります（外場の一覧から外すだけ）', '⚠入力した 3 品目があります']);
    expect(screen.getByTestId('field-discard-yes').textContent).toBe('外場から外す');
  });

  it('🔴 内場から来場が届いたら黒い通知「内場から N が届きました」（開いた時に在った分は出さない）', async () => {
    const port = createFakeFieldPort('input');
    const emit = withEmit(port);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.queryByTestId('field-toast')).toBeNull();
    const now = await port.openTabs();
    emit({ kind: 'tabs', tabs: [...now, { ...now[0], key: 'w4260', workId: 'w4260', vehicleNo: '4260', fromOffice: true }] });
    expect(screen.getByTestId('field-toast').textContent).toBe('内場から 4260 が届きました');
  });

  it('🔴「次から確認しない」を付けて消したら、この端末は次から確認なしで消す・⋯ に「削除の前に確認する」が出て戻せる', async () => {
    const port = createFakeFieldPort('input');
    const discard = vi.spyOn(port, 'discard').mockResolvedValue(undefined);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu'));
    expect(screen.queryByTestId('field-confirm-delete-on')).toBeNull(); // 確認するときは口を出さない
    fireEvent.click(screen.getByTestId('field-menu'));
    openDiscard();
    fireEvent.click(screen.getByTestId('field-discard-skip'));
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    await waitFor(() => expect(screen.queryByTestId('field-discard-dialog')).toBeNull());
    expect(window.localStorage.getItem('field.discard.skipConfirm')).toBe('1');
    // 次の来場（56）は框を出さずに消す
    await waitFor(() => expect(activeTab()).toContain('56'));
    openDiscard();
    expect(screen.queryByTestId('field-discard-dialog')).toBeNull();
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(2));
    expect(discard.mock.calls[1][0].workId).toBe('w56');
    fireEvent.click(screen.getByTestId('field-menu'));
    fireEvent.click(screen.getByTestId('field-confirm-delete-on'));
    expect(window.localStorage.getItem('field.discard.skipConfirm')).toBeNull();
  });

  it('🔴 差し戻しは下の帯が「削除する」「修正する」の 2 つ・「修正する」で最初の行の総重量の鍵盤が開く', async () => {
    render(<FieldPage port={createFakeFieldPort('back')} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    expect(screen.getByTestId('field-status-line').textContent).toBe('差し戻し：内容を確かめて直してください');
    expect(screen.queryByTestId('field-send')).toBeNull();
    expect(screen.getByTestId('field-discard').textContent).toBe('削除する');
    fireEvent.click(screen.getByTestId('field-fix'));
    expect(document.querySelector('.fm-table td.cur')).not.toBeNull();
  });

  it('🔴 行末の ✕ → 同じ行が確認に替わる（一度に 1 行）→「消す」で行を消す・空行には ✕ が無い', async () => {
    const port = createFakeFieldPort('input');
    const removeRow = vi.spyOn(port, 'removeRow');
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    const xs = screen.getAllByTestId('field-row-x');
    expect(xs).toHaveLength(3);
    fireEvent.click(xs[0]);
    expect(screen.getByTestId('field-row-ask').textContent).toContain('「込銅（上）」の行を消しますか？');
    fireEvent.click(screen.getAllByTestId('field-row-x')[0]); // 別の行（2 行目）を押せば確認はそちらへ移る（1 行だけ）
    expect(screen.getAllByTestId('field-row-ask')).toHaveLength(1);
    expect(screen.getByTestId('field-row-ask').textContent).toContain('鉄くず（H2）');
    fireEvent.click(screen.getByTestId('field-row-ask-no'));
    expect(screen.queryByTestId('field-row-ask')).toBeNull();
    expect(removeRow).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByTestId('field-row-x')[0]);
    fireEvent.click(screen.getByTestId('field-row-ask-yes'));
    await waitFor(() => expect(removeRow).toHaveBeenCalledTimes(1));
    expect(removeRow.mock.calls[0][1].key).toBe('a');
  });

  it('🔴 内場で伝票になったら「1234 は伝票 No.x になりました」・内場の管理者が消したら「車番 x は内場で削除されました」', async () => {
    const port = createFakeFieldPort('input');
    const emit = withEmit(port);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    emit({ kind: 'printed', workId: 'w1234', vehicleNo: '1234', slipNo: 101500 });
    expect(screen.getByTestId('field-toast').textContent).toBe('✓ 1234 は伝票 No.101500 になりました（履歴で見られます）');
    expect(activeTab()).toContain('56');
    emit({ kind: 'deleted', workId: 'w56', vehicleNo: '56' });
    expect(screen.getByTestId('field-toast').textContent).toBe('車番 56 は内場で削除されました');
    expect(tabNames().some((t) => t.includes('56'))).toBe(false);
  });

  it('🔴 前に「次から確認しない」を選んだ端末は、開き直しても確認なしで消す（端末の記憶を読む）', async () => {
    mem.set('field.discard.skipConfirm', '1');
    const port = createFakeFieldPort('input');
    const discard = vi.spyOn(port, 'discard').mockResolvedValue(undefined);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openDiscard();
    expect(screen.queryByTestId('field-discard-dialog')).toBeNull();
    await waitFor(() => expect(discard).toHaveBeenCalledTimes(1));
  });

  it('🔴 内場で伝票になった（ロック中の）来場には削除の釦を出さない', async () => {
    const port = createFakeFieldPort('input');
    const emit = withEmit(port);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    emit({ kind: 'tabs', tabs: fakeTabsFor('input').map((t, i) => (i === 0 ? { ...t, status: 'lock' as const } : t)) });
    await waitFor(() => expect(activeTab()).toContain('1234'));
    if (!screen.queryByTestId('field-discard')) fireEvent.click(screen.getByTestId('field-menu'));
    expect(screen.queryByTestId('field-discard')).toBeNull();
  });

  it('🔴 送信済み・内場から戻りの来場にも削除の釦を出す（伝票でなければ消せる・大王 10-23）', async () => {
    for (const scenario of ['sent', 'back'] as const) {
      render(<FieldPage port={createFakeFieldPort(scenario)} initialLang="ja" />);
      await screen.findByDisplayValue('120.0');
      if (scenario === 'sent') fireEvent.click(screen.getByTestId('field-menu'));
      expect(screen.getByTestId('field-discard')).toBeTruthy();
      cleanup();
    }
  });

  it('🔴 後端が「伝票になっている」で断ったら、内場で作廃する案内を出し「削除する」は押せない・タブは残る', async () => {
    const port = createFakeFieldPort('input');
    vi.spyOn(port, 'discard').mockRejectedValue(new FieldPortError('FIELD_WORK_HAS_ASSOCIATIONS', false));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openDiscard();
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    expect((await screen.findByTestId('field-discard-error')).textContent).toContain('伝票になっているため削除できません');
    expect((screen.getByTestId('field-discard-yes') as HTMLButtonElement).disabled).toBe(true);
    expect(tabNames().some((t) => t.includes('1234'))).toBe(true);
  });

  it('網の失敗は「もう一度押してください」・押し直せる', async () => {
    const port = createFakeFieldPort('input');
    const discard = vi.spyOn(port, 'discard').mockRejectedValueOnce(new FieldPortError('FIELD_DISCARD_UNKNOWN', true));
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    openDiscard();
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    expect((await screen.findByTestId('field-discard-error')).textContent).toContain('削除できませんでした');
    fireEvent.click(screen.getByTestId('field-discard-yes'));
    await waitFor(() => expect(screen.queryByTestId('field-discard-dialog')).toBeNull());
    expect(discard).toHaveBeenCalledTimes(2);
  });

  it('🔴 履歴の「7日間」は今日から 7 日分を 1 日ずつ読む・「今日」は今日だけ（A #1067 変異: 今日だけに縮める）', async () => {
    const port = createFakeFieldPort('input');
    const history = vi.spyOn(port, 'history').mockResolvedValue([]);
    render(<FieldPage port={port} initialLang="ja" />);
    await screen.findByDisplayValue('120.0');
    fireEvent.click(screen.getByTestId('field-menu')); // 履歴は ⋯ の中（手袋版 ⑦）
    fireEvent.click(screen.getByTestId('field-history'));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(1));
    const today = history.mock.calls[0][0];
    fireEvent.click(screen.getByTestId('field-history-week'));
    await waitFor(() => expect(history).toHaveBeenCalledTimes(8));
    const week = history.mock.calls.slice(1).map((c) => c[0]);
    expect(week).toHaveLength(7);
    expect(new Set(week).size).toBe(7);
    expect(week[0]).toBe(today);
    expect(week.at(-1)).toBe(new Date(Date.parse(`${today}T00:00:00Z`) - 6 * 86400_000).toISOString().slice(0, 10));
  });
});
