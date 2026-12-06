import { useEffect } from 'react';

/**
 * Prevents an operator from accidentally discarding an idempotent cash-command
 * retry after the server result became uncertain. Browsers may still allow a
 * forced close, so the dialog also keeps all in-app close paths locked.
 */
export function useCashCommandOutcomeGuard(outcomeUncertain: boolean) {
  useEffect(() => {
    if (!outcomeUncertain) return undefined;

    const preventUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', preventUnload);
    return () => window.removeEventListener('beforeunload', preventUnload);
  }, [outcomeUncertain]);
}
