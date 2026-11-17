import type { LoginInput, RegisterInput, User } from '@neon-arena/shared';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, onSessionExpired } from '../lib/api';

type AuthState = { status: 'loading' } | { status: 'guest' } | { status: 'authed'; user: User };

interface AuthValue {
  status: AuthState['status'];
  user: User | null;
  login(input: LoginInput): Promise<void>;
  register(input: RegisterInput): Promise<void>;
  logout(): Promise<void>;
  /** Replace the cached user after a profile edit. */
  setUser(user: User): void;
}

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    // On page load there is no access token in memory. If the browser still holds a valid
    // refresh cookie, this exchanges it for a new session; otherwise the player is a guest.
    api.restoreSession().then(
      (result) => {
        if (!cancelled) setState(result ? { status: 'authed', user: result.user } : { status: 'guest' });
      },
      () => {
        if (!cancelled) setState({ status: 'guest' });
      },
    );
    const unsubscribe = onSessionExpired(() => setState({ status: 'guest' }));
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  const value = useMemo<AuthValue>(
    () => ({
      status: state.status,
      user: state.status === 'authed' ? state.user : null,
      login: async (input) => {
        const result = await api.login(input);
        setState({ status: 'authed', user: result.user });
      },
      register: async (input) => {
        const result = await api.register(input);
        setState({ status: 'authed', user: result.user });
      },
      logout: async () => {
        try {
          await api.logout();
        } finally {
          setState({ status: 'guest' });
        }
      },
      setUser: (user) => setState({ status: 'authed', user }),
    }),
    [state],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** For screens behind RequireAuth, where a user is guaranteed. */
export function useUser(): User {
  const { user } = useAuth();
  if (!user) throw new Error('useUser must be used on a route behind <RequireAuth>');
  return user;
}
