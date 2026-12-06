/**
 * 入力の記録 — ストアと、伝票ストアへの一点掛け。
 *
 * <p><b>なぜ subscribe 1 箇所なのか。</b> `useSlipTabStore` には内容を書き換える口が
 * 20 個ある。1 つずつ包むと、21 個目が増えたときに必ず忘れる。
 * しかも `updateTabFields` は「クリア」にも「保存応答の書き戻し」にも使われるので、
 * <b>呼び出し口では区別できない</b>。差分で見れば区別する必要が無い —
 * 除外したいものは全部「投影に入れない欄」で落ちる。</p>
 *
 * <p>⚠️ <b>`useSlipTabStore.ts` は 1 行も変更しない。</b></p>
 */

import { create } from 'zustand';
import { toast } from 'sonner';
import { tNow } from '../utils/tNow';
import { useSlipTabStore } from './useSlipTabStore';
import { getVisualState, isLockedVisualState } from '../utils/slipTabState';
import {
  appendEdit, diffTabContent, findRedoTarget, findUndoTarget,
  buildSafeUndoPatch, buildSafeRedoPatch, pruneEdits,
  type EditKind, type RestorePatch, type SlipEdit,
} from '../utils/slipEditLog';
import { loadEditLog, persistEditLog } from '../utils/slipEditLogStorage';

/** 記録の書き出しを待つ間隔。破壊的操作はこれを待たず同期で書く */
const PERSIST_DEBOUNCE_MS = 1000;

/** 破壊の宣言が有効な時間。これを過ぎたら「宣言し忘れ」として捨てる（別の操作に付かないように） */
const KIND_TTL_MS = 250;

/** 新しい伝票を始める＝タブの世代が変わる操作 */
const GENERATION_BUMPING: ReadonlySet<EditKind> = new Set(['clear', 'tab-reset', 'complete']);

/** 記録そのものを残さない宣言（内容の消失ではないため） */
const NOT_RECORDED: ReadonlySet<EditKind> = new Set(['draft-restore']);

// ─────────────────────────────────────────────────────────────
//  モジュール状態（state に置くと再描画を誘発するだけで益が無い）
// ─────────────────────────────────────────────────────────────

/** 取り消し/やり直しで自分が書いた分を記録しないためのゲート */
let applying = false;
let pendingKind: { kind: EditKind; at: number } | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * 次に起きる伝票ストアの変更が「何をしたのか」を宣言する。破壊の<b>直前</b>に呼ぶ。
 *
 * <p>⚠️ <b>忘れても記録自体は落ちない</b> — ラベルが汎用になるだけ。
 * この関数は fail-safe であること（記録の可否をこれに依存させない）。</p>
 */
export function markNextChange(kind: EditKind): void {
  pendingKind = { kind, at: Date.now() };
}

function takeKind(now: number): EditKind | undefined {
  if (!pendingKind) return undefined;
  const { kind, at } = pendingKind;
  pendingKind = null;
  return now - at <= KIND_TTL_MS ? kind : undefined;
}

// ─────────────────────────────────────────────────────────────
//  ストア
// ─────────────────────────────────────────────────────────────

export type EditLogHealth = 'ok' | 'quota' | 'unavailable';

interface SlipEditLogStore {
  edits: SlipEdit[];
  nextId: number;
  /** タブ id → 世代（`resetTabToNew` が同じ id を使い回すので必要） */
  generations: Record<string, number>;
  /** 記録が書けているか。⚠️ 沈黙が最大の敵なので状態として持つ */
  health: EditLogHealth;
  hydrated: boolean;

  hydrate: () => void;
  record: (incoming: SlipEdit[], kind: EditKind | undefined) => void;
  undo: (tabId: string) => SlipEdit | null;
  redo: (tabId: string) => SlipEdit | null;
  restoreById: (editId: number, targetTabId: string) => SlipEdit | null;
  clearLog: () => void;
  /** テスト用。永続化を挟まずに状態だけ戻す */
  _reset: () => void;
}

export const useSlipEditLogStore = create<SlipEditLogStore>((set, get) => {

  function flush(immediate: boolean) {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    const write = () => {
      const { edits, nextId } = get();
      const r = persistEditLog({ epoch: 1, nextId, edits });
      if (!r.ok) {
        set({ health: r.reason });
        toast.error(
          r.reason === 'quota'
            ? '入力の記録が保存できません（保存領域が一杯です）'
            : '入力の記録が保存できません（この端末では保存できない設定です）',
          { id: 'edit-log-storage', duration: 10000 },
        );
      } else if (get().health !== 'ok') {
        set({ health: 'ok' });
      }
    };
    if (immediate) write();
    else persistTimer = setTimeout(write, PERSIST_DEBOUNCE_MS);
  }

  /**
   * 記録した内容を伝票ストアへ書き戻す。この間の set() は記録しない。
   *
   * <p>⚠️ <b>錠はここに置く。画面ではない。</b> 一覧は確定済みのとき復元ボタンを
   * 描かないが、<b>それだけが錠だと JSX をいじった日に黙って外れる</b>
   * （統括窓の査読 2026-08-16）。しかも書き戻しの入口は3つ（Ctrl+Z / やり直し /
   * 一覧からの復元）あり、うち Ctrl+Z は<b>キー1つで届く</b>。
   * 印刷済＝その場で現金を渡し終えた伝票なので、これは金の話。</p>
   *
   * <p>判定は既存の {@link isLockedVisualState} をそのまま使う — 新しい判定を作らない
   * （かつて判定が2箇所に割れて印刷済のロックが外れた事故がある）。</p>
   *
   * @returns 書き戻せたら true。錠が掛かっている / タブが無いときは false
   */
  function apply(tabId: string, patch: RestorePatch): boolean {
    const s = useSlipTabStore.getState();
    const tab = s.tabs.find(t => t.id === tabId);
    if (!tab) return false;
    if (isLockedVisualState(getVisualState(tab))) return false;
    applying = true;
    try {
      if (Object.keys(patch.fields).length > 0) s.updateTabFields(tabId, patch.fields);
      for (const { row, changes } of patch.items) s.updateTabItem(tabId, row, changes);
    } finally {
      applying = false;
    }
    return true;
  }

  /** その記録が、同じタブ・同じ世代の中で最新か（下書きの紐付けを戻してよいかの判定） */
  function isLatestInGeneration(edit: SlipEdit): boolean {
    const same = get().edits.filter(e => e.tabId === edit.tabId && e.generation === edit.generation);
    return same[same.length - 1]?.id === edit.id;
  }

  return {
    edits: [],
    nextId: 1,
    generations: {},
    health: 'ok',
    hydrated: false,

    hydrate: () => {
      if (get().hydrated) return;
      const log = loadEditLog();
      // 世代は保存しない（再読込のたびに 0 から数え直して構わない）が、
      // 既存の記録より必ず大きい値から始めないと、古い記録と合流してしまう
      const generations: Record<string, number> = {};
      for (const e of log.edits) {
        generations[e.tabId] = Math.max(generations[e.tabId] ?? 0, e.generation + 1);
      }
      set({ edits: log.edits, nextId: log.nextId, generations, hydrated: true });
    },

    record: (incoming, kind) => {
      if (kind && NOT_RECORDED.has(kind)) return;
      if (incoming.length === 0) return;
      const destructive = incoming.some(e => e.changes.length > 1 || !!e.kind);
      set(state => {
        let edits = state.edits;
        for (const e of incoming) edits = appendEdit(edits, e);
        const generations = { ...state.generations };
        if (kind && GENERATION_BUMPING.has(kind)) {
          for (const e of incoming) generations[e.tabId] = (generations[e.tabId] ?? 0) + 1;
        }
        return {
          edits,
          nextId: Math.max(state.nextId, ...incoming.map(e => e.id + 1)),
          generations,
        };
      });
      // ⚠️ 破壊は同期で書く。1秒待つと `slip-draft-tabs` の
      //    デバウンスが空の内容で先に上書きし、消えたものがどこにも残らない
      flush(destructive);
    },

    undo: (tabId) => {
      const target = findUndoTarget(get().edits, tabId);
      if (!target) return null;
      const tab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!tab) return null;
      const patch = buildSafeUndoPatch(target, tab, { isLatestInGeneration: isLatestInGeneration(target) });
      if (!patch) {
        toast.error(tNow('slipEditLog.undoUnsafe'));
        return null;
      }
      // 錠が掛かっていたら「取り消した」ことにしない（記録の状態も動かさない）
      if (!apply(tabId, patch)) return null;
      set(state => ({ edits: state.edits.map(e => (e.id === target.id ? { ...e, undone: true } : e)) }));
      flush(true);
      return target;
    },

    redo: (tabId) => {
      const target = findRedoTarget(get().edits, tabId);
      if (!target) return null;
      const tab = useSlipTabStore.getState().tabs.find(t => t.id === tabId);
      if (!tab) return null;
      const patch = buildSafeRedoPatch(target, tab);
      if (!patch) {
        toast.error(tNow('slipEditLog.redoUnsafe'));
        return null;
      }
      if (!apply(tabId, patch)) return null;
      set(state => ({
        edits: state.edits.map(e => {
          if (e.id !== target.id) return e;
          const { undone: _undone, ...rest } = e;
          return rest;
        }),
      }));
      flush(true);
      return target;
    },

    restoreById: (editId, targetTabId) => {
      const target = get().edits.find(e => e.id === editId);
      if (!target) return null;
      const tab = useSlipTabStore.getState().tabs.find(t => t.id === targetTabId);
      if (!tab) return null;
      const patch = buildSafeUndoPatch(target, tab);
      if (!patch) {
        toast.error(tNow('slipEditLog.restoreUnsafe'));
        return null;
      }
      // 一覧からの復元は「古い記録」なので、下書きの紐付けは絶対に戻さない
      if (!apply(targetTabId, patch)) return null;
      return target;
    },

    clearLog: () => {
      set({ edits: [], nextId: 1, generations: {} });
      flush(true);
    },

    _reset: () => {
      if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
      pendingKind = null;
      applying = false;
      set({ edits: [], nextId: 1, generations: {}, health: 'ok', hydrated: false });
    },
  };
});

// ─────────────────────────────────────────────────────────────
//  一点掛け
// ─────────────────────────────────────────────────────────────

/**
 * 伝票ストアの変更を記録し始める。<b>App のマウントで 1 回だけ</b>呼ぶ。
 *
 * <p>`NewSlip` ではなく `App` で呼ぶのは、取引履歴から `addTabFromSlip` される時に
 * `NewSlip` がまだマウントされていないことがあるため。</p>
 *
 * <p>import の副作用にはしない — テストで勝手に張られると困る。</p>
 */
export function startEditLogRecording(): () => void {
  const store = useSlipEditLogStore.getState();
  store.hydrate();

  return useSlipTabStore.subscribe((next, prev) => {
    // 自分が書き戻した分（取り消し/やり直し）は記録しない
    if (applying) return;
    // activeTabId や pendingPrefill だけの set() を即抜け（打鍵ごとに走るので最初に置く）
    if (prev.tabs === next.tabs) return;

    const now = Date.now();
    const kind = takeKind(now);
    const s = useSlipEditLogStore.getState();
    const incoming = diffTabContent(prev.tabs, next.tabs, {
      at: now,
      nextId: s.nextId,
      kind,
      generationOf: (tabId) => s.generations[tabId] ?? 0,
    });
    s.record(incoming, kind);
  });
}

/** 期限切れを落とす（起動時と、日をまたいだときに呼ぶ想定） */
export function pruneEditLogNow(now: number = Date.now()): void {
  useSlipEditLogStore.setState(state => ({ edits: pruneEdits(state.edits, now) }));
}
