/** Minimal key-value store, so the mock backend can run on localStorage in the browser and in memory in tests. */
export interface KeyValueStore {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    get: (key) => data.get(key) ?? null,
    set: (key, value) => void data.set(key, value),
    remove: (key) => void data.delete(key),
  };
}

/** localStorage can throw (private browsing, storage disabled), so fall back to memory instead of crashing. */
export function browserStore(): KeyValueStore {
  const fallback = memoryStore();
  let usable = true;
  try {
    const probe = '__neon_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
  } catch {
    usable = false;
  }
  if (!usable) return fallback;
  return {
    get: (key) => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return fallback.get(key);
      }
    },
    set: (key, value) => {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        fallback.set(key, value);
      }
    },
    remove: (key) => {
      try {
        window.localStorage.removeItem(key);
      } catch {
        fallback.remove(key);
      }
    },
  };
}
