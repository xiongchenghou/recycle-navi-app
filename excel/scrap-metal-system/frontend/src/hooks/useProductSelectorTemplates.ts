import { useCallback, useEffect, useRef, useState } from 'react';
import { productSelectorTemplatesApi as api } from '../api/productSelectorTemplates';
import { uiPrefsApi } from '../api/uiPrefs';
import { traceUsage, type UsageMilestone } from '../utils/pcTrace/usageTrace';
import type { PrefTemplate, TemplateData } from '../utils/productSelectorPrefs';
import { versionsOf, type TemplateVersion } from '../utils/productSelectorTemplateDiff';
import {
  TPL_SLOTS_PREF_KEY, TPL_SLOT_COUNT, hasImported, legacyImportPlan, markImported, normalizeTemplate, normalizeTemplates, parseSlots,
  readSignedName, readSlotsCache, readTemplateCache, saveMetaOf, slotViews, slotsAfterImport, slotsWire, snapshotOf, templateFailureOf,
  upsertTemplate, withSlot, writeSignedName, writeSlotsCache, writeTemplateCache,
  type ServerTemplate, type SlotView, type TemplateFailure,
} from '../utils/productSelectorTemplates';

/**
 * 商品選択の模板をサーバーで持つ（裁定 201〔仮番〕第 2 期 第 1 便）。送る・待つ・写しを書くはここ、判断は utils/productSelectorTemplates.ts。
 *
 * <p>開いたら本機の写しをすぐ出し（ネットを待たない）、裏でサーバーを読み直す。読めなければ写しのまま「写しです」と言う。
 * 初回（電脳×账号ごと）だけ旧い localStorage の模板を取り込む —— 画面は変えない・錠はかけない・同じ中身は作らない。</p>
 */
export type TemplateSource = 'loading' | 'cache' | 'online' | 'offline';

export type TemplateNotice =
  | { kind: 'saved'; versionNo: number; name: string }
  | { kind: 'unchanged'; versionNo: number }
  | { kind: 'renamed' }
  | { kind: 'locked' }
  | { kind: 'unlocked' }
  /** 回収箱へ入れた（8 秒は「元に戻す」を出す） */
  | { kind: 'trashed'; id: number; slot: number; name: string }
  | { kind: 'restored'; name: string }
  /** 旧い版の中身で新しい版を作った（② この版に戻す） */
  | { kind: 'reverted'; from: number; versionNo: number }
  /** 顶の枠を替えた（⑪ 庫から選ぶ）。id null＝枠を空けた */
  | { kind: 'slotSet'; slot: number; name: string | null }
  | { kind: 'unreadable' }
  | { kind: 'failed'; why: TemplateFailure };

/** 回収箱へ入れた後に「元に戻す」を出しておく長さ（草稿 ③「8 秒の元に戻す」） */
export const TRASH_UNDO_MS = 8000;

interface Options {
  prefsKey: string;
  /** 旧い localStorage の 3 枠（取り込み用・初回だけ読む） */
  legacy: readonly (PrefTemplate | null)[];
  /** ⑬ 開単の軌跡の鍵（商品選択を開いた伝票）。無ければ今見えているタブ */
  traceKey?: string;
}

/** ⑬ 押した時に決めた鍵の軌跡へ書く（応答までにタブを替えられても元の伝票へ・Codex P2）。鍵が無ければ今のタブ */
export function traceUsageAt(key: string | undefined, name: UsageMilestone, meta: Record<string, string | number | boolean>): void {
  if (key === undefined) traceUsage(name, meta);
  else traceUsage(name, meta, key);
}

export interface TemplateActions {
  /** 枠の模板へ新しい版を保存（空の枠なら新しい模板を作ってその枠に置く） */
  save: (slot: number, data: TemplateData, signedName: string) => Promise<ServerTemplate | null>;
  /** 別名で保存＝新しい模板を作ってこの枠に置く（もとの模板は消えず、錠もそのまま） */
  saveAs: (slot: number, name: string, data: TemplateData, signedName: string) => Promise<ServerTemplate | null>;
  rename: (slot: number, name: string) => Promise<void>;
  setLocked: (slot: number, locked: boolean) => Promise<void>;
  trash: (slot: number) => Promise<void>;
  restore: (id: number) => Promise<void>;
  /** ⑪ 顶の枠に庫の模板を置く（null で空ける）。この账号の 3 枠だけが変わる */
  assignSlot: (slot: number, id: number | null) => Promise<boolean>;
  /** ② 版の一覧（新しい版が上）。読めなければ null（言い分けは知らせに出す） */
  loadVersions: (id: number) => Promise<TemplateVersion[] | null>;
  /** ② その版に戻す＝新しい版として足す（錠なら断られる） */
  revert: (id: number, versionNo: number) => Promise<ServerTemplate | null>;
  dismissNotice: () => void;
}

export type ProductSelectorTemplates = ReturnType<typeof useProductSelectorTemplates>;

export function useProductSelectorTemplates({ prefsKey, legacy, traceKey }: Options) {
  const traceKeyRef = useRef(traceKey);
  traceKeyRef.current = traceKey;
  const [list, setList] = useState<ServerTemplate[]>(() => readTemplateCache() ?? []);
  const [slots, setSlots] = useState<(number | null)[]>(() => readSlotsCache(prefsKey) ?? Array.from({ length: TPL_SLOT_COUNT }, () => null));
  const [source, setSource] = useState<TemplateSource>(() => (readTemplateCache() ? 'cache' : 'loading'));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<TemplateNotice | null>(null);
  const legacyRef = useRef(legacy);
  const listRef = useRef(list);
  listRef.current = list;
  const slotsRef = useRef(slots);
  slotsRef.current = slots;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 開いた直後の読み直しが終わる前に押された書き込み（遅い回線で起きる）。読み直しの古い一覧・枠で上書きしないために覚える
  const touchedRef = useRef<Set<number>>(new Set());
  const slotsTouchedRef = useRef(false);

  const commitList = useCallback((next: ServerTemplate[]) => {
    listRef.current = next;
    setList(next);
    writeTemplateCache(next);
  }, []);
  /** 書く操作の返事を一覧へ入れる（読み直しより新しいので、読み直しが後から来ても勝つ） */
  const applyResult = useCallback((t: ServerTemplate) => {
    touchedRef.current.add(t.id);
    commitList(upsertTemplate(listRef.current, t));
  }, [commitList]);
  const commitSlots = useCallback((next: (number | null)[]) => {
    slotsRef.current = next;
    setSlots(next);
    writeSlotsCache(prefsKey, next);
  }, [prefsKey]);

  const show = useCallback((n: TemplateNotice | null, ms?: number) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    setNotice(n);
    if (n && ms) timerRef.current = setTimeout(() => setNotice((cur) => (cur === n ? null : cur)), ms);
  }, []);
  useEffect(() => () => { if (timerRef.current) clearTimeout(timerRef.current); }, []);

  // 開いたら: サーバーを読み直す → 初回だけ旧い模板を取り込む
  useEffect(() => {
    let alive = true;
    touchedRef.current = new Set();
    slotsTouchedRef.current = false;
    (async () => {
      let fresh: ServerTemplate[];
      try {
        fresh = normalizeTemplates(await api.list());
      } catch {
        if (alive) setSource('offline');
        return;
      }
      // 枠が読めない（通信）ときは undefined。「まだ決めていない」(null) と分けて、取り込みで枠を決めない
      let serverSlots: (number | null)[] | null | undefined;
      try {
        serverSlots = parseSlots(await uiPrefsApi.get(TPL_SLOTS_PREF_KEY));
      } catch {
        serverSlots = undefined;
      }
      if (!alive) return;
      if (!hasImported(prefsKey) && serverSlots !== undefined) {
        const plan = legacyImportPlan(legacyRef.current);
        const imported: { slots: number[]; id: number }[] = [];
        let ok = true;
        for (const item of plan) {
          try {
            const r = await api.create(item.name, snapshotOf(item.data), saveMetaOf('', window), true);
            const t = normalizeTemplate(r.template);
            if (t) { fresh = upsertTemplate(fresh, t); imported.push({ slots: item.slots, id: t.id }); }
          } catch {
            ok = false; // 次に開いたときにやり直す（作った分はサーバーが同じ中身として返す）
            break;
          }
        }
        if (ok) {
          const { slots: decided, decided: changed } = slotsAfterImport(serverSlots, imported);
          try {
            if (changed && !slotsTouchedRef.current) await uiPrefsApi.put(TPL_SLOTS_PREF_KEY, slotsWire(decided));
            serverSlots = changed ? decided : serverSlots;
            markImported(prefsKey);
          } catch {
            /* 枠を書けなかった。取り込みは済んでいるので次に開いたとき枠だけ決め直す */
          }
        }
      }
      if (!alive) return;
      for (const id of touchedRef.current) {
        const local = listRef.current.find((x) => x.id === id);
        if (local) fresh = upsertTemplate(fresh, local);
      }
      commitList(fresh);
      if (serverSlots && !slotsTouchedRef.current) commitSlots(serverSlots);
      setSource('online');
    })();
    return () => { alive = false; };
  }, [prefsKey, commitList, commitSlots]);

  /** 3 枠を書く。先に画面へ出し、サーバーに断られたら画面と本機の写しを元へ戻す（届いていない枠を残すと、印の id と枠の中身が食い違う） */
  const putSlots = useCallback(async (next: (number | null)[]) => {
    const prev = slotsRef.current;
    const prevTouched = slotsTouchedRef.current;
    slotsTouchedRef.current = true;
    commitSlots(next);
    try {
      await uiPrefsApi.put(TPL_SLOTS_PREF_KEY, slotsWire(next));
    } catch (err) {
      // その間に別の書き込みが枠を替えていたら、そちらを潰さない
      if (slotsRef.current === next) { commitSlots(prev); slotsTouchedRef.current = prevTouched; }
      throw err;
    }
  }, [commitSlots]);

  /** 書く操作の共通: 断られたら言い分けを出して一覧を読み直す（錠・回収箱は他の電脳で変わったかも知れない） */
  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | null> => {
    setBusy(true);
    try {
      const v = await fn();
      setSource('online');
      return v;
    } catch (err) {
      const why = templateFailureOf(err);
      show({ kind: 'failed', why });
      if (why === 'offline') setSource('offline');
      if (why === 'locked' || why === 'deleted') {
        api.list().then((w) => commitList(normalizeTemplates(w))).catch(() => { /* 写しのまま */ });
      }
      return null;
    } finally {
      setBusy(false);
    }
  }, [show, commitList]);

  const save: TemplateActions['save'] = useCallback(async (slot, data, signedName) => {
    writeSignedName(signedName);
    const meta = saveMetaOf(signedName, window);
    const id = slotsRef.current[slot];
    const t = id == null ? undefined : listRef.current.find((x) => x.id === id && !x.deleted);
    return run(async () => {
      if (!t) {
        const r = await api.create('', snapshotOf(data), meta, false);
        const nt = normalizeTemplate(r.template);
        if (!nt) throw new Error('bad reply');
        applyResult(nt);
        await putSlots(withSlot(slotsRef.current, slot, nt.id));
        show({ kind: 'saved', versionNo: nt.versionNo, name: nt.name });
        return nt;
      }
      const r = await api.save(t.id, snapshotOf(data), meta);
      const nt = normalizeTemplate(r.template);
      if (!nt) throw new Error('bad reply');
      applyResult(nt);
      show(r.changed === false ? { kind: 'unchanged', versionNo: nt.versionNo } : { kind: 'saved', versionNo: nt.versionNo, name: nt.name });
      return nt;
    });
  }, [run, applyResult, putSlots, show]);

  const saveAs: TemplateActions['saveAs'] = useCallback(async (slot, name, data, signedName) => {
    writeSignedName(signedName);
    return run(async () => {
      const r = await api.create(name, snapshotOf(data), saveMetaOf(signedName, window), false);
      const nt = normalizeTemplate(r.template);
      if (!nt) throw new Error('bad reply');
      applyResult(nt);
      await putSlots(withSlot(slotsRef.current, slot, nt.id));
      show({ kind: 'saved', versionNo: nt.versionNo, name: nt.name });
      return nt;
    });
  }, [run, applyResult, putSlots, show]);

  const byId = useCallback((slot: number) => {
    const id = slotsRef.current[slot];
    return id == null ? undefined : listRef.current.find((x) => x.id === id);
  }, []);

  const rename: TemplateActions['rename'] = useCallback(async (slot, name) => {
    const t = byId(slot);
    if (!t) return;
    await run(async () => {
      const r = await api.rename(t.id, name, saveMetaOf('', window));
      const nt = normalizeTemplate(r.template);
      if (nt) applyResult(nt);
      if (r.changed !== false) show({ kind: 'renamed' }, 4000);
    });
  }, [run, applyResult, show, byId]);

  const setLocked: TemplateActions['setLocked'] = useCallback(async (slot, locked) => {
    const t = byId(slot);
    if (!t) return;
    await run(async () => {
      const r = await (locked ? api.lock : api.unlock)(t.id, saveMetaOf('', window));
      const nt = normalizeTemplate(r.template);
      if (nt) applyResult(nt);
      show({ kind: locked ? 'locked' : 'unlocked' }, 4000);
    });
  }, [run, applyResult, show, byId]);

  const trash: TemplateActions['trash'] = useCallback(async (slot) => {
    const t = byId(slot);
    if (!t) return;
    await run(async () => {
      const r = await api.trash(t.id, saveMetaOf('', window));
      const nt = normalizeTemplate(r.template);
      if (nt) applyResult(nt);
      show({ kind: 'trashed', id: t.id, slot, name: t.name }, TRASH_UNDO_MS);
    });
  }, [run, applyResult, show, byId]);

  const restore: TemplateActions['restore'] = useCallback(async (id) => {
    const key = traceKeyRef.current; // 押した時の伝票
    const done = await run(async () => {
      const r = await api.restore(id, saveMetaOf('', window));
      const nt = normalizeTemplate(r.template);
      if (nt) applyResult(nt);
      show({ kind: 'restored', name: nt?.name ?? '' }, 4000);
      return true;
    });
    traceUsageAt(key, 'PS_TPL_RESTORE', { what: 'trash', ok: done === true }); // ⑬
  }, [run, applyResult, show]);

  const assignSlot: TemplateActions['assignSlot'] = useCallback(async (slot, id) => {
    const t = id == null ? undefined : listRef.current.find((x) => x.id === id);
    const done = await run(async () => {
      await putSlots(withSlot(slotsRef.current, slot, id));
      return true;
    });
    if (done) show({ kind: 'slotSet', slot, name: t ? t.name : null }, 4000);
    return done === true;
  }, [run, putSlots, show]);

  const loadVersions: TemplateActions['loadVersions'] = useCallback(async (id) => {
    try {
      return versionsOf(await api.versions(id));
    } catch (err) {
      const why = templateFailureOf(err);
      show({ kind: 'failed', why });
      if (why === 'offline') setSource('offline');
      return null;
    }
  }, [show]);

  const revert: TemplateActions['revert'] = useCallback(async (id, versionNo) => {
    const key = traceKeyRef.current; // 押した時の伝票
    const nt = await run(async () => {
      const r = await api.revert(id, versionNo, saveMetaOf(readSignedName(), window));
      const t = normalizeTemplate(r.template);
      if (!t) throw new Error('bad reply');
      applyResult(t);
      show({ kind: 'reverted', from: versionNo, versionNo: t.versionNo });
      return t;
    });
    traceUsageAt(key, 'PS_TPL_RESTORE', { what: 'version', ok: nt != null }); // ⑬
    return nt;
  }, [run, applyResult, show]);

  const dismissNotice = useCallback(() => show(null), [show]);

  const views: SlotView[] = slotViews(slots, list);
  return {
    views, list, source, busy, notice, showNotice: show,
    actions: { save, saveAs, rename, setLocked, trash, restore, assignSlot, loadVersions, revert, dismissNotice } satisfies TemplateActions,
  };
}
