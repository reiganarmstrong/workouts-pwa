import type {
  AuthStatusResponse,
  AuthUserResponse,
  BootstrapRequest,
  CreateInviteRequest,
  ExercisesListResponse,
  InviteListResponse,
  InviteResponse,
  InviteValidationResponse,
  LoginRequest,
  PasskeyListResponse,
  PasskeyLoginOptionsRequest,
  PasskeyLoginOptionsResponse,
  PasskeyLoginVerifyRequest,
  PasskeyRegisterOptionsResponse,
  PasskeyRegisterVerifyRequest,
  PasskeyResponse,
  RegisterRequest,
  RoutinesListResponse,
  SyncPullResponse,
  SyncPushRequest,
  WorkoutsListResponse,
} from '@workouts/shared';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });

  const data = (await res.json().catch(() => null)) as
    | { error?: { code?: string; message?: string } }
    | T
    | null;

  if (!res.ok) {
    const errObj =
      data && typeof data === 'object' && 'error' in data ? data.error : undefined;
    throw new ApiClientError(
      res.status,
      errObj?.code ?? 'REQUEST_FAILED',
      errObj?.message ?? `Request failed (${res.status})`,
    );
  }

  return data as T;
}

export const api = {
  getAuthStatus(): Promise<AuthStatusResponse> {
    return requestJson<AuthStatusResponse>('/api/auth/status');
  },

  bootstrap(payload: BootstrapRequest): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/bootstrap', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  login(payload: LoginRequest): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  logout(): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>('/api/auth/logout', {
      method: 'POST',
    });
  },

  register(payload: RegisterRequest): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getInvites(): Promise<InviteListResponse> {
    return requestJson<InviteListResponse>('/api/invites');
  },

  createInvite(payload: CreateInviteRequest): Promise<InviteResponse> {
    return requestJson<InviteResponse>('/api/invites', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  revokeInvite(id: string): Promise<InviteResponse> {
    return requestJson<InviteResponse>(`/api/invites/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  validateInvite(token: string): Promise<InviteValidationResponse> {
    return requestJson<InviteValidationResponse>(`/api/invites/${encodeURIComponent(token)}`);
  },

  getPasskeys(): Promise<PasskeyListResponse> {
    return requestJson<PasskeyListResponse>('/api/passkeys');
  },

  deletePasskey(id: string): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>(`/api/passkeys/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },

  getPasskeyRegisterOptions(): Promise<PasskeyRegisterOptionsResponse> {
    return requestJson<PasskeyRegisterOptionsResponse>('/api/auth/passkeys/register/options', {
      method: 'POST',
    });
  },

  verifyPasskeyRegister(payload: PasskeyRegisterVerifyRequest): Promise<PasskeyResponse> {
    return requestJson<PasskeyResponse>('/api/auth/passkeys/register/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getPasskeyLoginOptions(
    payload: PasskeyLoginOptionsRequest = {},
  ): Promise<PasskeyLoginOptionsResponse> {
    return requestJson<PasskeyLoginOptionsResponse>('/api/auth/passkeys/login/options', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  verifyPasskeyLogin(payload: PasskeyLoginVerifyRequest): Promise<AuthUserResponse> {
    return requestJson<AuthUserResponse>('/api/auth/passkeys/login/verify', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  sync(payload: SyncPushRequest): Promise<SyncPullResponse> {
    return requestJson<SyncPullResponse>('/api/sync', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getExercises(): Promise<ExercisesListResponse> {
    return requestJson<ExercisesListResponse>('/api/exercises');
  },

  getRoutines(): Promise<RoutinesListResponse> {
    return requestJson<RoutinesListResponse>('/api/routines');
  },

  getWorkouts(): Promise<WorkoutsListResponse> {
    return requestJson<WorkoutsListResponse>('/api/workouts');
  },
};
