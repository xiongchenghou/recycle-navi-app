import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { YardArrival } from '../../api/yardArrivals';
import { useI18n } from '../../i18n/useI18n';
import { clockOf, plateKey, type prefillHint } from '../../utils/yardArrival';
import { YardPlateImage, useYardReading } from './YardPlateImage';
import YardLocationChip from './YardLocationChip';
import { keepFocus, useFloatBelow } from './useFloatBelow';

/**
 * 車号の欄の真下に浮く札（裁定 256〔仮番〕・D 稿 ②）。🔴 浮き層（body へ fixed）で、何も押し下げない（裁定 111・240）。
 * 出ている位置は、入れた後に候補の下拉が出る位置と同じ。客の名前は書かない（ナンバーは身分ではない）。
 *
 * <p>2 台以上が同時に待っていれば当てずに並べる（大王 2026-11-24・D 稿 KiDWLsH5 情形 2〜5）: 来た順に 3 枚まで・
 * 押して選ぶと「選択中」になり、Enter／「入れる」で入る。選ぶまで「入れる」は押せない。</p>
 */
const WIDTH = 320;
const CARD_W = 158;
const CARD_GAP = 8;
const multiWidth = (n: number) => n * CARD_W + (n - 1) * CARD_GAP + 22;

export default function YardPrefillCard({ anchorRef, arrival, hint, cards = [], more = 0, onPick, onAdopt, onSkip }: {
  anchorRef: RefObject<HTMLElement | null>;
  /** 青の未確定（並べた札では「選択中」の車）。並べた札で未だ選んでいなければ null */
  arrival: YardArrival | null;
  hint: ReturnType<typeof prefillHint> | null;
  cards?: readonly YardArrival[];
  more?: number;
  onPick?: (key: string) => void;
  onAdopt: () => void;
  onSkip: () => void;
}) {
  const { t } = useI18n();
  const reading = useYardReading();
  const multi = cards.length > 1;
  const width = multi ? multiWidth(cards.length) : WIDTH;
  const pos = useFloatBelow(anchorRef, width);
  if (!multi && !arrival) return null;
  const selectedKey = arrival ? plateKey(arrival.plateNo) : null;

  const hintText = hint?.key === 'serialOnly' ? t('ui.yard.hint.serialOnly')
    : hint?.key === 'others' ? t('ui.yard.hint.others', { count: hint.count ?? 0 })
      : t('ui.yard.hint.enter');

  const buttons = (
    <div className="flex shrink-0 items-center justify-end gap-2">
      <button type="button" onMouseDown={keepFocus} onClick={onSkip} data-testid="yard-prefill-skip"
        title={t('ui.yard.skip')} aria-label={t('ui.yard.skip')}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-2.5 text-xs text-content-secondary hover:bg-surface-hover">
        ✕ {t('ui.yard.skip')}
      </button>
      <button type="button" onMouseDown={keepFocus} onClick={onAdopt} data-testid="yard-prefill-adopt" disabled={!arrival}
        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0071e3] px-3 text-xs font-bold text-white hover:bg-[#0062c4] disabled:cursor-not-allowed disabled:opacity-40">
        {t('ui.yard.adopt')}
        <kbd className="rounded bg-white/20 px-1 text-[10px] font-normal">Enter</kbd>
      </button>
    </div>
  );

  return createPortal(
    <div data-testid="yard-prefill-card" data-mode={multi ? 'multi' : 'single'} role="group" aria-label={t('ui.yard.pending')}
      className="entry-workspace rounded-xl border border-[#0071e3]/40 bg-surface-card p-2.5 shadow-lg dark:border-[#8eb6ff]/40"
      style={{ position: 'fixed', zIndex: 40, width, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
      {multi ? (
        <>
          <div className="truncate text-xs font-bold text-content" data-testid="yard-multi-title">
            {t('ui.yard.multi.title', { count: cards.length + more })}
          </div>
          <div className="mt-2 flex gap-2">
            {cards.map((c) => {
              const key = plateKey(c.plateNo);
              const selected = key === selectedKey;
              return (
                <button key={key} type="button" onMouseDown={keepFocus} onClick={() => onPick?.(key)}
                  data-testid={`yard-multi-card-${key}`} aria-pressed={selected}
                  className={`relative flex h-[132px] w-[158px] shrink-0 flex-col items-center gap-1 rounded-lg border p-1.5 text-left ${
                    selected ? 'border-[#0071e3] bg-[#0071e3]/5 ring-2 ring-[#0071e3]/40' : 'border-line hover:bg-surface-hover'}`}>
                  <span className={`absolute right-1 top-1 h-4 rounded bg-[#0071e3] px-1 text-[10px] font-semibold leading-4 text-white ${selected ? 'visible' : 'invisible'}`}>
                    {t('ui.yard.multi.selected')}
                  </span>
                  <YardPlateImage arrival={c} />
                  <span className="w-full truncate text-center text-xs font-bold text-content">{reading(c)}</span>
                  <span className="flex h-4 w-full items-center justify-center gap-1 text-[10px] text-content-tertiary">
                    <YardLocationChip location={c.location} />
                    <span className="truncate">{t('ui.yard.entered', { time: clockOf(c.firstSeenAt ?? c.seenAt) })}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-2">
            <div className="min-w-0 flex-1 text-[11px] text-content-tertiary">
              <div className="truncate">{t('ui.yard.multi.guide')}</div>
              <div className={`truncate ${more > 0 ? 'visible' : 'invisible'}`} data-testid="yard-multi-more">{t('ui.yard.multi.more', { count: more })}</div>
            </div>
            {buttons}
          </div>
        </>
      ) : arrival && (
        <>
          <div className="flex items-center gap-2.5">
            <YardPlateImage arrival={arrival} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-bold text-content" data-testid="yard-prefill-reading">{reading(arrival)}</div>
              <div className="flex items-center gap-1 truncate text-[11px] text-[#0071e3] dark:text-[#8eb6ff]">
                <YardLocationChip location={arrival.location} />
                <span className="truncate">{t('ui.yard.seenClock', { time: clockOf(arrival.seenAt) })}・{t('ui.yard.unconfirmed')}</span>
              </div>
              <div className="truncate text-[11px] text-content-tertiary" data-testid="yard-prefill-hint">{hintText}</div>
            </div>
          </div>
          <div className="mt-2">{buttons}</div>
        </>
      )}
    </div>,
    document.body,
  );
}
