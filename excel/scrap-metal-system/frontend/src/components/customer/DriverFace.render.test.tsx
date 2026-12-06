// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import type { CustomerContact } from '../../types';
import { idDocumentApi } from '../../api/idDocuments';
import { __clearDriverFaceCacheForTest } from '../../hooks/useDriverFaceThumb';

/**
 * 大王 2026-11-24「看脸选人」「照稿全改」: 開単の行は顔の札、全員は顔の一覧（1 行 6 枚・番号・右の欄に証件の全体）。
 * 一覧は本物（DriverFaceWall・DriverFaceCrop・useDriverFaceThumb）で通す。名簿の管理（裁定 168 の窓）だけ差し替える。
 */
const face = { hasFrontImage: true, frontMaterialLive: true };
/** 今日から n 日前（YYYY-MM-DD・地方時刻）。180 日の境は実行日によらず効くよう相対で組む */
function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const visited = (n: number) => ({ manage: { lastVisitDate: daysAgo(n) } });
const rows: CustomerContact[] = [
  { id: 1, customerId: 9, name: '架空 一郎', furigana: 'カクウ イチロウ', primary: false, createdAt: '', updatedAt: '2026-10-01T00:00:00', counterEvidence: face, ...visited(54) },
  { id: 2, customerId: 9, name: '架空 二郎', furigana: 'カクウ ジロウ', primary: false, createdAt: '', updatedAt: '2026-10-09T00:00:00', counterEvidence: face, ...visited(4) },
  { id: 3, customerId: 9, name: '試験 三郎', furigana: 'シケン サブロウ', primary: false, createdAt: '', updatedAt: '2026-10-05T00:00:00', counterEvidence: { hasFrontImage: false }, ...visited(50) },
  { id: 4, customerId: 9, name: '試験 四郎', furigana: 'シケン シロウ', primary: false, createdAt: '', updatedAt: '2026-10-04T00:00:00', counterEvidence: face, ...visited(51) },
  { id: 5, customerId: 9, name: '架空 五郎', furigana: 'カクウ ゴロウ', primary: false, createdAt: '', updatedAt: '2026-10-03T00:00:00', counterEvidence: face, ...visited(52) },
  /* 180 日以上来ていない人（畳んだ段へ） */
  { id: 6, customerId: 9, name: '昔日 六郎', furigana: 'セキジツ ロクロウ', primary: false, createdAt: '', updatedAt: '2024-01-01T00:00:00', counterEvidence: face, ...visited(400) },
];
const listContacts = vi.hoisted(() => vi.fn());
vi.mock('../../api/customers', () => ({ customerApi: { listContacts } }));
vi.mock('./DriverManager', () => ({
  default: ({ onBack, onPick }: { onBack?: () => void; onPick?: (c: CustomerContact) => void }) =>
    <div data-testid="stub-manager">
      <button type="button" data-testid="stub-manager-back" onClick={() => onBack?.()} />
      <button type="button" data-testid="stub-manager-pick" onClick={() => onPick?.(rows[3])} />
    </div>,
  DriverManagerModal: () => <div />,
}));

import CorporateDriverPicker from './CorporateDriverPicker';

const png = { mime: 'image/png', imageBase64: 'AAAA' };
type SideImage = Awaited<ReturnType<typeof idDocumentApi.getSideImage>>;
function renderPicker(over: Partial<Parameters<typeof CorporateDriverPicker>[0]> = {}) {
  const props = { customerId: 9, companyName: '架空金属', testMode: false, quick: { enabled: true, reasonKey: null },
    onPickDriver: vi.fn(), onNewDriver: vi.fn(), onQuick: vi.fn(), ...over };
  render(<CorporateDriverPicker {...props} />);
  return props;
}
async function openWall() {
  await screen.findByTestId('driver-pick-2');
  fireEvent.click(screen.getByTestId('driver-pick-count'));
  return screen.findByTestId('driver-wall');
}
/** jsdom は画像を読まないので、大きさを決めて load を起こす */
function loadImage(testId: string, width: number, height: number) {
  const img = screen.getByTestId(testId).querySelector('img')!;
  Object.defineProperty(img, 'naturalWidth', { value: width, configurable: true });
  Object.defineProperty(img, 'naturalHeight', { value: height, configurable: true });
  fireEvent.load(img);
}
beforeEach(() => {
  __clearDriverFaceCacheForTest();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 5 });
  listContacts.mockResolvedValue({ data: rows });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('開単の行: 顔の札', () => {
  it('写しのある司機は顔、無い司機は姓の 1 字（取りに行かない）。取るのは小図だけ', async () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue({ data: png } as SideImage);
    renderPicker();
    await screen.findByTestId('driver-pick-face-2');
    expect(screen.getByTestId('driver-pick-face-3-none').textContent).toBe('試');
    await screen.findByTestId('driver-pick-face-4');
    expect(get.mock.calls.map(c => c[2]).sort()).toEqual([2, 4]);   // 札は最近の 3 人（2・3・4）のうち写しのある 2 と 4
    expect(get.mock.calls.every(c => c[4] === true)).toBe(true);
  });

  it('🔴 横長のカード（86×54）は右の顔の所を正方形で切る。比の合わない写しは全体（2026-10-13 の小図とは別物）', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue({ data: png } as SideImage);
    renderPicker();
    await screen.findByTestId('driver-pick-face-2');
    loadImage('driver-pick-face-2', 860, 540);
    expect(screen.getByTestId('driver-pick-face-2').dataset.crop).toBe('face');
    const style = screen.getByTestId('driver-pick-face-2').querySelector('img')!.style;
    expect(parseFloat(style.width)).toBeGreaterThan(100);
    expect(parseFloat(style.left)).toBeLessThan(0);
    await screen.findByTestId('driver-pick-face-4');
    loadImage('driver-pick-face-4', 600, 800);
    expect(screen.getByTestId('driver-pick-face-4').dataset.crop).toBe('whole');
    expect(screen.getByTestId('driver-pick-face-4').querySelector('img')!.className).toContain('object-contain');
  });

  it('閲覧の権限が無い役割は取りに行かない', async () => {
    useAuthStore.setState({ role: 'VIEWER' as never });
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue({ data: png } as SideImage);
    renderPicker();
    await screen.findByTestId('driver-pick-2');
    expect(screen.getByTestId('driver-pick-face-2-none')).toBeTruthy();
    expect(get).not.toHaveBeenCalled();
  });
});

describe('顔の一覧（大王 11-24 草稿 v1）', () => {
  it('1 行 6 枚の格子・左上に番号 1〜9・★は右上。180 日以上来ていない人は一番下に畳む', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue({ data: png } as SideImage);
    renderPicker({ lastContactId: 4 });
    const wall = await openWall();
    const cards = within(wall).getAllByTestId(/^driver-wall-card-\d+$/).map(e => e.dataset.testid);
    expect(cards).toEqual(['driver-wall-card-4', 'driver-wall-card-2', 'driver-wall-card-3', 'driver-wall-card-5', 'driver-wall-card-1']);
    expect(within(wall).getByTestId('driver-wall-number-4').textContent).toBe('1');
    expect(within(wall).getByTestId('driver-wall-number-1').textContent).toBe('5');
    expect(within(wall).getByTestId('driver-wall-last-4').textContent).toBe('★ 前回この車');
    expect(within(wall).queryByTestId('driver-wall-last-2')).toBeNull();
    expect(within(wall).getByTestId('driver-wall-grid').className).toContain('grid-cols-6');
    const toggle = within(wall).getByTestId('driver-wall-absent-toggle');
    expect(toggle.textContent).toContain('しばらく来ていない人（1）');
    fireEvent.click(toggle);
    expect(within(wall).getByTestId('driver-wall-card-6')).toBeTruthy();
    expect(within(wall).getByTestId('driver-wall-number-6').textContent).toBe('6');
  });

  it('🔴 文字で絞ると畳まずに全員から探す（平仮名で片仮名のふりがなに当たる）。0 件なら新司機の大きな釦', async () => {
    renderPicker();
    const wall = await openWall();
    fireEvent.change(within(wall).getByTestId('driver-wall-search'), { target: { value: 'せきじつ' } });
    expect(within(wall).getAllByTestId(/^driver-wall-card-\d+$/).map(e => e.dataset.testid)).toEqual(['driver-wall-card-6']);
    expect(within(wall).getByTestId('driver-wall-number-6').textContent).toBe('1');
    fireEvent.change(within(wall).getByTestId('driver-wall-search'), { target: { value: 'ぞぞぞ' } });
    expect(within(wall).getByTestId('driver-wall-nomatch').textContent).toContain('「ぞぞぞ」に当たる人がいません');
    expect(within(wall).getByTestId('driver-wall-new-big')).toBeTruthy();
  });

  it('🔴 開単の「名前で探す」に打った字で絞って開き、筛选欄にその字が入っている', async () => {
    renderPicker();
    fireEvent.change(await screen.findByTestId('driver-pick-search'), { target: { value: '試験' } });
    const wall = await screen.findByTestId('driver-wall');
    expect((within(wall).getByTestId('driver-wall-search') as HTMLInputElement).value).toBe('試験');
    expect(within(wall).getAllByTestId(/^driver-wall-card-\d+$/).map(e => e.dataset.testid)).toEqual(['driver-wall-card-3', 'driver-wall-card-4']);
  });

  it('🔴 顔を押す＝決める: 一覧を閉じてその人を渡す（確認は挟まない）', async () => {
    const p = renderPicker();
    const wall = await openWall();
    fireEvent.click(within(wall).getByTestId('driver-wall-card-5'));
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 5 }));
    await waitFor(() => expect(screen.queryByTestId('driver-wall')).toBeNull());
  });

  it('数字キーでその番号の人に決める', async () => {
    const p = renderPicker();
    const wall = await openWall();
    fireEvent.keyDown(within(wall).getByTestId('driver-wall-search'), { key: '3' });   // 並び 2・3・4・5・1 の 3 番目
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });

  it('矢印で動かすと右の欄にその人（証件・名前）。Enter で決める。変換中の Enter は取らない', async () => {
    vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue({ data: png } as SideImage);
    const p = renderPicker();
    const wall = await openWall();
    const input = within(wall).getByTestId('driver-wall-search');
    expect(within(wall).getByTestId('driver-wall-side').textContent).toContain('顔にマウスを乗せると');
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    fireEvent.keyDown(input, { key: 'ArrowRight' });
    expect(within(wall).getByTestId('driver-wall-side-name').textContent).toBe('試験 三郎');
    expect(within(wall).getByTestId('driver-wall-card-3').dataset.active).toBe('true');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(p.onPickDriver).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }));
  });

  it('🔴 札を選んだまま「名簿を管理」「新司機」「畳んだ段」で Enter を押しても司機に決めない（その釦の Enter を奪わない・Codex #1866）', async () => {
    const p = renderPicker();
    const wall = await openWall();
    fireEvent.mouseEnter(within(wall).getByTestId('driver-wall-card-2'));
    for (const id of ['driver-wall-manage', 'driver-wall-new', 'driver-wall-absent-toggle']) {
      const notPrevented = fireEvent.keyDown(within(wall).getByTestId(id), { key: 'Enter' });
      expect(notPrevented).toBe(true);
    }
    expect(p.onPickDriver).not.toHaveBeenCalled();
    expect(screen.getByTestId('driver-wall')).toBeTruthy();
  });

  it('🔴 札に焦点を置いて矢印→Enter: 焦点も光と一緒に動き、決まるのは右の欄に出ている人（A2 #1866 RETURN）', async () => {
    const p = renderPicker();
    const wall = await openWall();
    const first = within(wall).getByTestId('driver-wall-card-2');   // 並び 2・3・4・5・1
    act(() => first.focus());
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const second = within(wall).getByTestId('driver-wall-card-3');
    expect(second.dataset.active).toBe('true');
    expect(document.activeElement).toBe(second);
    expect(within(wall).getByTestId('driver-wall-side-name').textContent).toBe('試験 三郎');
    const notPrevented = fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(notPrevented).toBe(false);   // 釦の既定の押下（焦点の札）に流さない
    expect(p.onPickDriver).toHaveBeenCalledTimes(1);
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 3 }));
  });

  it('🔴 札に焦点のまま別の札へ鼠標を乗せて Enter: 決まるのは光っている（右の欄の）人', async () => {
    const p = renderPicker();
    const wall = await openWall();
    const focused = within(wall).getByTestId('driver-wall-card-2');
    act(() => focused.focus());
    fireEvent.mouseEnter(within(wall).getByTestId('driver-wall-card-4'));
    expect(within(wall).getByTestId('driver-wall-side-name').textContent).toBe('試験 四郎');
    expect(fireEvent.keyDown(focused, { key: 'Enter' })).toBe(false);
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });

  it('鼠標を乗せた人が右の欄に出て、「この人にする」で決める', async () => {
    const p = renderPicker();
    const wall = await openWall();
    fireEvent.mouseEnter(within(wall).getByTestId('driver-wall-card-2'));
    expect(within(wall).getByTestId('driver-wall-side-name').textContent).toBe('架空 二郎');
    const [, mm, dd] = daysAgo(4).split('-');
    expect(within(wall).getByTestId('driver-wall-side-person').textContent).toContain(`${mm}/${dd} 来場`);
    fireEvent.click(within(wall).getByTestId('driver-wall-side-pick'));
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }));
  });

  it('🔴 同じ司機の写しは札・一覧・右の欄を通して小図 1 回だけ（閲覧監査を積まない・原図は取らない）', async () => {
    const get = vi.spyOn(idDocumentApi, 'getSideImage').mockResolvedValue({ data: png } as SideImage);
    renderPicker();
    await screen.findByTestId('driver-pick-face-2');
    const wall = await openWall();
    fireEvent.mouseEnter(within(wall).getByTestId('driver-wall-card-2'));
    await within(wall).findByTestId('driver-wall-face-2');
    expect(get.mock.calls.filter(c => c[2] === 2)).toHaveLength(1);
    expect(get.mock.calls.filter(c => c[4] !== true)).toHaveLength(0);
  });

  it('「名簿を管理」で裁定 168 の窓へ、「← 顔で選ぶに戻る」で戻る。管理から選んでも渡す', async () => {
    const p = renderPicker();
    const wall = await openWall();
    fireEvent.click(within(wall).getByTestId('driver-wall-manage'));
    expect(screen.getByTestId('stub-manager')).toBeTruthy();
    expect(screen.queryByTestId('driver-wall')).toBeNull();
    fireEvent.click(screen.getByTestId('stub-manager-back'));
    expect(await screen.findByTestId('driver-wall')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('driver-wall')).getByTestId('driver-wall-manage'));
    fireEvent.click(screen.getByTestId('stub-manager-pick'));
    expect(p.onPickDriver).toHaveBeenCalledWith(expect.objectContaining({ id: 4 }));
  });
});

describe('司機の証明書の全体を見る所は残す（大王 2026-10-13「证件图片只显示一半」）', () => {
  it('🔴 右の欄・押し続けた拡大・名簿の詳細は切らない（object-contain）', async () => {
    const wall = (await import('./DriverFaceWall.tsx?raw')).default as string;
    expect(wall.match(/object-contain/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(wall).not.toMatch(/object-cover|object-right/);
    const thumb = (await import('./DriverFaceThumb.tsx?raw')).default as string;
    expect(thumb).toContain('object-contain');
  });
});
