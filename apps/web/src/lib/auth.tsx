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
import { api } from './api';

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
  const [user, setUser] = useState<User | null>(null);
  const [needsBootstrap, setNeedsBootstrap] = useState(false);
  const [bootstrapSecretRequired, setBootstrapSecretRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setError(null);
      const status = await api.getAuthStatus();
      setUser(status.user);
      setNeedsBootstrap(status.needsBootstrap);
      setBootstrapSecretRequired(status.bootstrapSecretRequired);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect to server');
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
    setNeedsBootstrap(false);
    return res.user;
  }, []);

  const login = useCallback(async (payload: LoginRequest) => {
    const res = await api.login(payload);
    setUser(res.user);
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
    setNeedsBootstrap(false);
    return res.user;
  }, []);

  const logout = useCallback(async () => {
    await api.logout();
    setUser(null);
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
