import type { PasskeySummary } from '@workouts/shared';
import { eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { webauthnChallenges, type PasskeyRow } from '../db/schema.js';

export interface WebAuthnConfig {
  rpId: string;
  rpName: string;
  origins: string[];
  challengeTtlSeconds?: number;
}

export interface ResolvedWebAuthnConfig {
  rpId: string;
  rpName: string;
  origins: string[];
  challengeTtlSeconds: number;
}

const DEFAULT_DEV_ORIGINS = ['http://localhost:5173', 'http://localhost:3000'];
const DEFAULT_CHALLENGE_TTL_SECONDS = 300;

export function resolveWebAuthnConfig(config?: Partial<WebAuthnConfig>): ResolvedWebAuthnConfig {
  return {
    rpId: config?.rpId?.trim() || 'localhost',
    rpName: config?.rpName?.trim() || 'Workouts',
    origins: config?.origins && config.origins.length > 0 ? config.origins : DEFAULT_DEV_ORIGINS,
    challengeTtlSeconds: config?.challengeTtlSeconds ?? DEFAULT_CHALLENGE_TTL_SECONDS,
  };
}

export function parseWebAuthnConfigFromEnv(env: NodeJS.ProcessEnv): ResolvedWebAuthnConfig {
  const rawOrigins = env.WEBAUTHN_ORIGIN?.split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return resolveWebAuthnConfig({
    rpId: env.WEBAUTHN_RP_ID,
    rpName: env.WEBAUTHN_RP_NAME,
    origins: rawOrigins && rawOrigins.length > 0 ? rawOrigins : DEFAULT_DEV_ORIGINS,
  });
}

export function serializePasskey(row: PasskeyRow): PasskeySummary {
  return {
    id: row.id,
    label: row.label,
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    deviceType: row.deviceType,
    backedUp: row.backedUp,
  };
}

export type ConsumeChallengeResult =
  | { kind: 'ok'; challenge: string; userId: string | null }
  | { kind: 'not_found' }
  | { kind: 'used' }
  | { kind: 'expired' };

export async function consumeWebAuthnChallenge(
  db: Database,
  params: {
    challengeId: string;
    expectedType: 'registration' | 'authentication';
    expectedUserId?: string;
    now: Date;
  },
): Promise<ConsumeChallengeResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(webauthnChallenges)
      .where(eq(webauthnChallenges.id, params.challengeId))
      .for('update')
      .limit(1);

    if (!row || row.type !== params.expectedType) {
      return { kind: 'not_found' };
    }

    if (params.expectedUserId !== undefined && row.userId !== params.expectedUserId) {
      return { kind: 'not_found' };
    }

    if (row.usedAt !== null) {
      return { kind: 'used' };
    }

    if (row.expiresAt.getTime() <= params.now.getTime()) {
      return { kind: 'expired' };
    }

    await tx
      .update(webauthnChallenges)
      .set({ usedAt: params.now })
      .where(eq(webauthnChallenges.id, row.id));

    return { kind: 'ok', challenge: row.challenge, userId: row.userId };
  });
}
