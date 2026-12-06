import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import useTourStore from './useTourStore';
import { TOUR_STEP_COUNT } from '../utils/tourSteps';
let values: Map<string, string>;
beforeEach(() => {
  values = new Map();
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => values.set(key, value) });
  useTourStore.setState({ hasSeenTour: false, tourActive: false, stepIndex: 0 });
});
afterEach(() => vi.unstubAllGlobals());
describe('tour preferences preserve completion and recover when storage is unavailable', () => {
  it('start, close, reset and complete retain the existing lifecycle semantics', () => {
    useTourStore.getState().startTour(); useTourStore.getState().setStep(6); useTourStore.getState().stopTour();
    expect(useTourStore.getState()).toMatchObject({ hasSeenTour: true, tourActive: false, stepIndex: 6 });
    expect(JSON.parse(values.get('onboarding-tour-v1')!)).toEqual({ hasSeenTour: true });
    useTourStore.getState().resetTour();
    expect(useTourStore.getState()).toMatchObject({ hasSeenTour: false, tourActive: true, stepIndex: 0 });
    expect(JSON.parse(values.get('onboarding-tour-v1')!)).toEqual({ hasSeenTour: false });
    useTourStore.getState().setStep(10); useTourStore.getState().markComplete();
    expect(useTourStore.getState()).toMatchObject({ hasSeenTour: true, tourActive: false, stepIndex: 0 });
  });
  it.each([-1, TOUR_STEP_COUNT, NaN, Infinity, 2.5])('ignores invalid step %s rather than rendering an undefined target', index => {
    useTourStore.getState().setStep(3); useTourStore.getState().setStep(index);
    expect(useTourStore.getState().stepIndex).toBe(3);
  });
  it.each([
    ['{"hasSeenTour":true}', true], ['{"hasSeenTour":false}', false], ['{"hasSeenTour":"true"}', false], ['null', false], ['broken JSON', false],
  ] as const)('loads only an explicit stored boolean from %s', async (raw, seen) => {
    values.set('onboarding-tour-v1', raw);
    vi.resetModules();
    const fresh = (await import('./useTourStore')).default;
    expect(fresh.getState()).toMatchObject({ hasSeenTour: seen, tourActive: false, stepIndex: 0 });
  });

  it('blocked browser storage cannot trap the user under the guide', () => {
    vi.stubGlobal('localStorage', { setItem: () => { throw new Error('denied'); } });
    useTourStore.getState().startTour(); expect(() => useTourStore.getState().stopTour()).not.toThrow();
    expect(useTourStore.getState().tourActive).toBe(false);
    expect(() => useTourStore.getState().resetTour()).not.toThrow();
    expect(useTourStore.getState().tourActive).toBe(true);
    expect(() => useTourStore.getState().markComplete()).not.toThrow();
    expect(useTourStore.getState().tourActive).toBe(false);
  });
});
