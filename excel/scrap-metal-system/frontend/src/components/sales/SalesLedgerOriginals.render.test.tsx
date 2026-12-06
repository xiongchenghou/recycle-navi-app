// @vitest-environment jsdom
//
// 売鉄記録 第 3 便 D: 抽屉の「仕切書の原本」。守るのは:
// ① 読めていない間・読めなかったときに「0 枚」と言わないこと
// ② 選ぶ・貼る・落とすのどれでも、同じ形（伝票の集まり＋ファイル）で送ること。断られた 1 枚が残りを止めないこと
// ③ 貼り付け・ドロップは抽屉が最前面のときだけ拾うこと（原本の窓が上に在る間・欄へ字を貼る間は拾わない）
// ④ 取り下げ・差し替えは理由なしでは送らず、差し替えたら新しい 1 枚へ移ること。取り下げた原本にはもう釦が無いこと
// 名前は全部架空。画像の加工（canvas）は jsdom に無いので差し替える。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaleOriginal } from '../../api/salesRecords';
import { useLayer } from '../../hooks/useLayer';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { isTopLayer } from '../../utils/layerStack';

const api = vi.hoisted(() => ({ originals: vi.fn(), originalContent: vi.fn(), addOriginal: vi.fn(), retireOriginal: vi.fn() }));
const prep = vi.hoisted(() => ({ prepareOriginal: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../utils/saleOriginalFile', () => prep);
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import { toast } from 'sonner';
import { LedgerOriginals, ORIGINAL_VIEW_LAYER, OriginalMark, type LedgerOriginalsHandle } from './SalesLedgerOriginals';

const HOST = 'test-host-layer';
const orig = (o: Partial<SaleOriginal> = {}): SaleOriginal => ({
  id: 50, fileName: '架空仕切書.jpg', mime: 'image/jpeg', byteSize: 319_488, sha256: 'ab12'.repeat(16), createdAt: '2026-11-12T09:05:00', createdBy: '架空担当', ...o,
});
const file = (name: string, type = 'image/jpeg') => new File([new Uint8Array([1, 2, 3])], name, { type });
const upload = (name: string) => ({ fileName: name, mime: 'image/jpeg', base64: 'AQID' });

function Host({ onLinks, onChanged, handle, slipIds = [1, 2] }: {
  onLinks: (ids: number[], links: unknown[]) => void; onChanged: () => void; handle?: React.Ref<LedgerOriginalsHandle>; slipIds?: number[];
}) {
  useLayer(HOST, true);
  return <div><div role="dialog" aria-label="抽屉">
    <input aria-label="仕切書の合計" />
    <LedgerOriginals slipIds={slipIds} hostLayer={HOST} handleRef={handle} onLinks={onLinks} onChanged={onChanged} />
  </div><div data-testid="outside">外</div></div>;
}
function mount(list: SaleOriginal[] | Error = [], links: unknown[] = []) {
  if (list instanceof Error) api.originals.mockRejectedValue(list);
  else api.originals.mockResolvedValue({ data: { originals: list, links } });
  const onLinks = vi.fn(); const onChanged = vi.fn(); const handle = createRef<LedgerOriginalsHandle>();
  render(<Host onLinks={onLinks} onChanged={onChanged} handle={handle} />);
  return { onLinks, onChanged, handle };
}
const count = () => screen.getByTestId('ledger-originals-count').textContent;
const choose = (files: File[]) => fireEvent.change(screen.getByTestId('ledger-originals-input'), { target: { files } });

beforeEach(() => {
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  prep.prepareOriginal.mockImplementation(async (f: File) => ({ ok: true, upload: upload(f.name) }));
  api.addOriginal.mockResolvedValue({ data: orig({ id: 99 }) });
  api.originalContent.mockResolvedValue({ data: new Blob([new Uint8Array([1])]) });
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:fake-${n += 1}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); });

describe('仕切書の原本（抽屉の欄）', () => {
  it('① 読んでいる間は枚数を「—」と出し、読めたら生きている枚数だけ数える。並びは生きている→取り下げ。結びを宿主へ渡す', async () => {
    let done: (v: unknown) => void = () => {};
    api.originals.mockReturnValue(new Promise(r => { done = r; }));
    const onLinks = vi.fn();
    render(<Host onLinks={onLinks} onChanged={vi.fn()} />);
    expect(count()).toBe('—');
    expect(screen.queryByText(/まだ原本がありません/)).toBeNull();
    const links = [{ originalId: 51, slipId: 1 }, { originalId: 52, slipId: 2 }];
    await act(async () => {
      done({ data: { originals: [
        orig({ id: 50, retiredAt: '2026-11-12T10:00:00', retiredBy: '架空担当', retireReason: '写りが悪い' }),
        orig({ id: 52, createdAt: '2026-11-12T09:30:00', fileName: '架空2.pdf', mime: 'application/pdf' }),
        orig({ id: 51, createdAt: '2026-11-12T09:10:00', thumbMime: 'image/jpeg', thumbBase64: 'AAAA', replacesId: 50 }),
      ], links } });
    });
    expect(count()).toBe('2 枚');
    expect(api.originals).toHaveBeenCalledWith([1, 2]);
    const tiles = screen.getAllByTestId('ledger-original-tile');
    expect(tiles.map(t => t.getAttribute('aria-label'))).toEqual(['原本 1：架空仕切書.jpg', '原本 2：架空2.pdf', '取り下げた原本 3：架空仕切書.jpg']);
    expect(tiles.map(t => t.getAttribute('data-retired'))).toEqual([null, null, 'true']);
    expect(tiles[0].querySelector('img')?.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
    expect(tiles[1].textContent).toBe('PDF');
    expect(tiles[2].textContent).toBe('取下');
    expect(onLinks).toHaveBeenCalledWith([1, 2], links);
  });

  it('① 読めなかったら「0 枚」とも「まだありません」とも言わず、読めなかったと言って読み直せる', async () => {
    mount(new Error('down'));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('原本を読めませんでした');
    expect(count()).toBe('—');
    expect(screen.queryByText(/まだ原本がありません/)).toBeNull();
    api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
    fireEvent.click(within(alert).getByRole('button', { name: 'もう一度読む' }));
    expect(await screen.findByText(/まだ原本がありません/)).toBeTruthy();
    expect(count()).toBe('0 枚');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('② 選んだファイルを伝票の集まりと一緒に送り、取り込んだら知らせて読み直す。追加の釦は並びの前から動かない', async () => {
    const { onChanged } = mount([]);
    await screen.findByText(/まだ原本がありません/);
    api.originals.mockResolvedValue({ data: { originals: [orig({ id: 99 })], links: [{ originalId: 99, slipId: 1 }, { originalId: 99, slipId: 2 }] } });
    choose([file('架空A.jpg')]);
    await waitFor(() => expect(api.addOriginal).toHaveBeenCalledTimes(1));
    expect(api.addOriginal).toHaveBeenCalledWith({ slipIds: [1, 2], file: upload('架空A.jpg') });
    await waitFor(() => expect(count()).toBe('1 枚'));
    expect(toast.success).toHaveBeenCalledWith('原本 1 枚を取り込みました');
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(api.originals).toHaveBeenCalledTimes(2);
    const add = screen.getByTestId('ledger-originals-add');
    expect(add.compareDocumentPosition(screen.getByTestId('ledger-original-tile')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('② 断られた 1 枚・送れなかった 1 枚は名前つきで知らせ、残りは取り込む（1 枚の失敗で全部を止めない）', async () => {
    const { onChanged } = mount([]);
    await screen.findByText(/まだ原本がありません/);
    prep.prepareOriginal.mockImplementation(async (f: File) => (f.name === '架空.xls' ? { ok: false, why: 'type' } : { ok: true, upload: upload(f.name) }));
    api.addOriginal.mockImplementation(async (body: { file: { fileName: string } }) => {
      if (body.file.fileName === '架空B.jpg') throw new Error('offline');
      return { data: orig({ id: 99 }) };
    });
    choose([file('架空.xls', 'application/vnd.ms-excel'), file('架空B.jpg'), file('架空C.jpg')]);
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('原本 1 枚を取り込みました'));
    expect(api.addOriginal).toHaveBeenCalledTimes(2);
    expect(toast.error).toHaveBeenCalledWith('「架空.xls」は取り込めない種類です（画像か PDF）');
    expect(toast.error).toHaveBeenCalledWith('「架空B.jpg」を取り込めませんでした：通信に失敗しました');
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it('② 1 枚も取り込めなければ「取り込みました」と言わず、経緯も読み直さない', async () => {
    const { onChanged } = mount([]);
    await screen.findByText(/まだ原本がありません/);
    prep.prepareOriginal.mockResolvedValue({ ok: false, why: 'tooBig' });
    choose([file('架空大.pdf', 'application/pdf')]);
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('「架空大.pdf」は大きすぎます（5MB まで）'));
    await waitFor(() => expect((screen.getByTestId('ledger-originals-add') as HTMLButtonElement).disabled).toBe(false));
    expect(api.addOriginal).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(api.originals).toHaveBeenCalledTimes(1);
  });

  it('② 生きている原本が 19 枚のとき 3 枚選ぶと、1 枚だけ送って残り 2 枚は取り込まなかったと言う（取り下げた原本は数えない）', async () => {
    const many = Array.from({ length: 19 }, (_, i) => orig({ id: 100 + i }));
    mount([...many, orig({ id: 300, retiredAt: '2026-11-12T10:00:00', retireReason: '架空' })]);
    await waitFor(() => expect(count()).toBe('19 枚'));
    choose([file('a.jpg'), file('b.jpg'), file('c.jpg')]);
    await waitFor(() => expect(api.addOriginal).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith('原本は 1 つの仕切に 20 枚までです（2 枚は取り込みませんでした）');
    expect(api.addOriginal).toHaveBeenCalledWith({ slipIds: [1, 2], file: upload('a.jpg') });
  });

  it('② 取り込んだ後の読み直しに失敗したら、旧い枚数を出したままにせず「読めませんでした」と言う', async () => {
    mount([orig({ id: 50 })]);
    await waitFor(() => expect(count()).toBe('1 枚'));
    api.originals.mockRejectedValue(new Error('down'));
    choose([file('架空A.jpg')]);
    expect((await screen.findByRole('alert')).textContent).toContain('原本を読めませんでした');
    expect(count()).toBe('—');
    expect(screen.queryByTestId('ledger-original-tile')).toBeNull();
  });

  it('③ 貼り付け（Ctrl+V）で取り込む。欄に字を貼っている最中（字も載っている）は拾わず、絵だけなら欄に居ても拾う', async () => {
    mount([]);
    await screen.findByText(/まだ原本がありません/);
    const paste = (files: File[], text = '') => fireEvent.paste(document.body, { clipboardData: { files, getData: () => text } });
    paste([]);
    expect(prep.prepareOriginal).not.toHaveBeenCalled();
    screen.getByLabelText('仕切書の合計').focus();
    paste([file('升目.png', 'image/png')], '12,345');
    expect(prep.prepareOriginal).not.toHaveBeenCalled();
    paste([file('架空貼付.png', 'image/png')]);
    await waitFor(() => expect(api.addOriginal).toHaveBeenCalledTimes(1));
    expect(api.addOriginal).toHaveBeenCalledWith({ slipIds: [1, 2], file: upload('架空貼付.png') });
  });

  it('③ ドロップは抽屉の中へ落としたときだけ取り込む。外へ落としても画面がそのファイルへ移らない（既定の動きを止める）', async () => {
    mount([]);
    await screen.findByText(/まだ原本がありません/);
    const dataTransfer = { types: ['Files'], files: [file('架空落.jpg')] };
    const outside = fireEvent.drop(screen.getByTestId('outside'), { dataTransfer });
    expect(outside).toBe(false); // preventDefault された
    expect(fireEvent.dragOver(screen.getByTestId('outside'), { dataTransfer })).toBe(false);
    await act(async () => { await Promise.resolve(); });
    expect(prep.prepareOriginal).not.toHaveBeenCalled();
    // 字や絵のドラッグ（ファイルではない）には手を出さない
    expect(fireEvent.drop(screen.getByTestId('outside'), { dataTransfer: { types: ['text/plain'], files: [] } })).toBe(true);
    fireEvent.drop(screen.getByLabelText('仕切書の合計'), { dataTransfer });
    await waitFor(() => expect(api.addOriginal).toHaveBeenCalledTimes(1));
    expect(api.addOriginal).toHaveBeenCalledWith({ slipIds: [1, 2], file: upload('架空落.jpg') });
  });

  it('③ 原本の窓が開いている間は層がその窓になり、貼り付けもドロップも拾わない。閉じたら抽屉へ戻る', async () => {
    mount([orig({ id: 50 })]);
    fireEvent.click(await screen.findByTestId('ledger-original-tile'));
    await screen.findByTestId('ledger-original-viewer');
    expect(isTopLayer(ORIGINAL_VIEW_LAYER)).toBe(true);
    fireEvent.paste(document.body, { clipboardData: { files: [file('x.png', 'image/png')], getData: () => '' } });
    fireEvent.drop(screen.getByTestId('ledger-original-viewer'), { dataTransfer: { types: ['Files'], files: [file('y.jpg')] } });
    await act(async () => { await Promise.resolve(); });
    expect(prep.prepareOriginal).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('ledger-original-viewer')).toBeNull());
    expect(isTopLayer(HOST)).toBe(true);
  });

  it('快捷键の入口: pick はファイルを選ぶ窓を開き、openFirst は 1 枚目を開く（無ければ何もしない）', async () => {
    const { handle } = mount([orig({ id: 52, createdAt: '2026-11-12T09:30:00' }), orig({ id: 51, createdAt: '2026-11-12T09:10:00' })]);
    await waitFor(() => expect(count()).toBe('2 枚'));
    const click = vi.spyOn(screen.getByTestId('ledger-originals-input') as HTMLInputElement, 'click');
    act(() => handle.current?.pick());
    expect(click).toHaveBeenCalledTimes(1);
    act(() => handle.current?.openFirst());
    await screen.findByTestId('ledger-original-viewer');
    expect(api.originalContent).toHaveBeenCalledWith(51);
  });
});

describe('原本を開く窓', () => {
  const open = async (n = 0) => {
    fireEvent.click((await screen.findAllByTestId('ledger-original-tile'))[n]);
    return screen.findByTestId('ledger-original-viewer');
  };

  it('画像は取ってきた中身をそのまま見せ、素性（名前・大きさ・誰がいつ・SHA-256・状態）を並べる。前へ／次へで移る', async () => {
    mount([orig({ id: 50 }), orig({ id: 51, createdAt: '2026-11-12T09:30:00', fileName: '架空2.pdf', mime: 'application/pdf', byteSize: 2_097_152 })]);
    const viewer = await open();
    expect(screen.getByRole('dialog', { name: '仕切書の原本 1/2' })).toBeTruthy();
    const img = await screen.findByTestId('ledger-original-image');
    expect(api.originalContent).toHaveBeenCalledWith(50);
    expect(img.getAttribute('src')).toBe('blob:fake-1');
    expect(viewer.textContent).toContain('312 KB');
    expect(viewer.textContent).toContain('2026/11/12 09:05');
    expect(viewer.textContent).toContain('架空担当');
    expect(screen.getByTestId('ledger-original-sha').textContent).toBe('ab12'.repeat(16));
    expect(screen.getByTestId('ledger-original-state').textContent).toBe('有効');
    expect((screen.getByRole('button', { name: '前へ' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '次へ' }));
    const pdf = await screen.findByTestId('ledger-original-pdf');
    expect(api.originalContent).toHaveBeenLastCalledWith(51);
    expect(pdf.getAttribute('src')).toBe('blob:fake-2');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake-1');
    expect(screen.getByRole('dialog', { name: '仕切書の原本 2/2' })).toBeTruthy();
    expect((screen.getByRole('button', { name: '次へ' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('ledger-original-viewer').textContent).toContain('2.0 MB');
  });

  it('中身を読めなければ「読んでいます」のまま止めず、読めなかったと言って読み直せる', async () => {
    mount([orig({ id: 50 })]);
    api.originalContent.mockRejectedValueOnce(new Error('down'));
    const viewer = await open();
    const alert = await within(viewer).findByRole('alert');
    expect(alert.textContent).toContain('この原本を読めませんでした');
    expect(screen.queryByTestId('ledger-original-image')).toBeNull();
    fireEvent.click(within(alert).getByRole('button', { name: 'もう一度読む' }));
    expect(await screen.findByTestId('ledger-original-image')).toBeTruthy();
    expect(api.originalContent).toHaveBeenCalledTimes(2);
  });

  it('④ 取り下げは理由が空（空白だけ）では送らない。理由を入れると送り、知らせて経緯と並びを読み直す', async () => {
    const { onChanged } = mount([orig({ id: 50 })]);
    await open();
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }));
    const reason = screen.getByTestId('ledger-original-reason');
    fireEvent.change(reason, { target: { value: '   ' } });
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    expect(await screen.findByText('理由を入れてください')).toBeTruthy();
    expect(api.retireOriginal).not.toHaveBeenCalled();
    // 取り下げだけのときは新しいファイルを選ぶ釦を出さない
    expect(screen.queryByRole('button', { name: '新しいファイルを選ぶ' })).toBeNull();
    api.retireOriginal.mockResolvedValue({ data: { retired: orig({ id: 50, retiredAt: '2026-11-12T10:00:00' }) } });
    api.originals.mockResolvedValue({ data: { originals: [orig({ id: 50, retiredAt: '2026-11-12T10:00:00', retiredBy: '架空担当', retireReason: '別の仕切の紙' })], links: [] } });
    fireEvent.change(reason, { target: { value: ' 別の仕切の紙 ' } });
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    await waitFor(() => expect(api.retireOriginal).toHaveBeenCalledWith(50, { reason: '別の仕切の紙' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('原本を取り下げました'));
    expect(onChanged).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.getByTestId('ledger-original-state').textContent).toContain('取り下げ済み'));
    expect(screen.getByTestId('ledger-original-state').textContent).toContain('理由：別の仕切の紙');
    expect(count()).toBe('0 枚');
    // 取り下げた原本にはもう釦が無い（記録として残すだけ）
    const actions = screen.getByTestId('ledger-original-actions');
    expect(within(actions).queryByRole('button')).toBeNull();
    expect(actions.textContent).toContain('これ以上は変えられません');
  });

  it('④ 差し替えは新しいファイルが無ければ送らない。選ぶと旧い 1 枚の取り下げと新しい 1 枚を一緒に送り、窓は新しい 1 枚へ移る', async () => {
    const { onChanged } = mount([orig({ id: 50 })]);
    await open();
    fireEvent.click(screen.getByRole('button', { name: '差し替える' }));
    const reason = screen.getByTestId('ledger-original-reason');
    fireEvent.change(reason, { target: { value: '写りが悪い' } });
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    expect(await screen.findByText('新しいファイルを選んでください')).toBeTruthy();
    expect(api.retireOriginal).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('ledger-original-replace-input'), { target: { files: [file('架空新.jpg')] } });
    expect(screen.getByTitle('架空新.jpg').textContent).toBe('架空新.jpg');
    api.retireOriginal.mockResolvedValue({ data: { retired: orig({ id: 50 }), replacement: orig({ id: 60 }) } });
    api.originals.mockResolvedValue({ data: { originals: [
      orig({ id: 50, retiredAt: '2026-11-12T10:00:00', retiredBy: '架空担当', retireReason: '写りが悪い' }),
      orig({ id: 60, createdAt: '2026-11-12T10:00:00', fileName: '架空新.jpg', replacesId: 50 }),
    ], links: [{ originalId: 60, slipId: 1 }] } });
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    await waitFor(() => expect(api.retireOriginal).toHaveBeenCalledWith(50, { reason: '写りが悪い', replacement: upload('架空新.jpg') }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('原本を差し替えました'));
    await waitFor(() => expect(api.originalContent).toHaveBeenLastCalledWith(60));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog', { name: '仕切書の原本 1/2' })).toBeTruthy();
    expect(screen.getByTestId('ledger-original-state').textContent).toBe('有効');
    // 新しい 1 枚から差し替え元へ、元から差し替え先へ行き来できる
    fireEvent.click(screen.getByRole('button', { name: '差し替え元を見る' }));
    await waitFor(() => expect(screen.getByTestId('ledger-original-state').textContent).toContain('取り下げ済み'));
    fireEvent.click(screen.getByRole('button', { name: '差し替え先を見る' }));
    await waitFor(() => expect(screen.getByTestId('ledger-original-state').textContent).toBe('有効'));
  });

  it('④ 新しいファイルが取り込めない種類なら送らずに理由を同じ席へ出し、後端が断ったらその文を出す（窓は閉じない）', async () => {
    mount([orig({ id: 50 })]);
    await open();
    fireEvent.click(screen.getByRole('button', { name: '差し替える' }));
    const reason = screen.getByTestId('ledger-original-reason');
    fireEvent.change(reason, { target: { value: '写りが悪い' } });
    fireEvent.change(screen.getByTestId('ledger-original-replace-input'), { target: { files: [file('架空.xls', 'application/vnd.ms-excel')] } });
    prep.prepareOriginal.mockResolvedValueOnce({ ok: false, why: 'type' });
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    expect(await screen.findByText('「架空.xls」は取り込めない種類です（画像か PDF）')).toBeTruthy();
    expect(api.retireOriginal).not.toHaveBeenCalled();
    api.retireOriginal.mockRejectedValue(new Error('down'));
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    expect(await screen.findByText('取り下げできませんでした')).toBeTruthy();
    expect(screen.getByTestId('ledger-original-viewer')).toBeTruthy();
    expect((reason as HTMLInputElement).value).toBe('写りが悪い');
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('④ 後端に断られたら読み直す（ほかの人が先に取り下げていたら、古い「有効」を出したままにしない）', async () => {
    mount([orig({ id: 50 })]);
    await open();
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }));
    const reason = screen.getByTestId('ledger-original-reason');
    fireEvent.change(reason, { target: { value: '重複' } });
    const calls = api.originals.mock.calls.length;
    api.originals.mockResolvedValue({ data: { originals: [orig({ id: 50, retiredAt: '2026-11-12T10:00:00', retiredBy: '架空別担当', retireReason: '先に取り下げた' })], links: [] } });
    api.retireOriginal.mockRejectedValue(new Error('down'));
    fireEvent.submit(reason.closest('form') as HTMLFormElement);
    await waitFor(() => expect(api.originals.mock.calls.length).toBe(calls + 1));
    await waitFor(() => expect(screen.getByTestId('ledger-original-state').textContent).toContain('取り下げ済み'));
    expect(screen.getByTestId('ledger-original-viewer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '取り下げる' })).toBeNull();
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('④ 「やめる」で釦 2 つへ戻り、別の 1 枚へ移ったら打ちかけの理由を持ち越さない', async () => {
    mount([orig({ id: 50 }), orig({ id: 51, createdAt: '2026-11-12T09:30:00' })]);
    await open();
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }));
    fireEvent.change(screen.getByTestId('ledger-original-reason'), { target: { value: '打ちかけ' } });
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(screen.queryByTestId('ledger-original-reason')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }));
    fireEvent.click(screen.getByRole('button', { name: '次へ' }));
    await waitFor(() => expect(api.originalContent).toHaveBeenLastCalledWith(51));
    expect(screen.queryByTestId('ledger-original-reason')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取り下げる' }));
    expect((screen.getByTestId('ledger-original-reason') as HTMLInputElement).value).toBe('');
  });
});

describe('一覧の印', () => {
  it('在る＝枚数つき・無い＝「原本なし」・分からない＝席だけ（何も言わない）', () => {
    const { rerender } = render(<OriginalMark count={2} />);
    expect(screen.getByRole('img', { name: '仕切書の原本 2 枚' }).getAttribute('data-originals')).toBe('2');
    rerender(<OriginalMark count={0} />);
    expect(screen.getByRole('img', { name: '仕切書の原本なし' }).getAttribute('data-originals')).toBe('0');
    rerender(<OriginalMark count={null} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByTestId('sales-ledger-original-mark').getAttribute('data-originals')).toBe('unknown');
  });
});
