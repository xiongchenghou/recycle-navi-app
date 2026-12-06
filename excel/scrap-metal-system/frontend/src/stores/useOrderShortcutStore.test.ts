import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prefs = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: prefs }));
import { useOrderShortcutStore } from './useOrderShortcutStore';
import { DEFAULT_SHORTCUTS } from '../utils/orderShortcuts';

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

beforeEach(() => {
  prefs.get.mockReset(); prefs.put.mockReset();
  useOrderShortcutStore.setState({ bindings: { ...DEFAULT_SHORTCUTS }, loadedFor: null, revision: 0 });
});
afterEach(() => vi.restoreAllMocks());

describe('ショートカットの保存と読み込みの順（Codex 審 #1145）', () => {
  it('LOAD-RACE: A の読み込みが届く前に B へ替わったら、A の遅れた結果を B に載せない（A 審 #1145）', async () => {
    const forA = deferred<unknown>();
    prefs.get.mockReturnValueOnce(forA.promise).mockResolvedValueOnce({ version: 1, bindings: { drafts: 'Alt+B' } });
    const loadingA = useOrderShortcutStore.getState().load(1);
    await useOrderShortcutStore.getState().load(2);
    expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+B');
    forA.resolve({ version: 1, bindings: { drafts: 'Alt+A' } });
    await loadingA;
    expect(useOrderShortcutStore.getState()).toMatchObject({ loadedFor: 2, bindings: expect.objectContaining({ drafts: 'Alt+B' }) });
  });

  it('LOAD-FAIL: 一度読めなくても、次の load で保存済みの値を読み直す（既定を底に上書き保存しない・A 審 #1145）', async () => {
    prefs.get.mockRejectedValueOnce(new Error('500')).mockResolvedValueOnce({ version: 1, bindings: { drafts: 'Alt+S' } });
    await useOrderShortcutStore.getState().load(1);
    expect(useOrderShortcutStore.getState().bindings).toEqual(DEFAULT_SHORTCUTS);
    await useOrderShortcutStore.getState().load(1);
    expect(prefs.get).toHaveBeenCalledTimes(2);
    expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+S');
  });

  it('読み込み中に本人が変えたら、遅れて届いた読み込みで上書きしない', async () => {
    const get = deferred<unknown>();
    prefs.get.mockReturnValueOnce(get.promise);
    prefs.put.mockResolvedValue({ data: {} });
    const loading = useOrderShortcutStore.getState().load(1);
    await useOrderShortcutStore.getState().save({ ...DEFAULT_SHORTCUTS, drafts: 'Alt+D' });
    get.resolve({ version: 1, bindings: { drafts: 'Alt+X' } });
    await loading;
    expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+D');
  });

  it('続けて変えても保存は押した順に 1 本ずつ送り、最後の変更が最後に着く', async () => {
    const first = deferred<unknown>();
    const sent: unknown[] = [];
    prefs.put.mockImplementationOnce((_k: string, v: unknown) => { sent.push(v); return first.promise; })
      .mockImplementation((_k: string, v: unknown) => { sent.push(v); return Promise.resolve({ data: {} }); });
    const a = useOrderShortcutStore.getState().save({ ...DEFAULT_SHORTCUTS, drafts: 'Alt+D' });
    const b = useOrderShortcutStore.getState().save({ ...DEFAULT_SHORTCUTS, drafts: 'Alt+E' });
    await Promise.resolve(); await Promise.resolve();
    expect(sent).toHaveLength(1);
    first.resolve({ data: {} });
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(sent).toHaveLength(2);
    expect((sent[1] as { bindings: { drafts: string } }).bindings.drafts).toBe('Alt+E');
    expect(useOrderShortcutStore.getState().bindings.drafts).toBe('Alt+E');
  });

  it('前の保存が失敗しても次の保存は送る', async () => {
    prefs.put.mockRejectedValueOnce(new Error('500')).mockResolvedValueOnce({ data: {} });
    const a = useOrderShortcutStore.getState().save({ ...DEFAULT_SHORTCUTS, drafts: 'Alt+D' });
    const b = useOrderShortcutStore.getState().save({ ...DEFAULT_SHORTCUTS, drafts: 'Alt+E' });
    expect(await a).toBe(false);
    expect(await b).toBe(true);
    expect(prefs.put).toHaveBeenCalledTimes(2);
  });
});
