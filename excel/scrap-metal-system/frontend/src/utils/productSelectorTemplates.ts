/**
 * 商品選択の模板をサーバーに置く（全店共用・永久保存・裁定 201〔仮番〕第 2 期 第 1 便）。判断は全部ここ（JSX に書かない）。
 *
 * <ul>
 *   <li>① 模板はサーバーが正本。本機に写し（{@link TEMPLATE_CACHE_KEY}）を残し、開くときネットを待たない</li>
 *   <li>⑫ 各電脳の初回に旧い localStorage の模板を取り込む（同じ中身は 1 つ・上書きしない・錠をかけない・画面を変えない）。
 *       その账号の顶の 3 枠がまだ無いときだけ、取り込んだ順でその 3 枠を決める</li>
 *   <li>顶の 3 枠は账号ごと（`/ui-prefs/product.selector` の `slots`）。Jackson は null を落とすので空は 0 で送る</li>
 * </ul>
 */
import type { TemplateWire } from '../api/productSelectorTemplates';
import {
  TEMPLATE_COUNT, TEMPLATE_NAME_MAX, parseTemplateData, templateDataOf, type PrefTemplate, type ProductSelectorPrefs, type TemplateData,
} from './productSelectorPrefs';

export const TPL_SLOT_COUNT = TEMPLATE_COUNT;
/** 顶の 3 枠の ui-prefs の key（後端の白名単に在る） */
export const TPL_SLOTS_PREF_KEY = 'product.selector';

export interface ServerTemplate {
  id: number;
  name: string;
  locked: boolean;
  deleted: boolean;
  versionNo: number;
  /** 中身。読めなければ null（その模板は当てられない） */
  data: TemplateData | null;
  /** 保存した画面の幅（放不下の手掛かり・第 2 便で使う） */
  viewportW: number | null;
  savedAt: string | null;
  signedName: string | null;
}

/** サーバーの 1 件を読む。id の無い物は捨てる */
export function normalizeTemplate(w: TemplateWire | null | undefined): ServerTemplate | null {
  if (!w || typeof w.id !== 'number' || !Number.isInteger(w.id) || w.id <= 0) return null;
  const cur = w.current;
  return {
    id: w.id,
    name: typeof w.name === 'string' ? w.name : '',
    locked: w.locked === true,
    deleted: typeof w.deletedAt === 'string' && w.deletedAt.length > 0,
    versionNo: typeof cur?.versionNo === 'number' ? cur.versionNo : 0,
    data: parseTemplateData(cur?.snapshot),
    viewportW: typeof cur?.viewportW === 'number' ? cur.viewportW : null,
    savedAt: typeof cur?.savedAt === 'string' ? cur.savedAt : null,
    signedName: typeof cur?.signedName === 'string' && cur.signedName ? cur.signedName : null,
  };
}

export function normalizeTemplates(list: readonly TemplateWire[] | null | undefined): ServerTemplate[] {
  return (list ?? []).map(normalizeTemplate).filter((t): t is ServerTemplate => !!t);
}

/** 一覧の 1 件を差し替える（無ければ足す）。保存・錠などの返事を一覧へ反映する */
export function upsertTemplate(list: readonly ServerTemplate[], t: ServerTemplate): ServerTemplate[] {
  const i = list.findIndex((x) => x.id === t.id);
  if (i < 0) return [...list, t];
  const next = list.slice();
  next[i] = t;
  return next;
}

/** サーバーへ送る中身（名前・枠・active は持たない）。layout.cats は写しとして送る（比べるときは外す） */
export function snapshotOf(d: TemplateData): Record<string, unknown> {
  return {
    headerColors: { ...d.headerColors },
    showFav: d.showFav,
    showFreq: d.showFreq,
    favSide: d.favSide,
    layout: d.layout ? { cols: d.layout.cols.map((c) => c.slice()), ...(d.layout.cats ? { cats: { ...d.layout.cats } } : {}) } : null,
  };
}

function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(o).sort().map((k) => [k, stable(o[k])]));
  }
  return v;
}

/**
 * 同じ中身かどうかの鍵（後端の contentHash と同じ考え: 鍵の順を揃え、🔴 layout.cats は比べない
 * ＝主档で分類を変えただけで「変わった」にしない）
 */
export function contentKeyOf(d: TemplateData): string {
  const s = snapshotOf(d) as { layout: { cols: number[][]; cats?: unknown } | null };
  const layout = s.layout ? { cols: s.layout.cols } : null;
  return JSON.stringify(stable({ ...s, layout }));
}

// ── 顶の 3 枠（账号ごと） ──

/** ui-prefs の値を読む。無い・壊れている＝null（まだ決めていない）。空の枠は null */
export function parseSlots(raw: unknown): (number | null)[] | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const s = (raw as { slots?: unknown }).slots;
  if (!Array.isArray(s)) return null;
  return Array.from({ length: TPL_SLOT_COUNT }, (_, i) => {
    const v = s[i];
    return typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null;
  });
}

/** 送る形。null は Jackson が落とすので 0（空）で送る */
export function slotsWire(slots: readonly (number | null)[]): { slots: number[] } {
  return { slots: Array.from({ length: TPL_SLOT_COUNT }, (_, i) => slots[i] ?? 0) };
}

export type SlotView =
  | { kind: 'empty' }
  | { kind: 'ok'; t: ServerTemplate }
  /** 回収箱にある（顶の釦には「削除済」・押せば元へ戻せる） */
  | { kind: 'deleted'; t: ServerTemplate };

/** 枠に何を出すか。一覧に無い id（別の所で消えた・写しが古い）は空として出す */
export function slotViews(slots: readonly (number | null)[], list: readonly ServerTemplate[]): SlotView[] {
  return Array.from({ length: TPL_SLOT_COUNT }, (_, i) => {
    const id = slots[i];
    const t = id == null ? undefined : list.find((x) => x.id === id);
    if (!t) return { kind: 'empty' };
    return t.deleted ? { kind: 'deleted', t } : { kind: 'ok', t };
  });
}

/**
 * 商品選択を開くときの見た目（本機の写しだけで決める・ネットを待たない＝開いた後に並びが動かない・裁定 111）。
 * <ul>
 *   <li>当てていた模板の印は、その id が今いる枠へ付け直す（旧い `templates` は埋まらないので、そちらに頼らない）</li>
 *   <li>🔴 錠の模板なら中身を模板どおりへ戻す —— 裁定 201「錠の模板の上で動かせるが、閉じたら元どおり」</li>
 *   <li>その模板が枠に無い・回収箱・一覧に無いなら印だけ外す（並びはそのまま）。写しが無い（読めない）ときは何も変えない</li>
 * </ul>
 */
export function openingPrefs(
  p: ProductSelectorPrefs, slots: readonly (number | null)[] | null, list: readonly ServerTemplate[] | null,
): ProductSelectorPrefs {
  const id = p.activeTemplateId;
  if (id == null || !slots || !list) return p;
  const i = slots.findIndex((s) => s === id);
  const t = list.find((x) => x.id === id);
  if (i < 0 || i >= TPL_SLOT_COUNT || !t || t.deleted) return { ...p, activeTemplate: null, activeTemplateId: null };
  const marked = { ...p, activeTemplate: i };
  return t.locked && t.data ? { ...marked, ...templateDataOf(t.data) } : marked;
}

export function withSlot(slots: readonly (number | null)[], i: number, id: number | null): (number | null)[] {
  const next = Array.from({ length: TPL_SLOT_COUNT }, (_, k) => slots[k] ?? null);
  if (i >= 0 && i < TPL_SLOT_COUNT) next[i] = id;
  return next;
}

// ── ⑫ 旧い模板の取り込み ──

export interface ImportItem {
  name: string;
  data: TemplateData;
  /** この中身を持っていた旧い枠（同じ中身が 2 枠にあれば 2 つ） */
  slots: number[];
}

/** 旧い枠の模板を、同じ中身は 1 つにまとめて取り込む順に並べる（空の枠は飛ばす） */
export function legacyImportPlan(legacy: readonly (PrefTemplate | null)[]): ImportItem[] {
  const out: ImportItem[] = [];
  const byKey = new Map<string, ImportItem>();
  legacy.slice(0, TPL_SLOT_COUNT).forEach((t, slot) => {
    if (!t) return;
    const { name, ...data } = t;
    const key = contentKeyOf(data);
    const seen = byKey.get(key);
    if (seen) { seen.slots.push(slot); return; }
    const item: ImportItem = { name: legacyName(name, slot), data, slots: [slot] };
    byKey.set(key, item);
    out.push(item);
  });
  return out;
}

/** 名前の無い旧い模板は「テンプレート n」の呼び名をそのまま名前にする（取り込んだ後で誰の画面でも同じ名前に見える） */
export function legacyName(name: string, slot: number): string {
  const n = name.trim();
  return (n || `テンプレート${slot + 1}`).slice(0, TEMPLATE_NAME_MAX);
}

/**
 * 取り込んだ後の顶の 3 枠。その账号の枠がまだ無い（null）ときだけ、旧い枠の位置へ取り込んだ id を置く。
 * もう在る（別の電脳が先に決めた）なら変えない —— 他の電脳の 3 枠を動かさない
 */
export function slotsAfterImport(
  current: readonly (number | null)[] | null,
  imported: readonly { slots: number[]; id: number }[],
): { slots: (number | null)[]; decided: boolean } {
  if (current) return { slots: current.slice(), decided: false };
  const slots: (number | null)[] = Array.from({ length: TPL_SLOT_COUNT }, () => null);
  imported.forEach(({ slots: at, id }) => at.forEach((i) => { if (i >= 0 && i < TPL_SLOT_COUNT) slots[i] = id; }));
  return { slots, decided: imported.length > 0 };
}

// ── 断られたとき ──

export type TemplateFailure = 'locked' | 'deleted' | 'offline' | 'other';

/** 後端の 409 code・通信の失敗を言い分け用に分ける */
export function templateFailureOf(err: unknown): TemplateFailure {
  const e = err as { response?: { status?: number; data?: { code?: unknown } } } | null;
  const code = e?.response?.data?.code;
  if (code === 'TEMPLATE_LOCKED') return 'locked';
  if (code === 'TEMPLATE_DELETED') return 'deleted';
  if (!e?.response) return 'offline';
  return 'other';
}

// ── 本機の写し ──

/** 全店の模板の写し（全店共用なので账号で分けない）。v1＝この形 */
export const TEMPLATE_CACHE_KEY = 'jinwa:product-selector:templates:v1';
const SLOTS_PREFIX = 'jinwa:product-selector:tpl-slots:';
const IMPORTED_PREFIX = 'jinwa:product-selector:tpl-imported:';
export const SIGNED_NAME_KEY = 'jinwa:product-selector:signed-name';

const read = (k: string): string | null => {
  try { return localStorage.getItem(k); } catch { return null; }
};
const write = (k: string, v: string): void => {
  try { localStorage.setItem(k, v); } catch { /* 書けない環境。写しを諦めるだけ */ }
};

export function readTemplateCache(): ServerTemplate[] | null {
  const raw = read(TEMPLATE_CACHE_KEY);
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return null;
    return v.map((x) => {
      const o = x as Partial<ServerTemplate> | null;
      if (!o || typeof o.id !== 'number' || o.id <= 0) return null;
      return {
        id: o.id,
        name: typeof o.name === 'string' ? o.name : '',
        locked: o.locked === true,
        deleted: o.deleted === true,
        versionNo: typeof o.versionNo === 'number' ? o.versionNo : 0,
        data: parseTemplateData(o.data),
        viewportW: typeof o.viewportW === 'number' ? o.viewportW : null,
        savedAt: typeof o.savedAt === 'string' ? o.savedAt : null,
        signedName: typeof o.signedName === 'string' ? o.signedName : null,
      } satisfies ServerTemplate;
    }).filter((t): t is ServerTemplate => !!t);
  } catch {
    return null;
  }
}
export function writeTemplateCache(list: readonly ServerTemplate[]): void {
  write(TEMPLATE_CACHE_KEY, JSON.stringify(list));
}

/** 顶の 3 枠の写し（账号ごと・prefsKey の後ろ半分で分ける） */
export function slotsCacheKey(prefsKey: string): string {
  return `${SLOTS_PREFIX}${prefsKey.replace(/^.*:prefs:/, '')}`;
}
export function readSlotsCache(prefsKey: string): (number | null)[] | null {
  const raw = read(slotsCacheKey(prefsKey));
  if (!raw) return null;
  try { return parseSlots(JSON.parse(raw)); } catch { return null; }
}
export function writeSlotsCache(prefsKey: string, slots: readonly (number | null)[]): void {
  write(slotsCacheKey(prefsKey), JSON.stringify(slotsWire(slots)));
}

/** この電脳でこの账号の旧い模板を取り込み終えたか（取り込みは電脳×账号ごとに 1 回） */
export function importedKey(prefsKey: string): string {
  return `${IMPORTED_PREFIX}${prefsKey.replace(/^.*:prefs:/, '')}`;
}
export function hasImported(prefsKey: string): boolean {
  return read(importedKey(prefsKey)) === '1';
}
export function markImported(prefsKey: string): void {
  write(importedKey(prefsKey), '1');
}

/** 保存のとき名乗った名前（前回の名前を選んでおく） */
export function readSignedName(): string {
  return (read(SIGNED_NAME_KEY) ?? '').slice(0, 20);
}
export function writeSignedName(name: string): void {
  write(SIGNED_NAME_KEY, name.trim().slice(0, 20));
}

/** 保存の付帯情報: 画面の大きさとブラウザ（どの電脳かの手掛かり） */
export function saveMetaOf(signedName: string, win: { innerWidth: number; innerHeight: number; navigator: { userAgent: string } }) {
  const name = signedName.trim().slice(0, 20);
  return {
    ...(name ? { signedName: name } : {}),
    viewportW: Math.round(win.innerWidth),
    viewportH: Math.round(win.innerHeight),
    browser: browserLabelOf(win.navigator.userAgent),
  };
}

/** UA から短い呼び名（64 字まで・記録用）。詳細は要らない */
export function browserLabelOf(ua: string): string {
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /iPad|iPhone/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : 'other';
  const br = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'browser';
  return `${br} / ${os}`;
}

