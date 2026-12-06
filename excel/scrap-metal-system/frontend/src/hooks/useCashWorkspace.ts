import { useCallback, useEffect, useRef, useState } from 'react';
import { cashControlApi } from '../api/cashControl';
import type { CashWorkspace } from '../types/cashControl';

/** Read-only workspace loader; all task and money truth remains server-owned. */
export function useCashWorkspace() {
  const [workspace, setWorkspace] = useState<CashWorkspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<unknown | null>(null);
  const workspaceRef = useRef<CashWorkspace | null>(null);
  const requestSequence = useRef(0);

  const refetch = useCallback(async (): Promise<boolean> => {
    const requestId = ++requestSequence.current;
    if (workspaceRef.current === null) setLoading(true);
    else setRefreshing(true);
    setError(null);

    try {
      const response = await cashControlApi.getWorkspace();
      if (requestId !== requestSequence.current) return false;
      workspaceRef.current = response.data;
      setWorkspace(response.data);
      return true;
    } catch (requestError) {
      if (requestId !== requestSequence.current) return false;
      setError(requestError);
      return false;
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

  return { workspace, loading, refreshing, error, refetch };
}
