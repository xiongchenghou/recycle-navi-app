import { useCallback, useEffect, useRef, useState } from 'react';
import { cashControlApi } from '../api/cashControl';
import type { CashBusinessContext } from '../types/cashControl';

/** The server decides the active book and permitted actions; failed reads never enable writes. */
export function useCashBusinessContext() {
  const [context, setContext] = useState<CashBusinessContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const current = useRef<CashBusinessContext | null>(null);
  const sequence = useRef(0);

  const refetch = useCallback(async (): Promise<boolean> => {
    const request = ++sequence.current;
    if (current.current) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const response = await cashControlApi.getBusinessContext();
      if (request !== sequence.current) return false;
      current.current = response.data;
      setContext(response.data);
      return true;
    } catch (failure) {
      if (request !== sequence.current) return false;
      setError(failure);
      return false;
    } finally {
      if (request === sequence.current) { setLoading(false); setRefreshing(false); }
    }
  }, []);

  useEffect(() => {
    void refetch();
    const onFocus = () => { void refetch(); };
    const onVisible = () => { if (document.visibilityState === 'visible') void refetch(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      sequence.current += 1;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refetch]);

  return { context, loading, refreshing, error, refetch };
}
