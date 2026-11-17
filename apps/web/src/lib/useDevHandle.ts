import { useEffect } from 'react';

/**
 * Development aid: inspect the running game from the browser console.
 * import.meta.env.DEV is false in production builds, so this is removed from what ships.
 */
export function useDevHandle(name: string, value: object) {
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const target = window as unknown as Record<string, unknown>;
    target[name] = value;
    return () => {
      delete target[name];
    };
  }, [name, value]);
}
