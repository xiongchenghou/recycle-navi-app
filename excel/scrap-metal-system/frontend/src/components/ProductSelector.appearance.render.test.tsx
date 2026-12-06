// @vitest-environment jsdom
/**
 * 商品選択「外観・テンプレート」（大王 2026-10-09 D 草稿 v5）。
 * 見出しの色（分類ごと 12 色・既定は分類色の淡い地）／★お気に入り・よく使う の列（既定オフ・オフなら幅も取らない）／
 * テンプレート 1・2・3（名前・保存・切替）。色・列は人ごと（ログインID）・この端末。テンプレートは裁定 201 第 2 期からサーバーに全店で持つ（下の偽サーバー）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import ProductSelector from './ProductSelector';
import ProductSelectorAppearance from './ProductSelectorAppearance';
import { DEFAULT_PREFS } from '../utils/productSelectorPrefs';
import { useFavoriteStore } from '../stores/useFavoriteStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { Product } from '../types';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { traceUsage } from '../utils/pcTrace/usageTrace';
import { useProductSelectorTemplates } from '../hooks/useProductSelectorTemplates';

vi.mock('../utils/pcTrace/usageTrace', () => ({ traceUsage: vi.fn() })); // ⑬ 記録の中身を見る
vi.mock('../api/categories', () => ({ categoryApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) } }));

/** 後端 /product-selector-templates と /ui-prefs/product.selector の代わり（同じ中身は版を増やさない・錠と回収箱は 409） */
interface FakeTpl { id: number; name: string; locked: boolean; deletedAt?: string; current: { versionNo: number; snapshot: object; signedName?: string; note?: string } }
const server = vi.hoisted(() => {
  const s = {
    templates: [] as FakeTpl[],
    slots: null as unknown,
    down: false,
    importCalls: 0,
    /** 取り込みの作成を、あと n 回だけ通信で落とす */
    importFailsLeft: 0,
    /** 3 枠の読みだけ通信で落ちる（模板の一覧は読める） */
    slotsReadFails: false,
    /** 3 枠の読みを途中で止める（読んだ時点の古い値を、放した後で返す） */
    slotsGate: null as Promise<void> | null,
    slotsReads: 0,
    /** 模板 id → 前の版（今の版は current）。② 版の一覧と「この版に戻す」用 */
    hist: {} as Record<number, { versionNo: number; snapshot: object; signedName?: string; note?: string }[]>,
    /** 3 枠の書き込みだけ落ちる（読みは通る） */
    slotsPutFails: false,
    /** 「この版に戻す」の応答を止める（放すまで返さない） */
    revertGate: null as Promise<void> | null,
    restoreGate: null as Promise<void> | null,
    /** 3 枠の書き込みの前に差し込む（止める・落とす）。null なら素通り */
    putHook: null as null | ((v: object) => Promise<void>),
    reset() { s.putHook = null; s.templates = []; s.slots = null; s.down = false; s.importCalls = 0; s.importFailsLeft = 0; s.slotsReadFails = false; s.slotsGate = null; s.slotsReads = 0; s.hist = {}; s.slotsPutFails = false; s.revertGate = null; s.restoreGate = null; },
    seed(t: { name: string; snapshot: object; locked?: boolean }, slots: number[]) {
      s.templates.push({ id: s.templates.length + 1, name: t.name, locked: !!t.locked, current: { versionNo: 1, snapshot: t.snapshot } });
      s.slots = { slots };
    },
  };
  return s;
});
const reply = (t: FakeTpl, changed = true) => ({ changed, template: JSON.parse(JSON.stringify(t)) });
const offline = () => Object.assign(new Error('Network Error'), { request: {} });
const conflict = (code: string) => Object.assign(new Error('409'), { response: { status: 409, data: { code } } });
const writable = (id: number) => {
  if (server.down) throw offline();
  const t = server.templates.find((x) => x.id === id)!;
  if (t.deletedAt) throw conflict('TEMPLATE_DELETED');
  return t;
};
const same = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b);
vi.mock('../api/productSelectorTemplates', () => ({
  productSelectorTemplatesApi: {
    list: async () => { if (server.down) throw offline(); return JSON.parse(JSON.stringify(server.templates)); },
    create: async (name: string, snapshot: object, meta: { signedName?: string }, importing: boolean) => {
      if (server.down) throw offline();
      if (importing) {
        server.importCalls += 1;
        if (server.importFailsLeft > 0) { server.importFailsLeft -= 1; throw offline(); }
        const hit = server.templates.find((x) => !x.deletedAt && same(x.current.snapshot, snapshot));
        if (hit) return reply(hit, false);
      }
      const t: FakeTpl = { id: server.templates.length + 1, name, locked: false, current: { versionNo: 1, snapshot, signedName: meta.signedName } };
      server.templates.push(t);
      return reply(t);
    },
    save: async (id: number, snapshot: object, meta: { signedName?: string }) => {
      const t = writable(id);
      if (t.locked) throw conflict('TEMPLATE_LOCKED');
      if (same(t.current.snapshot, snapshot)) return reply(t, false);
      (server.hist[id] ??= []).push(t.current);
      t.current = { versionNo: t.current.versionNo + 1, snapshot, signedName: meta.signedName };
      return reply(t);
    },
    versions: async (id: number) => {
      if (server.down) throw offline();
      const t = server.templates.find((x) => x.id === id)!;
      return JSON.parse(JSON.stringify([...(server.hist[id] ?? []), t.current]));
    },
    revert: async (id: number, versionNo: number, meta: { signedName?: string }) => {
      if (server.revertGate) await server.revertGate;
      const t = writable(id);
      if (t.locked) throw conflict('TEMPLATE_LOCKED');
      const from = [...(server.hist[id] ?? []), t.current].find((v) => v.versionNo === versionNo)!;
      (server.hist[id] ??= []).push(t.current);
      t.current = { versionNo: t.current.versionNo + 1, snapshot: from.snapshot, signedName: meta.signedName, note: `v${versionNo} へ戻す` }; // 後端と同じ定型（日本語固定）
      return reply(t);
    },
    rename: async (id: number, name: string) => { const t = writable(id); if (t.locked) throw conflict('TEMPLATE_LOCKED'); t.name = name; return reply(t); },
    lock: async (id: number) => { const t = writable(id); t.locked = true; return reply(t); },
    unlock: async (id: number) => { const t = writable(id); t.locked = false; return reply(t); },
    trash: async (id: number) => { const t = writable(id); if (t.locked) throw conflict('TEMPLATE_LOCKED'); t.deletedAt = '2026-11-12T20:00:00'; return reply(t); },
    restore: async (id: number) => { if (server.restoreGate) await server.restoreGate; const t = server.templates.find((x) => x.id === id)!; delete t.deletedAt; return reply(t); },
  },
}));
vi.mock('../api/uiPrefs', () => ({
  uiPrefsApi: {
    get: async () => {
      if (server.down || server.slotsReadFails) throw offline();
      server.slotsReads += 1;
      const atRead = JSON.parse(JSON.stringify(server.slots));
      if (server.slotsGate) await server.slotsGate;
      return atRead;
    },
    put: async (_k: string, v: object) => { if (server.putHook) await server.putHook(v); if (server.down || server.slotsPutFails) throw offline(); server.slots = JSON.parse(JSON.stringify(v)); return { data: {} }; },
  },
}));

const mk = (id: number, name: string, category: string) =>
  ({ id, name, category, unitPrice: 100 + id, dustRate: 0, priceDirection: 'flat' }) as Product;
const iron = mk(1, '鉄くず', '鉄類');
const copper = mk(2, '銅A', '銅類');
const alu = mk(3, 'アルミ缶', 'アルミ');
const products = [iron, copper, alu];

let storage: Map<string, string>;
beforeEach(() => {
  server.reset();
  storage = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  useLayoutStore.setState({ locale: 'ja-JP', resolvedTheme: 'light' } as never);
  useAuthStore.setState({ loginCode: 'kuma' } as never);
  useFavoriteStore.setState({ favoriteIds: new Set([iron.id]), useCount: new Map(), frequentIds: [], loaded: true });
  HTMLElement.prototype.scrollIntoView = vi.fn();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function open(onSelect = vi.fn()) {
  const view = render(<ProductSelector products={products} onSelect={onSelect} onClose={vi.fn()} operatorId={7} />);
  return { view, onSelect };
}
const togglePanel = () => fireEvent.click(screen.getByTestId('ps-appearance-toggle'));
const headerOf = (c: HTMLElement, cat: string) => c.querySelector<HTMLElement>(`[data-cat-key="${cat}"] > div > div`)!;

describe('見出しの色', () => {
  it('既定は分類色の淡い地（旧「白地＋青文字」ではない）。分類ごとに違う', () => {
    const { view } = open();
    const a = headerOf(view.container, '鉄類').style.backgroundColor;
    const b = headerOf(view.container, '銅類').style.backgroundColor;
    expect(a).toBeTruthy();
    expect(a).not.toBe('rgb(255, 255, 255)');
    expect(a).not.toBe(b);
  });

  it('🔴 分類を選んで色を押すと見出しが変わり、人ごとの設定として保存される。別の人には効かない', () => {
    const { view } = open();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-cat-鉄類'));
    fireEvent.click(screen.getByTestId('ps-swatch-green'));
    expect(headerOf(view.container, '鉄類').style.backgroundColor).toBe('rgb(214, 240, 221)'); // #d6f0dd
    expect(JSON.parse(storage.get('jinwa:product-selector:prefs:kuma')!).headerColors).toEqual({ 鉄類: 'green' });
    cleanup();
    const again = open();
    expect(headerOf(again.view.container, '鉄類').style.backgroundColor).toBe('rgb(214, 240, 221)'); // 次に開いても同じ
    cleanup();
    useAuthStore.setState({ loginCode: 'tsuka' } as never);
    const other = open();
    expect(headerOf(other.view.container, '鉄類').style.backgroundColor).not.toBe('rgb(214, 240, 221)');
  });

  it('「分類色」を押すと選んだ色が外れて既定へ戻る', () => {
    const { view } = open();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-cat-鉄類'));
    const def = headerOf(view.container, '鉄類').style.backgroundColor;
    fireEvent.click(screen.getByTestId('ps-swatch-red'));
    expect(headerOf(view.container, '鉄類').style.backgroundColor).not.toBe(def);
    fireEvent.click(screen.getByTestId('ps-swatch-def'));
    expect(headerOf(view.container, '鉄類').style.backgroundColor).toBe(def);
  });
});

describe('★お気に入り／よく使う の列（既定オフ）', () => {
  it('🔴 既定は両方オフ＝左の固定列そのものが無い（幅を取らない）。スイッチで出る', () => {
    const { view } = open();
    expect(view.container.querySelector('.ps-pinned')).toBeNull();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(screen.getByTestId('ps-toggle-showFav').getAttribute('aria-checked')).toBe('true');
    expect(view.container.querySelector('.ps-pinned')).not.toBeNull();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(view.container.querySelector('.ps-pinned')).toBeNull();
  });

  it('🔴 よく使う＝この人が実際に選んだ回数の上位。選ぶまでは出ない。並べ替えはできない', () => {
    const { view, onSelect } = open();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFreq'));
    expect(view.container.querySelector('[data-cat-key="★よく使う"]')).toBeNull(); // 選んだ記録がまだ無い
    const click = (name: string) => fireEvent.click(within(view.container.querySelector('.ps-content')!).getByText(name).closest('.ps-tile')!);
    click('銅A'); click('銅A'); click('アルミ缶');
    expect(onSelect).toHaveBeenCalledTimes(3);
    const freq = view.container.querySelector<HTMLElement>('[data-cat-key="★よく使う"]')!;
    expect(freq).not.toBeNull();
    const names = [...freq.querySelectorAll('.ps-tile')].map((e) => e.textContent ?? '');
    expect(names[0]).toContain('銅A'); // 2 回 ＞ 1 回
    expect(names[1]).toContain('アルミ缶');
    // 掴めない（お気に入りの列は並べ替えられる＝dnd-kit の属性が付く・よく使うには付かない）
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    const fav = view.container.querySelector<HTMLElement>('[data-cat-key="★お気に入り"]')!;
    expect(fav.querySelector('[aria-roledescription="sortable"]')).not.toBeNull();
    expect(view.container.querySelector<HTMLElement>('[data-cat-key="★よく使う"]')!.querySelector('[aria-roledescription="sortable"]')).toBeNull();
    // 人ごとに記録される
    expect(JSON.parse(storage.get('jinwa:product-selector:picks:kuma')!)).toHaveLength(3);
  });
});

describe('テンプレート 1・2・3（裁定 201 第 2 期・サーバーに全店で持つ）', () => {
  it('🔴 保存（名乗り→保存）→ 見た目を変える → ボタン 1 を押すと保存した見た目へ一発で戻る。名前が付く', async () => {
    const { view } = open();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-cat-鉄類'));
    fireEvent.click(screen.getByTestId('ps-swatch-blue'));
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.change(screen.getByTestId('ps-tpl-signed'), { target: { value: '太郎' } });
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    expect(server.templates[0].current.signedName).toBe('太郎');
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
    // 初めての保存は「前の版」が無いので、新しく作ったと言う（v2 以降の文言を出さない）
    expect(screen.getByTestId('ps-tpl-notice').textContent).toContain('新しいテンプレートとして v1');
    expect(screen.getByTestId('ps-tpl-notice').textContent).not.toContain('前の版');
    fireEvent.change(screen.getByTestId('ps-tpl-name-0'), { target: { value: '朝' } });
    fireEvent.blur(screen.getByTestId('ps-tpl-name-0'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').textContent).toContain('朝'));
    // 見た目を変える
    fireEvent.click(screen.getByTestId('ps-swatch-red'));
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(view.container.querySelector('.ps-pinned')).toBeNull();
    // 閉じて、ピルで戻す
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    expect(headerOf(view.container, '鉄類').style.backgroundColor).toBe('rgb(214, 233, 255)'); // #d6e9ff
    expect(view.container.querySelector('.ps-pinned')).not.toBeNull();
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 同じ中身をもう一度保存しても版は増えず「変わっていません」。変えて保存すると版が上がる', async () => {
    server.seed({ name: '朝', snapshot: { headerColors: {}, showFav: false, showFreq: false, favSide: 'L', layout: null } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    expect(screen.getByTestId('ps-tpl-sheet-title').textContent).toContain('v2');
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-notice').textContent).toContain('v1 のまま'));
    expect(server.templates[0].current.versionNo).toBe(1);
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(server.templates[0].current.versionNo).toBe(2));
    expect(screen.getByTestId('ps-tpl-notice').textContent).toContain('v2 で保存しました');
    expect(screen.getByTestId('ps-tpl-notice').textContent).not.toContain('新しいテンプレート');
  });

  it('🔴 錠をかけると上書き・削除・改名ができず「別名で保存」だけ。外すときは一度確かめる', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-lock-0')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ps-tpl-lock-0'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-lock-0').getAttribute('aria-pressed')).toBe('true'));
    expect(server.templates[0].locked).toBe(true);
    expect(screen.queryByTestId('ps-tpl-save-0')).toBeNull();
    expect(screen.queryByTestId('ps-tpl-clear-0')).toBeNull();
    // 裁定 111: 「削除」が消えても同じ幅の空きが残り、錠の釦が横へ動かない。保存の釦は別名で保存でも同じ幅
    expect(screen.getByTestId('ps-tpl-clear-gap-0').className).toContain('w-[3.75rem]');
    expect(screen.getByTestId('ps-tpl-saveas-0').className).toContain('w-[5.75rem]');
    expect((screen.getByTestId('ps-tpl-name-0') as HTMLInputElement).disabled).toBe(true);
    // 別名で保存＝新しい模板がこの枠へ・もとの模板は錠のまま残る
    fireEvent.click(screen.getByTestId('ps-tpl-saveas-0'));
    fireEvent.change(screen.getByTestId('ps-tpl-newname'), { target: { value: '朝・改' } });
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝・改'));
    expect(server.templates.map((t) => [t.name, t.locked])).toEqual([['朝', true], ['朝・改', false]]);
    expect(server.slots).toEqual({ slots: [2, 0, 0] });
  });

  it('錠を外す: 確かめの窓で「やめる」なら外れない・「外す」で外れる', async () => {
    server.seed({ name: '朝', snapshot: {}, locked: true }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-lock-0').getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByTestId('ps-tpl-lock-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-cancel'));
    expect(server.templates[0].locked).toBe(true);
    fireEvent.click(screen.getByTestId('ps-tpl-lock-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(server.templates[0].locked).toBe(false));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-save-0')).toBeTruthy());
  });

  it('🔴 空のボタンを押すと作れる場所（パネル）が開く／削除は回収箱へ・8 秒は「元に戻す」・枠は「削除済」で元に戻せる', async () => {
    open();
    fireEvent.click(screen.getByTestId('ps-tpl-1'));
    expect(screen.getByTestId('ps-appearance-panel')).toBeTruthy();
    fireEvent.click(screen.getByTestId('ps-tpl-save-1'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByTestId('ps-tpl-clear-1'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('data-state')).toBe('deleted'));
    expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed')).toBe('false');
    expect(server.templates[0].deletedAt).toBeTruthy(); // 消したのではなく回収箱
    fireEvent.click(screen.getByTestId('ps-tpl-undo'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-clear-1'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-restore-1')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ps-tpl-restore-1'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('data-state')).toBe('ok'));
    // ⑬ 8 秒の取り消しと回収箱の行から、どちらも回収箱から戻した記録
    expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_TPL_RESTORE').map((c) => c[1])).toEqual([{ what: 'trash', ok: true }, { what: 'trash', ok: true }]);
  });

  it('🔴 他の電脳で錠をかけられていたら（409）、言い分けを出して一覧を読み直す', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-save-0')).toBeTruthy());
    server.templates[0].locked = true; // 他の電脳で
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-notice').textContent).toContain('錠'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-saveas-0')).toBeTruthy());
  });

  it('🔴 サーバーに届かないときは本機の写しで出し、「写し」と言う（予約枠の中で・他を動かさない）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝'));
    cleanup();
    server.down = true;
    open();
    expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝'); // 待たずに写しを出す
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-offline')).toBeTruthy());
    expect(screen.getByTestId('ps-tpl-notice').contains(screen.getByTestId('ps-tpl-offline'))).toBe(true);
  });

  // 変異検査 11-18: 読み直した後も本機の写しを優先する形にしても、上の例は緑のままだった
  it('🔴 サーバーに届けば、本機の写しより全店のサーバーの模板が勝つ（他の電脳で改名・保存した物へ揃う）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝'));
    cleanup();
    server.templates[0].name = '昼'; // 他の電脳で改名・版も上げた
    server.templates[0].current = { versionNo: 2, snapshot: { showFav: false } };
    open();
    expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝'); // 先に写しで出す
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('昼'));
    expect(screen.getByTestId('ps-tpl-0').getAttribute('title')).toContain('v2');
    const cached = JSON.parse(storage.get('jinwa:product-selector:templates:v1') ?? '[]') as { name: string; versionNo: number }[];
    expect(cached.map((t) => [t.name, t.versionNo]), '本機の写しもサーバーの物へ書き直す').toEqual([['昼', 2]]);
  });

  it('🔴 ⑫ 初回だけ旧い（この電脳の）模板を取り込む。同じ中身は 1 つ・枠は旧い位置・2 回目は取り込まない', async () => {
    storage.set('jinwa:product-selector:prefs:kuma', JSON.stringify({
      templates: [
        { name: '朝', headerColors: {}, showFav: true, showFreq: false, favSide: 'L', layout: null },
        null,
        { name: '', headerColors: {}, showFav: true, showFreq: false, favSide: 'L', layout: null },
      ],
    }));
    open();
    await waitFor(() => expect(server.slots).toEqual({ slots: [1, 0, 1] }));
    expect(server.templates.map((t) => t.name)).toEqual(['朝']);
    expect(server.importCalls).toBe(1);
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-2').textContent).toBe('朝'));
    cleanup();
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝'));
    expect(server.importCalls).toBe(1);
  });

  it('🔴 ⑫ 取り込みが途中で落ちたら「取り込み済み」にしない。次に開いたとき取り込み直し、その次は取り込まない', async () => {
    storage.set('jinwa:product-selector:prefs:kuma', JSON.stringify({
      templates: [
        { name: '朝', headerColors: {}, showFav: true, showFreq: false, favSide: 'L', layout: null },
        { name: '夕', headerColors: {}, showFav: false, showFreq: true, favSide: 'R', layout: null },
        null,
      ],
    }));
    server.importFailsLeft = 1;
    open();
    await waitFor(() => expect(server.importCalls).toBe(1));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(server.templates).toEqual([]);
    expect(storage.get('jinwa:product-selector:tpl-imported:kuma')).toBeUndefined();
    cleanup();
    open();
    await waitFor(() => expect(server.slots).toEqual({ slots: [1, 2, 0] }));
    expect(server.templates.map((t) => t.name)).toEqual(['朝', '夕']);
    expect(storage.get('jinwa:product-selector:tpl-imported:kuma')).toBe('1');
    cleanup();
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-1').textContent).toBe('夕'));
    expect(server.importCalls).toBe(3);
  });

  it('🔴 ⑫ その账号の枠がもう決まっていれば（他の電脳が先に取り込んだ）、取り込んでも枠は動かさない', async () => {
    server.seed({ name: '他の電脳', snapshot: { favSide: 'R' } }, [1, 0, 0]);
    storage.set('jinwa:product-selector:prefs:kuma', JSON.stringify({
      templates: [{ name: 'この電脳', headerColors: {}, showFav: true, showFreq: false, favSide: 'L', layout: null }, null, null],
    }));
    open();
    await waitFor(() => expect(server.importCalls).toBe(1));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('他の電脳'));
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
    expect(server.templates.map((t) => t.name)).toEqual(['他の電脳', 'この電脳']); // 失わない（書庫に在る）
  });

  it('🔴 ⑫ 3 枠が読めない（通信）ときは取り込まない —— 読めないのを「まだ決めていない」と取り違えて他の電脳の 3 枠を書き潰さない', async () => {
    server.seed({ name: '他の電脳', snapshot: { favSide: 'R' } }, [1, 0, 0]);
    server.slotsReadFails = true;
    storage.set('jinwa:product-selector:prefs:kuma', JSON.stringify({
      templates: [{ name: 'この電脳', headerColors: {}, showFav: true, showFreq: false, favSide: 'L', layout: null }, null, null],
    }));
    open();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(server.importCalls).toBe(0);
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
    expect(storage.get('jinwa:product-selector:tpl-imported:kuma')).toBeUndefined(); // 次に開いたときやり直す
    // 読めるようになれば取り込む（枠はもう決まっているので動かさない）
    cleanup();
    server.slotsReadFails = false;
    open();
    await waitFor(() => expect(server.importCalls).toBe(1));
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
  });

  it('🔴 開いた直後の読み直しが終わる前に空の枠へ保存しても、遅れて届いた古い 3 枠で消されない', async () => {
    server.slots = { slots: [0, 0, 0] };
    let release!: () => void;
    server.slotsGate = new Promise<void>((r) => { release = r; });
    open();
    await waitFor(() => expect(server.slotsReads).toBe(1)); // 読みは古い [0,0,0] を持って止まっている
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(server.slots).toEqual({ slots: [1, 0, 0] }));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    await act(async () => { release(); await new Promise((r) => setTimeout(r, 30)); });
    expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok');
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
  });

  it('🔴 ⑨ 当てた模板の並びが画面に入らない（自動配置へ落ちた）ときは、その釦を「いま」として光らせない', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    const props = {
      prefs: { ...DEFAULT_PREFS, activeTemplate: 0 }, setPrefs: vi.fn(), categories: [], dark: false,
      prefsKey: 'jinwa:product-selector:prefs:kuma',
    };
    const view = render(<ProductSelectorAppearance {...props} layoutShown={false} />);
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('false');
    view.rerender(<ProductSelectorAppearance {...props} layoutShown />);
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 旧い模板の無い账号でも、サーバーへ保存した模板の印は閉じて開き直しても残る（保存・錠の快捷键が効き続ける）', async () => {
    open();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true'));
    cleanup();
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 裁定 201: 錠の模板の上で変えても、閉じて開き直せば模板どおりに戻る。錠の無い模板は変えたまま', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true }, locked: true }, [1, 2, 0]);
    server.seed({ name: '昼', snapshot: { showFav: true } }, [1, 2, 0]);
    const first = open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav')); // 錠の模板の上で変える（拖動と同じく見た目は変わる）
    expect(first.view.container.querySelector('.ps-pinned')).toBeNull();
    cleanup();
    const again = open();
    expect(again.view.container.querySelector('.ps-pinned')).not.toBeNull(); // 開いた瞬間から元どおり（後から動かない）
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('ps-tpl-1'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    cleanup();
    const third = open();
    expect(third.view.container.querySelector('.ps-pinned')).toBeNull();
    expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 裁定 234: 録った快捷键で 1〜3 を当てられる（既定キーは無い）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    const { view } = open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    expect(view.container.querySelector('.ps-pinned')).toBeNull();
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTpl1' })); });
    expect(view.container.querySelector('.ps-pinned')).not.toBeNull();
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
  });

  it('パネルの Esc はパネルだけを閉じる（弾窓は閉じない）。保存の窓の Esc は保存の窓だけ', () => {
    const onClose = vi.fn();
    render(<ProductSelector products={products} onSelect={vi.fn()} onClose={onClose} operatorId={7} />);
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.keyDown(screen.getByTestId('ps-tpl-signed'), { key: 'Escape' });
    expect(screen.queryByTestId('ps-tpl-sheet')).toBeNull();
    expect(screen.getByTestId('ps-appearance-panel')).toBeTruthy();
    fireEvent.keyDown(screen.getByTestId('ps-appearance-panel'), { key: 'Escape' });
    expect(screen.queryByTestId('ps-appearance-panel')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('模板 第 2 便（② 版・⑤ 未保存の変更・⑨ 入らない・⑪ 庫）', () => {
  const prefsKey = 'jinwa:product-selector:prefs:kuma';
  const footer = () => screen.getByTestId('ps-footer');

  it('🔴 A 意見 N7: 錠の模板を別名で保存 → 閉じて開き直しても、印は新しい模板（同じ枠）に付いたまま', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true }, locked: true }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-saveas-0'));
    fireEvent.change(screen.getByTestId('ps-tpl-newname'), { target: { value: '朝の写し' } });
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝の写し'));
    expect(JSON.parse(storage.get(prefsKey)!)).toMatchObject({ activeTemplate: 0, activeTemplateId: 2 });
    cleanup();
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝の写し'));
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
  });

  it('🔴 ⑤ 当てた模板から変えると、釦に琥珀の点・底の帯に「N か所変わりました」。何が変わった？で中身・元に戻すで模板どおり', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    const { view } = open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    expect(footer().getAttribute('data-tpl')).toBe('clean');
    expect(screen.queryByTestId('ps-tpl-dot-0')).toBeNull();
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(screen.getByTestId('ps-tpl-dot-0')).toBeTruthy();
    expect(footer().getAttribute('data-tpl')).toBe('dirty');
    expect(screen.getByTestId('ps-tpl-bar-text').textContent).toBe('「朝」から 1 か所変わりました（未保存）');
    fireEvent.click(screen.getByTestId('ps-tpl-bar-diff'));
    expect(screen.getByTestId('ps-tpl-diff-0').textContent).toContain('★ お気に入りの列を消した');
    // Esc は「何が変わった？」だけを閉じる
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('ps-tpl-diff')).toBeNull();
    fireEvent.click(screen.getByTestId('ps-tpl-bar-revert'));
    expect(footer().getAttribute('data-tpl')).toBe('clean');
    expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_TPL_REVERT', { diffs: 1 }); // ⑬
    expect(screen.queryByTestId('ps-tpl-dot-0')).toBeNull();
    expect(view.container.querySelector('.ps-pinned')).not.toBeNull();
    expect(server.templates[0].current.versionNo).toBe(1); // 模板は変わらない
  });

  it('🔴 ⑤ 戻して同じになれば印は自動で消える。底の帯の「新しい版で保存」は保存の窓（v2）を開く', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(footer().getAttribute('data-tpl')).toBe('dirty');
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(footer().getAttribute('data-tpl')).toBe('clean');
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    fireEvent.click(screen.getByTestId('ps-tpl-bar-save'));
    expect(screen.getByTestId('ps-tpl-sheet-title').textContent).toBe('「朝」を v2 として保存');
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(server.templates[0].current.versionNo).toBe(2));
    await waitFor(() => expect(footer().getAttribute('data-tpl')).toBe('clean'));
  });

  it('🔴 ⑤ 並べ替えた札だけ琥珀の枠（最少の移動で数える）・枠の色だけで大きさは変えない', async () => {
    server.seed({ name: '朝', snapshot: { layout: { cols: [[1], [2], [3]] } } }, [1, 0, 0]);
    // 一度開いて当てる（本機に模板と 3 枠の写しができる）→ 並びを動かした状態で閉じた体にして開き直す
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    cleanup();
    storage.set(prefsKey, JSON.stringify({ ...JSON.parse(storage.get(prefsKey)!), layout: { cols: [[2], [1], [3]] } }));
    const { view } = open();
    await waitFor(() => expect(footer().getAttribute('data-tpl')).toBe('dirty'));
    expect(screen.getByTestId('ps-tpl-bar-text').textContent).toBe('「朝」から 1 か所変わりました（未保存）');
    const marked = view.container.querySelectorAll('[data-moved="1"]');
    expect(marked).toHaveLength(1);
    expect(marked[0].className).toContain('border-amber-500');
    fireEvent.click(screen.getByTestId('ps-tpl-bar-revert'));
    expect(view.container.querySelectorAll('[data-moved="1"]')).toHaveLength(0);
    expect(JSON.parse(storage.get(prefsKey)!).layout).toEqual({ cols: [[1], [2], [3]] });
  });

  it('🔴 錠の模板から変えたら、底の帯は「別名で保存」（上書きの釦を出さない）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true }, locked: true }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(screen.getByTestId('ps-tpl-bar-save').textContent).toBe('別名で保存');
    fireEvent.click(screen.getByTestId('ps-tpl-bar-save'));
    expect(screen.getByTestId('ps-tpl-newname')).toBeTruthy();
  });

  it('🔴 ⑨ 入らないときは当てた模板の釦を光らせず琥珀の枠（data-fit=noFit）。入るなら光る', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    const props = {
      prefs: { ...DEFAULT_PREFS, activeTemplate: 0, activeTemplateId: 1 }, setPrefs: vi.fn(), categories: [], dark: false, prefsKey,
    };
    const view = render(<ProductSelectorAppearance {...props} fit="noFit" />);
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('ps-tpl-0').getAttribute('data-fit')).toBe('noFit');
    view.rerender(<ProductSelectorAppearance {...props} fit="fits" />);
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('ps-tpl-0').getAttribute('data-fit')).toBeNull();
  });

  it('🔴 ⑪ 全部のテンプレートから顶の枠へ置く・もう一度押せば外す（この账号の 3 枠だけが変わる）', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    server.seed({ name: '昼', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-library-open').textContent).toBe('全部のテンプレート（2）'));
    fireEvent.click(screen.getByTestId('ps-tpl-library-open'));
    expect(screen.getByTestId('ps-lib-row-2')).toBeTruthy();
    expect(screen.getByTestId('ps-lib-chip-1-0').getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByTestId('ps-lib-chip-2-1'));
    await waitFor(() => expect(server.slots).toEqual({ slots: [1, 2, 0] }));
    expect(screen.getByTestId('ps-tpl-label-1').textContent).toBe('昼');
    expect(screen.getByTestId('ps-tpl-overlay-notice').textContent).toBe('枠 2 を「昼」にしました');
    fireEvent.click(screen.getByTestId('ps-lib-chip-2-1'));
    await waitFor(() => expect(server.slots).toEqual({ slots: [1, 0, 0] }));
    fireEvent.click(screen.getByTestId('ps-tpl-overlay-back'));
    expect(screen.queryByTestId('ps-tpl-library')).toBeNull();
  });

  it('🔴 ⑪ 錠の模板が入っている枠を替えるときは一度確かめる（やめれば替わらない・替えても錠の模板は庫に残る）', async () => {
    server.seed({ name: '朝', snapshot: {}, locked: true }, [1, 0, 0]);
    server.seed({ name: '昼', snapshot: {} }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-library-open'));
    fireEvent.click(screen.getByTestId('ps-lib-chip-2-0'));
    expect(screen.getByTestId('ps-tpl-sheet-title').textContent).toBe('枠 1 の「朝」は錠がかかっています。入れ替えますか？');
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-cancel'));
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
    fireEvent.click(screen.getByTestId('ps-lib-chip-2-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(server.slots).toEqual({ slots: [2, 0, 0] }));
    expect(screen.getByTestId('ps-lib-row-1')).toBeTruthy();
    expect(server.templates[0]).toMatchObject({ name: '朝', locked: true });
  });

  it('🔴 ② 版の一覧: 新しい版が上で「現在」・前の版は「現在と N か所」・この版に戻す＝新しい版（当てていれば画面も戻る）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    const { view } = open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    fireEvent.click(screen.getByTestId('ps-tpl-save-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(server.templates[0].current.versionNo).toBe(2));
    expect(view.container.querySelector('.ps-pinned')).toBeNull();
    fireEvent.click(screen.getByTestId('ps-tpl-hist-0'));
    await waitFor(() => expect(screen.getByTestId('ps-ver-row-1')).toBeTruthy());
    const rows = within(screen.getByTestId('ps-tpl-history')).getAllByTestId(/^ps-ver-row-/).map((r) => r.getAttribute('data-testid'));
    expect(rows).toEqual(['ps-ver-row-2', 'ps-ver-row-1']);
    expect(screen.queryByTestId('ps-ver-revert-2')).toBeNull(); // 現在の版には戻す釦が無い
    expect(screen.getByTestId('ps-ver-sub-1').textContent).toContain('現在と 1 か所ちがう');
    fireEvent.click(screen.getByTestId('ps-ver-revert-1'));
    await waitFor(() => expect(server.templates[0].current.versionNo).toBe(3));
    await waitFor(() => expect(vi.mocked(traceUsage)).toHaveBeenCalledWith('PS_TPL_RESTORE', { what: 'version', ok: true })); // ⑬
    expect(server.templates[0].current.snapshot).toEqual({ showFav: true });
    expect(view.container.querySelector('.ps-pinned')).not.toBeNull();
    expect(screen.getByTestId('ps-tpl-overlay-notice').textContent).toBe('v1 に戻しました（新しい版 v3 として保存）');
    // 変異検査 11-18: 戻した応答を一覧へ入れなくても、上の断言は緑のままだった —— 顶の釦と本機の写しも v3
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('title')).toContain('v3'));
    expect((JSON.parse(storage.get('jinwa:product-selector:templates:v1') ?? '[]') as { versionNo: number }[])[0].versionNo).toBe(3);
    await waitFor(() => expect(screen.getByTestId('ps-ver-row-3')).toBeTruthy());
    // v1 の中身は v3（現在）と同じ ——「0 か所ちがう」と書かない
    expect(screen.getByTestId('ps-ver-sub-1').textContent).toContain('現在と同じ');
    expect(screen.getByTestId('ps-ver-sub-1').textContent).not.toContain('0 か所');
    // 後端の備考「v1 へ戻す」（日本語固定）は画面の言語の文で出す
    expect(screen.getByTestId('ps-ver-sub-3').textContent).toContain('v1 へ戻す');
    act(() => useLayoutStore.setState({ locale: 'zh-CN' } as never));
    expect(screen.getByTestId('ps-ver-sub-3').textContent).toContain('回到 v1');
    expect(screen.getByTestId('ps-ver-sub-3').textContent).not.toContain('へ戻す');
  });

  it('🔴 ② 戻す応答が返る前に別の模板へ切り替えたら、戻した中身を今の模板へ書かない（Codex P2）', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 2, 0]);
    server.seed({ name: '昼', snapshot: {} }, [1, 2, 0]);
    server.hist[1] = [{ versionNo: 1, snapshot: { showFav: true } }];
    server.templates[0].current = { versionNo: 2, snapshot: {} };
    const { view } = open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-hist-0'));
    await waitFor(() => expect(screen.getByTestId('ps-ver-revert-1')).toBeTruthy());
    let release!: () => void;
    server.revertGate = new Promise<void>((r) => { release = r; });
    fireEvent.click(screen.getByTestId('ps-ver-revert-1'));
    fireEvent.click(screen.getByTestId('ps-tpl-1'));
    expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed')).toBe('true');
    await act(async () => { release(); });
    await waitFor(() => expect(server.templates[0].current.versionNo).toBe(3));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-overlay-notice').textContent).toBe('v1 に戻しました（新しい版 v3 として保存）'));
    expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed'), '印は昼のまま').toBe('true');
    expect(view.container.querySelector('.ps-pinned'), '朝の v1（★列あり）を昼の画面へ書いていない').toBeNull();
  });

  it('🔴 ⑬ 戻す応答が返る前に別の伝票へ移っても、記録は押した伝票の軌跡へ（Codex P2）', async () => {
    vi.mocked(traceUsage).mockClear();
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    server.hist[1] = [{ versionNo: 1, snapshot: { showFav: true } }];
    server.templates[0].current = { versionNo: 2, snapshot: {} };
    const view = render(<ProductSelector products={products} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabA#1" />);
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-hist-0'));
    await waitFor(() => expect(screen.getByTestId('ps-ver-revert-1')).toBeTruthy());
    let release!: () => void;
    server.revertGate = new Promise<void>((r) => { release = r; });
    fireEvent.click(screen.getByTestId('ps-ver-revert-1'));
    view.rerender(<ProductSelector products={products} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabB#2" />);
    await act(async () => { release(); });
    await waitFor(() => expect(server.templates[0].current.versionNo).toBe(3));
    await waitFor(() => expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_TPL_RESTORE')).toEqual([['PS_TPL_RESTORE', { what: 'version', ok: true }, 'tabA#1']]));
  });

  it('🔴 ⑬ 回収箱から戻す応答が返る前に別の伝票へ移っても、記録は押した伝票の軌跡へ（Codex P2）', async () => {
    vi.mocked(traceUsage).mockClear();
    const view = render(<ProductSelector products={products} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabA#1" />);
    fireEvent.click(screen.getByTestId('ps-tpl-1'));
    fireEvent.click(screen.getByTestId('ps-tpl-save-1'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByTestId('ps-tpl-clear-1'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-restore-1')).toBeTruthy());
    let release!: () => void;
    server.restoreGate = new Promise<void>((r) => { release = r; });
    fireEvent.click(screen.getByTestId('ps-tpl-restore-1'));
    view.rerender(<ProductSelector products={products} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabB#2" />);
    await act(async () => { release(); });
    await waitFor(() => expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_TPL_RESTORE')).toEqual([['PS_TPL_RESTORE', { what: 'trash', ok: true }, 'tabA#1']]));
  });

  it('⑬ 版を戻すのが失敗したら ok:false と記録する（成功と数えない・A 審査 T10）', async () => {
    vi.mocked(traceUsage).mockClear();
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    server.hist[1] = [{ versionNo: 1, snapshot: { showFav: true } }];
    server.templates[0].current = { versionNo: 2, snapshot: {} };
    render(<ProductSelector products={products} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabA#1" />);
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-tpl-hist-0'));
    await waitFor(() => expect(screen.getByTestId('ps-ver-revert-1')).toBeTruthy());
    let fail!: () => void;
    server.revertGate = new Promise<void>((_, rej) => { fail = () => rej(Object.assign(new Error('Network Error'), { request: {} })); });
    fireEvent.click(screen.getByTestId('ps-ver-revert-1'));
    await act(async () => { fail(); });
    await waitFor(() => expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_TPL_RESTORE')).toEqual([['PS_TPL_RESTORE', { what: 'version', ok: false }, 'tabA#1']]));
    expect(server.templates[0].current.versionNo).toBe(2);
  });

  it('⑬ 回収箱から戻すのが失敗したら ok:false と記録する（成功と数えない・A 審査 T9）', async () => {
    vi.mocked(traceUsage).mockClear();
    render(<ProductSelector products={products} onSelect={vi.fn()} onClose={vi.fn()} operatorId={7} traceKey="tabA#1" />);
    fireEvent.click(screen.getByTestId('ps-tpl-1'));
    fireEvent.click(screen.getByTestId('ps-tpl-save-1'));
    fireEvent.click(screen.getByTestId('ps-tpl-sheet-ok'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-1').getAttribute('aria-pressed')).toBe('true'));
    fireEvent.click(screen.getByTestId('ps-tpl-clear-1'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-restore-1')).toBeTruthy());
    let fail!: () => void;
    server.restoreGate = new Promise<void>((_, rej) => { fail = () => rej(Object.assign(new Error('Network Error'), { request: {} })); });
    fireEvent.click(screen.getByTestId('ps-tpl-restore-1'));
    await act(async () => { fail(); });
    await waitFor(() => expect(vi.mocked(traceUsage).mock.calls.filter((c) => c[0] === 'PS_TPL_RESTORE')).toEqual([['PS_TPL_RESTORE', { what: 'trash', ok: false }, 'tabA#1']]));
    expect(server.templates[0].deletedAt).toBeTruthy(); // 回収箱に残ったまま
  });

  it('🔴 ⑪ 枠の書き込みが失敗したら、画面と本機の写しの 3 枠を元に戻す（Codex P2）', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    server.seed({ name: '昼', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    const before = new Map(storage);
    fireEvent.click(screen.getByTestId('ps-tpl-library-open'));
    server.slotsPutFails = true;
    fireEvent.click(screen.getByTestId('ps-lib-chip-2-0'));
    await waitFor(() => expect(screen.getByTestId('ps-tpl-overlay-notice').textContent).not.toBe(''));
    expect(server.slots).toEqual({ slots: [1, 0, 0] });
    expect(screen.getByTestId('ps-lib-chip-1-0').getAttribute('aria-pressed'), '枠 1 は朝のまま').toBe('true');
    expect(screen.getByTestId('ps-lib-chip-2-0').getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByTestId('ps-tpl-overlay-back'));
    expect(screen.getByTestId('ps-tpl-label-0').textContent).toBe('朝');
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed'), '印も朝のまま').toBe('true');
    const slotKeys = [...before.keys()].filter((k) => k.startsWith('jinwa:product-selector:tpl-slots:'));
    expect(slotKeys.length, '3 枠の写しが在る（母数）').toBe(1);
    for (const k of slotKeys) expect(storage.get(k), `本機の写し ${k}`).toBe(before.get(k));
  });

  it('② 錠の模板の版は見るだけ（戻す釦を出さない）', async () => {
    server.seed({ name: '朝', snapshot: {}, locked: true }, [1, 0, 0]);
    server.hist[1] = [];
    server.templates[0].current = { versionNo: 2, snapshot: { showFav: true } };
    server.hist[1].push({ versionNo: 1, snapshot: {} });
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-hist-0')).toBeTruthy());
    fireEvent.click(screen.getByTestId('ps-tpl-hist-0'));
    await waitFor(() => expect(screen.getByTestId('ps-ver-row-1')).toBeTruthy());
    expect(screen.queryByTestId('ps-ver-revert-1')).toBeNull();
    expect(screen.getByTestId('ps-tpl-history').textContent).toContain('錠がかかっているので戻せません');
  });

  it('🔴 裁定 234: 快捷键で 元に戻す・違いを見る・全部のテンプレート（既定キーなし）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    const key = (detail: string) => act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail })); });
    key('psTplDiff');
    expect(screen.getByTestId('ps-tpl-diff')).toBeTruthy();
    key('psTplRevert');
    expect(footer().getAttribute('data-tpl')).toBe('clean');
    key('psTplLibrary');
    expect(screen.getByTestId('ps-tpl-library')).toBeTruthy();
  });

  // 変異検査 11-18: 「違いが無いときは効かない」を外しても上の例は緑のままだった
  it('🔴 裁定 234: 違いが無いときの「違いを見る」は何もしない（後で変えたときに違いの窓が勝手に開かない）', async () => {
    server.seed({ name: '朝', snapshot: { showFav: true } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    togglePanel();
    expect(footer().getAttribute('data-tpl')).toBe('clean');
    act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'psTplDiff' })); });
    expect(screen.queryByTestId('ps-tpl-diff')).toBeNull();
    fireEvent.click(screen.getByTestId('ps-toggle-showFav'));
    expect(footer().getAttribute('data-tpl')).toBe('dirty');
    expect(screen.queryByTestId('ps-tpl-diff'), '押していないのに違いの窓が開く').toBeNull();
  });
});

describe('模板 第 2 便 A の追いテスト（#1608 非阻断 ①〜④）', () => {
  const prefsKey = 'jinwa:product-selector:prefs:kuma';
  const footer = () => screen.getByTestId('ps-footer');
  const stored = () => JSON.parse(storage.get(prefsKey)!);

  it('🔴 ① 当てている模板の枠を庫で空けたら印を外す（閉じて開き直しても光らない）', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    expect(stored()).toMatchObject({ activeTemplate: 0, activeTemplateId: 1 });
    fireEvent.click(screen.getByTestId('ps-tpl-library-open'));
    fireEvent.click(screen.getByTestId('ps-lib-chip-1-0'));
    await waitFor(() => expect(server.slots).toEqual({ slots: [0, 0, 0] }));
    await waitFor(() => expect(stored()).toMatchObject({ activeTemplate: null, activeTemplateId: null }));
  });

  it('🔴 ① 当てている模板の枠を別の模板に替えたら印を外す（替えた先の模板を「当てている」にしない）', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    server.seed({ name: '昼', snapshot: { showFav: true } }, [1, 0, 0]);
    const { view } = open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    fireEvent.click(screen.getByTestId('ps-tpl-library-open'));
    fireEvent.click(screen.getByTestId('ps-lib-chip-2-0'));
    await waitFor(() => expect(server.slots).toEqual({ slots: [2, 0, 0] }));
    await waitFor(() => expect(stored()).toMatchObject({ activeTemplate: null, activeTemplateId: null }));
    fireEvent.click(screen.getByTestId('ps-tpl-overlay-back'));
    expect(screen.getByTestId('ps-tpl-0').getAttribute('aria-pressed')).toBe('false');
    expect(view.container.querySelector('.ps-pinned'), '昼の中身は当てていない').toBeNull();
  });

  it('🔴 ② 動いた札の琥珀の枠は格子の札だけ。★列（お気に入り）の同じ品目の札には付けない', async () => {
    // 鉄くず(1) はお気に入り。模板 [[1],[2],[3]] → 今 [[2],[1],[3]] で動いた札＝鉄くず
    server.seed({ name: '朝', snapshot: { showFav: true, layout: { cols: [[1], [2], [3]] } } }, [1, 0, 0]);
    open();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    cleanup();
    storage.set(prefsKey, JSON.stringify({ ...stored(), layout: { cols: [[2], [1], [3]] } }));
    const { view } = open();
    await waitFor(() => expect(footer().getAttribute('data-tpl')).toBe('dirty'));
    const pinned = view.container.querySelector('.ps-pinned');
    expect(pinned, '★列が出ている（母数）').not.toBeNull();
    expect(pinned!.querySelectorAll('.ps-tile').length, '★列に鉄くずの札が在る').toBeGreaterThan(0);
    const marked = [...view.container.querySelectorAll<HTMLElement>('[data-moved="1"]')];
    expect(marked).toHaveLength(1);
    expect(marked[0].dataset.productId).toBe('1');
    expect(pinned!.querySelectorAll('[data-moved="1"]')).toHaveLength(0);
  });

  it('🔴 ③ 自動の並びが測れていない間は、手の配置の模板と「自動」を札ごとに比べない（1 か所＝並び方が違う、とだけ数える）', async () => {
    // jsdom は幅 0 ＝測れない。測る前の自動（1 列に全部）と比べると、札ごとの嘘の移動が数えられる
    server.seed({ name: '朝', snapshot: { layout: { cols: [[3], [2], [1]] } } }, [1, 0, 0]);
    open();
    togglePanel();
    await waitFor(() => expect(screen.getByTestId('ps-tpl-0').getAttribute('data-state')).toBe('ok'));
    fireEvent.click(screen.getByTestId('ps-tpl-0'));
    fireEvent.click(screen.getByTestId('ps-layout-reset'));
    await waitFor(() => expect(footer().getAttribute('data-tpl')).toBe('dirty'));
    expect(screen.getByTestId('ps-tpl-bar-text').textContent).toBe('「朝」から 1 か所変わりました（未保存）');
    expect(document.querySelectorAll('[data-moved="1"]')).toHaveLength(0);
  });

  it('🔴 ④ 枠の書き込みが落ちても、その間に別の書き込みが枠を替えていれば元へ戻さない（後の成功を潰さない）', async () => {
    server.seed({ name: '朝', snapshot: {} }, [1, 0, 0]);
    server.seed({ name: '昼', snapshot: {} }, [1, 0, 0]);
    const { result } = renderHook(() => useProductSelectorTemplates({ prefsKey, legacy: DEFAULT_PREFS.templates }));
    await waitFor(() => expect(result.current.views[0].kind).toBe('ok'));
    let failFirst!: () => void;
    const held = new Promise<void>((_, rej) => { failFirst = () => rej(Object.assign(new Error('Network Error'), { request: {} })); });
    let calls = 0;
    server.putHook = () => { calls += 1; return calls === 1 ? held : Promise.resolve(); };
    let first!: Promise<boolean>;
    act(() => { first = result.current.actions.assignSlot(1, 2); });
    await act(async () => { expect(await result.current.actions.assignSlot(2, 2)).toBe(true); });
    expect(server.slots).toEqual({ slots: [1, 2, 2] });
    await act(async () => { failFirst(); expect(await first).toBe(false); });
    expect(result.current.views.map((v) => v.kind), '後の書き込み（枠 3）が残る').toEqual(['ok', 'ok', 'ok']);
    expect(JSON.parse(storage.get('jinwa:product-selector:tpl-slots:kuma')!)).toEqual({ slots: [1, 2, 2] });
  });
});
