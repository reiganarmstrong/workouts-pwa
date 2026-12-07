import { createInviteRequestSchema } from '@workouts/shared';
import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { generateOpaqueToken, hashSessionToken } from '../auth/crypto.js';
import { computeInviteStatus, serializeInvite } from '../auth/invites.js';
import { invites } from '../db/schema.js';
import { jsonError } from '../http/errors.js';
import { parseJson } from '../http/validation.js';
import { UUID_REGEX, type RouteDeps } from './deps.js';

/** Admin invite management and public invite validation. */
export function inviteRoutes({ config, getNow, requireAdmin }: RouteDeps): Hono {
  const app = new Hono();

  app.get('/api/invites', requireAdmin, async (c) => {
    const now = c.get('now');

    const rows = await config.db.select().from(invites).orderBy(desc(invites.createdAt));
    return c.json({ invites: rows.map((row) => serializeInvite(row, now)) });
  });

  app.post('/api/invites', requireAdmin, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const parsed = await parseJson(c, createInviteRequestSchema, 'Invalid invite options', {
      emptyBody: {},
    });
    if (!parsed.success) return parsed.response;

    const token = generateOpaqueToken(24);
    const expiresAt = new Date(now.getTime() + parsed.data.expiresInHours * 60 * 60 * 1000);

    const [created] = await config.db
      .insert(invites)
      .values({
        tokenHash: hashSessionToken(token),
        tokenHint: token.slice(-8),
        createdByUserId: user.id,
        expiresAt,
        createdAt: now,
      })
      .returning();

    if (!created) {
      return jsonError(c, 500, 'INTERNAL_ERROR', 'Failed to create invite');
    }

    return c.json({ invite: serializeInvite(created, now, token) }, 201);
  });

  app.delete('/api/invites/:id', requireAdmin, async (c) => {
    const now = c.get('now');

    const id = c.req.param('id');
    if (!UUID_REGEX.test(id)) {
      return jsonError(c, 404, 'NOT_FOUND', 'Invite not found');
    }

    const [existing] = await config.db.select().from(invites).where(eq(invites.id, id)).limit(1);
    if (!existing) {
      return jsonError(c, 404, 'NOT_FOUND', 'Invite not found');
    }

    if (existing.revokedAt !== null || existing.usedAt !== null) {
      return c.json({ invite: serializeInvite(existing, now) }, 200);
    }

    const [updated] = await config.db
      .update(invites)
      .set({ revokedAt: now })
      .where(eq(invites.id, id))
      .returning();

    return c.json({ invite: serializeInvite(updated ?? existing, now) }, 200);
  });

  app.get('/api/invites/:token', async (c) => {
    const now = getNow();
    const token = c.req.param('token');
    const [row] = await config.db
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, hashSessionToken(token)))
      .limit(1);

    if (!row) {
      return c.json({
        valid: false,
        status: 'not_found',
        expiresAt: null,
      });
    }

    const status = computeInviteStatus(row, now);
    return c.json({
      valid: status === 'active',
      status,
      expiresAt: row.expiresAt.toISOString(),
    });
  });

  return app;
}
