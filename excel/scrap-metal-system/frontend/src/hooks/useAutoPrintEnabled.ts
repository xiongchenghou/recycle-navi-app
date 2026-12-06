import { useEffect, useState } from 'react';
import { AUTO_PRINT_CHANGED_EVENT, AUTO_PRINT_ENABLED_KEY, readAutoPrintEnabled } from '../utils/slipAutoPrint';

export function useAutoPrintEnabled(): boolean {
  const [enabled, setEnabled] = useState(readAutoPrintEnabled);
  useEffect(() => {
    const read = () => setEnabled(readAutoPrintEnabled());
    const storage = (event: StorageEvent) => {
      if (event.key === AUTO_PRINT_ENABLED_KEY || event.key === null) read();
    };
    window.addEventListener(AUTO_PRINT_CHANGED_EVENT, read);
    window.addEventListener('storage', storage);
    return () => {
      window.removeEventListener(AUTO_PRINT_CHANGED_EVENT, read);
      window.removeEventListener('storage', storage);
    };
  }, []);
  return enabled;
}
