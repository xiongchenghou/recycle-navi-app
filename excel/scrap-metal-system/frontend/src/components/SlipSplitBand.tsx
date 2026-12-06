import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useI18n } from '../i18n/useI18n';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { splitGroupOf, splitReturnBlock, splitReturnRowText, type SplitGroup } from '../utils/slipSplit';
import { readSplitReturnImpact, runSplitReturn, type SplitReturnBound, type SplitReturnImpact } from '../utils/slipSplitReturn';
import { getApiErrorMessage } from '../api/client';
import type { CounterSession } from '../api/counter';
import { splitBandSelfFirst, splitBandStatus, splitSameBand, splitSignedTabs } from '../utils/slipSplitTurn';

const BAND_STATE = {
  signed: 'slip.split.band.state.signed',
  later: 'slip.split.band.state.later',
  waiting: 'slip.split.band.state.waiting',
  reading: 'slip.split.band.state.reading',
  checking: 'slip.split.band.state.checking',
  signing: 'slip.split.band.state.signing',
  timedOut: 'slip.split.band.state.timedOut',
} as const;

const SAME_TEXT = {
  same: 'slip.split.same.band',
  sameAligned: 'slip.split.same.bandAligned',
  denied: 'slip.split.same.denied',
} as const;

type Pending = { childId: string; no: number; child: CounterSession[]; origin: CounterSession[]; bound: SplitReturnBound; impact: SplitReturnImpact };

/**
 * 切り離した枚のまとまり（拆単 B2・D 草稿 Lj99Wc）。明細の見出し行の空きへ入れる:
 * 普通の伝票では何も描かないので、行の高さも他の釦の位置も変わらない（最高指示 111）。
 * 元へ戻す札は浮き層（画面を押し下げない）。
 */
export function SlipSplitBand({ tabId, live = null, timedOut = false, onRetry }: {
  tabId: string;
  /** このタブの受付（受付条が読んだもの）。無ければ「これから」 */
  live?: Pick<CounterSession, 'step' | 'status'> | null;
  /** 次の方が始めないまま 3 分 */
  timedOut?: boolean;
  onRetry?: () => void;
}) {
  const { t } = useI18n();
  const tabs = useSlipTabStore(s => s.tabs);
  const setActiveTab = useSlipTabStore(s => s.setActiveTab);
  const group: SplitGroup | null = useMemo(() => splitGroupOf(tabs, tabId), [tabs, tabId]);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  busyRef.current = busy;
  useEffect(() => {
    if (!pending) return undefined;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPending(p => (busyRef.current ? p : null)); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pending]);
  const same = splitSameBand(tabs.find(x => x.id === tabId));
  if (!group) {
    /* 同じ方でしたで枚が併さった後も、同じ空きへ 1 行だけ（別の物を動かさない・111） */
    return same && (
      <div data-testid="slip-split-same" data-no-jump="replace" className="hidden md:flex flex-1 min-w-0 mx-3 items-center gap-2 whitespace-nowrap overflow-hidden text-[13px]">
        <span className={`min-w-0 truncate font-semibold ${same === 'denied' ? 'text-orange-700 dark:text-orange-300' : 'text-emerald-700 dark:text-emerald-300'}`}
          title={t(SAME_TEXT[same])}>{t(SAME_TEXT[same])}</span>
      </div>
    );
  }

  const origin = tabs.find(x => x.id === group.originId)!;
  const self = tabs.find(x => x.id === tabId);
  /* 元のタブでは全部の枚、枚のタブでは自分だけを戻せる（草稿: 「伝票 2 を元へ戻す」） */
  const targets = group.members.filter(m => m.tabId !== group.originId && (tabId === group.originId || m.tabId === tabId));

  const finish = (no: number, ok: boolean) => {
    if (ok) toast.success(t('slip.split.return.done', { n: no }));
    else toast.error(t('slip.split.return.failed'), { duration: 10000 });
  };
  const fail = (e: unknown) => toast.error(getApiErrorMessage(e, t('slip.split.return.failed')), { duration: 10000 });
  const press = async (childId: string, no: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const read = await readSplitReturnImpact(childId, group.originId);
      if (read.impact.needsCard) setPending({ childId, no, ...read });
      else finish(no, await runSplitReturn(childId, group.originId, read.child, read.origin, read.bound));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    if (!pending || busy) return;
    setBusy(true);
    try {
      // 札を開いている間に 1 人目が署名したかもしれない。古い一覧のまま戻すと署名が残る（A 審）
      const read = await readSplitReturnImpact(pending.childId, group.originId);
      if ((read.impact.originSigned && !pending.impact.originSigned) || read.impact.voidNos.join() !== pending.impact.voidNos.join()) {
        setPending({ ...pending, ...read });
        return;
      }
      const ok = await runSplitReturn(pending.childId, group.originId, read.child, read.origin, read.bound);
      setPending(null);
      finish(pending.no, ok);
    } catch (e) {
      setPending(null);
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const selfNo = group.members.find(m => m.tabId === tabId)?.no;
  const [selfRow, ...otherRows] = splitBandSelfFirst(splitBandStatus(group, tabId, splitSignedTabs(tabs), live, timedOut), selfNo);
  const preview = pending ? useSlipTabStore.getState().previewSplitReturn(pending.childId) : null;

  return (
    <div data-testid="slip-split-band" className="hidden md:flex flex-1 min-w-0 mx-3 items-center gap-2 whitespace-nowrap overflow-hidden text-[13px]">
      <span className="shrink-0 font-semibold accent-blue">{t('slip.split.band.title', { n: group.slips })}</span>
      <span className="shrink-0 inline-flex items-center gap-1">
        {group.members.map(m => (
          <button key={m.tabId} type="button" data-testid={`slip-split-jump-${m.no}`} onClick={() => setActiveTab(m.tabId)}
            title={t('slip.split.band.jump', { n: m.no })} aria-label={t('slip.split.band.jump', { n: m.no })} aria-current={m.tabId === tabId}
            className={`w-[22px] h-[22px] rounded-full text-[12px] font-bold border border-[#0071e3] ${m.tabId === tabId ? 'bg-[#0071e3] text-white' : 'bg-transparent accent-blue'}`}>
            {m.no}
          </button>
        ))}
      </span>
      {selfRow && (
        <span data-testid={`slip-split-status-${selfRow.no}`} className="shrink-0 text-content-secondary">{t(BAND_STATE[selfRow.state], { n: selfRow.no })}</span>
      )}
      {/* 🔴 もう一度渡すは出口なので切らない（truncate の外・A 審 #1320）。状態の欄が狭くなるだけで他は動かない（111） */}
      {selfRow?.state === 'timedOut' && onRetry && (
        <button type="button" data-testid="slip-split-retry" onClick={onRetry} className="shrink-0 font-semibold accent-blue underline underline-offset-2">
          {t('slip.split.band.retry')}
        </button>
      )}
      <span data-testid="slip-split-status" title={otherRows.map(row => t(BAND_STATE[row.state], { n: row.no })).join(' · ')} className="min-w-[88px] flex-1 truncate text-content-secondary">
        {otherRows.map((row, k) => (
          <span key={row.no} data-testid={`slip-split-status-${row.no}`}>{k > 0 && ' · '}{t(BAND_STATE[row.state], { n: row.no })}</span>
        ))}
      </span>
      {targets.map(m => {
        const child = tabs.find(x => x.id === m.tabId);
        const block = child ? splitReturnBlock(child, origin) : 'printed';
        const hint = block && t(block === 'printed' ? 'slip.split.band.printedHint' : block === 'originSaved' ? 'slip.split.band.originSavedHint' : 'slip.split.band.savedHint');
        return block ? (
          <span key={m.tabId} title={hint || undefined} className="min-w-0 truncate text-content-secondary" data-testid={`slip-split-return-blocked-${m.no}`}>
            {hint}
          </span>
        ) : (
          <button key={m.tabId} type="button" disabled={busy} data-testid={`slip-split-return-${m.no}`} onClick={() => void press(m.tabId, m.no)}
            className="min-w-0 truncate accent-blue underline underline-offset-2 disabled:opacity-50">
            {t('slip.split.band.return', { n: m.no })}
          </button>
        );
      })}
      {pending && preview && self && createPortal(
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40" role="presentation" onClick={e => { if (e.target === e.currentTarget && !busy) setPending(null); }}>
          <div role="dialog" aria-modal="true" aria-label={t('slip.split.return.cardTitle', { n: pending.no })} data-testid="slip-split-return-card"
            className="w-[440px] max-w-[92vw] rounded-2xl bg-surface-card p-6 whitespace-normal text-[15px] text-content shadow-xl">
            <h2 className="text-[18px] font-bold mb-4">{t('slip.split.return.cardTitle', { n: pending.no })}</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
              <dt className="text-content-secondary">{t('slip.split.return.rows')}</dt>
              <dd className="tabular-nums">{preview.rows.map(splitReturnRowText).join(' ・ ')}</dd>
              <dt className="text-content-secondary">{t('slip.split.return.total')}</dt>
              <dd className="tabular-nums font-semibold">¥{preview.totalFrom.toLocaleString()} → ¥{preview.totalTo.toLocaleString()}</dd>
              {pending.impact.childSession && (<>
                <dt className="text-content-secondary">{t('slip.split.return.session', { n: pending.no })}</dt>
                <dd>{t('slip.split.return.sessionEnds')}</dd>
              </>)}
              {pending.impact.voidNos.length > 0 && (<>
                <dt className="text-content-secondary">{t('slip.split.return.voids')}</dt>
                <dd className="tabular-nums font-semibold" data-testid="slip-split-return-voids">No.{pending.impact.voidNos.join('、')}</dd>
              </>)}
            </dl>
            {pending.impact.originSigned && (
              <p data-testid="slip-split-return-signwarn" data-no-jump="initial" className="mt-4 rounded-lg bg-red-500/15 px-3 py-2 font-semibold text-red-700 dark:text-red-300">{t('slip.split.return.signWarn')}</p>
            )}
            <div className="mt-5 flex justify-end gap-3">
              <button type="button" autoFocus disabled={busy} onClick={() => setPending(null)} className="h-11 px-5 rounded-lg border border-line font-semibold">{t('slip.split.return.keep')}</button>
              <button type="button" disabled={busy} data-testid="slip-split-return-confirm" onClick={() => void confirm()} className="h-11 px-5 rounded-lg bg-[#0071e3] text-white font-semibold disabled:opacity-50">{t('slip.split.return.confirm')}</button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
