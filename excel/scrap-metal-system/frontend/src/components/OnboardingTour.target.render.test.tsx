// @vitest-environment jsdom
import { useState, type ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS, EVENTS, STATUS, type Controls, type EventData, type Joyride, type TooltipRenderProps } from 'react-joyride';
import useTourStore from '../stores/useTourStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { createTourSteps, findVisibleTourTarget, TOUR_STEP_COUNT, tourDefinitions } from '../utils/tourSteps';
import { translate, type Locale } from '../i18n';
import { popLayer, pushLayer, resetLayerStack } from '../utils/layerStack';
import MobileSlipItemCard from './MobileSlipItemCard';
import type { SlipFormItem } from '../types';
let props: ComponentProps<typeof Joyride>;
vi.mock('react-joyride', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-joyride')>(),
  // Only external positioning is mocked; real tooltip, stores and mobile fields render.
  Joyride: (value: ComponentProps<typeof Joyride>) => {
    props = value;
    const Tooltip = value.tooltipComponent!;
    return <Tooltip {...({ index: value.stepIndex, step: value.steps[value.stepIndex!], tooltipProps: { role: 'dialog', 'aria-modal': true } } as TooltipRenderProps)} />;
  },
}));
import OnboardingTour from './OnboardingTour';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return this.closest('[hidden], [data-test-hidden]') ? [] as unknown as DOMRectList : [{ x: 0, y: 0, width: 100, height: 48 }] as unknown as DOMRectList;
  });
  useLayoutStore.setState({ locale: 'ja-JP' });
  useTourStore.setState({ tourActive: true, stepIndex: 0, hasSeenTour: false });
  resetLayerStack();
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetLayerStack(); });
const target = (index: number) => {
  const input = document.createElement('input');
  input.dataset.tour = tourDefinitions[index].selector.match(/data-tour="([^"]+)/)![1];
  document.body.append(input); return input;
};
const event = (type: EventData['type'], index: number, action: EventData['action'] = ACTIONS.NEXT, snapshot = props) => {
  act(() => snapshot.onEvent?.({ type, index, action, status: STATUS.RUNNING } as EventData, {} as Controls));
};
const item: SlipFormItem = { productName: 'タイヤ大（16インチ以上・長い品名）', grossWeight: '10', emptyWeight: '', dustRate: '', weightDeduction: '', dustDeduction: '', netWeight: '10', unitPrice: '-500', amount: '-5000' };
const business = { onUpdate: vi.fn(), onClear: vi.fn(), onOpenProductSelector: vi.fn(), onProductNameInput: vi.fn(), guardEdit: vi.fn(() => true) };
function MobileFixture({ locked = false }: { locked?: boolean }) {
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState(false);
  return <><div hidden><input data-tour="product-name" /></div><div className="entry-form__mobile-lines"><div id="mobile-item-a-0">
    <MobileSlipItemCard item={item} index={0} active isLocked={locked} expanded={expanded} onExpand={() => setExpanded(true)}
      detailOpen={detail} onToggleDetail={() => setDetail(value => !value)} productUnit="本" {...business} />
  </div></div><OnboardingTour /></>;
}

describe('visible targets and mobile view-only preparation', () => {
  it('chooses visible copies, excludes hidden and inert orders, and never invents targets', () => {
    const hidden = target(0); hidden.hidden = true;
    const inert = target(0); inert.setAttribute('inert', '');
    const visible = target(0);
    expect(findVisibleTourTarget('[data-tour="tab-add"]')).toBe(visible);
    const steps = createTourSteps((key, params) => translate('ja-JP', key, params), false);
    expect((steps[0].target as () => HTMLElement | null)()).toBe(visible);
    expect(findVisibleTourTarget('[data-tour="missing"]')).toBeNull();
  });

  it.each([3, 4, 5, 6, 7])('mobile step %s expands the real card/fields without changing customer, item or amounts', async index => {
    Object.values(business).forEach(mock => mock.mockClear());
    useTourStore.setState({ stepIndex: index });
    const original = JSON.stringify(item);
    const { container } = render(<MobileFixture />);
    const fields = ['productName', 'grossWeight', 'emptyWeight', 'dustRate', 'weightDeduction'];
    await waitFor(() => expect(props.steps[index].target).toBe(container.querySelector(`[data-entry-field="${fields[index - 3]}"]`)));
    expect(container.querySelector('[data-tour-fallback]')).toBeNull();
    expect((props.steps[index].target as HTMLInputElement).closest('[data-mobile-editor="0"]')).toBeTruthy();
    expect(JSON.stringify(item)).toBe(original);
    Object.values(business).forEach(mock => expect(mock).not.toHaveBeenCalled());
    expect(document.activeElement?.tagName).not.toBe('INPUT');
    expect(props.options?.blockTargetInteraction).toBe(true);
    expect(props.options?.scrollOffset).toBe(88);
  });

  it('leaves room for the actual pinned order bar when scrolling to a field', async () => {
    const bar = document.createElement('div'); bar.className = 'entry-tabbar'; document.body.appendChild(bar);
    vi.spyOn(bar, 'getBoundingClientRect').mockReturnValue({ height: 92 } as DOMRect);
    useTourStore.setState({ stepIndex: 5 }); render(<MobileFixture />);
    await waitFor(() => expect(props.options?.scrollOffset).toBe(116));
  });

  it('keeps locked fields read-only and explains their state', async () => {
    useTourStore.setState({ stepIndex: 3 }); render(<MobileFixture locked />);
    await screen.findByText(/現在は読み取り専用/);
    expect((props.steps[3].target as HTMLInputElement).disabled).toBe(true);
  });

  it('missing target offers explicit retry and locates a newly available control', async () => {
    render(<OnboardingTour />);
    expect(screen.getByRole('dialog')).toBeTruthy();
    const retry = await screen.findByRole('button', { name: '対象を再確認' });
    expect(screen.getByText(/この注文・画面では対象を表示できません/)).toBeTruthy();
    expect(useTourStore.getState().stepIndex).toBe(0);
    const visible = target(0); fireEvent.click(retry);
    await waitFor(() => expect(props.steps[0].target).toBe(visible));
    expect(document.querySelector('[data-tour-fallback]')).toBeNull();
  });

  it('a disappearing target leaves an explanation with next/back, not an empty overlay', async () => {
    target(4); target(3); useTourStore.setState({ stepIndex: 4 }); render(<OnboardingTour />);
    event(EVENTS.TARGET_NOT_FOUND, 4, ACTIONS.PREV);
    expect(screen.getByText(/この注文・画面では対象を表示できません/)).toBeTruthy();
    expect(useTourStore.getState().stepIndex).toBe(4);
    fireEvent.click(screen.getByRole('button', { name: '前へ' }));
    expect(useTourStore.getState().stepIndex).toBe(3);
  });
});

describe('tour lifecycle, keyboard and translations', () => {
  it('rapid clicks and stale lifecycle notifications cannot move the new step twice', () => {
    target(0); target(1); target(2); render(<OnboardingTour />);
    const previous = props;
    const oldNext = screen.getByRole('button', { name: '次へ' });
    fireEvent.click(oldNext); fireEvent.click(oldNext);
    expect(useTourStore.getState().stepIndex).toBe(1);
    event(EVENTS.STEP_AFTER, 0, ACTIONS.NEXT, previous);
    event(EVENTS.TARGET_NOT_FOUND, 0, ACTIONS.NEXT, previous);
    act(() => previous.onEvent?.({ index: 0, status: STATUS.FINISHED, action: ACTIONS.CLOSE } as EventData, {} as Controls));
    expect(useTourStore.getState()).toMatchObject({ stepIndex: 1, tourActive: true });
    fireEvent.click(screen.getByRole('button', { name: '次へ' }));
    expect(useTourStore.getState().stepIndex).toBe(2);
  });

  it('a closed tour cannot finish a freshly restarted tour at the same step', () => {
    target(0); render(<OnboardingTour />);
    const old = props;
    fireEvent.click(screen.getByRole('button', { name: 'ガイドを閉じる' }));
    act(() => useTourStore.getState().resetTour());
    expect(useTourStore.getState()).toMatchObject({ stepIndex: 0, tourActive: true });
    act(() => old.onEvent?.({ index: 0, status: STATUS.FINISHED, action: ACTIONS.CLOSE } as EventData, {} as Controls));
    expect(useTourStore.getState()).toMatchObject({ stepIndex: 0, tourActive: true, hasSeenTour: false });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('missing final step stays inspectable until explicitly completed', async () => {
    useTourStore.setState({ stepIndex: TOUR_STEP_COUNT - 1 }); render(<OnboardingTour />);
    await screen.findByRole('button', { name: '対象を再確認' });
    expect(useTourStore.getState().tourActive).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '完了' }));
    expect(useTourStore.getState()).toMatchObject({ tourActive: false, hasSeenTour: true, stepIndex: 0 });
    expect(document.querySelector('[data-tour-fallback]')).toBeNull();
  });

  it('Escape closes only this top layer and preserves the explicit-close completion rule', () => {
    pushLayer('parent'); useTourStore.setState({ stepIndex: 5 }); render(<OnboardingTour />);
    pushLayer('other-dialog'); fireEvent.keyDown(document, { key: 'Escape' });
    expect(useTourStore.getState().tourActive).toBe(true);
    popLayer('other-dialog'); const underlying = vi.fn(); window.addEventListener('keydown', underlying);
    fireEvent.keyDown(document, { key: 'Escape' }); window.removeEventListener('keydown', underlying);
    expect(underlying).not.toHaveBeenCalled();
    expect(useTourStore.getState()).toMatchObject({ tourActive: false, hasSeenTour: true, stepIndex: 5 });
    expect(JSON.parse(localStorage.getItem('onboarding-tour-v1')!)).toEqual({ hasSeenTour: true });
  });

  it('fallback keeps keyboard focus within visible controls', async () => {
    render(<OnboardingTour />); await screen.findByRole('button', { name: '対象を再確認' });
    const dialog = screen.getByRole('dialog'); const close = screen.getByRole('button', { name: 'ガイドを閉じる' }); const next = screen.getByRole('button', { name: '次へ' });
    dialog.focus(); fireEvent.keyDown(dialog, { key: 'Tab' }); expect(document.activeElement).toBe(close);
    close.focus(); fireEvent.keyDown(close, { key: 'Tab', shiftKey: true }); expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: 'Tab' }); expect(document.activeElement).toBe(close);
  });

  it.each(['ja-JP', 'zh-CN', 'en-US'] as Locale[])('renders all eleven steps and controls in %s while leaving actual item data unchanged', async locale => {
    useLayoutStore.setState({ locale }); useTourStore.setState({ stepIndex: 3 }); render(<MobileFixture />);
    await waitFor(() => expect(document.querySelector('[data-mobile-editor="0"]')).toBeTruthy());
    const steps = createTourSteps((key, params) => translate(locale, key, params), true);
    expect(steps).toHaveLength(11);
    for (let i = 0; i < steps.length; i++) {
      expect(steps[i].title).toBe(translate(locale, `tour.${tourDefinitions[i].id}.title`));
      expect(String(steps[i].content)).not.toMatch(/^tour\./);
    }
    expect(screen.getByRole('button', { name: translate(locale, 'tour.close') })).toBeTruthy();
    expect(screen.getByText(translate(locale, 'tour.product.mobile'))).toBeTruthy();
    expect(screen.getByDisplayValue(item.productName)).toBeTruthy();
    expect(screen.queryByText(/F2/)).toBeNull();
  });

  it('language changes update the open guide without resetting the step', () => {
    target(1); useTourStore.setState({ stepIndex: 1 }); render(<OnboardingTour />);
    act(() => useLayoutStore.setState({ locale: 'en-US' }));
    expect(screen.getByRole('heading', { name: 'Find a customer by plate' })).toBeTruthy();
    expect(screen.getByText(/1–4 digits/)).toBeTruthy();
    expect(useTourStore.getState().stepIndex).toBe(1);
  });
});
