import { useState } from 'react';
import { toast } from 'sonner';
import type { YardArrival } from '../../api/yardArrivals';
import { useI18n } from '../../i18n/useI18n';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useYardArrivalStatus, useYardArrivalStore } from '../../hooks/useYardArrivals';
import { dismissSeat, restoreSeat, useYardPrefillStore, useYardSeats } from '../../hooks/useYardPrefill';
import { clockOf, minutesSince } from '../../utils/yardArrival';
import { YardPlateImage, useYardReading } from './YardPlateImage';
import YardLocationChip from './YardLocationChip';

/**
 * ☰ の一覧の「カメラ（来車）」の区（裁定 256〔仮番〕・D 稿 ⑨）。OCR・外場の格の下。
 *
 * <ul>
 *   <li>読み取りが切（本番の既定）なら区ごと無い＝今日と同じ</li>
 *   <li>一覧は<b>固定 3 行の高さ</b>。車の有無・カメラの生死で区の高さは変わらない（裁定 240・111）。4 台目からは枠の中で巻く</li>
 *   <li>行を押す＝いまのタブの預填をその車へ（Enter で入れるまでは書かない）。タブに車号があれば押せない（新しい伝票は勝手に作らない）</li>
 *   <li>「この車は不要」は確認窓を出さず、その席で灰になり「取り消す」が出る</li>
 * </ul>
 */
const ROW_H = 32;

export default function YardArrivalMenu() {
  const { t } = useI18n();
  const isMobile = useIsMobile();
  const { enabled, cameraOnline } = useYardArrivalStatus();
  const now = useYardArrivalStore((s) => s.snapshot?.now ?? null);
  const { seats, active } = useYardSeats();
  const reading = useYardReading();
  const [busy, setBusy] = useState<number | null>(null);
  if (!enabled || isMobile) return null;

  const run = async (a: YardArrival, fn: (a: YardArrival) => Promise<void>, failKey: 'ui.yard.dismissFailed' | 'ui.yard.restoreFailed') => {
    setBusy(a.id);
    try { await fn(a); } catch { toast.error(t(failKey), { id: 'yard-seat-failed' }); } finally { setBusy(null); }
  };
  const canPick = active?.accepts === true;

  return (
    <div data-testid="yard-arrival-menu" className="order-tools-menu__yard px-1 py-1">
      <div className="flex h-6 items-center justify-between text-[11px] font-semibold text-content-secondary">
        <span>{t('ui.yard.menuTitle')}</span>
        <span data-testid="yard-camera-state" className={cameraOnline ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'}>
          {t(cameraOnline ? 'ui.yard.online' : 'ui.yard.offline')}
        </span>
      </div>
      <div data-testid="yard-arrival-list" className="overflow-y-auto rounded-lg border border-line" style={{ height: ROW_H * 3 + 2 }}>
        {!cameraOnline ? (
          <div className="flex h-full items-center justify-center px-2 text-center text-[11px] text-content-tertiary">{t('ui.yard.down')}</div>
        ) : seats.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[11px] text-content-tertiary">{t('ui.yard.empty')}</div>
        ) : seats.map((seat) => {
          const a = seat.arrival;
          if (seat.state === 'dismissed') {
            return (
              <div key={seat.key} data-testid="yard-seat" data-state="dismissed" className="flex items-center gap-2 px-2 text-[11px] text-content-tertiary" style={{ height: ROW_H }}>
                <span className="min-w-0 flex-1 truncate line-through decoration-content-tertiary/50">{t('ui.yard.dismissed', { reading: reading(a) })}</span>
                <button type="button" disabled={busy === a.id} onClick={() => { void run(a, restoreSeat, 'ui.yard.restoreFailed'); }}
                  className="h-6 shrink-0 rounded-md border border-line px-2 text-[11px] text-content-secondary hover:bg-surface-hover">
                  {t('ui.yard.undo')}
                </button>
              </div>
            );
          }
          const min = minutesSince(a.firstSeenAt ?? a.seenAt, now);
          const clock = clockOf(a.firstSeenAt ?? a.seenAt);
          return (
            <div key={seat.key} data-testid="yard-seat" data-state={seat.state}
              className={`flex items-center gap-2 px-2 ${seat.state === 'prefill' ? 'bg-[#0071e3]/10' : ''}`} style={{ height: ROW_H }}>
              <button type="button" disabled={!canPick || !active}
                onClick={() => { if (active) useYardPrefillStore.getState().choose(active.tabId, seat.key); }}
                className={`flex min-w-0 flex-1 items-center gap-2 text-left text-[11px] ${canPick ? 'cursor-pointer' : 'cursor-default'}`}>
                <YardPlateImage arrival={a} small />
                <YardLocationChip location={a.location} />
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-semibold text-content">{reading(a)}</span>
                  <span className="text-content-tertiary"> {min == null ? clock : t('ui.yard.ago', { time: clock, min })}</span>
                  {seat.state === 'prefill' && <span className="text-[#0071e3] dark:text-[#8eb6ff]">{t('ui.yard.prefilling')}</span>}
                </span>
              </button>
              <button type="button" disabled={busy === a.id} onClick={() => { void run(a, dismissSeat, 'ui.yard.dismissFailed'); }}
                data-testid="yard-seat-dismiss"
                className="h-6 shrink-0 rounded-md border border-line px-2 text-[11px] text-content-secondary hover:bg-surface-hover">
                {t('ui.yard.dismiss')}
              </button>
            </div>
          );
        })}
      </div>
      <div className="h-5 truncate pt-1 text-[10px] text-content-tertiary">
        {cameraOnline ? t(canPick ? 'ui.yard.pickHint' : 'ui.yard.autoHint') : ''}
      </div>
      <div className="order-tools-menu__sep" aria-hidden="true" />
    </div>
  );
}
