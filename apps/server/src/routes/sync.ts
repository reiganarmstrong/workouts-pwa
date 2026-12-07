import { syncPushRequestSchema } from '@workouts/shared';
import { Hono } from 'hono';
import { parseJson } from '../http/validation.js';
import { processSyncRequest } from '../sync/engine.js';
import { listActiveExercises } from '../sync/exercises-handler.js';
import { listActiveRoutinesAndFolders } from '../sync/routines-handler.js';
import { listActiveWorkouts } from '../sync/workouts-handler.js';
import type { RouteDeps } from './deps.js';

/** Offline-first sync endpoint and read-only data listings. */
export function syncRoutes({ config, getNow, requireAuth }: RouteDeps): Hono {
  const app = new Hono();

  app.post('/api/sync', requireAuth, async (c) => {
    const user = c.get('user');

    const parsed = await parseJson(c, syncPushRequestSchema, 'Invalid sync payload');
    if (!parsed.success) return parsed.response;

    const response = await processSyncRequest(config.db, user.id, parsed.data, getNow);
    return c.json(response, 200);
  });

  app.get('/api/exercises', requireAuth, async (c) => {
    const user = c.get('user');

    const exerciseList = await listActiveExercises(config.db, user.id);
    return c.json({ exercises: exerciseList }, 200);
  });

  app.get('/api/routines', requireAuth, async (c) => {
    const user = c.get('user');

    const result = await listActiveRoutinesAndFolders(config.db, user.id);
    return c.json(result, 200);
  });

  app.get('/api/workouts', requireAuth, async (c) => {
    const user = c.get('user');

    const workoutList = await listActiveWorkouts(config.db, user.id);
    return c.json({ workouts: workoutList }, 200);
  });

  return app;
}
