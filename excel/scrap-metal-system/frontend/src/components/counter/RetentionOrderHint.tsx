import { useEffect, useMemo, useRef, useState } from 'react';
import { retentionApi, type RetentionOrderHint as Hint, type RetentionProductGap } from '../../api/retention';
import { useI18n } from '../../i18n/useI18n';
import { ORDER_SHORTCUT_EVENT } from '../../utils/orderShortcuts';
import { competitorName, gapText } from '../../utils/customerFollow';
import { focusInOtherOverlay, resolveOrderHint, staleDayLabel, type HintSlipLine } from '../../utils/retentionOrderHint';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';

/** 読み込みがこれより長いときだけ骨組みを出す（大半の客は札が無く、一瞬の骨組みは目障り・D 稿 ④-D） */
const SKELETON_DELAY_MS = 300;
/** 層の帳簿（utils/layerStack）に積む名前。表が開いている間だけ積む */
const LAYER = 'retention-order-hint-table';

const yen = (n: number) => Math.round(n).toLocaleString('ja-JP');

/**
 * 開単の「価格敏感」提示 1 行（裁定 306〔仮番〕第②便・D 稿 3xwu2rVnkAyufSAHAyg5Sh ④）。
 *
 * 🔴 置き場は客人確認の区（410px）の 1 行目＝「法人ですか？」と同じ 26px の行の後ろ。行の高さは区の grid が持つので、
 * 出ても消えても下は 1px も動かない（裁定 111）。「法人ですか？」等が先に居れば、こちらが縮む（省略記号）。
 * 差の表は浮き層（下を押し下げない・Esc／外を押すと閉じる）。単価・伝票には触れない。客の iPad には出ない。
 * 何を出すかの判断は `utils/retentionOrderHint.ts`（JSX に条件を書かない）。
 */
export default function RetentionOrderHint({ customerId, allowed, lines, active }: {
  customerId: number | null | undefined;
  allowed: boolean;
  lines: HintSlipLine[];
  /** 表に出ているタブか（快捷键はそのタブだけに効く） */
  active: boolean;
}) {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<{ customerId: number; hint: Hint | null } | null>(null);
  const [slow, setSlow] = useState(false);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const want = allowed && customerId != null ? customerId : null;
  useEffect(() => {
    setOpen(false);
    setPinned(false);
    if (want == null) return;
    const controller = new AbortController();
    setSlow(false);
    const timer = window.setTimeout(() => setSlow(true), SKELETON_DELAY_MS);
    retentionApi.orderHint(want, controller.signal)
      .then(({ data }) => { if (!controller.signal.aborted) setLoaded({ customerId: want, hint: data }); })
      // 読めない（権限・通信）ときは何も出さない。営業は止めない
      .catch(() => { if (!controller.signal.aborted) setLoaded({ customerId: want, hint: null }); })
      .finally(() => window.clearTimeout(timer));
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [want]);

  const loading = want != null && loaded?.customerId !== want;
  const view = useMemo(() => resolveOrderHint({
    allowed: want != null, loading, hint: loading ? null : loaded?.hint ?? null, lines,
  }), [want, loading, loaded, lines]);

  const canOpen = view.kind === 'lower' || view.kind === 'same';
  // 押す／快捷键 = 留める⇄閉じる（hover で開いているだけなら留める）
  const toggle = () => { const next = !pinned; setPinned(next); setOpen(next); };
  const toggleRef = useRef(toggle);
  toggleRef.current = () => { if (active && canOpen) toggle(); };
  useEffect(() => {
    const on = (e: Event) => { if ((e as CustomEvent).detail === 'retentionHint') toggleRef.current(); };
    window.addEventListener(ORDER_SHORTCUT_EVENT, on);
    return () => window.removeEventListener(ORDER_SHORTCUT_EVENT, on);
  }, []);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      // 最前面のときだけ・別の窓（F2 の商品選択など）に焦点が在る間は、その窓の Escape なので触らない
      if (e.key !== 'Escape' || e.isComposing || !isTopLayer(LAYER) || focusInOtherOverlay(document.activeElement, boxRef.current)) return;
      e.stopPropagation(); setOpen(false); setPinned(false);
    };
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) { setOpen(false); setPinned(false); }
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onDown, true);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerdown', onDown, true); };
  }, [open]);

  useLayer(LAYER, open);

  if (view.kind === 'none') return null;
  if (view.kind === 'loading') {
    return (
      <div data-testid="retention-order-hint" data-kind="loading" aria-hidden="true" className="flex min-w-0 flex-1 items-center gap-2">
        {slow && <><span className="h-3 w-16 shrink-0 animate-pulse rounded bg-surface-alt" /><span className="h-3 w-40 min-w-0 animate-pulse rounded bg-surface-alt" /></>}
      </div>
    );
  }
  const competitor = competitorName(loaded?.hint?.competitorCode ?? 'SHINEI');
  const tag = <span className="shrink-0 rounded border border-amber-300 bg-amber-50 px-1.5 text-[11px] font-bold leading-[18px] text-amber-800 dark:border-amber-500/60 dark:bg-amber-900/30 dark:text-amber-200">{t('retentionHint.tag')}</span>;

  if (view.kind === 'noPrice') {
    return (
      <div data-testid="retention-order-hint" data-kind="noPrice" className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-content-secondary">
        {tag}<span className="min-w-0 truncate">{t('retentionHint.noPrice', { competitor })}</span>
      </div>
    );
  }

  const today = loaded?.hint?.today ?? '';
  const body = view.kind === 'same' ? (
    <span className="min-w-0 truncate text-content-secondary">{t('retentionHint.same', { competitor, product: view.productName })}</span>
  ) : (
    <span className="flex min-w-0 items-center gap-1 truncate">
      {view.staleDay && (() => {
        const s = staleDayLabel(view.staleDay, today);
        return <span className="shrink-0 text-content-secondary">{s.kind === 'yesterday'
          ? t('retentionHint.staleYesterday', { competitor })
          : t('retentionHint.staleDate', { competitor, date: s.text })}</span>;
      })()}
      <span className="shrink-0 font-semibold">{view.row.productName}</span>
      {!view.staleDay && <>
        <span className="shrink-0">{competitor} <b className="tabular-nums">{yen(view.row.competitorPrice)}</b></span>
        {view.reported && <span className="shrink-0 rounded border border-violet-300 px-1 text-[10px] font-bold leading-4 text-violet-700 dark:border-violet-500/60 dark:text-violet-300">{t('retentionHint.reported')}</span>}
        <span className="shrink-0">／{t('retentionHint.ours')} <b className="tabular-nums">{yen(view.row.ourPrice)}</b></span>
      </>}
      <b className="shrink-0 tabular-nums text-red-700 dark:text-red-400">{view.gapLabel}</b>
    </span>
  );
  const tail = view.kind === 'lower' && view.staleDay
    ? <span className="ml-auto shrink-0 pl-1 text-[11px] text-content-tertiary">{t('retentionHint.updateAt')}</span>
    : view.kind === 'lower' && view.more > 0
      ? <span className="ml-auto shrink-0 pl-1 font-bold text-[#0071e3] dark:text-blue-300">{t('retentionHint.more', { n: view.more })} ›</span>
      : null;

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- hover で表を出すだけ（押す・快捷键は中の button が受ける）
    <div ref={boxRef} data-testid="retention-order-hint" data-kind={view.kind} className="relative flex min-w-0 flex-1"
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => { if (!pinned) setOpen(false); }}>
      <button type="button" data-testid="retention-order-hint-open" aria-expanded={open}
        title={t('retentionHint.open', { competitor })}
        onClick={toggle}
        className={`flex h-[22px] min-w-0 flex-1 items-center gap-1.5 overflow-hidden whitespace-nowrap rounded-md border px-1.5 text-xs ${view.kind === 'lower'
          ? 'border-amber-300 bg-amber-50/70 text-content dark:border-amber-500/50 dark:bg-amber-900/20'
          : 'border-line bg-surface-alt text-content-secondary'}`}>
        {tag}{body}{tail}
      </button>
      {open && <GapTable competitor={competitor} rows={view.rows} today={today} title={t('retentionHint.popTitle', { competitor })} />}
    </div>
  );
}

function GapTable({ competitor, rows, today, title }: { competitor: string; rows: RetentionProductGap[]; today: string; title: string }) {
  const { t } = useI18n();
  return (
    <div role="dialog" data-testid="retention-order-hint-table"
      className="absolute right-0 top-[calc(100%+4px)] z-40 flex w-[400px] max-w-[90vw] flex-col gap-1.5 rounded-xl border border-line bg-surface-card p-3 text-xs shadow-xl">
      <b className="text-[13px]">{title}</b>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-left text-[11px] text-content-secondary">
            <th className="py-1 pr-2 font-bold">{t('retentionHint.col.product')}</th>
            <th className="py-1 pr-2 text-right font-bold">{competitor}</th>
            <th className="py-1 pr-2 text-right font-bold">{t('retentionHint.col.ours')}</th>
            <th className="py-1 pr-2 text-right font-bold">{t('retentionHint.col.diff')}</th>
            <th className="py-1 font-bold">{t('retentionHint.col.source')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => {
            const g = gapText(r.gap);
            const day = r.competitorDay && r.competitorDay !== today ? ` ${Number(r.competitorDay.slice(5, 7))}/${Number(r.competitorDay.slice(8, 10))}` : '';
            return (
              <tr key={r.productId} className="border-t border-line">
                <td className="py-1 pr-2">{r.productName}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{yen(r.competitorPrice)}</td>
                <td className="py-1 pr-2 text-right tabular-nums">{yen(r.ourPrice)}</td>
                <td className={`py-1 pr-2 text-right tabular-nums ${g.kind === 'cheaper' ? 'font-bold text-red-700 dark:text-red-400' : 'text-content-secondary'}`}>
                  {g.kind === 'cheaper' ? g.text : t('retentionHint.notLower')}</td>
                <td className="py-1"><span className={`rounded border px-1 text-[10px] font-bold ${r.competitorSource === 'REPORTED'
                  ? 'border-violet-300 text-violet-700 dark:border-violet-500/60 dark:text-violet-300' : 'border-line text-content-secondary'}`}>
                  {(r.competitorSource === 'REPORTED' ? t('retentionHint.src.reported') : t('retentionHint.src.official')) + day}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <span className="text-[11px] text-content-secondary">{t('retentionHint.note')}</span>
    </div>
  );
}
