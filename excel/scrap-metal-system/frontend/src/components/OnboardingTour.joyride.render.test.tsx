// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import OnboardingTour from './OnboardingTour';
import useTourStore from '../stores/useTourStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { tourDefinitions } from '../utils/tourSteps';
import { resetLayerStack } from '../utils/layerStack';

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} })));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 20, y: 100, top: 100, left: 20, right: 220, bottom: 148, width: 200, height: 48, toJSON() {} });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{ x: 20, y: 100, width: 200, height: 48 }] as unknown as DOMRectList);
  HTMLElement.prototype.scrollIntoView = vi.fn(); window.scrollTo = vi.fn();
  useLayoutStore.setState({ locale: 'en-US' });
  useTourStore.setState({ tourActive: true, stepIndex: 0, hasSeenTour: false });
  resetLayerStack();
});
afterEach(() => { cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetLayerStack(); });

it('real Joyride renders all eleven controlled steps, permits quick next and ends without an orphan overlay', async () => {
  render(<><div>{tourDefinitions.map(definition => <button key={definition.id} data-tour={definition.selector.match(/data-tour="([^"]+)/)![1]}>{definition.id}</button>)}</div><OnboardingTour /></>);
  for (let index = 0; index < tourDefinitions.length; index++) {
    await waitFor(() => expect(document.querySelector('[data-tour-card]')?.textContent).toContain(`${index + 1} / 11`));
    const button = await screen.findByRole('button', { name: index === 10 ? 'Finish' : 'Next' });
    if (index === 0) await waitFor(() => expect(document.activeElement).toBe(button));
    fireEvent.click(button);
    expect(useTourStore.getState().stepIndex).toBe(index === 10 ? 0 : index + 1);
  }
  await waitFor(() => expect(document.querySelector('[data-tour-card]')).toBeNull());
  expect(document.querySelector('[data-tour-fallback]')).toBeNull();
  expect(document.querySelector('[data-testid="overlay"]')).toBeNull();
  expect(useTourStore.getState()).toMatchObject({ hasSeenTour: true, tourActive: false });
});

it('real Joyride can reopen an earlier controlled step and Escape removes its overlay', async () => {
  useTourStore.setState({ stepIndex: 5 });
  render(<><div>{tourDefinitions.map(definition => <button key={definition.id} data-tour={definition.selector.match(/data-tour="([^"]+)/)![1]}>{definition.id}</button>)}</div><OnboardingTour /></>);
  fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
  expect(useTourStore.getState().stepIndex).toBe(4);
  await waitFor(() => expect(document.querySelector('[data-tour-card]')?.textContent).toContain('5 / 11'));
  fireEvent.keyDown(document, { key: 'Escape' });
  await waitFor(() => expect(document.querySelector('[data-testid="overlay"]')).toBeNull());
  expect(useTourStore.getState()).toMatchObject({ tourActive: false, hasSeenTour: true, stepIndex: 4 });
});
