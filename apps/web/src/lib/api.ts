import type {
  AuthStatusResponse,
  AuthUserResponse,
  BootstrapRequest,
  CancelTimerPushResponse,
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
  PushSubscriptionDeleteRequest,
  PushSubscriptionInput,
  PushSubscriptionResponse,
  PushSubscriptionsListResponse,
  RegisterRequest,
  RoutinesListResponse,
  ScheduleTimerPushRequest,
  ScheduleTimerPushResponse,
  StrongImportConfirmResponse,
  StrongImportPreviewResponse,
  StrongImportRequest,
  SyncPullResponse,
  SyncPushRequest,
  VapidPublicKeyResponse,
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

function parseFilenameFromDisposition(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const match = /filename="?([^";]+)"?/i.exec(disposition);
  return match?.[1] ?? fallback;
}

async function requestBlob(
  url: string,
  fallbackFilename: string,
): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(url, {
    credentials: 'include',
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string };
    } | null;
    throw new ApiClientError(
      res.status,
      data?.error?.code ?? 'REQUEST_FAILED',
      data?.error?.message ?? `Request failed (${res.status})`,
    );
  }

  const blob = await res.blob();
  const filename = parseFilenameFromDisposition(
    res.headers.get('content-disposition'),
    fallbackFilename,
  );
  return { blob, filename };
}

/**
 * Strong writes wall-clock times in the phone's zone, so imports and exports use this device's
 * zone. The UTC offset is a fallback for browsers without an IANA zone.
 */
function deviceTimeZone(): { timeZone?: string; utcOffsetMinutes: number } {
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    timeZone = undefined;
  }
  return { timeZone, utcOffsetMinutes: -new Date().getTimezoneOffset() };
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

  getVapidPublicKey(): Promise<VapidPublicKeyResponse> {
    return requestJson<VapidPublicKeyResponse>('/api/push/vapid-public-key');
  },

  getPushSubscriptions(): Promise<PushSubscriptionsListResponse> {
    return requestJson<PushSubscriptionsListResponse>('/api/push/subscriptions');
  },

  savePushSubscription(payload: PushSubscriptionInput): Promise<PushSubscriptionResponse> {
    return requestJson<PushSubscriptionResponse>('/api/push/subscriptions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  deletePushSubscription(payload: PushSubscriptionDeleteRequest): Promise<{ ok: true }> {
    return requestJson<{ ok: true }>('/api/push/subscriptions', {
      method: 'DELETE',
      body: JSON.stringify(payload),
    });
  },

  scheduleTimerPush(payload: ScheduleTimerPushRequest): Promise<ScheduleTimerPushResponse> {
    return requestJson<ScheduleTimerPushResponse>('/api/timers/schedule', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  cancelTimerPush(timerId: string): Promise<CancelTimerPushResponse> {
    return requestJson<CancelTimerPushResponse>(`/api/timers/${encodeURIComponent(timerId)}`, {
      method: 'DELETE',
    });
  },

  previewStrongCsvImport(
    request: Omit<StrongImportRequest, 'timeZone' | 'utcOffsetMinutes'>,
  ): Promise<StrongImportPreviewResponse> {
    return requestJson<StrongImportPreviewResponse>('/api/import/strong-csv/preview', {
      method: 'POST',
      body: JSON.stringify({ ...request, ...deviceTimeZone() }),
    });
  },

  confirmStrongCsvImport(
    request: Omit<StrongImportRequest, 'timeZone' | 'utcOffsetMinutes'>,
  ): Promise<StrongImportConfirmResponse> {
    return requestJson<StrongImportConfirmResponse>('/api/import/strong-csv/confirm', {
      method: 'POST',
      body: JSON.stringify({ ...request, ...deviceTimeZone() }),
    });
  },

  exportWorkoutsCsv(): Promise<{ blob: Blob; filename: string }> {
    const { timeZone } = deviceTimeZone();
    const query = timeZone ? `?tz=${encodeURIComponent(timeZone)}` : '';
    return requestBlob(`/api/export/csv${query}`, 'workouts-export.csv');
  },

  exportAccountJson(): Promise<{ blob: Blob; filename: string }> {
    return requestBlob('/api/export/json', 'workouts-backup.json');
  },
};
