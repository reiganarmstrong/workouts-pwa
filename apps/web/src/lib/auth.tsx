import {
  startAuthentication,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser';
import type {
  BootstrapRequest,
  LoginRequest,
  RegisterRequest,
  User,
} from '@workouts/shared';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { clearLocalDatabase } from '@/db/workouts-db';
import { api } from './api';

const CACHED_USER_KEY = 'workouts.cachedUser';

function readCachedUser(): User | null {
  try {
    const raw = window.localStorage.getItem(CACHED_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as User;
    if (parsed && typeof parsed.id === 'string' && typeof parsed.username === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCachedUser(user: User | null): void {
  try {
    if (user) {
      window.localStorage.setItem(CACHED_USER_KEY, JSON.stringify(user));
    } else {
      window.localStorage.removeItem(CACHED_USER_KEY);
    }
  } catch {
    // Ignore storage quota or private mode errors
  }
}

interface AuthContextValue {
  user: User | null;
  needsBootstrap: boolean;
  bootstrapSecretRequired: boolean;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
  bootstrap: (payload: BootstrapRequest) => Promise<User>;
  login: (payload: LoginRequest) => Promise<User>;
  loginWithPasskey: (username?: string) => Promise<User>;
  register: (payload: RegisterRequest) => Promise<User>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [cachedInitial] = useState<User | null>(() =>
    typeof window !== 'undefined' ? readCachedUser() : null,
  );
  const [user, setUser] = useState<User | null>(cachedInitial);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [bootstrapSecretRequired, setBootstrapSecretRequired] = useState(false);
  const [loading, setLoading] = useState(cachedInitial === null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const status = await api.getAuthStatus();
      setUser(status.user);
      writeCachedUser(status.user);
      setNeedsBootstrap(status.needsBootstrap);
      setBootstrapSecretRequired(status.bootstrapSecretRequired);
      if (!status.user) {
        await clearLocalDatabase();
      }
    } catch (err) {
      const cached = readCachedUser();
      if (cached) {
        // Offline boot: keep cached authenticated user so local IndexedDB remains accessible
        setUser(cached);
        setError(null);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to connect to server');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const bootstrap = useCallback(async (payload: BootstrapRequest) => {
    const res = await api.bootstrap(payload);
    setUser(res.user);
    writeCachedUser(res.user);
    setNeedsBootstrap(false);
    return res.user;
  }, []);

  const login = useCallback(async (payload: LoginRequest) => {
    const res = await api.login(payload);
    setUser(res.user);
    writeCachedUser(res.user);
    return res.user;
  }, []);

  const loginWithPasskey = useCallback(async (username?: string) => {
    const trimmed = username?.trim();
    const { challengeId, options } = await api.getPasskeyLoginOptions(
      trimmed ? { username: trimmed } : {},
    );
    const assertion = await startAuthentication({
      optionsJSON: options as unknown as PublicKeyCredentialRequestOptionsJSON,
    });
    const res = await api.verifyPasskeyLogin({
      challengeId,
      response: assertion as unknown as Record<string, unknown>,
    });
    setUser(res.user);
    return res.user;
  }, []);

  const register = useCallback(async (payload: RegisterRequest) => {
    const res = await api.register(payload);
    setUser(res.user);
    writeCachedUser(res.user);
    setNeedsBootstrap(false);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      writeCachedUser(null);
      await clearLocalDatabase();
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        needsBootstrap,
        bootstrapSecretRequired,
        loading,
        error,
        refresh,
        bootstrap,
        login,
        loginWithPasskey,
        register,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
