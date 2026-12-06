// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import type { CustomerContact } from '../../types';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';

const rows: CustomerContact[] = [
  { id: 1, customerId: 9, name: '木村 修', furigana: 'キムラ オサム', primary: false, createdAt: '', updatedAt: '2026-09-05T00:00:00', counterEvidence: { frontMaterialLive: true } },
  { id: 2, customerId: 9, name: '吉池 礼央', furigana: 'ヨシイケ レイオ', primary: false, createdAt: '', updatedAt: '2026-10-07T00:00:00', counterEvidence: { frontMaterialLive: true } },
  { id: 3, customerId: 9, name: '能條 颯人', furigana: 'ノウジョウ ハヤト', primary: false, createdAt: '', updatedAt: '2026-10-05T00:00:00', counterEvidence: { frontMaterialLive: false } },
  { id: 4, customerId: 9, name: '田代 明', furigana: 'タシロ アキラ', primary: false, createdAt: '', updatedAt: '2026-10-03T00:00:00' },
  { id: 5, customerId: 9, name: '吉田 剛', furigana: 'ヨシダ ツヨシ', primary: false, createdAt: '', updatedAt: '2026-09-28T00:00:00' },
];
const listContacts = vi.hoisted(() => vi.fn());
const toastSuccess = vi.hoisted(() => vi.fn());
vi.mock('../../api/customers', () => ({ customerApi: { listContacts } }));
vi.mock('sonner', () => ({ toast: { success: toastSuccess, error: vi.fn() } }));
/* 顔の一覧は別の試験（DriverFace.render.test.tsx）が本物で見る。ここは「何を渡して開いたか」と「返ってきた物をどう扱うか」だけ */
vi.mock('./DriverFaceWall', () => ({
  default: ({ initialQuery, startInManager, rows: wallRows, lastContactId, onPick, onChanged, onReload, onNewDriver, onClose }: {
    initialQuery: string; startInManager: boolean; rows?: CustomerContact[]; lastContactId?: number | null;
    onPick: (c: CustomerContact) => void; onChanged: () => void; onReload: () => void; onNewDriver: () => void; onClose: () => void }) =>
    <div data-testid="stub-wall" data-query={initialQuery} data-manage={String(startInManager)} data-last={String(lastContactId)}
      data-ids={(wallRows ?? []).map(r => r.id).join(',')}>
      <button type="button" data-testid="stub-wall-pick" onClick={() => onPick(rows[4])} />
      <button type="button" data-testid="stub-wall-pick-scanned" onClick={() => onPick(rows[1])} />
      <button type="button" data-testid="stub-wall-changed" onClick={() => onChanged()} />
      <button type="button" data-testid="stub-wall-reload" onClick={() => onReload()} />
      <button type="button" data-testid="stub-wall-new" onClick={() => onNewDriver()} />
      <button type="button" data-testid="stub-wall-close" onClick={() => onClose()} />
    </div>,
}));

import CorporateDriverPicker from './CorporateDriverPicker';

const quickOn = { enabled: true, reasonKey: null };
function renderPicker(over: Partial<Parameters<typeof CorporateDriverPicker>[0]> = {}) {
  const props = { customerId: 9, companyName: '株式会社Ｃｏｏｌｓ', testMode: false, quick: quickOn,
    onPickDriver: vi.fn(), onNewDriver: vi.fn(), onQuick: vi.fn(), ...over };
  render(<CorporateDriverPicker {...props} />);
  return props;
}
const chipIds = () => screen.getAllByTestId(/^driver-pick-\d+$/).map(e => e.dataset.testid);
beforeEach(() => { useLayoutStore.setState({ locale: 'zh-CN' }); listContacts.mockResolvedValue({ data: rows }); toastSuccess.mockClear(); });
afterEach(() => cleanup());

describe('本次司机 —— 顔で選ぶ（大王 2026-11-24「看脸选人」「照稿全改」）', () => {
  it('5 人以上: 最近の 3 人を顔の札で出し、残りは「名前で探す」。人数の行は「N 位 · 看脸选」', async () => {
    renderPicker();
    await waitFor(() => expect(screen.getByTestId('driver-pick-2')).toBeTruthy());
    expect(chipIds()).toEqual(['driver-pick-2', 'driver-pick-3', 'driver-pick-4']);
    expect(screen.getByTestId('driver-pick-search')).toBeTruthy();
    expect(screen.getByTestId('driver-pick-count').textContent).toBe('5 位 · 看脸选');
    expect(screen.getByTestId('driver-pick-label').textContent).toContain('本次司机');
  });

  it('🔴 札は顔＋名前の 1 枚だけ。「⋯」は無い（11-24 草稿）', async () => {
    renderPicker();
    await screen.findByTestId('driver-pick-2');
    expect(screen.queryAllByTestId(/^driver-pick-manage-\d+$/)).toHaveLength(0);
    expect(screen.getByTestId('driver-pick-2').querySelector('[data-testid^="driver-pick-face-2"]')).toBeTruthy();
  });

  it('🔴 ★前回この車の人は先頭に出て「★ 上次开这辆车」。印だけで自動では選ばない（裁定 175）', async () => {
    const p = renderPicker({ lastContactId: 5 });
    await screen.findByTestId('driver-pick-5');
    expect(chipIds()[0]).toBe('driver-pick-5');
    expect(screen.getByTestId('driver-pick-5').dataset.last).toBe('true');
    expect(screen.getByTestId('driver-pick-sub-5').textContent).toBe('★ 上次开这辆车');
    expect(screen.getByTestId('driver-pick-2').dataset.last).toBe('false');
    expect(p.onPickDriver).not.toHaveBeenCalled();
  });

  it('札の 2 行目は来場日（無ければ「没有来场记录」）', async () => {
    listContacts.mockResolvedValue({ data: rows.map(r => r.id === 2 ? { ...r, manage: { lastVisitDate: `${new Date().getFullYear()}-11-20` } } : r) });
    renderPicker();
    expect((await screen.findByTestId('driver-pick-sub-2')).textContent).toBe('11/20 来过');
    expect(screen.getByTestId('driver-pick-sub-3').textContent).toBe('没有来场记录');
  });

  /** D 稿 A 案（大王 10-09）: 押した司機の札そのものが青くなり「OCR 签名中…」を言う */
  it('🔴 札を押すと確認なしでその司機を渡し、その札が青くなって「OCR 签名中／读取证件中」を言う', async () => {
    const p = renderPicker();
    fireEvent.click(await screen.findByTestId('driver-pick-2'));
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
    expect(screen.getByTestId('driver-pick-2').dataset.selected).toBe('true');
    expect(screen.getByTestId('driver-pick-2').textContent).toContain('OCR 签名中…');
    fireEvent.click(screen.getByTestId('driver-pick-3'));
    expect(screen.getByTestId('driver-pick-3').textContent).toContain('OCR 读取证件中…');
    expect(screen.getByTestId('driver-pick-2').dataset.selected).toBe('false');
  });

  it('誰も押していないときだけ灰色の 1 行の案内。押したら消える', async () => {
    renderPicker();
    expect((await screen.findByTestId('driver-pick-hint')).textContent).toContain('点谁，谁在 OCR 上签字');
    fireEvent.click(screen.getByTestId('driver-pick-2'));
    expect(screen.queryByTestId('driver-pick-hint')).toBeNull();
  });

  it('控えが読めないときは案内の行で言う', async () => {
    listContacts.mockRejectedValue(new Error('x'));
    renderPicker();
    expect((await screen.findByTestId('driver-pick-hint')).textContent).toContain('读不到司机存档');
  });

  it('🔴「名前で探す」に 1 字打つと、その字で絞って顔の一覧が開く（選ぶのは一覧の中）', async () => {
    const p = renderPicker();
    const input = await screen.findByTestId('driver-pick-search');
    fireEvent.change(input, { target: { value: 'よ' } });
    const wall = screen.getByTestId('stub-wall');
    expect(wall.dataset.query).toBe('よ');
    expect(wall.dataset.manage).toBe('false');
    expect((screen.getByTestId('driver-pick-search') as HTMLInputElement).value).toBe('');
    expect(p.onPickDriver).not.toHaveBeenCalled();
  });

  it('日本語入力の変換が終わった所で開く／空のまま Enter・↓ でも開く', async () => {
    renderPicker();
    const input = await screen.findByTestId('driver-pick-search') as HTMLInputElement;
    input.value = '吉';
    fireEvent.compositionEnd(input);
    expect(screen.getByTestId('stub-wall').dataset.query).toBe('吉');
    fireEvent.click(screen.getByTestId('stub-wall-close'));
    fireEvent.keyDown(screen.getByTestId('driver-pick-search'), { key: 'ArrowDown' });
    expect(screen.getByTestId('stub-wall').dataset.query).toBe('');
  });

  it('人数の行・「全部 N 位」で一覧を開く（並べ済みの名簿と★を渡す）', async () => {
    renderPicker({ lastContactId: 4 });
    await screen.findByTestId('driver-pick-2');
    fireEvent.click(screen.getByTestId('driver-pick-count'));
    const wall = screen.getByTestId('stub-wall');
    expect(wall.dataset.ids).toBe('4,2,3,5,1');
    expect(wall.dataset.last).toBe('4');
    fireEvent.click(screen.getByTestId('stub-wall-close'));
    expect(screen.queryByTestId('stub-wall')).toBeNull();
    fireEvent.click(screen.getByTestId('driver-pick-manage-all'));
    expect(screen.getByTestId('stub-wall').dataset.manage).toBe('false');
    expect(screen.getByTestId('driver-pick-manage-all').textContent).toContain('全部 5 位');
    expect(screen.getByTestId('driver-pick-manage-sub').textContent).toBe('看脸选');
  });

  it('重複の組があれば「全部」の副題で知らせ、押すと名簿の管理から開く', async () => {
    listContacts.mockResolvedValue({ data: rows.map(r => r.id === 4 || r.id === 5
      ? { ...r, manage: { duplicateOf: [r.id === 4 ? 5 : 4] } } : r) });
    renderPicker();
    expect((await screen.findByTestId('driver-pick-manage-sub')).textContent).toContain('1 组可能重复');
    fireEvent.click(screen.getByTestId('driver-pick-manage-all'));
    expect(screen.getByTestId('stub-wall').dataset.manage).toBe('true');
  });

  it('🔴 一覧で顔を押すと、一覧を閉じてその人を渡し、toast「去 iPad 签名」（未読取なら「先读证件」）', async () => {
    const p = renderPicker();
    await screen.findByTestId('driver-pick-2');
    fireEvent.click(screen.getByTestId('driver-pick-count'));
    fireEvent.click(screen.getByTestId('stub-wall-pick'));
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }));
    expect(screen.queryByTestId('stub-wall')).toBeNull();
    expect(toastSuccess).toHaveBeenLastCalledWith('已选 吉田 剛 → 先读证件');
    fireEvent.click(screen.getByTestId('driver-pick-count'));
    fireEvent.click(screen.getByTestId('stub-wall-pick-scanned'));
    expect(toastSuccess).toHaveBeenLastCalledWith('已选 吉池 礼央 → 去 iPad 签名');
  });

  it('一覧で直した後・「再读一次」で名簿を読み直す', async () => {
    renderPicker();
    await screen.findByTestId('driver-pick-2');
    fireEvent.click(screen.getByTestId('driver-pick-count'));
    listContacts.mockClear();
    fireEvent.click(screen.getByTestId('stub-wall-changed'));
    await waitFor(() => expect(listContacts).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('stub-wall-reload'));
    await waitFor(() => expect(listContacts).toHaveBeenCalledTimes(2));
  });

  it('一覧の「＋ 新司机」は一覧を閉じて新司機へ', async () => {
    const p = renderPicker();
    await screen.findByTestId('driver-pick-2');
    fireEvent.click(screen.getByTestId('driver-pick-count'));
    fireEvent.click(screen.getByTestId('stub-wall-new'));
    expect(p.onNewDriver).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('stub-wall')).toBeNull();
    expect(screen.getByTestId('driver-pick-new').dataset.selected).toBe('true');
  });

  it('🔴 ☰ の快捷键「看脸选司机」は表の伝票だけが受ける（裏のタブは開かない）', async () => {
    renderPicker({ shortcutActive: false });
    await screen.findByTestId('driver-pick-2');
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'driverWallOpen' })); });
    expect(screen.queryByTestId('stub-wall')).toBeNull();
    cleanup();
    renderPicker({ shortcutActive: true });
    await screen.findByTestId('driver-pick-2');
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'yardAdopt' })); });
    expect(screen.queryByTestId('stub-wall')).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'driverWallOpen' })); });
    expect(screen.getByTestId('stub-wall').dataset.query).toBe('');
  });

  it('司機が 0 人なら新司機だけ（検索なし）', async () => {
    listContacts.mockResolvedValue({ data: [] });
    const p = renderPicker();
    await waitFor(() => expect(screen.getByTestId('driver-pick-count').textContent).toContain('尚无司机存档'));
    expect(screen.queryByTestId('driver-pick-search')).toBeNull();
    fireEvent.click(screen.getByTestId('driver-pick-new'));
    expect(p.onNewDriver).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('driver-pick-new').textContent).toContain('OCR 读取证件并登记中…');
  });

  /** 総司令 10-09: 灰色の理由は釦の副題に書く（「拦住必须说出原因」） */
  it('「以公司名签」は押せないとき灰色で、釦の中の副題が短い理由になる', async () => {
    const p = renderPicker({ quick: { enabled: false, reasonKey: 'driverPick.quick.reason.noItems' } });
    const quick = await screen.findByTestId('corporate-quick-entry') as HTMLButtonElement;
    expect(quick.disabled).toBe(true);
    expect(quick.textContent).toContain('先录明细');
    fireEvent.click(quick);
    expect(p.onQuick).not.toHaveBeenCalled();
  });

  it.each([
    ['driverPick.quick.reason.device', 'OCR 未连接'],
    ['driverPick.quick.reason.already', '已在使用'],
    ['driverPick.quick.reason.locked', '单已完成'],
  ])('灰色の理由 %s → 釦に「%s」', async (reasonKey, text) => {
    renderPicker({ quick: { enabled: false, reasonKey } });
    expect((await screen.findByTestId('corporate-quick-entry')).textContent).toContain(text);
  });

  it('押せるときの副題は従来どおり', async () => {
    renderPicker();
    expect((await screen.findByTestId('corporate-quick-entry')).textContent).toContain('快速签名（不指定司机）');
  });

  it('🔴「不再来了」でしまった人は札・人数に出ない（4 人なら全員を札で・検索なし）', async () => {
    listContacts.mockResolvedValue({ data: rows.map(r => r.id === 2 ? { ...r, manage: { hiddenAt: '2026-10-31T10:00:00' } } : r) });
    renderPicker();
    await screen.findByTestId('driver-pick-3');
    expect(chipIds()).toEqual(['driver-pick-3', 'driver-pick-4', 'driver-pick-5', 'driver-pick-1']);
    expect(screen.queryByTestId('driver-pick-search')).toBeNull();
    expect(screen.getByTestId('driver-pick-manage-all').textContent).toContain('全部 4 位');
  });

  it('hideMore で「全部」を出さない（人数の行からは開ける）', async () => {
    renderPicker({ hideMore: true });
    await screen.findByTestId('driver-pick-2');
    expect(screen.queryByTestId('driver-pick-manage-all')).toBeNull();
    fireEvent.click(screen.getByTestId('driver-pick-count'));
    expect(screen.getByTestId('stub-wall')).toBeTruthy();
  });

  it('reloadKey が変わると司機の一覧を読み直す', async () => {
    const props = { customerId: 9, companyName: '株式会社Ｃｏｏｌｓ', testMode: false, quick: quickOn,
      onPickDriver: vi.fn(), onNewDriver: vi.fn(), onQuick: vi.fn() };
    listContacts.mockClear();
    const view = render(<CorporateDriverPicker {...props} reloadKey={0} />);
    await screen.findByTestId('driver-pick-2');
    expect(listContacts).toHaveBeenCalledTimes(1);
    listContacts.mockResolvedValue({ data: [...rows, { ...rows[0], id: 6, name: '新井 一', updatedAt: '2026-10-09T00:00:00' }] });
    view.rerender(<CorporateDriverPicker {...props} reloadKey={1} />);
    await screen.findByTestId('driver-pick-6');
    expect(listContacts).toHaveBeenCalledTimes(2);
  });

  it('別会社の担当者は混ぜない', async () => {
    listContacts.mockResolvedValue({ data: [...rows.slice(0, 2), { ...rows[2], id: 77, customerId: 1 }] });
    renderPicker();
    await waitFor(() => expect(screen.getByTestId('driver-pick-2')).toBeTruthy());
    expect(screen.queryByTestId('driver-pick-77')).toBeNull();
  });
});

/**
 * 🔴 開単の「今回のドライバー」の行は 48px の 1 段（一屏の契約: 1920×945・明細 7 行で印刷釦が画面内）。
 * jsdom は寸法を測れないので「高さを決める class」を数える: 釦・入力は全部 h-12 固定で、高さを変える class を持たない／
 * 札の中の文字は 1 行（truncate）／顔は 48px 未満／左の見出しは 2 行まで。大王 2026-11-24 問答卡「加（推荐）」。
 */
describe('🔴 行の高さ 48px の守衛（一屏の契約）', () => {
  /** 高さを決める token: h-12 だけ許す。max-md: など前綴り付き（手機の触れる大きさ）は 1920 の契約の外 */
  const heightTokens = (el: Element) => (el.getAttribute('class') ?? '').split(/\s+/)
    .filter(tk => /^(min-h|max-h|h|py|pt|pb)-/.test(tk));
  const controls = () => [
    ...screen.getAllByTestId(/^driver-pick-\d+$/),
    ...['driver-pick-search', 'driver-pick-new', 'corporate-quick-entry', 'driver-pick-manage-all']
      .map(id => screen.queryByTestId(id)).filter((e): e is HTMLElement => e != null),
  ];
  const assertRow = () => {
    const cs = controls();
    expect(cs.length).toBeGreaterThanOrEqual(5);   // 母数: 札 + 新規 + 一括 + 全部（+ 探す）
    for (const el of cs) expect({ id: el.dataset.testid, h: heightTokens(el) }).toEqual({ id: el.dataset.testid, h: ['h-12'] });
    // 札の中: 顔は 48px 未満・文字は 1 行ずつ（折り返すと札が伸びる）
    for (const chip of screen.getAllByTestId(/^driver-pick-\d+$/)) {
      const face = chip.querySelector(`[data-testid^="driver-pick-face-"]`)!;
      expect(face.getAttribute('class')).toContain('h-[42px]');
      const lines = chip.querySelectorAll('b, [data-testid^="driver-pick-sub-"]');
      expect(lines.length).toBe(2);
      for (const l of lines) expect(l.getAttribute('class')).toContain('truncate');
    }
    // 左の見出し（「本次司机」＋人数）は 2 行まで。3 行目を足すと行が 48px を超える
    expect(screen.getByTestId('driver-pick-label').children.length).toBeLessThanOrEqual(2);
    const hint = screen.queryByTestId('driver-pick-hint');
    if (hint) expect(hint.getAttribute('class')).toContain('truncate');
  };

  it('5 人以上（顔 3 枚＋名前で探す）・押した後（札の 2 行目が「署名へ」）のどちらでも h-12 の 1 段', async () => {
    renderPicker();
    await screen.findByTestId('driver-pick-2');
    expect(screen.getByTestId('driver-pick-search')).toBeTruthy();
    assertRow();
    fireEvent.click(screen.getByTestId('driver-pick-2'));
    expect(screen.getByTestId('driver-pick-2').dataset.selected).toBe('true');
    assertRow();
  });

  it('4 人以下（顔の札だけ・探す欄なし）でも h-12 の 1 段', async () => {
    listContacts.mockResolvedValue({ data: rows.slice(0, 4) });
    renderPicker();
    await screen.findByTestId('driver-pick-1');
    expect(screen.queryByTestId('driver-pick-search')).toBeNull();
    assertRow();
  });
});
