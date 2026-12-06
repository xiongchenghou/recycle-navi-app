import { useCallback, useEffect, useRef, useState } from 'react';
import { cashControlApi } from '../api/cashControl';
import type { CashManagerOverview } from '../types/cashControl';

/** Read-only ADMIN overview loader; ordering and cash truth remain server-owned. */
export function useCashManagerOverview() {
  const [overview, setOverview] = useState<CashManagerOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const overviewRef = useRef<CashManagerOverview | null>(null);
  const requestSequence = useRef(0);

  const refetch = useCallback(async () => {
    const requestId = ++requestSequence.current;
    if (overviewRef.current === null) setLoading(true);
    else setRefreshing(true);
    setError(null);

    try {
      const response = await cashControlApi.getManagerOverview();
      if (requestId !== requestSequence.current) return;
      overviewRef.current = response.data;
      setOverview(response.data);
    } catch (requestError) {
      if (requestId !== requestSequence.current) return;
      setError(requestError);
    } finally {
      if (requestId === requestSequence.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    void refetch();

    const handleFocus = () => void refetch();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void refetch();
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      requestSequence.current += 1;
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refetch]);

  return { overview, loading, refreshing, error, refetch };
}
