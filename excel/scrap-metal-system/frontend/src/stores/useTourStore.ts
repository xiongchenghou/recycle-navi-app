import { create } from 'zustand';
import { TOUR_STEP_COUNT } from '../utils/tourSteps';

const STORAGE_KEY = 'onboarding-tour-v1';

interface TourState {
  hasSeenTour: boolean;
  tourActive: boolean;
  stepIndex: number;
  startTour: () => void;
  stopTour: () => void;
  setStep: (index: number) => void;
  markComplete: () => void;
  resetTour: () => void;
}

const loadState = (): { hasSeenTour: boolean } => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { hasSeenTour: JSON.parse(raw)?.hasSeenTour === true };
  } catch { /* ignore */ }
  return { hasSeenTour: false };
};

const persistState = (hasSeenTour: boolean) => {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ hasSeenTour })); } catch { /* Closing must still work when browser storage is unavailable. */ }
};

const useTourStore = create<TourState>((set) => ({
  hasSeenTour: loadState().hasSeenTour,
  tourActive: false,
  stepIndex: 0,

  startTour: () => set({ tourActive: true, stepIndex: 0 }),

  stopTour: () => {
    // User explicitly closed — mark as seen so it won't auto-start again
    persistState(true);
    set({ hasSeenTour: true, tourActive: false });
  },

  setStep: (index) => {
    if (Number.isInteger(index) && index >= 0 && index < TOUR_STEP_COUNT) set({ stepIndex: index });
  },

  markComplete: () => {
    persistState(true);
    set({ hasSeenTour: true, tourActive: false, stepIndex: 0 });
  },

  resetTour: () => {
    persistState(false);
    set({ hasSeenTour: false, tourActive: true, stepIndex: 0 });
  },
}));

export default useTourStore;
