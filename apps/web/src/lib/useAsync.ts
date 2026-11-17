import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import { ApiError } from './api';

interface Settled<T> {
  key: string;
  baseKey: string;
  data?: T;
  error?: ApiError;
}

export interface AsyncState<T> {
  data: T | undefined;
  error: ApiError | undefined;
  loading: boolean;
  reload: () => void;
}

/**
 * Runs an async loader and tracks its result. `key` identifies the request:
 * when it changes (for example a different player id) the loader runs again.
 * "Loading" is derived by comparing keys, so no state is set synchronously
 * inside the effect and a slow old response can never overwrite a newer one.
 */
export function useAsync<T>(load: () => Promise<T>, key: string): AsyncState<T> {
  const [version, setVersion] = useState(0);
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const requestKey = `${key}#${version}`;
  const run = useEffectEvent(load);

  useEffect(() => {
    let cancelled = false;
    run().then(
      (data) => {
        if (!cancelled) setSettled({ key: requestKey, baseKey: key, data });
      },
      (cause: unknown) => {
        if (cancelled) return;
        const error =
          cause instanceof ApiError ? cause : new ApiError('INTERNAL_ERROR', 'Something went wrong. Try again.');
        setSettled({ key: requestKey, baseKey: key, error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [requestKey, key]);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  const current = settled?.key === requestKey;

  return {
    // Keep showing the previous data while a reload is in flight, but never data for a different key.
    data: settled?.baseKey === key ? settled.data : undefined,
    error: current ? settled?.error : undefined,
    loading: !current,
    reload,
  };
}
