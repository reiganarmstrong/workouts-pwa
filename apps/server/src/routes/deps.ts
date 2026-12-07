import type { AppConfig } from '../app.js';
import type { ResolvedWebAuthnConfig } from '../auth/passkeys.js';
import type { requireUser } from '../auth/session.js';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Shared dependencies handed to every route module by `createApp`. */
export interface RouteDeps {
  config: AppConfig;
  getNow: () => Date;
  requireAuth: ReturnType<typeof requireUser>;
  requireAdmin: ReturnType<typeof requireUser>;
  webauthnConfig: ResolvedWebAuthnConfig;
}
