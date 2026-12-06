/**
 * 商品選択の模板と「いまの画面」の違い（裁定 201〔仮番〕第 2 期 第 2 便 ⑤ drag-dirty・⑨ fit-truth・② 版）。判断は全部ここ（JSX に書かない）。
 *
 * <ul>
 *   <li>挪動の数＝扁平にした並びの最長共通部分列の外にある札（最少の移動）。草稿 #tech の口径そのまま</li>
 *   <li>比べる前に両方とも {@link reconcileLayout} を通す（主档から消えた・増えた品目で「変わった」にしない）。
 *       🔴 `layout.cats`（主档の分類の写し）は比べない —— 主档で分類を変えただけで模板が変わったことにしない</li>
 *   <li>入らない（自動配置へ落ちた）ときは差を数えない。数えると「変えていないのに N か所」と嘘をつく</li>
 * </ul>
 */
import { reconcileLayout, type CategoryOf, type ManualLayout } from './productSelectorManualLayout';
import { parseTemplateData, templateDataOf, type HeaderSwatchId, type ProductSelectorPrefs, type TemplateData } from './productSelectorPrefs';
import type { TemplateVersionWire } from '../api/productSelectorTemplates';
import type { ServerTemplate, SlotView } from './productSelectorTemplates';

/** 位置は [列, 番目]（どちらも 1 始まり・画面に書く数） */
export type CellPos = [number, number];

export type TemplateDiff =
  | { kind: 'move'; id: number; from: CellPos | null; to: CellPos }
  /** 札は動いていないが列の区切りが変わった */
  | { kind: 'cols' }
  /** 片方が自動で、自動の並びが分からない */
  | { kind: 'layout' }
  | { kind: 'color'; cat: string; from: HeaderSwatchId; to: HeaderSwatchId }
  | { kind: 'fav'; to: boolean }
  | { kind: 'freq'; to: boolean }
  | { kind: 'side'; to: 'L' | 'R' };

export interface DiffContext {
  /** いま商品選択に出ている品目（主档の今） */
  ids: readonly number[];
  catOf?: CategoryOf;
  /** 自動配置の並び（模板・今のどちらかが自動のときの比べ相手）。分からなければ null */
  auto: ManualLayout | null;
}

/** b の札のうち、a と b の扁平な並びの最長共通部分列に入らない物（＝動いた札）。順は b の並び */
export function movedIds(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): number[] {
  const x = a.flat(), y = b.flat();
  const n = x.length, m = y.length;
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const keep = new Set<number>();
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) { keep.add(x[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  return y.filter((id) => !keep.has(id));
}

function posOf(cols: readonly (readonly number[])[], id: number): CellPos | null {
  for (let c = 0; c < cols.length; c++) {
    const i = cols[c].indexOf(id);
    if (i >= 0) return [c + 1, i + 1];
  }
  return null;
}

/** 比べる形の列（主档の今へ合わせ、空の列を落とす）。自動で並びが分からなければ null */
function colsFor(layout: ManualLayout | null, ctx: DiffContext): number[][] | null {
  const src = layout ?? ctx.auto;
  if (!src) return null;
  const r = reconcileLayout(src, ctx.ids, ctx.catOf);
  return r.cols.filter((c) => c.length > 0).map((c) => c.slice());
}

/** 模板 `base` から今 `cur` までの違い（1 件＝画面の「N か所」の 1） */
export function templateDiffs(base: TemplateData, cur: TemplateData, ctx: DiffContext): TemplateDiff[] {
  const out: TemplateDiff[] = [];
  if (base.layout || cur.layout) {
    const a = colsFor(base.layout, ctx);
    const b = colsFor(cur.layout, ctx);
    if (!a || !b) out.push({ kind: 'layout' });
    else {
      const mv = movedIds(a, b);
      mv.forEach((id) => out.push({ kind: 'move', id, from: posOf(a, id), to: posOf(b, id) as CellPos }));
      if (mv.length === 0 && JSON.stringify(a) !== JSON.stringify(b)) out.push({ kind: 'cols' });
    }
  }
  const cats = Array.from(new Set([...Object.keys(base.headerColors), ...Object.keys(cur.headerColors)])).sort();
  cats.forEach((c) => {
    const from = base.headerColors[c] ?? 'def';
    const to = cur.headerColors[c] ?? 'def';
    if (from !== to) out.push({ kind: 'color', cat: c, from, to });
  });
  if (base.showFav !== cur.showFav) out.push({ kind: 'fav', to: cur.showFav });
  if (base.showFreq !== cur.showFreq) out.push({ kind: 'freq', to: cur.showFreq });
  if (base.favSide !== cur.favSide) out.push({ kind: 'side', to: cur.favSide });
  return out;
}

export const diffCount = (d: readonly TemplateDiff[]): number => d.length;

/** 動いた札の id（琥珀の枠を付ける） */
export function movedIdSet(d: readonly TemplateDiff[]): Set<number> {
  return new Set(d.flatMap((x) => (x.kind === 'move' ? [x.id] : [])));
}

// ── ⑨ 入るか ──

export type FitState = 'fits' | 'noFit' | 'unknown';

/**
 * 手で並べた配置がこの画面に入るか。🔴 測れていない（幅 0・測っている間・検索中）は unknown —— 入らないと言わない。
 * 入らない＝列が細くなりすぎる（forcedOk=false）か、最小の段でも溢れる。
 */
export function fitStateOf(o: {
  hasLayout: boolean; searching: boolean; measuring: boolean; width: number; forcedOk: boolean;
  plan: { overflowing: boolean; unmeasured: boolean } | null;
}): FitState {
  if (!o.hasLayout) return 'fits';
  if (o.searching || o.measuring || o.width <= 0) return 'unknown';
  if (!o.forcedOk) return 'noFit';
  if (!o.plan || o.plan.unmeasured) return 'unknown';
  return o.plan.overflowing ? 'noFit' : 'fits';
}

// ── 底の帯 ──

export type TemplateStatus =
  | { kind: 'none' }
  | { kind: 'clean'; slot: number; t: ServerTemplate }
  | { kind: 'dirty'; slot: number; t: ServerTemplate; diffs: TemplateDiff[] }
  /** 入らないので今回だけ自動配置。模板は変わっていない */
  | { kind: 'noFit'; slot: number; t: ServerTemplate; savedW: number | null };

/** いま当てている模板（枠の id が印の id と同じとき）と、今の画面との関係 */
export function templateStatusOf(
  prefs: ProductSelectorPrefs, views: readonly SlotView[], fit: FitState, ctx: DiffContext,
): TemplateStatus {
  const slot = prefs.activeTemplate;
  if (slot == null) return { kind: 'none' };
  const v = views[slot];
  if (!v || v.kind !== 'ok' || !v.t.data) return { kind: 'none' };
  if (prefs.activeTemplateId != null && prefs.activeTemplateId !== v.t.id) return { kind: 'none' };
  if (fit === 'noFit') return { kind: 'noFit', slot, t: v.t, savedW: v.t.viewportW };
  const diffs = templateDiffs(v.t.data, templateDataOf(prefs), ctx);
  return diffs.length ? { kind: 'dirty', slot, t: v.t, diffs } : { kind: 'clean', slot, t: v.t };
}

// ── ② 版 ──

export interface TemplateVersion {
  versionNo: number;
  data: TemplateData | null;
  viewportW: number | null;
  note: string;
  signedName: string;
  browser: string;
  savedAt: string | null;
}

/** 後端の版の一覧を読む（新しい版が上）。版番号の無い行は捨てる */
export function versionsOf(list: readonly TemplateVersionWire[] | null | undefined): TemplateVersion[] {
  return (list ?? [])
    .filter((v) => typeof v.versionNo === 'number' && Number.isInteger(v.versionNo) && v.versionNo > 0)
    .map((v) => ({
      versionNo: v.versionNo as number,
      data: parseTemplateData(v.snapshot),
      viewportW: typeof v.viewportW === 'number' ? v.viewportW : null,
      note: typeof v.note === 'string' ? v.note : '',
      signedName: typeof v.signedName === 'string' ? v.signedName : '',
      browser: typeof v.savedBrowser === 'string' ? v.savedBrowser : '',
      savedAt: typeof v.savedAt === 'string' ? v.savedAt : null,
    }))
    .sort((a, b) => b.versionNo - a.versionNo);
}

/** 「2026-11-05T10:36:12」→「11/05 10:36」（後端は JST の壁時計で返す）。読めなければ空 */
export function formatSavedAt(s: string | null | undefined): string {
  const m = typeof s === 'string' ? /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s) : null;
  return m ? `${m[1]}/${m[2]} ${m[3]}:${m[4]}` : '';
}

/**
 * 後端が「この版に戻す」で書く備考（`ProductSelectorTemplateService.revert` の「v{n} へ戻す」・日本語固定）を読み、
 * 戻した先の版番号を返す。人が書いた備考なら null（そのまま出す）。画面の言語で出し直すために使う。
 */
export function revertedFromOf(note: string): number | null {
  const m = /^v(\d+) へ戻す$/.exec(note);
  return m ? Number(m[1]) : null;
}
