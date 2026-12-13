import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../api/client.js';

const RETRY_DELAYS_MS = [0, 3000, 4500, 6000];

export function useApiHealth() {
  const [health, setHealth] = useState({
    state: 'checking', // 'checking' | 'reachable' | 'degraded' | 'unavailable' | 'unknown'
    checks: null,
    version: null,
  });

  const runIdRef = useRef(0);
  const mountedRef = useRef(true);

  const probeOnce = async () => {
    try {
      const deep = await api.get('/health/deep');
      if (deep && typeof deep === 'object' && typeof deep.status === 'string') {
        const isOk = deep.status === 'ok';
        const isDegraded = deep.status === 'degraded';
        return {
          done: true,
          next: {
            state: isOk ? 'reachable' : isDegraded ? 'degraded' : 'unknown',
            checks: deep.checks && typeof deep.checks === 'object' ? deep.checks : null,
            version: deep.version || null,
          },
        };
      }
      return { done: true, next: { state: 'unknown', checks: null, version: null } };
    } catch {
      try {
        const basic = await api.get('/health');
        if (basic && basic.status === 'ok') {
          return { done: true, next: { state: 'reachable', checks: null, version: null } };
        }
        return { done: true, next: { state: 'unknown', checks: null, version: null } };
      } catch {
        return { done: false, next: { state: 'unavailable', checks: null, version: null } };
      }
    }
  };

  const refresh = useCallback(async () => {
    const runId = ++runIdRef.current;
    setHealth((prev) => ({ ...prev, state: 'checking' }));

    for (let i = 0; i < RETRY_DELAYS_MS.length; i++) {
      if (RETRY_DELAYS_MS[i] > 0) {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[i]));
      }
      if (!mountedRef.current || runId !== runIdRef.current) return;

      const res = await probeOnce();
      if (!mountedRef.current || runId !== runIdRef.current) return;

      if (res.done) {
        setHealth(res.next);
        return;
      }
    }

    if (mountedRef.current && runId === runIdRef.current) {
      setHealth({ state: 'unavailable', checks: null, version: null });
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => {
      refresh();
    }, 0);
    return () => {
      mountedRef.current = false;
      runIdRef.current += 1;
      clearTimeout(timer);
    };
  }, [refresh]);

  return { ...health, refresh };
}
