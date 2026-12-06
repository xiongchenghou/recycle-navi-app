import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';
import { useLayer } from '../hooks/useLayer';
import { isTopLayer } from '../utils/layerStack';
import type { PlateLookHandle } from '../hooks/usePlateLook';
import {
  lookClock, lookRunning, lookWindowPos, plateLookView, LOOK_CELL_H, LOOK_PIC_H, LOOK_PIC_W, LOOK_WINDOW_H, LOOK_WINDOW_W,
  type LookCell, type LookSlip, type LookView,
} from '../utils/plateLook';

/**
 * 「看车牌」の釦と小窓（大王 2026-11-25・草稿 8mPJ6PHR4LGMuya7x5AJ21 の 9 つの顔）。
 * 釦は大秤の札の 1 行目（「記録」の左）に常に同じ席。小窓は画面に固定して浮かせる＝何も押し下げない（裁定 111）。
 * 大きさは状態で変えない・釦の位置も変えない。判断は utils/plateLook.ts。
 */
const CELL_LABEL: Record<LookCell['key'], TranslationKey> = {
  region: 'ui.yard.look.cell.region',
  classNo: 'ui.yard.look.cell.classNo',
  kana: 'ui.yard.look.cell.kana',
  plateNo: 'ui.yard.look.cell.plateNo',
};
const CELL_TONE: Record<LookCell['state'], string> = {
  ok: 'border-[#7cc49a] bg-[#f1faf4] text-[#12202f] dark:border-emerald-500/60 dark:bg-emerald-500/10 dark:text-gray-50',
  same: 'border-[#7cc49a] bg-[#f1faf4] text-[#12202f] dark:border-emerald-500/60 dark:bg-emerald-500/10 dark:text-gray-50',
  miss: 'border-dashed border-line text-content-tertiary',
  diff: 'border-[#d9655d] bg-[#fdeceb] text-[#b3261e] dark:border-red-400/70 dark:bg-red-500/10 dark:text-red-300',
  wait: 'border-line text-content-tertiary',
  blank: 'border-line text-content-tertiary',
};
const MSG_TONE: Record<LookView['tone'], string> = {
  ok: 'text-[#13723f] dark:text-emerald-300',
  warn: 'text-[#8a5200] dark:text-amber-300',
  bad: 'text-[#b3261e] dark:text-red-300',
  mut: 'text-content-secondary',
};

export const PLATE_LOOK_LAYER = 'plate-look';

export function PlateLookButton({ handle, disabled, keyLabel, buttonRef }: {
  handle: PlateLookHandle;
  disabled: boolean;
  keyLabel?: string | null;
  buttonRef?: React.Ref<HTMLButtonElement>;
}) {
  const { t } = useI18n();
  return (
    <button
      ref={buttonRef}
      type="button"
      tabIndex={-1}
      data-testid="plate-look-button"
      data-open={handle.open ? '' : undefined}
      disabled={disabled}
      title={disabled ? t('ui.yard.look.lockedTitle') : keyLabel ? `${t('ui.yard.look.buttonTitle')}（${keyLabel}）` : t('ui.yard.look.buttonTitle')}
      // 押しても焦点を奪わない（打っていた格に居たまま）
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => handle.start()}
      className="plate-look-button inline-flex h-7 w-[100px] shrink-0 self-center items-center justify-center rounded-md border-[1.5px] border-[#0071e3] bg-white text-[13px] font-bold text-[#0071e3] hover:bg-[#eef5ff] disabled:cursor-not-allowed disabled:border-line disabled:text-content-tertiary disabled:hover:bg-white dark:bg-transparent dark:text-[#8eb6ff] dark:border-[#8eb6ff]"
    >
      {t('ui.yard.look.button')}
    </button>
  );
}

export function PlateLookWindow({ handle, slip, canWrite, anchor, onFill }: {
  handle: PlateLookHandle;
  slip: LookSlip;
  /** 印刷済・保存中などで書けない */
  canWrite: boolean;
  /** 置き場を測る（開いた瞬間と画面の大きさが変わったとき） */
  anchor: () => Parameters<typeof lookWindowPos>[0];
  onFill: (view: LookView) => void;
}) {
  const { t } = useI18n();
  const { open, look, busy, images } = handle;
  useLayer(PLATE_LOOK_LAYER, open);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const fillRef = useRef<HTMLButtonElement>(null);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;

  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const place = () => setPos(lookWindowPos(anchorRef.current(), { width: window.innerWidth, height: window.innerHeight }));
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [open]);

  const closeRef = useRef(handle.close);
  closeRef.current = handle.close;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTopLayer(PLATE_LOOK_LAYER)) return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [open]);

  const view = plateLookView(look, slip);
  const running = !look || lookRunning(look);
  const canFill = view.canFill && canWrite && !running;
  // 読み終えて入れられるときだけ、焦点がどこにも無ければ「填入」へ（Enter で入る）。打っている格からは奪わない
  useEffect(() => {
    if (!canFill) return;
    const at = document.activeElement;
    if (!at || at === document.body || (at as HTMLElement).dataset?.testid === 'plate-look-button') fillRef.current?.focus({ preventScroll: true });
  }, [canFill]);

  if (!open || !pos) return null;
  const vars = { ...(view.message.vars ?? {}) } as Record<string, string | number>;
  if (view.missing.length > 0) vars.cells = view.missing.map((k) => t(CELL_LABEL[k])).join('、');
  const cams = look?.cameras ?? [];
  const primary = cams.find((c) => c.primary) ?? cams[0];
  const sub = cams.find((c) => c !== primary);
  const time = lookClock(look?.takenAt);

  // 2 枚とも同じ 16:9 の枠に丸ごと（切らない・灰の帯を出さない）。枠の大きさは固定＝絵が来ても来なくても動かない
  const pic = (channel: number | undefined, big: boolean) => {
    const url = channel != null ? images[channel] : undefined;
    return (
      <div data-testid={big ? 'plate-look-pic-primary' : 'plate-look-pic-sub'} style={{ width: LOOK_PIC_W, height: LOOK_PIC_H }}
        className="relative flex shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#39414d]">
        {url
          ? <img src={url} alt="" className="h-full w-full object-contain" draggable={false} />
          : <span className="text-[11px] text-[#c8d0db]">{running ? '' : t('ui.yard.look.noPicture')}</span>}
        {channel != null && (
          <span className="absolute left-1 top-[3px] rounded bg-black/70 px-1.5 text-[10px] leading-4 text-white">
            {t(big ? 'ui.yard.look.camPrimary' : 'ui.yard.look.camSub', { channel })}
          </span>
        )}
      </div>
    );
  };

  return createPortal(
    <div
      role="dialog"
      aria-label={t('ui.yard.look.title')}
      data-testid="plate-look-window"
      data-state={look?.state ?? 'START'}
      style={{ position: 'fixed', left: pos.left, top: pos.top, width: LOOK_WINDOW_W, height: LOOK_WINDOW_H, zIndex: 60 }}
      className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface-card text-[13px] leading-snug text-content shadow-[0_10px_30px_rgba(20,30,50,.2)]"
    >
      <div className="flex h-9 shrink-0 items-center gap-2.5 border-b border-line px-3">
        <b>{t('ui.yard.look.title')}</b>
        <span className="text-xs text-content-secondary">{time ? t('ui.yard.look.taken', { time }) : ''}</span>
        <button type="button" data-testid="plate-look-close" aria-label={t('common.close')} onClick={() => handle.close()}
          className="ml-auto h-7 w-7 rounded-md text-[15px] text-content-secondary hover:bg-surface-alt">✕</button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2.5">
        <div className="flex shrink-0 gap-2">
          {pic(primary?.channel, true)}
          {pic(sub?.channel, false)}
        </div>
        <div className="grid min-w-0 shrink-0 grid-cols-4 gap-1.5" style={{ height: LOOK_CELL_H }}>
          {view.cells.map((c) => (
            <div key={c.key} data-testid={`plate-look-cell-${c.key}`} data-state={c.state}
              className={`flex min-w-0 flex-col justify-center rounded-[7px] border px-2 py-1 ${CELL_TONE[c.state]}`}>
              <small className="text-[11px] text-content-secondary">{t(CELL_LABEL[c.key])}</small>
              <strong className="truncate text-[21px] leading-tight tabular-nums">{c.value || '—'}</strong>
            </div>
          ))}
        </div>
      </div>
      <div className="flex h-12 shrink-0 items-center gap-2 border-t border-line px-3">
        <span data-testid="plate-look-message" className={`min-w-0 flex-1 truncate font-semibold ${MSG_TONE[view.tone]}`}
          title={t(view.message.key, vars)}>{t(view.message.key, vars)}</span>
        {running ? (
          <button type="button" data-testid="plate-look-stop" disabled={busy || !look?.id} onClick={() => handle.stop()}
            className="h-8 w-[76px] shrink-0 rounded-lg border border-line font-bold hover:bg-surface-alt disabled:opacity-50">
            {t('ui.yard.look.stop')}
          </button>
        ) : (
          <button type="button" data-testid="plate-look-again" onClick={() => handle.start(true)}
            className="h-8 w-[76px] shrink-0 rounded-lg border border-line font-bold hover:bg-surface-alt">
            {t('ui.yard.look.again')}
          </button>
        )}
        <button ref={fillRef} type="button" data-testid="plate-look-fill" disabled={!canFill}
          title={!canWrite && view.canFill ? t('ui.yard.look.lockedTitle') : undefined}
          onClick={() => { if (canFill) onFill(view); }}
          className="h-8 w-[112px] shrink-0 truncate rounded-lg px-1 font-bold enabled:bg-[#0071e3] enabled:text-white enabled:hover:bg-[#0062c4] disabled:bg-surface-alt disabled:text-content-tertiary">
          {t(view.action.key, view.action.vars)}
        </button>
      </div>
    </div>,
    document.body,
  );
}
