import { strongImportRequestSchema } from '@workouts/shared';
import { Hono } from 'hono';
import { parseJson, validate } from '../http/validation.js';
import {
  confirmStrongCsvImport,
  exportUserAccountJson,
  exportUserWorkoutsCsv,
  previewStrongCsvImport,
} from '../import-export/handlers.js';
import type { RouteDeps } from './deps.js';

/** Strong CSV import and CSV/JSON export. */
export function importExportRoutes({ config, getNow, requireAuth }: RouteDeps): Hono {
  const app = new Hono();

  app.post('/api/import/strong-csv/preview', requireAuth, async (c) => {
    const user = c.get('user');

    const parsed = await parseJson(
      c,
      strongImportRequestSchema,
      'Invalid Strong CSV import payload',
    );
    if (!parsed.success) return parsed.response;

    const preview = await previewStrongCsvImport(config.db, user.id, parsed.data);
    return c.json(preview, 200);
  });

  app.post('/api/import/strong-csv/confirm', requireAuth, async (c) => {
    const user = c.get('user');

    const parsed = await parseJson(
      c,
      strongImportRequestSchema,
      'Invalid Strong CSV import payload',
    );
    if (!parsed.success) return parsed.response;

    const result = await confirmStrongCsvImport(config.db, user.id, parsed.data, getNow);
    return c.json(result, 200);
  });

  app.get('/api/export/csv', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const tz = validate(
      c,
      strongImportRequestSchema.shape.timeZone,
      c.req.query('tz'),
      'Unknown time zone',
    );
    if (!tz.success) return tz.response;
    const csv = await exportUserWorkoutsCsv(config.db, user.id, { timeZone: tz.data });
    const dateStamp = now.toISOString().slice(0, 10);
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="workouts-${dateStamp}.csv"`);
    return c.body(csv, 200);
  });

  app.get('/api/export/json', requireAuth, async (c) => {
    const now = c.get('now');
    const user = c.get('user');

    const bundle = await exportUserAccountJson(config.db, user.id, now);
    const dateStamp = now.toISOString().slice(0, 10);
    c.header('Content-Type', 'application/json; charset=utf-8');
    c.header('Content-Disposition', `attachment; filename="workouts-backup-${dateStamp}.json"`);
    return c.body(JSON.stringify(bundle, null, 2), 200);
  });

  return app;
}
