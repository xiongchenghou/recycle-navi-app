import { useEffect, useState } from 'react';

// The browser's own "no network" signal (navigator.onLine === false and the online / offline events). It is only a known
// disconnect: online is never proof that the backend answers, so each screen adds its own failed-read signal on top.
export function useBrowserOffline() {
  const [offline, setOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    if (typeof window === 'undefined' || typeof navigator === 'undefined') return undefined;
    const update = () => setOffline(navigator.onLine === false);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    update();
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return offline;
}
