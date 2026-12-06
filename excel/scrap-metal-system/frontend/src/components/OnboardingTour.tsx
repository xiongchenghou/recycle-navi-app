import { useEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { Joyride, STATUS, EVENTS, ACTIONS, type EventData, type TooltipRenderProps } from 'react-joyride';
import useTourStore from '../stores/useTourStore';
import { createTourSteps, findTourTarget, findVisibleTourTarget, revealTourTarget, TOUR_STEP_COUNT } from '../utils/tourSteps';
import { useI18n } from '../i18n/useI18n';
import { useLayer } from '../hooks/useLayer';
import { isTopLayer } from '../utils/layerStack';

const TOUR_LAYER = 'onboarding-tour';
const buttonClass = 'min-h-12 min-w-12 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400';

/** Ignore events emitted by a tooltip that has already been replaced. */
function moveFrom(index: number, direction: -1 | 1): void {
  const state = useTourStore.getState();
  if (!state.tourActive || state.stepIndex !== index) return;
  if (direction === 1 && index === TOUR_STEP_COUNT - 1) state.markComplete();
  else state.setStep(index + direction);
}

function TourCard({ index, title, content, tooltipProps, fallback, children }: {
  index: number;
  title: ReactNode;
  content: ReactNode;
  tooltipProps?: HTMLAttributes<HTMLDivElement>;
  fallback?: boolean;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!fallback || !root) return;
    root.focus({ preventScroll: true });
    const trapTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const buttons = [...root.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
      const first = buttons[0]; const last = buttons[buttons.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) { event.preventDefault(); last?.focus(); }
      else if (!event.shiftKey && (document.activeElement === last || document.activeElement === root)) { event.preventDefault(); first?.focus(); }
    };
    root.addEventListener('keydown', trapTab);
    return () => root.removeEventListener('keydown', trapTab);
  }, [fallback, index]);
  return <div {...tooltipProps} ref={rootRef} data-tour-card role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : t('tour.label')}
    tabIndex={-1}
    className="w-[360px] max-w-[calc(100vw-32px)] max-h-[calc(100dvh-32px)] overflow-y-auto rounded-2xl border border-line bg-surface-card text-content shadow-2xl outline-none">
    <div className="h-1 bg-surface-alt" aria-hidden="true"><div className="h-full bg-blue-600" style={{ width: `${((index + 1) / TOUR_STEP_COUNT) * 100}%` }} /></div>
    <div className="px-5 pb-3">
      <div className="flex min-h-14 items-center justify-between gap-2">
        <span className="text-sm font-semibold text-content-secondary">{t('tour.progress', { current: index + 1, total: TOUR_STEP_COUNT })}</span>
        <button type="button" className={`${buttonClass} text-content-secondary hover:bg-surface-hover`} aria-label={t('tour.close')} data-action="close"
          onClick={() => useTourStore.getState().stopTour()}><span aria-hidden="true" className="text-xl">×</span></button>
      </div>
      <h2 className="mb-2 text-lg font-bold leading-snug">{title}</h2>
      <p className="whitespace-pre-line text-base leading-relaxed text-content-secondary">{content}</p>
      {children}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-4 pt-1">
      <button type="button" className={`${buttonClass} text-content-secondary hover:bg-surface-hover`} data-action="skip" onClick={() => useTourStore.getState().markComplete()}>{t('tour.skip')}</button>
      <div className="ml-auto flex gap-2">
        {index > 0 && <button type="button" className={`${buttonClass} text-content-secondary hover:bg-surface-hover`} data-action="back" onClick={() => moveFrom(index, -1)}>{t('tour.back')}</button>}
        <button type="button" className={`${buttonClass} bg-blue-600 text-white hover:bg-blue-700`} data-action="primary" onClick={() => moveFrom(index, 1)}>{t(index === TOUR_STEP_COUNT - 1 ? 'tour.finish' : 'tour.next')}</button>
      </div>
    </div>
  </div>;
}

export function TourTooltip({ index, step, tooltipProps }: TooltipRenderProps) {
  const { t } = useI18n();
  const target = findTourTarget(index);
  const readOnly = target?.matches(':disabled, [readonly]') || !!target?.closest('.slip-paper');
  return <TourCard index={index} title={step.title} content={step.content} tooltipProps={tooltipProps}>
    {readOnly && <p className="mt-3 rounded-lg bg-surface-alt p-3 text-sm leading-relaxed text-content-secondary">{t('tour.readOnly')}</p>}
  </TourCard>;
}

/** Each step owns a bounded lookup and Joyride instance, so late events cannot move another step. */
function ActiveTourStep({ index }: { index: number }) {
  const { t } = useI18n();
  const [target, setTarget] = useState<HTMLElement | null>(() => findTourTarget(index));
  const [locating, setLocating] = useState(true);
  const [retry, setRetry] = useState(0);
  const stepAlive = useRef(true);
  useEffect(() => {
    stepAlive.current = true;
    return () => { stepAlive.current = false; };
  }, []);
  const mobile = !!findVisibleTourTarget('.entry-form__mobile-lines');
  // Leave the pinned order identity bar visible above the highlighted field.
  const scrollOffset = Math.max(24, (findVisibleTourTarget('.entry-tabbar')?.getBoundingClientRect().height ?? (mobile ? 64 : 0)) + 24);
  const steps = useMemo(() => createTourSteps(t, mobile), [t, mobile]);
  const currentStep = steps[index];

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    const locate = () => {
      if (!alive) return;
      revealTourTarget(index);
      const found = findTourTarget(index);
      if (found) {
        setTarget(found); setLocating(false);
        return;
      }
      if (++attempts < 4) timer = setTimeout(locate, 40);
      else { setTarget(null); setLocating(false); }
    };
    locate();
    return () => { alive = false; clearTimeout(timer); };
  }, [index, retry]);

  const handleCallback = (data: EventData) => {
    const state = useTourStore.getState();
    if (!stepAlive.current || !state.tourActive || state.stepIndex !== index || data.index !== index) return;
    if (data.action === ACTIONS.CLOSE) { state.stopTour(); return; }
    if (data.status === STATUS.FINISHED || data.status === STATUS.SKIPPED) { state.markComplete(); return; }
    if (data.type === EVENTS.TARGET_NOT_FOUND) { setTarget(null); setLocating(false); }
    // Next/back update the controlled index directly. STEP_AFTER is deliberately ignored.
  };

  if (!target) return <div className="fixed inset-0 z-[10000] flex items-center justify-center overflow-y-auto bg-black/55 p-4" data-tour-fallback>
    <TourCard index={index} title={currentStep.title} content={currentStep.content} fallback>
      <div className="mt-3 rounded-lg border border-line bg-surface-alt p-3 text-sm leading-relaxed" role="status">
        {t(locating ? 'tour.locating' : 'tour.unavailable')}
        {!locating && <button type="button" className={`${buttonClass} mt-2 w-full border border-line hover:bg-surface-hover`} onClick={() => { setLocating(true); setRetry(value => value + 1); }}>{t('tour.retry')}</button>}
      </div>
    </TourCard>
  </div>;

  return <Joyride
    key={retry}
    steps={steps.map((step, stepIndex) => stepIndex === index ? { ...step, target } : step)}
    stepIndex={index} run continuous scrollToFirstStep
    locale={{ back: t('tour.back'), close: t('tour.close'), last: t('tour.finish'), next: t('tour.next'), nextWithProgress: t('tour.nextProgress'), open: t('tour.open'), skip: t('tour.skip') }}
    tooltipComponent={TourTooltip} onEvent={handleCallback}
    options={{ targetWaitTimeout: 0, showProgress: true, buttons: ['back', 'close', 'primary', 'skip'], overlayClickAction: false,
      overlayColor: 'rgba(0, 0, 0, 0.55)', zIndex: 10000, spotlightRadius: 8, blockTargetInteraction: true,
      scrollDuration: 0, scrollOffset, dismissKeyAction: false }}
  />;
}

export default function OnboardingTour() {
  const { tourActive, stepIndex } = useTourStore();
  useLayer(TOUR_LAYER, tourActive);
  useEffect(() => {
    if (!tourActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || !isTopLayer(TOUR_LAYER)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      useTourStore.getState().stopTour();
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [tourActive]);
  return tourActive ? <ActiveTourStep key={stepIndex} index={stepIndex} /> : null;
}
