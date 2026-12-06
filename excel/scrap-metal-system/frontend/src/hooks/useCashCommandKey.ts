import { useCallback, useRef } from 'react';
import { newClientRequestKey } from '../utils/requestKey';

/**
 * Owns the idempotency key for one visible cash-command draft.
 *
 * Network errors intentionally leave the ref untouched, so retrying the same
 * draft cannot create a second cash event.  Only a confirmed success or an
 * explicit user discard clears it for the next draft.
 */
export function useCashCommandKey() {
  const keyRef = useRef<string | null>(null);

  const getKey = useCallback(() => {
    if (keyRef.current === null) keyRef.current = newClientRequestKey();
    return keyRef.current;
  }, []);

  const clearKey = useCallback(() => {
    keyRef.current = null;
  }, []);

  return {
    getKey,
    markSucceeded: clearKey,
    discardDraft: clearKey,
  };
}
