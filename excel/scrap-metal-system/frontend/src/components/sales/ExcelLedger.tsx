import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { customerApi } from '../../api/customers';
import { excelSaleLedgerApi, type ExcelGroupView, type ExcelLedgerScreen, type ExcelRowView } from '../../api/excelSaleLedger';
import { useLayer } from '../../hooks/useLayer';
import { useI18n } from '../../i18n/useI18n';
import type { Customer } from '../../types';
import { isTopLayer } from '../../utils/layerStack';
import { formatYen } from '../../utils/money';
import {
  EXCEL_REVIEW_KINDS, excelResultKey, excelReviewItems, excelWeightDiff,
  type ExcelChipKind, type ExcelReviewItem, type ExcelSlotState,
} from '../../utils/excelSaleLedger';

/**
 * Excel「売鉄記録」表との照合の画面部品（裁定 307〔仮番〕）。判断は utils/excelSaleLedger.ts、ここは並べるだけ。
 * どの部品も席の幅と高さを先に決め、状態で字だけ差し替える（111）。
 */

const btn = 'inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-md border px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40';
const kg = (v: number | null | undefined) => (v == null ? '—' : Number(v).toLocaleString('ja-JP', { minimumFractionDigits: 0, maximumFractionDigits: 2 }));

/** 押した操作を送る（保存待ちを先に送り、後で表と照合を読み直すのは呼ぶ側）。送れたら true */
export type ExcelAct = (send: () => Promise<unknown>) => Promise<boolean>;

/** 頁頭の席: 「Excel 最終受信 …」＋「要確認 N」。幅は固定（左 26rem・釦 7.5rem） */
export function ExcelLedgerSlot({ state, at, count, onRetry, onOpen }: {
  state: ExcelSlotState; at: string; count: number | null; onRetry: () => void; onOpen: () => void;
}) {
  const { t } = useI18n();
  const text = state === 'today' ? t('saleExcel.slot.today', { time: at })
    : state === 'notYet' ? t('saleExcel.slot.notYet', { time: at })
      : state === 'never' ? t('saleExcel.slot.never')
        : state === 'fail' ? t('saleExcel.slot.fail') : t('saleExcel.slot.loading');
  const tone = state === 'notYet' || state === 'fail' ? 'accent-amber' : 'text-content-secondary';
  const label = count == null ? t('saleExcel.review.unknown') : count > 0 ? t('saleExcel.review.button', { count }) : t('saleExcel.review.none');
  return <div className="flex items-center gap-2" data-testid="sales-excel-slot" data-state={state}>
    <div className="flex h-9 w-[26rem] min-w-0 items-center justify-end gap-2">
      <p role="status" className={`min-w-0 truncate text-sm ${tone}`} title={text} data-testid="sales-excel-slot-text">{text}</p>
      {/* 席は残して見えなくする（読めなかった時だけ出す・111） */}
      <button type="button" onClick={onRetry} aria-hidden={state !== 'fail' || undefined} tabIndex={state === 'fail' ? undefined : -1} data-testid="sales-excel-slot-retry"
        className={`${btn} w-[5.5rem] shrink-0 border-line bg-surface-card text-content ${state === 'fail' ? '' : 'invisible'}`}>{t('saleExcel.slot.retry')}</button>
    </div>
    <button type="button" onClick={onOpen} aria-haspopup="dialog" data-testid="sales-excel-review-open"
      className={`${btn} min-h-touch w-[7.5rem] overflow-hidden ${count != null && count > 0 ? 'border-amber-500 accent-amber' : 'border-line bg-surface-card text-content-secondary'}`}>
      <span className="truncate tabular-nums">{label}</span>
    </button>
  </div>;
}

const CHIP_TONE: Record<ExcelChipKind, string> = {
  ok: 'border-green-600 accent-green',
  auto: 'border-blue-600 accent-blue',
  review: 'border-amber-500 accent-amber',
  buyer: 'border-amber-500 accent-amber',
  manual: 'border-amber-500 accent-amber',
  kept: 'border-line text-content-secondary',
  noslip: 'border-line text-content-secondary',
  product: 'border-line text-content-secondary',
  unknown: 'border-line text-content-secondary',
  paid: 'border-line text-content-secondary',
  locked: 'border-line text-content-secondary',
  none: 'border-dashed border-line text-content-tertiary',
  waiting: 'border-dashed border-amber-500 accent-amber',
  before: 'border-transparent text-content-tertiary',
};

/** 一覧の Excel 列の札。幅は固定（LedgerPill と同じ 6.5rem） */
export function ExcelChip({ kind }: { kind: ExcelChipKind | null }) {
  const { t } = useI18n();
  // 検索中（期間の外も並ぶ）は照合を読んでいないので何も言わない（「未着」と嘘を言わない）
  if (kind == null) return <span className="inline-block h-7 w-[6.5rem]" aria-hidden />;
  return <span data-testid="sales-excel-chip" data-kind={kind} title={t(excelResultKey(kind))}
    className={`inline-flex h-7 w-[6.5rem] shrink-0 items-center justify-center truncate rounded-full border px-2 text-xs font-semibold ${CHIP_TONE[kind]}`}>{t(`saleExcel.chip.${kind}`)}</span>;
}

/** Excel にだけ在る組（買主が分からない・伝票が無い）。一覧に縞の行で出し、押すと要確認の窓 */
/** onOpen が無い組（伝票なし等・確認することが無い）は押せない行にする（押して「確認することはありません」と言わない） */
export function ExcelGhostRow({ g, kind, span, onOpen }: { g: ExcelGroupView; kind: ExcelChipKind; span: number; onOpen?: () => void }) {
  const { t } = useI18n();
  const live = g.rows.filter(r => r.state !== 'SUSPECT_DELETED');
  const name = g.buyerName ?? g.companyName ?? '';
  return <tr data-excel-ghost={`${g.date}|${g.companyKey}`} onClick={onOpen} title={onOpen || kind == null ? undefined : t(excelResultKey(kind))}
    className={`border-t border-line bg-[repeating-linear-gradient(135deg,transparent_0_8px,color-mix(in_srgb,var(--card-bg)_92%,#f59e0b)_8px_16px)] ${onOpen ? 'cursor-pointer hover:bg-surface-hover' : ''}`}>
    <td className="px-2 py-2 tabular-nums text-content-secondary">{g.date}</td>
    <td className="px-2 py-1">
      {onOpen ? <button type="button" onClick={ev => { ev.stopPropagation(); onOpen(); }} title={name}
        className="flex w-full items-center rounded text-left font-medium text-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600">
        <span className="min-w-0 flex-1 truncate">{name}</span>
      </button> : <span className="flex w-full items-center font-medium text-content"><span className="min-w-0 flex-1 truncate" title={name}>{name}</span></span>}
    </td>
    <td colSpan={span} className="truncate px-2 py-2 text-sm text-content-secondary">
      {t('saleExcel.ghost.line', { count: live.length, kg: kg(g.excelNetTotal) })}
    </td>
    <td className="px-2 py-1.5"><ExcelChip kind={kind} /></td>
  </tr>;
}

const REVIEW_LAYER = 'sales-excel-review';

/** 要確認の窓（右に浮く 700px）。Escape は最前面のときだけ */
export function ExcelReviewPanel({ screen, act, onOpenGroup, onClose }: {
  screen: ExcelLedgerScreen; act: ExcelAct; onOpenGroup: (g: ExcelGroupView) => void; onClose: () => void;
}) {
  const { t } = useI18n();
  useLayer(REVIEW_LAYER, true);
  const closeRef = useRef(onClose);
  useLayoutEffect(() => { closeRef.current = onClose; });
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || !isTopLayer(REVIEW_LAYER)) return;
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  const items = excelReviewItems(screen.reviewGroups ?? screen.groups.filter(g => (g.needs ?? []).length > 0));
  const copies = screen.pendingCopies ?? [];
  const empty = items.length === 0 && copies.length === 0;
  return <div role="presentation" className="fixed inset-0 z-[56]">
    <button type="button" tabIndex={-1} aria-hidden="true" className="absolute inset-0 cursor-default border-0 bg-black/20 p-0" onClick={onClose} />
    <div ref={ref} role="dialog" aria-modal="true" aria-label={t('saleExcel.panel.title')} tabIndex={-1} data-testid="sales-excel-review"
      className="absolute inset-y-0 right-0 flex w-full flex-col bg-surface-card shadow-2xl outline-none md:w-[min(700px,96vw)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3">
        <h2 className="min-w-0 flex-1 truncate text-lg font-bold text-content-heading">{t('saleExcel.panel.title')}</h2>
        <button type="button" onClick={onClose} aria-label={t('ui.dialog.closeEsc')} className={`${btn} w-9 border-line text-content-secondary`}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        {empty && <p className="text-base text-content-secondary" data-testid="sales-excel-review-empty">{t('saleExcel.panel.empty')}</p>}
        {EXCEL_REVIEW_KINDS.map(kind => {
          const list = items.filter(i => i.kind === kind);
          if (list.length === 0) return null;
          return <section key={kind} aria-label={t(`saleExcel.panel.kind.${kind}`)}>
            <h3 className="mb-2 font-semibold text-content-heading">{t(`saleExcel.panel.kind.${kind}`)} <span className="tabular-nums text-content-secondary">{list.length}</span></h3>
            <ul className="space-y-2">{list.map(item => <ReviewItem key={item.key} item={item} act={act} onOpenGroup={onOpenGroup} />)}</ul>
          </section>;
        })}
        {copies.length > 0 && <section aria-label={t('saleExcel.panel.kind.copies')}>
          <h3 className="mb-2 font-semibold text-content-heading">{t('saleExcel.panel.kind.copies')} <span className="tabular-nums text-content-secondary">{copies.length}</span></h3>
          <ul className="space-y-2">{copies.map(c => <li key={c.snapshotId} className="rounded-lg border border-line px-3 py-2" data-testid="sales-excel-copy">
            <p className="text-sm font-medium">{c.workbookName ?? '—'}<span className="ml-2 tabular-nums text-content-secondary">{c.receivedAt?.replace('T', ' ').slice(0, 16)}</span></p>
            <p className="mb-2 break-all text-xs text-content-secondary">{t('saleExcel.panel.copyHelp', { path: c.path ?? '—' })}</p>
            <ActButtons act={act} buttons={[
              { label: t('saleExcel.panel.copyAccept'), testId: 'sales-excel-copy-accept', primary: true, send: () => excelSaleLedgerApi.resolveCopy(c.snapshotId, true) },
              { label: t('saleExcel.panel.copyReject'), testId: 'sales-excel-copy-reject', send: () => excelSaleLedgerApi.resolveCopy(c.snapshotId, false) },
            ]} />
          </li>)}</ul>
        </section>}
      </div>
    </div>
  </div>;
}

function ReviewItem({ item, act, onOpenGroup }: { item: ExcelReviewItem; act: ExcelAct; onOpenGroup: (g: ExcelGroupView) => void }) {
  const { t } = useI18n();
  const g = item.group;
  const name = g.buyerName ?? g.companyName ?? '';
  return <li className="rounded-lg border border-line px-3 py-2" data-testid={`sales-excel-item-${item.kind}`}>
    <div className="mb-1 flex items-center gap-2">
      <p className="min-w-0 flex-1 truncate text-sm font-medium" title={name}><span className="tabular-nums text-content-secondary">{g.date}</span>{' '}{name}</p>
      {g.buyerId != null && g.slipIds.length > 0 && item.kind !== 'buyer' && <button type="button" onClick={() => onOpenGroup(g)} className={`${btn} border-line text-content-secondary`}>{t('saleExcel.panel.open')}</button>}
    </div>
    <ReviewBody item={item} act={act} />
  </li>;
}

function ReviewBody({ item, act }: { item: ExcelReviewItem; act: ExcelAct }) {
  const { t } = useI18n();
  const g = item.group;
  const ref = (r: ExcelRowView) => ({ workbookId: r.workbookId, clientId: r.clientId });
  if (item.kind === 'buyer') return <BuyerPicker companyName={g.companyName ?? ''} act={act} />;
  if (item.kind === 'manual') return <>
    <p className="mb-2 text-xs text-content-secondary">{t('saleExcel.result.manual')}</p>
    <ActButtons act={act} buttons={[
      { label: t('saleExcel.panel.useExcel'), testId: 'sales-excel-use-excel', primary: true, send: () => excelSaleLedgerApi.choose(g.date, g.buyerId as number, 'EXCEL') },
      { label: t('saleExcel.panel.keepManual'), testId: 'sales-excel-keep-manual', send: () => excelSaleLedgerApi.choose(g.date, g.buyerId as number, 'MANUAL') },
    ]} />
  </>;
  if (item.kind === 'duplicate') return <ul className="space-y-2">{item.rows.map(r => <li key={`${r.workbookId}/${r.clientId}`}>
    <p className="text-xs text-content-secondary">{t('saleExcel.panel.dupBook', { book: r.workbookId.slice(0, 8), row: r.excelRow ?? '—' })}</p>
    <RowLine r={r} />
    <ActButtons act={act} buttons={[
      { label: t('saleExcel.panel.ignoreCopy'), testId: 'sales-excel-ignore-copy', send: () => excelSaleLedgerApi.ignoreCopy(ref(r)) },
    ]} />
  </li>)}</ul>;
  if (item.kind === 'deleted') return <ul className="space-y-2">{item.rows.map(r => <li key={r.clientId}>
    <RowLine r={r} />
    <ActButtons act={act} buttons={[
      { label: t('saleExcel.panel.dismissDeleted'), testId: 'sales-excel-dismiss-deleted', primary: true, send: () => excelSaleLedgerApi.dismissDeleted(ref(r)) },
      { label: t('saleExcel.panel.removeFromSlip'), testId: 'sales-excel-remove-from-slip', send: () => excelSaleLedgerApi.removeFromSlip(ref(r)) },
    ]} />
  </li>)}</ul>;
  return <>
    <ul className="mb-2 space-y-1">{item.rows.map(r => <li key={r.clientId} className="text-sm">
      <p className="text-xs accent-amber">{t(`saleExcel.panel.reason.${r.pendingReason === 'IDENTITY_CHANGED' ? 'IDENTITY_CHANGED' : 'CONTENT_MISMATCH'}`)}</p>
      <p className="tabular-nums"><span className="text-content-secondary">{t('saleExcel.panel.before')}</span>{' '}{r.productName ?? '—'}・{kg(r.netWeight)} kg・{r.unitPriceExTax == null ? '—' : formatYen(Number(r.unitPriceExTax))}</p>
      {r.pending && <p className="tabular-nums"><span className="text-content-secondary">{t('saleExcel.panel.after')}</span>{' '}{r.pending.productName ?? '—'}・{kg(r.pending.netWeight)} kg・{r.pending.unitPriceExTax == null ? '—' : formatYen(Number(r.pending.unitPriceExTax))}</p>}
    </li>)}</ul>
    <ActButtons act={act} buttons={[{ label: t('saleExcel.panel.accept'), testId: 'sales-excel-accept', primary: true, send: () => excelSaleLedgerApi.acceptReview(item.rows.map(ref)) }]} />
  </>;
}

function RowLine({ r }: { r: ExcelRowView }) {
  return <p className="mb-1 text-sm tabular-nums">{r.productName ?? '—'}・{kg(r.netWeight)} kg・{r.unitPriceExTax == null ? '—' : formatYen(Number(r.unitPriceExTax))}</p>;
}

/** 押せる釦の列。送っている間は全部塞ぎ、送れたら「済」に差し替える（席は同じ） */
function ActButtons({ act, buttons }: { act: ExcelAct; buttons: { label: string; testId: string; primary?: boolean; send: () => Promise<unknown> }[] }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  return <div className="flex flex-wrap items-center gap-2">
    {buttons.map(b => <button key={b.testId} type="button" data-testid={b.testId} disabled={busy || done != null}
      onClick={async () => { setBusy(true); const ok = await act(b.send); setBusy(false); if (ok) setDone(b.testId); }}
      className={`${btn} ${b.primary ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-line bg-surface-card text-content'}`}>
      {done === b.testId ? t('saleExcel.panel.done') : b.label}
    </button>)}
  </div>;
}

/** Excel の会社名を既存の買主に結ぶ（ここでは買主を作らない） */
function BuyerPicker({ companyName, act }: { companyName: string; act: ExcelAct }) {
  const { t } = useI18n();
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Customer[] | null>(null);
  const [picked, setPicked] = useState<Customer | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  useEffect(() => {
    const word = q.trim();
    if (!word) { setHits(null); return undefined; }
    const ctl = new AbortController();
    const timer = setTimeout(() => {
      customerApi.search(word, 0, 8, ctl.signal).then(res => setHits(res.data.data)).catch(() => { if (!ctl.signal.aborted) setHits([]); });
    }, 250);
    return () => { clearTimeout(timer); ctl.abort(); };
  }, [q]);
  if (done && picked) return <p className="text-sm accent-green">{t('saleExcel.panel.paired', { name: picked.name })}</p>;
  return <div>
    <p className="mb-2 text-xs text-content-secondary">{t('saleExcel.panel.buyerHelp', { name: companyName })}</p>
    {/* 候補は浮き層（下の段を押し下げない・裁定 111）。選んだら閉じて欄に名前を置く */}
    <div className="relative flex items-center gap-2">
      <input type="text" value={q} onChange={e => { setQ(e.target.value); setPicked(null); setListOpen(true); }} placeholder={t('saleExcel.panel.searchBuyer')} aria-label={t('saleExcel.panel.searchBuyer')}
        data-testid="sales-excel-buyer-search" className="h-9 min-w-0 flex-1 rounded-md border border-line bg-surface-input px-2 text-sm" />
      <button type="button" disabled={!picked || busy} data-testid="sales-excel-pair"
        onClick={async () => {
          if (!picked) return;
          setBusy(true);
          const ok = await act(() => excelSaleLedgerApi.pairBuyer(companyName, picked.id));
          setBusy(false); if (ok) setDone(true);
        }}
        className={`${btn} w-[9rem] overflow-hidden border-blue-600 text-blue-700 dark:text-blue-400`}><span className="truncate">{t('saleExcel.panel.pair')}</span></button>
    {listOpen && hits != null && <ul className="absolute left-0 right-[9.5rem] top-full z-10 mt-1 max-h-48 overflow-y-auto rounded-md border border-line bg-surface-card shadow-lg" role="listbox" aria-label={t('saleExcel.panel.searchBuyer')}>
      {hits.length === 0 && <li className="px-2 py-1.5 text-xs text-content-secondary">{t('saleExcel.panel.noBuyerHit')}</li>}
      {hits.map(c => <li key={c.id}>
        <button type="button" role="option" aria-selected={picked?.id === c.id} onClick={() => { setPicked(c); setQ(c.name); setListOpen(false); }} data-testid="sales-excel-buyer-hit"
          className={`block w-full truncate px-2 py-1.5 text-left text-sm hover:bg-surface-hover ${picked?.id === c.id ? 'bg-[color-mix(in_srgb,var(--card-bg)_88%,#0071e3)] font-semibold' : ''}`}>{c.name}</button>
      </li>)}
    </ul>}
    </div>
  </div>;
}

/** 抽屉の Excel 段（① 当社の計量と ② 仕切書の間）。届いていなくても段は在る（開くたびに下を動かさない） */
export function ExcelDrawerSection({ g, kind, act }: { g: ExcelGroupView | undefined; kind: ExcelChipKind | null; act: ExcelAct }) {
  const { t } = useI18n();
  const diff = g ? excelWeightDiff(g) : null;
  return <section aria-labelledby="ledger-excel" data-testid="sales-excel-section">
    <h3 id="ledger-excel" className="flex items-center gap-2 font-semibold text-content-heading">{t('saleExcel.drawer.title')}<ExcelChip kind={kind} /></h3>
    {kind != null && <p className="mb-1.5 mt-1 text-xs text-content-secondary" data-testid="sales-excel-result">{t(excelResultKey(kind))}
      {g?.appliedAt && <span className="ml-2 tabular-nums">{t('saleExcel.drawer.applied', { at: g.appliedAt.replace('T', ' ').slice(0, 16), by: g.appliedBy ?? '' })}</span>}</p>}
    {g && g.rows.length > 0 && <>
      <p className="mb-1 flex flex-wrap gap-x-4 text-sm tabular-nums">
        <span>{t('saleExcel.drawer.excelKg', { kg: kg(g.excelNetTotal) })}</span>
        <span>{t('saleExcel.drawer.slipKg', { kg: kg(g.slipNetTotal) })}</span>
        <span className={diff != null && diff !== 0 ? 'accent-red font-semibold' : 'text-content-secondary'}>{t('saleExcel.drawer.diff', { kg: diff == null ? '—' : `${diff > 0 ? '+' : diff < 0 ? '−' : ''}${kg(Math.abs(diff))}` })}</span>
      </p>
      <div className="overflow-x-auto"><table className="w-full table-fixed text-sm tabular-nums" style={{ minWidth: 560 }}>
        <colgroup><col /><col style={{ width: 96 }} /><col style={{ width: 112 }} /><col style={{ width: 112 }} /><col style={{ width: 112 }} /></colgroup>
        <thead className="bg-surface-table-header"><tr className="text-xs text-content-secondary">
          <th className="px-1.5 py-1.5 text-left font-semibold">{t('saleExcel.drawer.col.product')}</th>
          <th className="px-1.5 py-1.5 text-right font-semibold">{t('saleExcel.drawer.col.net')}</th>
          <th className="px-1.5 py-1.5 text-right font-semibold">{t('saleExcel.drawer.col.price')}</th>
          <th className="px-1.5 py-1.5 text-right font-semibold">{t('saleExcel.drawer.col.amount')}</th>
          <th />
        </tr></thead>
        <tbody>{g.rows.map(r => {
          const gone = r.state === 'SUSPECT_DELETED';
          const note = gone ? t('saleExcel.drawer.deleted') : r.pendingReason || r.duplicate ? t('saleExcel.drawer.pending') : r.amountHandEdited ? t('saleExcel.drawer.handAmount') : '';
          return <tr key={r.clientId} className={`border-t border-line ${gone ? 'text-content-tertiary line-through' : ''}`} data-testid="sales-excel-row">
            <td className="truncate px-1.5 py-1.5" title={r.productName ?? undefined}>{r.productName ?? '—'}</td>
            <td className="px-1.5 py-1.5 text-right">{kg(r.netWeight)}</td>
            <td className="px-1.5 py-1.5 text-right">{r.unitPriceExTax == null ? '—' : formatYen(Number(r.unitPriceExTax))}</td>
            <td className="px-1.5 py-1.5 text-right">{r.amount == null ? '—' : formatYen(Number(r.amount))}</td>
            <td className="truncate px-1.5 py-1.5 text-xs no-underline accent-amber" title={note || undefined}>{note}</td>
          </tr>;
        })}</tbody>
      </table></div>
      {/* 手で直した値を残すと選んだ後も、Excel の値へ戻す出口を残す */}
      {(kind === 'manual' || kind === 'kept') && g.buyerId != null && <div className="mt-2"><ActButtons key={kind} act={act} buttons={[
        { label: t('saleExcel.panel.useExcel'), testId: 'sales-excel-drawer-use-excel', primary: true, send: () => excelSaleLedgerApi.choose(g.date, g.buyerId as number, 'EXCEL') },
        ...(kind === 'manual' ? [{ label: t('saleExcel.panel.keepManual'), testId: 'sales-excel-drawer-keep-manual', send: () => excelSaleLedgerApi.choose(g.date, g.buyerId as number, 'MANUAL') }] : []),
      ]} /></div>}
    </>}
  </section>;
}
