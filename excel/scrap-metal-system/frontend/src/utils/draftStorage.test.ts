import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import type { DraftData, SlipTabState } from '../types';

/**
 * このリポジトリの Vitest は node 環境で走る（他のテストは全て純関数）。
 * jsdom を足すためだけに依存を増やしたくないので、localStorage の最小実装を置く。
 * import より前に立てないと draftStorage 側の評価で落ちるので、動的 import にしている。
 */
const store = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

const { saveDraft, loadDraft, clearDraft, DRAFT_EPOCH } = await import('./draftStorage');

const KEY = 'slip-draft-tabs';

/** 保存済みの伝票に紐付いたタブ（= サーバ上の伝票への参照を持つ状態） */
function savedTab(slipId: number, version: number): SlipTabState {
  return { savedSlipId: slipId, savedSlipVersion: version } as unknown as SlipTabState;
}

function draft(tabs: SlipTabState[] = [savedTab(1, 0)]): DraftData {
  return { tabs, activeTabId: 't1', savedAt: 0 };
}

describe('下書きの保存と復元', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it('保存したものを読み戻せる', () => {
    saveDraft(draft());
    const back = loadDraft();
    expect(back).not.toBeNull();
    expect(back!.tabs).toHaveLength(1);
    expect(back!.activeTabId).toBe('t1');
  });

  it('何も保存していなければ null', () => {
    expect(loadDraft()).toBeNull();
  });

  it('clearDraft で消える', () => {
    saveDraft(draft());
    clearDraft();
    expect(loadDraft()).toBeNull();
  });

  it('24時間を過ぎた下書きは捨てる', () => {
    saveDraft(draft());
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 25 * 60 * 60 * 1000);
    expect(loadDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('壊れた JSON でも例外を投げない', () => {
    localStorage.setItem(KEY, '{壊れている');
    expect(loadDraft()).toBeNull();
  });
});

describe('伝票 id 振り直し（リセット）を跨いだ下書きを弾く', () => {
  beforeEach(() => localStorage.clear());

  it('世代が違う下書きは読み込まずに消す', () => {
    // リセット前に保存された下書き（世代が古い）を模す
    const stale = { ...draft([savedTab(1, 0)]), savedAt: Date.now(), epoch: 0 };
    localStorage.setItem(KEY, JSON.stringify(stale));

    // savedSlipId=1 はリセット後に切った最初の伝票を指してしまう。読み込ませない
    expect(loadDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('直前の世代（epoch=1）の下書きも弾く — 2026-09-01 のアーカイブ対策', () => {
    // 2026-08-07 に DRAFT_EPOCH を入れてから 9/1 のアーカイブまでの 3 週間に
    // 各端末で保存された下書きは epoch=1 を持っている。アーカイブで slips が
    // RESTART IDENTITY され id が 1 から振り直されたので、これらの savedSlipId は
    // 新しい伝票を指しうる。世代を 2 へ上げて確実に捨てる。
    const prevGen = { ...draft([savedTab(1, 0)]), savedAt: Date.now(), epoch: 1 };
    localStorage.setItem(KEY, JSON.stringify(prevGen));

    expect(loadDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('現行世代の下書きは読める（世代を上げても通常運転は壊れない）', () => {
    saveDraft(draft([savedTab(1, 0)]));
    const back = loadDraft();
    expect(back).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(KEY)!).epoch).toBe(DRAFT_EPOCH);
  });

  it('世代を持たない下書き（導入前）も捨てる — リセットを跨いでいない保証が無い', () => {
    const legacy = { tabs: [savedTab(1, 0)], activeTabId: 't1', savedAt: Date.now() };
    localStorage.setItem(KEY, JSON.stringify(legacy));

    expect(loadDraft()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('現世代の下書きは通常どおり復元される', () => {
    saveDraft(draft([savedTab(42, 3)]));
    const back = loadDraft();
    expect(back).not.toBeNull();
    expect((back!.tabs[0] as unknown as { savedSlipId: number }).savedSlipId).toBe(42);
  });

  it('保存時には必ず世代が入る（入れ忘れると次回まるごと捨てられる）', () => {
    saveDraft(draft());
    const raw = JSON.parse(localStorage.getItem(KEY)!);
    expect(raw.epoch).toBeTypeOf('number');
  });

  /**
   * 2026-08-08 大王がスマホで踏んだ事故:
   * 品名欄に触れると商品選択が開き、閉じずに離れるとその状態ごと保存され、
   * 以後そのタブを開くたびに商品選択の画面から始まる（開くたび再現するので自力で抜けられない）。
   */
  describe('画面の一時状態は保存も復元もしない', () => {
    /** 画面を開いたまま離脱した瞬間のタブ */
    function tabWithOpenUi(): SlipTabState {
      return {
        savedSlipId: null, savedSlipVersion: null,
        showProductSelector: 0,   // 商品選択が開いている
        showPrint: true,          // 印刷ダイアログが開いている
        saving: true,             // 保存中のまま
        hasError: true, errorMessage: '前回の失敗',
        autoSaveStatus: 'saving',
        plateNo: '8809',          // ← 入力内容は残らなければならない
      } as unknown as SlipTabState;
    }

    it('保存時に一時状態を落とす（localStorage を汚さない）', () => {
      saveDraft(draft([tabWithOpenUi()]));
      const raw = JSON.parse(localStorage.getItem(KEY)!);
      expect(raw.tabs[0].showProductSelector).toBeNull();
      expect(raw.tabs[0].showPrint).toBe(false);
      expect(raw.tabs[0].saving).toBe(false);
      expect(raw.tabs[0].hasError).toBe(false);
      expect(raw.tabs[0].autoSaveStatus).toBe('idle');
    });

    it('入力内容は落とさない（狙うのは一時状態だけ）', () => {
      saveDraft(draft([tabWithOpenUi()]));
      const back = loadDraft()!;
      expect((back.tabs[0] as unknown as { plateNo: string }).plateNo).toBe('8809');
    });

    it('既に汚れて保存されている端末は、復元時に自己修復する', () => {
      // 修正前のコードが書いた localStorage を直接置く（大王のスマホの状態）
      localStorage.setItem(KEY, JSON.stringify({
        tabs: [{ showProductSelector: 0, showPrint: true, plateNo: '8809' }],
        activeTabId: 't1', savedAt: Date.now(), epoch: DRAFT_EPOCH,
      }));

      const back = loadDraft()!;
      const t = back.tabs[0] as unknown as
        { showProductSelector: number | null; showPrint: boolean; plateNo: string };
      expect(t.showProductSelector).toBeNull();
      expect(t.showPrint).toBe(false);
      expect(t.plateNo).toBe('8809'); // 入力は保つ
    });
  });
});
