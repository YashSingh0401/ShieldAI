import { useState, useEffect, useCallback } from 'react';
import { api } from '../api/client.js';

export function useApiHealth() {
  const [health, setHealth] = useState({
    state: 'checking', // 'checking' | 'reachable' | 'degraded' | 'unavailable' | 'unknown'
    checks: null,
    version: null,
  });

  const refresh = useCallback(async () => {
    setHealth((prev) => ({ ...prev, state: 'checking' }));
    try {
      const deep = await api.get('/health/deep');
      if (deep && typeof deep === 'object' && typeof deep.status === 'string') {
        const isOk = deep.status === 'ok';
        const isDegraded = deep.status === 'degraded';
        setHealth({
          state: isOk ? 'reachable' : isDegraded ? 'degraded' : 'unknown',
          checks: deep.checks && typeof deep.checks === 'object' ? deep.checks : null,
          version: deep.version || null,
        });
        return;
      }
      setHealth({ state: 'unknown', checks: null, version: null });
    } catch {
      try {
        const basic = await api.get('/health');
        if (basic && basic.status === 'ok') {
          setHealth({ state: 'reachable', checks: null, version: null });
          return;
        }
        setHealth({ state: 'unknown', checks: null, version: null });
      } catch {
        setHealth({ state: 'unavailable', checks: null, version: null });
      }
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { ...health, refresh };
}
