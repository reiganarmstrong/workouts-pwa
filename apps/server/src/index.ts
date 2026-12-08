import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { parseWebAuthnConfigFromEnv } from './auth/passkeys.js';
import { createDatabase } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { seedBuiltInExercises } from './db/seed-exercises.js';
import { parseVapidConfigFromEnv } from './push/config.js';
import { TimerPushScheduler } from './push/scheduler.js';
import { DisabledPushTransport, WebPushTransport } from './push/transport.js';

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://workouts:workouts@127.0.0.1:5432/workouts';
const port = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === 'production';
const rawCookieSecure = process.env.COOKIE_SECURE ?? process.env.SESSION_COOKIE_SECURE;
const cookieSecure = rawCookieSecure !== undefined ? rawCookieSecure === 'true' : isProd;
const sessionTtlDays = Number(process.env.SESSION_TTL_DAYS ?? 90);
const bootstrapSecret = process.env.BOOTSTRAP_SECRET?.trim() || undefined;
const webauthn = parseWebAuthnConfigFromEnv(process.env);
const vapid = parseVapidConfigFromEnv(process.env);

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultStaticDir = path.resolve(currentDir, '../../web/dist');
const staticDir = process.env.STATIC_DIR ?? defaultStaticDir;

const conn = createDatabase(databaseUrl);

await runMigrations(conn.db);
await seedBuiltInExercises(conn.db, new Date());

const app = createApp({
  db: conn.db,
  cookieSecure,
  sessionTtlDays,
  bootstrapSecret,
  staticDir,
  webauthn,
  vapid,
});

const pushTransport = vapid ? new WebPushTransport(vapid) : new DisabledPushTransport();
const timerPushScheduler = new TimerPushScheduler(conn.db, pushTransport);
if (vapid) {
  timerPushScheduler.start(1000);
}

const server = serve(
  {
    fetch: app.fetch,
    port,
  },
  (info) => {
    console.log(`Workouts server listening on http://0.0.0.0:${info.port}`);
  },
);

const shutdown = async () => {
  timerPushScheduler.stop();
  server.close();
  await conn.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
