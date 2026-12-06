import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import { useI18n } from '../i18n/useI18n';
import {
  HEADER_SWATCHES, TEMPLATE_NAME_MAX, resolveHeaderStyle, templateDataOf, type HeaderSwatchId, type ProductSelectorPrefs,
} from '../utils/productSelectorPrefs';
import { PICK_TOP_N, PICK_WINDOW_DAYS } from '../utils/productPickLog';
import { useProductSelectorTemplates, type ProductSelectorTemplates, type TemplateNotice } from '../hooks/useProductSelectorTemplates';
import { readSignedName, type ServerTemplate, type SlotView } from '../utils/productSelectorTemplates';
import {
  formatSavedAt, revertedFromOf, templateDiffs, type DiffContext, type FitState, type TemplateStatus, type TemplateVersion,
} from '../utils/productSelectorTemplateDiff';
import type { ManualLayout } from '../utils/productSelectorManualLayout';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import { psTemplateShortcutOf } from '../utils/productSelectorTemplateShortcuts';
import ProductSelectorChangeLog, { type ChangeLogHost } from './ProductSelectorChangeLog';

/**
 * 商品選択の「外観・テンプレート」（大王 2026-10-09 D 草稿 v5 承認）。
 *
 * <p>見出しの色（12 色・分類ごと）／★お気に入り・よく使う の表示（既定は両方オフ）は<b>人ごと・この端末</b>
 * （utils/productSelectorPrefs.ts）。テンプレートは<b>全店共用・サーバーに永久保存</b>（裁定 201〔仮番〕第 2 期 第 1 便）:
 * 保存は新しい版・中身が同じなら保存しない・錠（SVG）・削除は回収箱で 8 秒の元に戻す・顶の 3 枠は账号ごと。
 * 送る・待つは hooks/useProductSelectorTemplates.ts、判断は utils/productSelectorTemplates.ts。</p>
 *
 * <p>🔴 裁定 111: 顶の釦は定幅 120px（名前 14px・はみ出しは省略・悬停で全名）、錠は角に浮かせる。
 * 知らせは面板の底の予約枠、保存・解錠の確認は面板の上に浮かせる —— どれも他の物を 1px も動かさない。</p>
 */
export interface AppearanceCategory { key: string; label: string; color: string }

interface Props {
  prefs: ProductSelectorPrefs;
  setPrefs: (update: (p: ProductSelectorPrefs) => ProductSelectorPrefs) => void;
  categories: readonly AppearanceCategory[];
  dark: boolean;
  /** 人ごとの設定の鍵（顶の 3 枠の写し・旧い模板の取り込みに使う） */
  prefsKey: string;
  /**
   * いまの画面が当てた模板の並びどおりか（手で並べた配置が入らず自動配置に落ちていれば false）。
   * false のときは模板の釦を「いま」として光らせない（入らないのに光らせない・裁定 201 ⑨）
   */
  layoutShown?: boolean;
  /**
   * 商品選択が持つ模板の状態（hooks/useProductSelectorTemplates）。渡さなければこの部品が自分で持つ（単独で描く試験用）。
   * 底の帯（⑤ 未保存の変更）も同じ状態を読むので、商品選択からは必ず渡す
   */
  tpl?: ProductSelectorTemplates;
  /** ⑨ 手で並べた配置がこの画面に入るか。'noFit' なら当てた模板の釦を琥珀の枠にする */
  fit?: FitState;
  /** ⑤ いま当てている模板と今の画面の関係（琥珀の点・「N か所」） */
  status?: TemplateStatus;
  /** ② 版どうしの「N か所ちがう」と庫の小さな見本に使う（主档の今の品目・分類） */
  compareCtx?: DiffContext;
  /** 見本の札の色（品目 id → 分類色） */
  colorOf?: (id: number) => string | undefined;
  /** 底の帯から保存の窓・庫を開くための口 */
  controlRef?: MutableRefObject<AppearanceControl | null>;
  /** ⑥ 変更履歴で「元の分類へ」「選択肢へ戻す」を押したときの口（商品選択が渡す・無ければ記録を見るだけ） */
  changeLog?: ChangeLogHost;
}

export interface AppearanceControl {
  openSave: (slot: number) => void;
  openLibrary: () => void;
}

/** 錠の印（SVG・emoji は使わない） */
function LockIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={className} fill="currentColor">
      <path d="M8 1a4 4 0 0 0-4 4v2H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1h-1V5a4 4 0 0 0-4-4zm2 6H6V5a2 2 0 1 1 4 0z" />
    </svg>
  );
}

/** 面板の上に浮かせる確認（保存・別名で保存・錠を外す） */
type Sheet =
  | { kind: 'save'; slot: number }
  | { kind: 'saveAs'; slot: number }
  | { kind: 'unlock'; slot: number }
  /** ⑪ 錠の模板が入っている枠を庫の別の模板で替える（替えても錠の模板は庫に残る） */
  | { kind: 'replaceLocked'; slot: number; id: number };

/** 面板の上に重ねる大きな層（庫・版の一覧）。面板の中身は動かさない（裁定 111） */
type Overlay = null | { kind: 'library' } | { kind: 'history'; id: number } | { kind: 'log' };

/** 庫・版の一覧の小さな見本（列ごとに上から 9 枚・分類色）。自動配置は「自動」と書く */
function TemplatePreview({ data, colorOf, auto, testId }: {
  data: { layout: ManualLayout | null } | null; colorOf?: (id: number) => string | undefined; auto?: ManualLayout | null; testId?: string;
}) {
  const W = 92, H = 42;
  const cols = (data?.layout ?? auto ?? null)?.cols.filter((c) => c.length > 0) ?? [];
  if (!data?.layout && cols.length === 0) {
    return <span data-testid={testId} className="flex h-[42px] w-[92px] shrink-0 items-center justify-center rounded border border-dashed border-line text-[10px] text-content-secondary">auto</span>;
  }
  const cw = W / Math.max(1, cols.length);
  const hh = H / 9;
  return (
    <svg data-testid={testId} width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden="true" className="shrink-0 rounded border border-line bg-surface-alt">
      {cols.map((c, i) => c.slice(0, 9).map((id, j) => (
        <rect key={`${i}-${j}`} x={i * cw + 0.5} y={j * hh + 0.5} width={Math.max(0.5, cw - 1)} height={Math.max(0.5, hh - 1)} fill={colorOf?.(id) ?? '#94a3b8'} opacity={0.75} />
      )))}
    </svg>
  );
}

/** 模板の状態を渡されなければ自分で持つ（単独で描くとき） */
export default function ProductSelectorAppearance(props: Props) {
  return props.tpl ? <AppearanceBody {...props} tpl={props.tpl} /> : <WithOwnTemplates {...props} />;
}

function WithOwnTemplates(props: Props) {
  const tpl = useProductSelectorTemplates({ prefsKey: props.prefsKey, legacy: props.prefs.templates });
  return <AppearanceBody {...props} tpl={tpl} />;
}

function AppearanceBody({
  prefs, setPrefs, categories, dark, layoutShown = true, tpl, fit, status, compareCtx, colorOf, controlRef, changeLog,
}: Props & { tpl: ProductSelectorTemplates }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [catKey, setCatKey] = useState<string | null>(null);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [signedName, setSignedName] = useState(() => readSignedName());
  const [newName, setNewName] = useState('');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [hist, setHist] = useState<{ id: number; versions: TemplateVersion[] | null; loading: boolean } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = categories.find((c) => c.key === catKey) ?? categories[0] ?? null;
  const { views, list, source, busy, notice, showNotice, actions } = tpl;
  // ⑨ 入らないときは「いま」として光らせない。fit を渡されなければ従来の layoutShown で決める
  const fitNow: FitState = fit ?? (layoutShown ? 'fits' : 'unknown');
  /** この枠の模板が「いま当てている物」か（枠の中身が庫で替わっていたら印は付けない） */
  const isMarked = (i: number, v: SlotView = views[i]) =>
    v.kind === 'ok' && prefs.activeTemplate === i && (prefs.activeTemplateId == null || prefs.activeTemplateId === v.t.id);

  // 外を押したら閉じる（弾窓全体の閉じる操作とは別。Esc はこの窓だけを閉じる）
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const nameOf = (i: number, v: SlotView = views[i]) =>
    (v.kind !== 'empty' && v.t.name.trim()) || t('ui.productSelector.appearance.templateDefault', { n: i + 1 });

  /** 顶の釦を押した: 中身のある模板は当てる・空は作る場所（面板）を開く・削除済は面板で元に戻せる */
  const pressSlot = (i: number) => {
    const v = views[i];
    if (v.kind !== 'ok') { setOpen(true); return; }
    const data = v.t.data;
    if (!data) { showNotice({ kind: 'unreadable' }, 4000); return; }
    setPrefs((p) => ({ ...p, ...templateDataOf(data), activeTemplate: i, activeTemplateId: v.t.id }));
  };
  const openSave = (i: number) => {
    const v = views[i];
    setNewName('');
    setOpen(true);
    setSheet(v.kind === 'ok' && v.t.locked ? { kind: 'saveAs', slot: i } : { kind: 'save', slot: i });
  };
  const toggleLock = (i: number) => {
    const v = views[i];
    if (v.kind !== 'ok') return;
    if (v.t.locked) { setOpen(true); setSheet({ kind: 'unlock', slot: i }); return; }
    void actions.setLocked(i, true);
  };

  const openLibrary = () => { setOpen(true); setSheet(null); setOverlay({ kind: 'library' }); };
  const openHistory = (id: number) => { setOpen(true); setOverlay({ kind: 'history', id }); };
  const openLog = () => { setOpen(true); setSheet(null); setOverlay({ kind: 'log' }); };
  if (controlRef) controlRef.current = { openSave, openLibrary };

  // ② 版の一覧は開いたときに読む（新しい版が上）
  const histId = overlay?.kind === 'history' ? overlay.id : null;
  useEffect(() => {
    if (histId == null) { setHist(null); return; }
    let alive = true;
    setHist({ id: histId, versions: null, loading: true });
    void actions.loadVersions(histId).then((v) => { if (alive) setHist({ id: histId, versions: v, loading: false }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [histId]);

  /** ② この版に戻す。当てている模板なら画面もその中身にする（押した人が見たい物） */
  const revertTo = async (t: ServerTemplate, versionNo: number) => {
    const nt = await actions.revert(t.id, versionNo);
    if (!nt) return;
    const data = nt.data;
    // 🔴 応答を待つ間に別の模板へ切り替えていることがある —— 押した時の印ではなく、今の印で決める
    if (data) setPrefs((p) => (p.activeTemplateId === t.id ? { ...p, ...templateDataOf(data) } : p));
    const v = await actions.loadVersions(t.id);
    setHist((h) => (h && h.id === t.id ? { ...h, versions: v } : h));
  };

  /** ⑪ 庫の模板を顶の枠に置く／もう置いてあれば外す。錠の模板を追い出すときは一度確かめる */
  const pressChip = (slot: number, id: number) => {
    const v = views[slot];
    if (v.kind !== 'empty' && v.t.id === id) { void assignTo(slot, null); return; }
    if (v.kind === 'ok' && v.t.locked) { setSheet({ kind: 'replaceLocked', slot, id }); return; }
    void assignTo(slot, id);
  };
  const assignTo = async (slot: number, id: number | null) => {
    const ok = await actions.assignSlot(slot, id);
    if (!ok) return;
    // 印は id で持つ。当てていた枠の中身が替われば印を外し、当てている模板を別の枠へ置けば印をそちらへ
    setPrefs((p) => {
      if (id != null && p.activeTemplateId === id) return { ...p, activeTemplate: slot };
      if (p.activeTemplate === slot) return { ...p, activeTemplate: null, activeTemplateId: null };
      return p;
    });
  };

  // 快捷键（裁定 234・既定キーは持たない）: TabBar が ORDER_SHORTCUT_EVENT を出す。この窓が開いている間だけ効く
  const pressRef = useRef({ pressSlot, openSave, toggleLock, openLibrary, openLog, active: prefs.activeTemplate });
  pressRef.current = { pressSlot, openSave, toggleLock, openLibrary, openLog, active: prefs.activeTemplate };
  useEffect(() => {
    const onShortcut = (e: Event) => {
      const cmd = psTemplateShortcutOf((e as CustomEvent<string>).detail, pressRef.current.active);
      if (!cmd) return;
      if (cmd.kind === 'apply') pressRef.current.pressSlot(cmd.slot);
      else if (cmd.kind === 'save') pressRef.current.openSave(cmd.slot);
      else if (cmd.kind === 'lock') pressRef.current.toggleLock(cmd.slot);
      else if (cmd.kind === 'library') pressRef.current.openLibrary();
      else if (cmd.kind === 'log') pressRef.current.openLog();
      // revert・diff は底の帯（商品選択）が受ける
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
  }, []);

  const submitSheet = async () => {
    if (!sheet || busy) return;
    const data = templateDataOf(prefs);
    if (sheet.kind === 'unlock') {
      await actions.setLocked(sheet.slot, false);
    } else if (sheet.kind === 'replaceLocked') {
      await assignTo(sheet.slot, sheet.id);
    } else if (sheet.kind === 'saveAs') {
      const saved = await actions.saveAs(sheet.slot, newName, data, signedName);
      if (saved) setPrefs((p) => ({ ...p, activeTemplate: sheet.slot, activeTemplateId: saved.id }));
    } else {
      const saved = await actions.save(sheet.slot, data, signedName);
      if (saved) setPrefs((p) => ({ ...p, activeTemplate: sheet.slot, activeTemplateId: saved.id }));
    }
    setSheet(null);
  };

  const trash = async (i: number) => {
    await actions.trash(i);
    if (prefs.activeTemplate === i) setPrefs((p) => ({ ...p, activeTemplate: null, activeTemplateId: null }));
  };

  const noticeText = (n: TemplateNotice): string => {
    switch (n.kind) {
      case 'saved': return n.versionNo <= 1
        ? t('ui.productSelector.tpl.notice.savedNew')
        : t('ui.productSelector.tpl.notice.saved', { v: n.versionNo });
      case 'unchanged': return t('ui.productSelector.tpl.notice.unchanged', { v: n.versionNo });
      case 'renamed': return t('ui.productSelector.tpl.notice.renamed');
      case 'locked': return t('ui.productSelector.tpl.notice.locked');
      case 'unlocked': return t('ui.productSelector.tpl.notice.unlocked');
      case 'trashed': return t('ui.productSelector.tpl.notice.trashed', { name: n.name || t('ui.productSelector.appearance.templateDefault', { n: n.slot + 1 }) });
      case 'restored': return t('ui.productSelector.tpl.notice.restored', { name: n.name });
      case 'reverted': return t('ui.productSelector.tpl.notice.reverted', { from: n.from, v: n.versionNo });
      case 'slotSet': return n.name == null
        ? t('ui.productSelector.tpl.notice.slotCleared', { n: n.slot + 1 })
        : t('ui.productSelector.tpl.notice.slotSet', { n: n.slot + 1, name: n.name || t('ui.productSelector.appearance.templateDefault', { n: n.slot + 1 }) });
      case 'unreadable': return t('ui.productSelector.tpl.notice.unreadable');
      case 'failed': return t(`ui.productSelector.tpl.fail.${n.why}`);
    }
  };

  // 知らせの中身。庫・版の層が開いている間は層の底へ出す（層が面板を覆っても見える・同じ物を 2 つ並べない）
  const noticeInner = (
            notice ? (
              <>
                <span className={`flex-1 ${notice.kind === 'failed' || notice.kind === 'unreadable' ? 'font-semibold text-amber-700 dark:text-amber-400' : 'text-content'}`}>{noticeText(notice)}</span>
                {notice.kind === 'trashed' && (
                  <button type="button" data-testid="ps-tpl-undo" onClick={() => void actions.restore(notice.id)} className="h-7 shrink-0 rounded-md border border-line px-2 font-semibold text-content hover:bg-surface-hover">
                    {t('ui.productSelector.tpl.notice.undo')}
                  </button>
                )}
              </>
            ) : source === 'offline' ? (
              <span className="flex-1 font-semibold text-amber-700 dark:text-amber-400" data-testid="ps-tpl-offline">{t('ui.productSelector.tpl.source.offline')}</span>
            ) : null
  );

  return (
    <div ref={rootRef} className="relative flex items-center gap-1.5" data-testid="ps-appearance">
      <div className="flex gap-1.5" role="group" aria-label={t('ui.productSelector.appearance.templatesTitle')}>
        {views.map((v, i) => {
          const marked = isMarked(i, v);
          const active = marked && fitNow === 'fits';
          // ⑨ 当てた模板の並びがこの画面に入らない＝今回だけ自動配置。光らせず琥珀の枠で言う
          const noFit = marked && fitNow === 'noFit';
          const dirtyN = status?.kind === 'dirty' && status.slot === i && marked ? status.diffs.length : 0;
          const label = v.kind === 'empty' ? t('ui.productSelector.tpl.empty') : v.kind === 'deleted' ? t('ui.productSelector.tpl.deleted') : nameOf(i);
          const title = v.kind === 'empty' ? t('ui.productSelector.appearance.templateEmptyHint')
            : v.kind === 'deleted' ? `${nameOf(i)} · ${t('ui.productSelector.tpl.deletedHint')}`
            : `${nameOf(i)} · v${v.t.versionNo}${v.t.locked ? ` · ${t('ui.productSelector.tpl.lockedShort')}` : ''}${dirtyN ? ` · ${t('ui.productSelector.tpl.dirtyShort', { n: dirtyN })}` : ''}${noFit ? ` · ${t('ui.productSelector.tpl.noFitShort')}` : ''}`;
          const skin = active ? 'border-blue-500 bg-blue-600 text-white'
            : noFit ? 'border-amber-500 bg-surface-card text-content ring-1 ring-inset ring-amber-500 hover:border-amber-600'
            : v.kind === 'ok' ? 'border-line bg-surface-card text-content hover:border-blue-500'
            : v.kind === 'deleted' ? 'border-dashed border-amber-500 text-amber-700 dark:text-amber-400 font-medium hover:bg-surface-hover'
            : 'border-dashed border-line text-content-secondary font-normal hover:bg-surface-hover';
          return (
            <button
              key={i}
              type="button"
              data-testid={`ps-tpl-${i}`}
              data-state={v.kind}
              data-fit={noFit ? 'noFit' : undefined}
              aria-pressed={active}
              title={title}
              onClick={() => pressSlot(i)}
              className={`relative flex h-10 w-[120px] shrink-0 items-center gap-1.5 rounded-[10px] border px-2.5 text-left font-semibold transition-colors ${skin}`}
            >
              <span className="shrink-0 text-[13px] opacity-75">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-[14px]" data-testid={`ps-tpl-label-${i}`}>{label}</span>
              {v.kind === 'ok' && v.t.locked && (
                <LockIcon className="pointer-events-none absolute right-1 top-1 h-[11px] w-[11px] opacity-90" />
              )}
              {/* ⑤ 模板から変わっている（未保存）。角に浮かせる＝名前の幅を変えない（裁定 111） */}
              {dirtyN > 0 && (
                <span data-testid={`ps-tpl-dot-${i}`} aria-hidden="true" className="pointer-events-none absolute bottom-1 right-1 h-2 w-2 rounded-full bg-amber-500 ring-1 ring-white dark:ring-gray-900" />
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        data-testid="ps-appearance-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex h-10 items-center gap-1.5 rounded-lg px-3 text-sm transition-colors ${open ? 'bg-blue-600 font-bold text-white' : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'}`}
      >
        🎨 {t('ui.productSelector.appearance.button')}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={t('ui.productSelector.appearance.button')}
          data-testid="ps-appearance-panel"
          onKeyDown={(e) => {
            if (e.key === 'Escape') { e.stopPropagation(); if (overlay) setOverlay(null); else setOpen(false); }
          }}
          className="absolute right-0 top-full z-50 mt-2 w-[30rem] max-w-[92vw] space-y-3 rounded-2xl border border-line bg-surface-card p-3 text-sm shadow-2xl"
        >
          <section className="space-y-1.5">
            <h4 className="text-xs font-bold text-content-secondary">{t('ui.productSelector.appearance.colorsTitle')}</h4>
            <div className="max-h-32 space-y-0.5 overflow-y-auto">
              {categories.map((c) => {
                const skin = resolveHeaderStyle(c.color, prefs.headerColors[c.key], dark);
                const on = current?.key === c.key;
                return (
                  <button
                    key={c.key}
                    type="button"
                    data-testid={`ps-cat-${c.key}`}
                    aria-pressed={on}
                    onClick={() => setCatKey(c.key)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left ${on ? 'bg-surface-alt' : 'hover:bg-surface-hover'}`}
                  >
                    <span className="h-5 w-9 shrink-0 rounded-md border border-line" style={{ backgroundColor: skin.bg }} />
                    <span className="flex-1 truncate font-semibold text-content">{c.label}</span>
                    <span className="text-xs text-content-secondary">
                      {t(`ui.productSelector.appearance.swatch.${prefs.headerColors[c.key] ?? 'def'}`)}
                    </span>
                  </button>
                );
              })}
            </div>
            {current && (
              <div className="grid grid-cols-6 gap-1.5" data-testid="ps-swatches">
                {HEADER_SWATCHES.map((s) => {
                  const skin = resolveHeaderStyle(current.color, s.id, dark);
                  const selected = (prefs.headerColors[current.key] ?? 'def') === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      data-testid={`ps-swatch-${s.id}`}
                      aria-pressed={selected}
                      onClick={() => setPrefs((p) => {
                        const headerColors = { ...p.headerColors };
                        if (s.id === 'def') delete headerColors[current.key]; else headerColors[current.key] = s.id as Exclude<HeaderSwatchId, 'def'>;
                        return { ...p, headerColors };
                      })}
                      className={`flex h-10 items-center justify-center rounded-lg border border-line text-[11px] font-bold ${selected ? 'ring-2 ring-blue-500' : ''}`}
                      style={{ backgroundColor: skin.bg, color: skin.fg }}
                    >
                      {t(`ui.productSelector.appearance.swatch.${s.id}`)}
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          <section className="space-y-0.5">
            <h4 className="text-xs font-bold text-content-secondary">{t('ui.productSelector.appearance.showTitle')}</h4>
            {([
              ['showFav', t('ui.productSelector.appearance.showFav'), null],
              ['showFreq', t('ui.productSelector.appearance.showFreq'), t('ui.productSelector.appearance.showFreqHint', { days: PICK_WINDOW_DAYS, n: PICK_TOP_N })],
            ] as const).map(([key, label, hint]) => (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={prefs[key]}
                data-testid={`ps-toggle-${key}`}
                onClick={() => setPrefs((p) => ({ ...p, [key]: !p[key] }))}
                className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-surface-hover"
              >
                <span className="flex-1">
                  <span className="block font-semibold text-content">{label}</span>
                  {hint && <span className="block text-xs text-content-secondary">{hint}</span>}
                </span>
                <span className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${prefs[key] ? 'bg-green-500' : 'bg-line-strong'}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${prefs[key] ? 'left-[22px]' : 'left-0.5'}`} />
                </span>
              </button>
            ))}
          </section>

          {prefs.layout && (
            <button
              type="button"
              data-testid="ps-layout-reset"
              onClick={() => setPrefs((p) => ({ ...p, layout: null }))}
              className="flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-line text-sm font-semibold text-content-secondary hover:bg-surface-hover"
            >
              ↺ {t('ui.productSelector.appearance.resetLayout')}
            </button>
          )}

          <section className="space-y-1">
            <div className="flex items-center gap-2">
              <h4 className="min-w-0 flex-1 truncate text-xs font-bold text-content-secondary">{t('ui.productSelector.appearance.templatesTitle')}</h4>
              <button type="button" data-testid="ps-log-open" onClick={openLog} className="h-8 shrink-0 rounded-lg border border-line px-2.5 text-xs font-semibold text-content hover:bg-surface-hover">
                {t('ui.productSelector.log.open')}
              </button>
              <button type="button" data-testid="ps-tpl-library-open" onClick={openLibrary} className="h-8 shrink-0 rounded-lg border border-line px-2.5 text-xs font-semibold text-content hover:bg-surface-hover">
                {t('ui.productSelector.tpl.libraryOpen', { n: list.filter((x) => !x.deleted).length })}
              </button>
            </div>
            {views.map((v, i) => {
              const ok = v.kind === 'ok';
              const locked = ok && v.t.locked;
              const btn = 'h-9 shrink-0 rounded-lg border px-2.5 text-xs font-semibold hover:bg-surface-hover disabled:opacity-50';
              // 操作の区の各列は定幅（5.75 + 3 + 2.25 + 3.75 + 隙間 0.75 = 15.5rem）
              const saveW = 'w-[5.75rem]';
              const clearW = 'w-[3.75rem]';
              return (
                <div key={i} className="flex items-center gap-1.5" data-testid={`ps-tpl-row-${i}`}>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${isMarked(i, v) ? 'border-blue-500 bg-blue-600 text-white' : 'border-line text-content'}`}>{i + 1}</span>
                  <input
                    type="text"
                    data-testid={`ps-tpl-name-${i}`}
                    disabled={!ok || locked || busy}
                    maxLength={TEMPLATE_NAME_MAX}
                    defaultValue={v.kind === 'empty' ? '' : v.t.name}
                    key={`${i}-${v.kind}-${v.kind === 'empty' ? '' : `${v.t.id}-${v.t.name}`}`}
                    placeholder={v.kind === 'empty' ? t('ui.productSelector.appearance.templateEmpty') : t('ui.productSelector.appearance.templateDefault', { n: i + 1 })}
                    aria-label={t('ui.productSelector.appearance.templateNameAria', { n: i + 1 })}
                    title={locked ? t('ui.productSelector.tpl.lockedHint') : undefined}
                    onBlur={(e) => { if (ok && !locked && e.target.value.trim() !== v.t.name) void actions.rename(i, e.target.value); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                    className="system-field h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface-input px-2 text-sm text-content disabled:opacity-50"
                  />
                  {/* 操作の区は定幅（錠をかけても外しても他を動かさない・裁定 111） */}
                  <div className="flex w-[16.5rem] shrink-0 items-center justify-end gap-1">
                    {v.kind === 'deleted' ? (
                      <>
                        <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">{t('ui.productSelector.tpl.deleted')}</span>
                        <button type="button" data-testid={`ps-tpl-restore-${i}`} disabled={busy} onClick={() => void actions.restore(v.t.id)} className={`${btn} border-line text-content`}>
                          {t('ui.productSelector.tpl.restore')}
                        </button>
                      </>
                    ) : (
                      <>
                        {locked ? (
                          <button type="button" data-testid={`ps-tpl-saveas-${i}`} disabled={busy} onClick={() => openSave(i)} className={`${btn} ${saveW} truncate accent-blue-border accent-blue`}>
                            {t('ui.productSelector.tpl.saveAs')}
                          </button>
                        ) : (
                          <button type="button" data-testid={`ps-tpl-save-${i}`} disabled={busy} onClick={() => openSave(i)} className={`${btn} ${saveW} truncate accent-blue-border accent-blue`}>
                            {t('ui.productSelector.appearance.save')}
                          </button>
                        )}
                        {/* ② 版の一覧。空の枠は版が無いので同じ幅の空き */}
                        {ok ? (
                          <button type="button" data-testid={`ps-tpl-hist-${i}`} title={`v${v.t.versionNo}`} onClick={() => openHistory(v.t.id)} className={`${btn} w-[4rem] truncate px-1 border-line text-content`}>
                            {t('ui.productSelector.tpl.history')}
                          </button>
                        ) : <span aria-hidden="true" className="w-[4rem] shrink-0" />}
                        {/* 錠・削除は出ない間も同じ幅の空きを取る（錠をかけて削除が消えても、押した錠の釦が横へ滑らない） */}
                        {ok ? (
                          <button
                            type="button"
                            data-testid={`ps-tpl-lock-${i}`}
                            aria-pressed={locked}
                            disabled={busy}
                            title={locked ? t('ui.productSelector.tpl.unlock') : t('ui.productSelector.tpl.lock')}
                            aria-label={locked ? t('ui.productSelector.tpl.unlock') : t('ui.productSelector.tpl.lock')}
                            onClick={() => toggleLock(i)}
                            className={`${btn} flex w-9 items-center justify-center px-0 ${locked ? 'border-blue-500 bg-blue-600 text-white hover:bg-blue-700' : 'border-line text-content-secondary'}`}
                          >
                            <LockIcon className="h-3.5 w-3.5" />
                          </button>
                        ) : <span aria-hidden="true" className="w-9 shrink-0" />}
                        {ok && !locked ? (
                          <button type="button" data-testid={`ps-tpl-clear-${i}`} disabled={busy} onClick={() => void trash(i)} className={`${btn} ${clearW} truncate border-line text-content-secondary`}>
                            {t('ui.productSelector.appearance.clear')}
                          </button>
                        ) : <span aria-hidden="true" data-testid={`ps-tpl-clear-gap-${i}`} className={`${clearW} shrink-0`} />}
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            <p className="text-[11px] text-content-secondary">{t('ui.productSelector.appearance.scopeNote')}</p>
          </section>

          {/* 知らせの予約枠（高さ固定・空でも場所を取る＝出入りで面板の中身を動かさない） */}
          <div className="flex min-h-[2.25rem] items-center gap-2 rounded-lg bg-surface-alt px-2 text-xs" data-testid="ps-tpl-notice" aria-live={overlay ? undefined : 'polite'}>
            {overlay ? null : noticeInner}
          </div>

          {overlay && (
            <div
              className="absolute inset-0 z-[5] flex flex-col rounded-2xl bg-surface-card p-3"
              data-testid={overlay.kind === 'library' ? 'ps-tpl-library' : overlay.kind === 'log' ? 'ps-tpl-log' : 'ps-tpl-history'}
            >
              <div className="flex h-9 shrink-0 items-center gap-2">
                <button type="button" data-testid="ps-tpl-overlay-back" onClick={() => setOverlay(null)} className="h-8 shrink-0 rounded-lg border border-line px-2.5 text-xs font-semibold text-content hover:bg-surface-hover">
                  ‹ {t('ui.productSelector.tpl.back')}
                </button>
                <h4 className="min-w-0 flex-1 truncate text-sm font-bold text-content">
                  {overlay.kind === 'library'
                    ? t('ui.productSelector.tpl.libraryTitle', { n: list.filter((x) => !x.deleted).length })
                    : overlay.kind === 'log'
                      ? t('ui.productSelector.log.title')
                      : t('ui.productSelector.tpl.historyTitle', { name: list.find((x) => x.id === overlay.id)?.name || '' })}
                </h4>
              </div>
              {overlay.kind === 'log' ? (
                <div className="mt-2 flex min-h-0 flex-1 flex-col">
                  <ProductSelectorChangeLog host={changeLog} />
                </div>
              ) : (
              <div className="mt-2 min-h-0 flex-1 space-y-1 overflow-y-auto pr-1">
                {overlay.kind === 'library' ? (
                  <>
                    {list.filter((x) => !x.deleted).length === 0 && (
                      <p className="text-xs text-content-secondary">{t('ui.productSelector.tpl.libraryEmpty')}</p>
                    )}
                    {list.filter((x) => !x.deleted).map((lt) => (
                      <div key={lt.id} className="flex items-center gap-2 rounded-lg px-1 py-1 hover:bg-surface-hover" data-testid={`ps-lib-row-${lt.id}`}>
                        <TemplatePreview data={lt.data} colorOf={colorOf} auto={compareCtx?.auto} testId={`ps-lib-prev-${lt.id}`} />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1 font-semibold text-content">
                            <span className="truncate" title={lt.name}>{lt.name || t('ui.productSelector.tpl.unnamed')}</span>
                            {lt.locked && <LockIcon className="h-3 w-3 shrink-0 text-content-secondary" />}
                          </span>
                          <span className="block truncate text-[11px] text-content-secondary">
                            {[`v${lt.versionNo}`, lt.signedName, formatSavedAt(lt.savedAt)].filter(Boolean).join(' · ')}
                          </span>
                        </span>
                        <span role="group" aria-label={t('ui.productSelector.tpl.slotsAria')} className="flex shrink-0 gap-0.5">
                          {views.map((sv, si) => {
                            const on = sv.kind !== 'empty' && sv.t.id === lt.id;
                            return (
                              <button
                                key={si}
                                type="button"
                                data-testid={`ps-lib-chip-${lt.id}-${si}`}
                                aria-pressed={on}
                                disabled={busy}
                                title={t('ui.productSelector.tpl.chipHint', { n: si + 1 })}
                                onClick={() => pressChip(si, lt.id)}
                                className={`h-8 w-8 rounded-md border text-xs font-bold disabled:opacity-50 ${on ? 'border-blue-500 bg-blue-600 text-white' : 'border-line text-content hover:bg-surface-hover'}`}
                              >
                                {si + 1}
                              </button>
                            );
                          })}
                        </span>
                        <button type="button" data-testid={`ps-lib-hist-${lt.id}`} onClick={() => setOverlay({ kind: 'history', id: lt.id })} className="h-8 w-[4rem] shrink-0 truncate rounded-lg border border-line px-1 text-xs font-semibold text-content hover:bg-surface-hover">
                          {t('ui.productSelector.tpl.history')}
                        </button>
                      </div>
                    ))}
                    <h5 className="pt-2 text-xs font-bold text-content-secondary">{t('ui.productSelector.tpl.trashTitle')}</h5>
                    {list.filter((x) => x.deleted).length === 0 ? (
                      <p className="text-xs text-content-secondary">{t('ui.productSelector.tpl.trashEmpty')}</p>
                    ) : list.filter((x) => x.deleted).map((dt) => (
                      <div key={dt.id} className="flex items-center gap-2 rounded-lg px-1 py-1" data-testid={`ps-trash-row-${dt.id}`}>
                        <TemplatePreview data={dt.data} colorOf={colorOf} auto={compareCtx?.auto} />
                        <span className="min-w-0 flex-1 truncate font-semibold text-content-secondary" title={dt.name}>{dt.name || t('ui.productSelector.tpl.unnamed')}</span>
                        <button type="button" data-testid={`ps-trash-restore-${dt.id}`} disabled={busy} onClick={() => void actions.restore(dt.id)} className="h-8 shrink-0 rounded-lg border border-line px-2.5 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-50">
                          {t('ui.productSelector.tpl.restore')}
                        </button>
                      </div>
                    ))}
                  </>
                ) : (() => {
                  const ht = list.find((x) => x.id === overlay.id);
                  if (!ht) return null;
                  if (!hist || hist.loading) return <p className="text-xs text-content-secondary">{t('ui.productSelector.tpl.historyLoading')}</p>;
                  if (!hist.versions) return <p className="text-xs font-semibold text-amber-700 dark:text-amber-400">{t('ui.productSelector.tpl.historyUnreadable')}</p>;
                  const cur = hist.versions[0];
                  return (
                    <>
                      <p className="text-[11px] text-content-secondary">
                        {ht.locked ? t('ui.productSelector.tpl.historyLockedNote') : t('ui.productSelector.tpl.historyNote')}
                      </p>
                      {hist.versions.map((hv, k) => {
                        const isCur = k === 0;
                        const n = !isCur && hv.data && cur?.data && compareCtx ? templateDiffs(hv.data, cur.data, compareCtx).length : null;
                        return (
                          <div key={hv.versionNo} className="flex items-center gap-2 rounded-lg px-1 py-1" data-testid={`ps-ver-row-${hv.versionNo}`}>
                            <TemplatePreview data={hv.data} colorOf={colorOf} auto={compareCtx?.auto} />
                            <span className="min-w-0 flex-1">
                              <span className="flex items-center gap-1.5 font-semibold text-content">
                                v{hv.versionNo}
                                {isCur && <span className="rounded bg-blue-600 px-1 text-[10px] font-bold text-white">{t('ui.productSelector.tpl.current')}</span>}
                              </span>
                              <span className="block truncate text-[11px] text-content-secondary">
                                {[hv.signedName || t('ui.productSelector.tpl.unsigned'), hv.browser, formatSavedAt(hv.savedAt)].filter(Boolean).join(' · ')}
                              </span>
                              {(() => {
                                const sub = [
                                  hv.viewportW ? t('ui.productSelector.tpl.savedWidth', { w: hv.viewportW }) : '',
                                  revertedFromOf(hv.note) != null ? t('ui.productSelector.tpl.revertedFrom', { v: revertedFromOf(hv.note) as number }) : hv.note,
                                  n == null ? '' : n === 0 ? t('ui.productSelector.tpl.sameAsCurrent') : t('ui.productSelector.tpl.diffFromCurrent', { n }),
                                ].filter(Boolean).join(' · ');
                                return (
                                  <span className="block truncate text-[11px] text-content-secondary" title={sub} data-testid={`ps-ver-sub-${hv.versionNo}`}>
                                    {sub}
                                  </span>
                                );
                              })()}
                            </span>
                            {/* 釦の席は全行に取る（現在の行・錠の模板でも幅を変えない） */}
                            <span className="flex w-[8.5rem] shrink-0 justify-end">
                              {!isCur && !ht.locked && hv.data && (
                                <button type="button" data-testid={`ps-ver-revert-${hv.versionNo}`} disabled={busy} onClick={() => void revertTo(ht, hv.versionNo)} className="h-8 w-full truncate rounded-lg border px-2 text-xs font-semibold accent-blue-border accent-blue hover:bg-surface-hover disabled:opacity-50">
                                  {t('ui.productSelector.tpl.revertTo')}
                                </button>
                              )}
                            </span>
                          </div>
                        );
                      })}
                    </>
                  );
                })()}
              </div>
              )}
              <p className="mt-2 shrink-0 text-[11px] text-content-secondary">{t(overlay.kind === 'log' ? 'ui.productSelector.log.note' : 'ui.productSelector.tpl.libraryNote')}</p>
              <div className="mt-2 flex min-h-[2.25rem] shrink-0 items-center gap-2 rounded-lg bg-surface-alt px-2 text-xs" data-testid="ps-tpl-overlay-notice" aria-live="polite">
                {noticeInner}
              </div>
            </div>
          )}

          {sheet && (
            <div className="absolute inset-0 z-10 flex items-center justify-center rounded-2xl bg-black/30 p-3" data-testid="ps-tpl-sheet">
              <div
                role="dialog"
                aria-modal="true"
                onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setSheet(null); } }}
                className="w-full space-y-2 rounded-xl border border-line bg-surface-card p-3 shadow-2xl"
              >
                {sheet.kind === 'unlock' ? (
                  <>
                    <h5 className="text-sm font-bold text-content">{t('ui.productSelector.tpl.unlockTitle', { name: nameOf(sheet.slot) })}</h5>
                    <p className="text-xs text-content-secondary">{t('ui.productSelector.tpl.unlockBody')}</p>
                  </>
                ) : sheet.kind === 'replaceLocked' ? (
                  <>
                    <h5 className="text-sm font-bold text-content" data-testid="ps-tpl-sheet-title">{t('ui.productSelector.tpl.replaceLockedTitle', { n: sheet.slot + 1, name: nameOf(sheet.slot) })}</h5>
                    <p className="text-xs text-content-secondary">{t('ui.productSelector.tpl.replaceLockedBody')}</p>
                  </>
                ) : (
                  <>
                    <h5 className="text-sm font-bold text-content" data-testid="ps-tpl-sheet-title">
                      {(() => {
                        const v = views[sheet.slot];
                        if (sheet.kind === 'saveAs') return t('ui.productSelector.tpl.saveAsTitle');
                        if (v.kind === 'ok') return t('ui.productSelector.tpl.saveTitle', { name: nameOf(sheet.slot), v: v.t.versionNo + 1 });
                        return t('ui.productSelector.tpl.saveNewTitle', { n: sheet.slot + 1 });
                      })()}
                    </h5>
                    {sheet.kind === 'saveAs' && (
                      <>
                        {views[sheet.slot].kind === 'ok' && (
                          <p className="text-xs text-content-secondary">{t('ui.productSelector.tpl.saveAsKeep', { name: nameOf(sheet.slot) })}</p>
                        )}
                        <label className="block text-xs font-semibold text-content-secondary">
                          {t('ui.productSelector.tpl.newName')}
                          <input
                            type="text"
                            data-testid="ps-tpl-newname"
                            maxLength={TEMPLATE_NAME_MAX}
                            value={newName}
                            onChange={(e) => setNewName(e.target.value)}
                            className="system-field mt-1 h-9 w-full rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
                          />
                        </label>
                      </>
                    )}
                    <label className="block text-xs font-semibold text-content-secondary">
                      {t('ui.productSelector.tpl.signedName')}
                      <input
                        type="text"
                        data-testid="ps-tpl-signed"
                        maxLength={20}
                        value={signedName}
                        onChange={(e) => setSignedName(e.target.value)}
                        className="system-field mt-1 h-9 w-full rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
                      />
                    </label>
                  </>
                )}
                <div className="flex justify-end gap-1.5 pt-1">
                  <button type="button" data-testid="ps-tpl-sheet-cancel" onClick={() => setSheet(null)} className="h-9 rounded-lg border border-line px-3 text-xs font-semibold text-content hover:bg-surface-hover">
                    {t('ui.productSelector.tpl.cancel')}
                  </button>
                  <button type="button" data-testid="ps-tpl-sheet-ok" disabled={busy} onClick={() => void submitSheet()} className="h-9 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50">
                    {sheet.kind === 'unlock' ? t('ui.productSelector.tpl.unlockConfirm')
                      : sheet.kind === 'replaceLocked' ? t('ui.productSelector.tpl.replaceLockedConfirm')
                      : t('ui.productSelector.tpl.confirmSave')}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
