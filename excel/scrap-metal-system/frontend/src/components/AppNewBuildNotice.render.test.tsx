// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Link, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppNewBuildNotice, { AppNewBuildNoticeSpacer, NavNewBuildSlot, NewBuildNoticeProvider } from './AppNewBuildNotice';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { popLayer, pushLayer, resetLayerStack } from '../utils/layerStack';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { jstToday, type ReleaseNote } from '../utils/releaseNotes';

/** いま配られている入口の名前（null＝新しい版は無い） */
const newer = vi.hoisted(() => ({ value: null as string | null }));
vi.mock('../hooks/useNewerBuild', () => ({ useNewerBuildAsset: () => newer.value, useNewerBuild: () => newer.value != null }));
const traceUsage = vi.hoisted(() => vi.fn());
vi.mock('../utils/pcTrace/usageTrace', () => ({ traceUsage }));
/** 外と触る部分の差し替え: この画面が持つ id・配られている一覧・端末が覚えている id */
const rt = vi.hoisted(() => ({
  ids: [] as string[],
  latest: null as unknown,
  ack: null as string[] | null,
  fetch: vi.fn(),
  write: vi.fn(),
}));
vi.mock('../utils/releaseNotesRuntime', () => ({
  runningNoteIds: () => rt.ids,
  fetchReleaseNotes: () => rt.fetch(),
  readAckIds: () => rt.ack,
  writeAckIds: (ids: string[]) => { rt.ack = [...ids]; rt.write([...ids]); },
}));

/**
 * 🔴 新しい版の知らせはどの頁でも出る（2026-11-13）。以前は開単頁の中だけで、
 * ホーム・現金・取引履歴に置きっぱなしの PC は一日中古い版を回しても知らされなかった。
 * PC は菜单栏の会社ロゴの席をその場で差し替え（大王 11-13「放进左侧菜单栏」）、触る端末は下に浮かべる。
 *
 * 2026-11-19 から、同じ席が「何が変わったか」も言う（下の 3 つの describe）。ここの更新の例は全部作り物。
 */
const TODAY = jstToday(Date.now());
const EARLIER = jstToday(Date.now() - 3 * 86_400_000);
const idOn = (ymd: string, slug: string) => `${ymd.replace(/-/g, '')}-${slug}`;
const note = (slug: string, over: Partial<ReleaseNote> = {}, ymd = TODAY): ReleaseNote => ({
  id: idOn(ymd, slug), date: ymd, area: 'slip', visible: true, ja: `見える変更 ${slug}`, zh: `看得见的变化 ${slug}`, ...over,
});
const A = note('a', {}, EARLIER);
const B = note('b');
const C = note('c', { area: 'cash' });
const X = note('x', { visible: false, ja: '', zh: '' });

const originalHasUnsaved = useSlipTabStore.getState().hasUnsavedTabs;
beforeEach(() => {
  newer.value = null;
  traceUsage.mockReset();
  rt.ids = [];
  rt.latest = [];
  rt.ack = null;
  rt.fetch.mockReset();
  rt.fetch.mockImplementation(async () => rt.latest);
  rt.write.mockReset();
  resetLayerStack();
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); useSlipTabStore.setState({ hasUnsavedTabs: originalHasUnsaved }); });

function renderAt(path: string, reload = vi.fn()) {
  render(tree(path, reload));
  return reload;
}
function tree(path: string, reload: () => void) {
  return (<MemoryRouter initialEntries={[path]}>
    <NewBuildNoticeProvider reload={reload}>
      <NavNewBuildSlot variant="rail"><img alt="会社ロゴ" /></NavNewBuildSlot>
      <AppNewBuildNotice />
      <AppNewBuildNoticeSpacer />
      <Routes>
        <Route path="*" element={<Link to="/history">履歴へ</Link>} />
      </Routes>
    </NewBuildNoticeProvider>
  </MemoryRouter>);
}
/** 新しい版が在る状態で描き、札が出るまで待つ（札は更新内容を取り終えてから出る） */
async function renderNewer(path: string, reload = vi.fn()) {
  newer.value = 'index-NEW.js';
  renderAt(path, reload);
  await screen.findByTestId('nav-new-build');
  // 札が描かれた直後は「出た」の記録（effect）がまだ走っていないことがある（全量で並走すると 0 回で落ちた・11-19）
  await settle();
  return reload;
}
/** 取りに行った分が全部片づくまで待つ */
function settle() { return act(async () => { await Promise.resolve(); await Promise.resolve(); }); }

const logoBox = () => screen.getByAltText('会社ロゴ').parentElement as HTMLElement;
const listedIn = (el: HTMLElement) => [...el.querySelectorAll('[data-note-id]')].map(n => n.getAttribute('data-note-id'));
const traced = (name: string) => traceUsage.mock.calls.filter(call => call[0] === name);

describe('新しい版の知らせ（全頁）', () => {
  it('新しい版が無ければロゴのまま・何も出さず、記録もしない', async () => {
    renderAt('/cash');
    await settle();
    expect(logoBox().className).not.toMatch(/invisible/);
    expect(screen.queryByTestId('nav-new-build')).toBeNull();
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
    expect(screen.queryByTestId('app-new-build-notice')).toBeNull();
    expect(screen.queryByTestId('app-new-build-spacer')).toBeNull();
    expect(traceUsage).not.toHaveBeenCalled();
  });

  it.each(['/dashboard', '/cash', '/history', '/new-slip'])('%s でも出る（菜单栏の札＋触る端末の札）', async (path) => {
    await renderNewer(path);
    expect(screen.getByTestId('nav-new-build')).toBeTruthy();
    expect(screen.getByTestId('app-new-build-notice')).toBeTruthy();
  });

  it('🔴 111：ロゴの箱は残して見えなくするだけ・札は同じ箱の上に重ねる（菜单栏も頁も動かない）', async () => {
    await renderNewer('/cash');
    expect(screen.getByAltText('会社ロゴ')).toBeTruthy();
    expect(logoBox().className.split(/\s+/)).toContain('invisible');
    const btn = screen.getByTestId('nav-new-build').className.split(/\s+/);
    expect(btn).toContain('absolute');
    expect(btn).toContain('inset-y-0');
  });

  it('🔴 触る端末の札は浮かべる・PC（768 以上かつ細いポインタ）では出さない（PC は菜单栏が出す）', async () => {
    await renderNewer('/cash');
    const classes = screen.getByTestId('app-new-build-notice').className.split(/\s+/);
    expect(classes).toContain('fixed');
    expect(classes).toContain('pointer-events-none');
    // 弾窓（z-50・z-[60]）より下（上に居ると消せない札が弾窓の入力を塞ぐ）
    expect(classes).toContain('z-40');
    expect(classes).toContain('[@media(min-width:768px)_and_(pointer:fine)]:hidden');
    expect(screen.getByTestId('app-new-build-spacer').className).toContain('[@media(min-width:768px)_and_(pointer:fine)]:hidden');
  });

  it('出たら 1 回だけ記録する（頁の区切り・未保存の有無・一覧の件数だけ）・頁を移っても数え直さない', async () => {
    rt.latest = [B, C, X];
    await renderNewer('/cash');
    expect(traceUsage).toHaveBeenCalledTimes(1);
    expect(traceUsage).toHaveBeenCalledWith('BUILD_BANNER_SHOWN', { page: 'cash', unsaved: false, notes: 2 }, true, 'page:app');
    fireEvent.click(screen.getByText('履歴へ'));
    expect(traceUsage).toHaveBeenCalledTimes(1);
    // 更新内容の文は記録へ載せない
    expect(JSON.stringify(traceUsage.mock.calls)).not.toContain('見える変更');
  });

  it('札を押すと説明が開き（記録）・読み込み直しを押すと記録してから読み込み直す（自動では読み込み直さない）', async () => {
    const reload = await renderNewer('/history?plate=1234');
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    fireEvent.click(screen.getByTestId('nav-new-build'));
    const pop = screen.getByTestId('nav-new-build-pop');
    expect(traceUsage.mock.calls[1][0]).toBe('BUILD_BANNER_OPEN');
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(pop.querySelector('[data-testid=new-build-reload]') as HTMLElement);
    expect(reload).toHaveBeenCalledTimes(1);
    const [name, meta, where, key] = traceUsage.mock.calls[2];
    expect([name, where, key]).toEqual(['BUILD_BANNER_RELOAD', true, 'page:app']);
    expect(meta).toMatchObject({ page: 'history', unsaved: false });
    expect(typeof meta.shownMs).toBe('number');
    expect(JSON.stringify(traceUsage.mock.calls)).not.toContain('1234');
  });

  it('説明は Esc・外を押す・もう一度押すで閉じる', async () => {
    await renderNewer('/cash');
    const btn = screen.getByTestId('nav-new-build');
    fireEvent.click(btn);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    fireEvent.click(btn);
    fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
  });

  it('保存していない伝票タブが在れば、先にそう言う', async () => {
    useSlipTabStore.setState({ hasUnsavedTabs: () => true });
    await renderNewer('/cash');
    fireEvent.click(screen.getByTestId('nav-new-build'));
    expect(screen.getByTestId('nav-new-build-pop').textContent).toMatch(/保存していない/);
    expect(traceUsage).toHaveBeenCalledWith('BUILD_BANNER_SHOWN', { page: 'cash', unsaved: true, notes: 0 }, true, 'page:app');
  });
});

/**
 * 2026-11-18 変異検査（5.0 指示）で既存の試験が素通りした 3 か所を押して確かめる。
 * fireEvent.click は pointerdown を出さないので、実際の浏览器の「押す」（pointerdown → click）は分けて叩く。
 */
describe('新しい版の知らせ —— 変異検査で見つかった穴（2026-11-18）', () => {
  it('🔴 出た記録は一度だけ: いったん消えてまた出ても数え直さない', async () => {
    newer.value = 'index-NEW.js';
    const reload = vi.fn();
    const { rerender } = render(tree('/cash', reload));
    await screen.findByTestId('nav-new-build');
    // 「出た」の記録は札が描かれた後の effect で書く。描かれた直後に数えると、まだ 0 のことがある
    // （main CI 44463637829 shard 4/4 で 18ms・0 回で落ちた・11-19）。書かれるまで待ってから数える
    await waitFor(() => expect(traced('BUILD_BANNER_SHOWN')).toHaveLength(1));
    newer.value = null;
    rerender(tree('/cash', reload));
    expect(screen.queryByTestId('nav-new-build')).toBeNull();
    newer.value = 'index-NEW.js';
    rerender(tree('/cash', reload));
    expect(await screen.findByTestId('nav-new-build')).toBeTruthy();
    await settle();
    expect(traced('BUILD_BANNER_SHOWN')).toHaveLength(1);
  });

  it('🔴 説明を開いたまま頁を移ると閉じる（前の頁の小窓を残さない）', async () => {
    await renderNewer('/cash');
    fireEvent.click(screen.getByTestId('nav-new-build'));
    expect(screen.getByTestId('nav-new-build-pop')).toBeTruthy();
    fireEvent.click(screen.getByText('履歴へ'));
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    expect(screen.getByTestId('nav-new-build')).toBeTruthy();
  });

  it('🔴 札そのものを押す（pointerdown → click）と閉じる・外扱いで閉じてから開き直さない。小窓の中を押しても閉じない', async () => {
    await renderNewer('/cash');
    const btn = screen.getByTestId('nav-new-build');
    fireEvent.click(btn);
    fireEvent.pointerDown(screen.getByTestId('nav-new-build-pop'));
    expect(screen.getByTestId('nav-new-build-pop')).toBeTruthy();
    fireEvent.pointerDown(btn);
    fireEvent.click(btn);
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
  });
});

/**
 * 🔴 画面 1: 更新前（大王 2026-11-19「你让我点更新就点更新了，但是更新哪里呀、也没地方说」・問答卡「三个画面全做」）。
 */
describe('更新前: 「新しい版」の小窓に今回の更新内容が出る', () => {
  it('🔴 この画面がまだ持っていない分だけが出る（持っている分は「今回」に入れない）', async () => {
    rt.ids = [A.id];
    rt.latest = [C, B, A, X];
    await renderNewer('/cash');
    fireEvent.click(screen.getByTestId('nav-new-build'));
    const pop = screen.getByTestId('nav-new-build-pop');
    expect(pop.getAttribute('data-pop-kind')).toBe('newer');
    expect(listedIn(pop)).toEqual([C.id, B.id]);
    expect(pop.textContent).toContain('見える変更 b');
    expect(pop.textContent).not.toContain('見える変更 a');
    expect(within(pop).getByTestId('new-build-hidden').textContent).toMatch(/1/);
    expect(within(pop).getByTestId('new-build-reload')).toBeTruthy();
  });

  it('🔴 111：札は更新内容を取り終えてから出る（開いた後に中身が届いて釦を押し下げない）', async () => {
    let finish: (v: unknown) => void = () => {};
    rt.fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    rt.ack = [];   // 「更新済み」の取得は走らせない（この試験は新しい版の取得だけを見る）
    newer.value = 'index-NEW.js';
    renderAt('/cash');
    await settle();
    expect(rt.fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('nav-new-build')).toBeNull();
    expect(screen.queryByTestId('app-new-build-notice')).toBeNull();
    expect(logoBox().className).not.toMatch(/invisible/);
    expect(traceUsage).not.toHaveBeenCalled();
    await act(async () => { finish([B]); });
    fireEvent.click(await screen.findByTestId('nav-new-build'));
    expect(listedIn(screen.getByTestId('nav-new-build-pop'))).toEqual([B.id]);
  });

  it('🔴 読めなくても札は出る・そう言う・読み込み直せる（-1 と記録）', async () => {
    rt.latest = null;
    const reload = await renderNewer('/cash');
    expect(traceUsage).toHaveBeenCalledWith('BUILD_BANNER_SHOWN', { page: 'cash', unsaved: false, notes: -1 }, true, 'page:app');
    fireEvent.click(screen.getByTestId('nav-new-build'));
    const pop = screen.getByTestId('nav-new-build-pop');
    expect(within(pop).getByTestId('new-build-unreadable')).toBeTruthy();
    fireEvent.click(within(pop).getByTestId('new-build-reload'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('🔴 札が出たまま次の便が配られたら、中身を取り直す（古い便の中身のままにしない）', async () => {
    rt.latest = [B];
    const reload = vi.fn();
    newer.value = 'index-NEW.js';
    const { rerender } = render(tree('/cash', reload));
    await screen.findByTestId('nav-new-build');
    rt.latest = [C, B];
    newer.value = 'index-NEWER.js';
    rerender(tree('/cash', reload));
    await settle();
    fireEvent.click(screen.getByTestId('nav-new-build'));
    expect(listedIn(screen.getByTestId('nav-new-build-pop'))).toEqual([C.id, B.id]);
  });

  /** 札が出たまま次の便が配られ、その更新内容がまだ届いていない状態を作る。返り値で届かせる */
  async function nextBuildPending(reload = vi.fn()) {
    rt.latest = [B];
    newer.value = 'index-NEW.js';
    const { rerender } = render(tree('/cash', reload));
    await screen.findByTestId('nav-new-build');
    await settle();
    return {
      deploy: async () => {
        let finish: (v: unknown) => void = () => {};
        rt.fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        newer.value = 'index-NEWER.js';
        rerender(tree('/cash', reload));
        await settle();
        return (v: unknown) => act(async () => { finish(v); });
      },
    };
  }

  it('🔴 次の便の中身が届くまでは、前の便の中身を見せない（読み込み直すと入るのは次の便・Codex P2）', async () => {
    const { deploy } = await nextBuildPending();
    fireEvent.click(screen.getByTestId('nav-new-build'));
    expect(listedIn(screen.getByTestId('nav-new-build-pop'))).toEqual([B.id]);
    const arrive = await deploy();
    // 取りに行っている間: 前の便の小窓も札も出さない（ロゴの席へ戻るだけ・周りは動かない）
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    expect(screen.queryByTestId('nav-new-build')).toBeNull();
    expect(logoBox().className).not.toMatch(/invisible/);
    await arrive([C, B]);
    fireEvent.click(await screen.findByTestId('nav-new-build'));
    expect(listedIn(screen.getByTestId('nav-new-build-pop'))).toEqual([C.id, B.id]);
    // 「出た」の記録は 1 回だけ（引っ込んで出直しても数え直さない）
    expect(traced('BUILD_BANNER_SHOWN')).toHaveLength(1);
  });

  it('🔴 触る端末: 開いていた一覧がその場で差し替わらない（札ごと出直して畳んだ姿・下の余白は残す＝頁は動かない）', async () => {
    const { deploy } = await nextBuildPending();
    const float = () => screen.getByTestId('app-new-build-notice');
    fireEvent.click(within(float()).getByTestId('new-build-notes-toggle'));
    expect(listedIn(float())).toEqual([B.id]);
    const arrive = await deploy();
    expect(screen.queryByTestId('app-new-build-notice')).toBeNull();
    expect(screen.getByTestId('app-new-build-spacer')).toBeTruthy();
    await arrive([C, B]);
    await screen.findByTestId('app-new-build-notice');
    expect(listedIn(float())).toEqual([]);
    fireEvent.click(within(float()).getByTestId('new-build-notes-toggle'));
    expect(listedIn(float())).toEqual([C.id, B.id]);
  });

  it('次の便の中身が読めなくても札は出直す（読み込み直す道は残る）', async () => {
    const reload = vi.fn();
    const { deploy } = await nextBuildPending(reload);
    const arrive = await deploy();
    await arrive(null);
    fireEvent.click(await screen.findByTestId('nav-new-build'));
    const pop = screen.getByTestId('nav-new-build-pop');
    expect(within(pop).getByTestId('new-build-unreadable')).toBeTruthy();
    fireEvent.click(within(pop).getByTestId('new-build-reload'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('触る端末の札は一覧を畳んで出す（押すと開く）', async () => {
    rt.latest = [B, C];
    await renderNewer('/cash');
    const float = screen.getByTestId('app-new-build-notice');
    expect(listedIn(float)).toEqual([]);
    fireEvent.click(within(float).getByTestId('new-build-notes-toggle'));
    expect(listedIn(float)).toEqual([C.id, B.id]);
    expect(within(float).getByTestId('new-build-reload')).toBeTruthy();
  });
});

/** 🔴 画面 2: 読み込み直した後、同じ席が「更新済み」を言う。 */
describe('更新後: 同じ席に「更新済み」・押すと今回入った内容', () => {
  it('🔴 まだ見せていない見える変更が在れば青い札・押すと中身・閉じるとロゴへ戻る（見せ終わったと覚える）', async () => {
    rt.ids = [C.id, B.id, X.id, A.id];
    rt.ack = [A.id];
    rt.latest = [C, B, X, A];
    renderAt('/cash');
    const badge = await screen.findByTestId('nav-build-updated');
    // 111：ロゴの箱は残す・同じ箱の上に重ねる
    expect(logoBox().className.split(/\s+/)).toContain('invisible');
    expect(badge.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'inset-y-0']));
    expect(screen.queryByTestId('app-new-build-notice')).toBeNull();
    expect(rt.write).not.toHaveBeenCalled();   // 開くまでは覚えない（押さずに閉じた画面は次も出す）

    // 札が DOM に出た直後は、mode の変化で pop を閉じる被動 effect（[pathname, mode, incoming]）がまだ走っていない。
    // その隙に押すと、押した描画の頭でその effect が走って開いた pop を閉じる（CI で 3 回）。effect を流し切ってから押す
    await settle();
    fireEvent.click(badge);
    const pop = screen.getByTestId('nav-new-build-pop');
    expect(pop.getAttribute('data-pop-kind')).toBe('updated');
    expect(listedIn(pop)).toEqual([C.id, B.id]);   // 見える変更だけ・前から在った a は入らない
    expect(within(pop).queryByTestId('new-build-reload')).toBeNull();
    expect(rt.write).toHaveBeenCalledWith(rt.ids);
    expect(traced('RELEASE_NOTES_OPEN')).toEqual([['RELEASE_NOTES_OPEN', { page: 'cash', kind: 'updated', count: 2 }, true, 'page:app']]);
    // 開いている間は札のまま（押した A だけが変わる）
    expect(screen.getByTestId('nav-build-updated')).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
    expect(logoBox().className).not.toMatch(/invisible/);
    expect(screen.getByTestId('nav-release-notes')).toBeTruthy();
  });

  it('🔴 この端末で初めて（記録なし）は何も言わず、黙って覚える（初回から「更新済み」と言わない）', async () => {
    rt.ids = [B.id, A.id];
    rt.ack = null;
    rt.latest = [B, A];
    renderAt('/cash');
    await settle();
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
    expect(rt.write).toHaveBeenCalledWith([B.id, A.id]);
    expect(rt.fetch).not.toHaveBeenCalled();
  });

  it('🔴 見せていない分が無ければ取りにも行かない（毎回の読み込みで余計な通信をしない）', async () => {
    rt.ids = [B.id, A.id];
    rt.ack = [B.id, A.id];
    renderAt('/cash');
    await settle();
    expect(rt.fetch).not.toHaveBeenCalled();
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
  });

  it('後台の修正だけなら札を出さず、黙って覚える', async () => {
    rt.ids = [X.id, A.id];
    rt.ack = [A.id];
    rt.latest = [X, A];
    renderAt('/cash');
    await settle();
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
    expect(rt.write).toHaveBeenCalledWith([X.id, A.id]);
  });

  it('🔴 読めなければ札を出さず、覚えもしない（次に開いたときもう一度試す）', async () => {
    rt.ids = [B.id, A.id];
    rt.ack = [A.id];
    rt.latest = null;
    renderAt('/cash');
    await settle();
    expect(rt.fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
    expect(rt.write).not.toHaveBeenCalled();
  });

  it('🔴 新しい版がまた在れば、そちらが先（琥珀の札）', async () => {
    rt.ids = [B.id, A.id];
    rt.ack = [A.id];
    rt.latest = [C, B, A];
    await renderNewer('/cash');
    await settle();
    expect(screen.getByTestId('nav-new-build')).toBeTruthy();
    expect(screen.queryByTestId('nav-build-updated')).toBeNull();
  });
});

/** 🔴 画面 3: ふだんはロゴのまま。押すと最近 30 日の更新。 */
describe('回看: 会社ロゴを押すと最近の更新', () => {
  beforeEach(() => {
    rt.ids = [C.id, B.id, X.id, A.id];
    rt.ack = [...rt.ids];
    rt.latest = [note('notyet'), C, B, X, A];
  });

  it('🔴 ふだんはロゴがそのまま見え、上に透明な釦が重なるだけ（何も足さない・動かさない）', async () => {
    renderAt('/cash');
    await settle();
    expect(logoBox().className).not.toMatch(/invisible/);
    const btn = screen.getByTestId('nav-release-notes');
    expect(btn.className.split(/\s+/)).toEqual(expect.arrayContaining(['absolute', 'inset-0']));
    expect(btn.textContent).toBe('');
    expect(btn.getAttribute('aria-label')).toBeTruthy();
    expect(rt.fetch).not.toHaveBeenCalled();   // 押すまで取りに行かない
  });

  it('🔴 押すと日付ごと（新しい日が上）・見える変更だけ・この画面がまだ持っていない分は出さない', async () => {
    renderAt('/cash');
    fireEvent.click(screen.getByTestId('nav-release-notes'));
    const pop = screen.getByTestId('nav-new-build-pop');
    expect(pop.getAttribute('data-pop-kind')).toBe('history');
    await waitFor(() => expect(screen.getByTestId('release-history-body').getAttribute('data-status')).toBe('ready'));
    expect([...pop.querySelectorAll('[data-history-date]')].map(s => s.getAttribute('data-history-date'))).toEqual([TODAY, EARLIER]);
    expect(listedIn(pop)).toEqual([C.id, B.id, A.id]);
    expect(traced('RELEASE_NOTES_OPEN')).toEqual([['RELEASE_NOTES_OPEN', { page: 'cash', kind: 'history' }, true, 'page:app']]);
    expect(within(pop).queryByTestId('new-build-reload')).toBeNull();
  });

  it('🔴 111：読み込み中も・読めたときも・読めなかったときも、中身の箱は同じ高さ（小窓が伸び縮みしない）', async () => {
    let finish: (v: unknown) => void = () => {};
    rt.fetch.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    renderAt('/cash');
    fireEvent.click(screen.getByTestId('nav-release-notes'));
    const body = () => screen.getByTestId('release-history-body');
    expect(body().getAttribute('data-status')).toBe('loading');
    const fixed = body().className.split(/\s+/).filter(c => /^h-/.test(c) || c === 'overflow-y-auto');
    expect(fixed).toEqual(['h-72', 'overflow-y-auto']);
    await act(async () => { finish(null); });
    expect(body().getAttribute('data-status')).toBe('failed');
    expect(body().className.split(/\s+/).filter(c => /^h-/.test(c) || c === 'overflow-y-auto')).toEqual(fixed);
  });

  it('🔴 一覧を出せないときは理由を 1 行で言い分ける（読み込み中／読めなかった／この 30 日は見える更新が無い）', async () => {
    let finish: (v: unknown) => void = () => {};
    rt.fetch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    renderAt('/cash');
    const btn = screen.getByTestId('nav-release-notes');
    fireEvent.click(btn);
    const body = () => screen.getByTestId('release-history-body');
    expect(body().textContent).toBe('読み込み中…');
    await act(async () => { finish(null); });
    // 読めなかったのに「読み込み中…」のままだと、待っても何も出ない
    expect(body().textContent).toBe('更新内容を読み込めませんでした。少ししてからもう一度押してください');
    // 読めたが、この 30 日に見える更新が無い（後台の修正だけ）
    rt.latest = [X];
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(body().getAttribute('data-status')).toBe('ready'));
    expect(body().textContent).toBe('直近 30 日に画面の更新はありません');
  });

  it('一度読めたら開き直しても取り直さない・読めなかったら次に開いたとき取り直す', async () => {
    rt.fetch.mockImplementationOnce(async () => null);
    renderAt('/cash');
    const btn = screen.getByTestId('nav-release-notes');
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('release-history-body').getAttribute('data-status')).toBe('failed'));
    fireEvent.click(btn);
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('release-history-body').getAttribute('data-status')).toBe('ready'));
    expect(rt.fetch).toHaveBeenCalledTimes(2);
    fireEvent.click(btn);
    fireEvent.click(btn);
    await settle();
    expect(rt.fetch).toHaveBeenCalledTimes(2);
    expect(listedIn(screen.getByTestId('nav-new-build-pop'))).toHaveLength(3);
  });

  it('🔴 上に別の層が開いている間の Esc では閉じない（Esc 1 回で 2 段閉じない）', async () => {
    renderAt('/cash');
    fireEvent.click(screen.getByTestId('nav-release-notes'));
    pushLayer('some-dialog-on-top');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('nav-new-build-pop')).toBeTruthy();
    popLayer('some-dialog-on-top');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
  });

  it('快捷键（裁定 234）: updateNotes の事件で開け閉めする・他の操作の事件では開かない', async () => {
    renderAt('/cash');
    await settle();
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'cashRefill' })); });
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'updateNotes' })); });
    expect(screen.getByTestId('nav-new-build-pop').getAttribute('data-pop-kind')).toBe('history');
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'updateNotes' })); });
    expect(screen.queryByTestId('nav-new-build-pop')).toBeNull();
  });
});
