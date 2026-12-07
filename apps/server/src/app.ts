import fs from 'node:fs';
import path from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { LoginThrottleOptions } from './auth/login-throttle.js';
import { resolveWebAuthnConfig, type WebAuthnConfig } from './auth/passkeys.js';
import { requireUser } from './auth/session.js';
import type { Database } from './db/client.js';
import { jsonError } from './http/errors.js';
import type { VapidConfig } from './push/config.js';
import { authRoutes } from './routes/auth.js';
import type { RouteDeps } from './routes/deps.js';
import { importExportRoutes } from './routes/import-export.js';
import { inviteRoutes } from './routes/invites.js';
import { passkeyRoutes } from './routes/passkeys.js';
import { pushRoutes } from './routes/push.js';
import { syncRoutes } from './routes/sync.js';

export interface AppConfig {
  db: Database;
  cookieSecure: boolean;
  sessionTtlDays: number;
  bootstrapSecret?: string;
  staticDir?: string;
  webauthn?: Partial<WebAuthnConfig>;
  vapid?: VapidConfig | null;
  now?: () => Date;
  loginThrottle?: LoginThrottleOptions;
}

export function createApp(config: AppConfig): Hono {
  const app = new Hono();
  const getNow = config.now ?? (() => new Date());
  const deps: RouteDeps = {
    config,
    getNow,
    requireAuth: requireUser({ db: config.db, getNow }),
    requireAdmin: requireUser({ db: config.db, getNow }, { admin: true }),
    webauthnConfig: resolveWebAuthnConfig(config.webauthn),
  };

  app.route('/', authRoutes(deps));
  app.route('/', inviteRoutes(deps));
  app.route('/', passkeyRoutes(deps));
  app.route('/', syncRoutes(deps));
  app.route('/', pushRoutes(deps));
  app.route('/', importExportRoutes(deps));

  if (config.staticDir && fs.existsSync(config.staticDir)) {
    const rootDir = path.resolve(config.staticDir);
    const indexPath = path.join(rootDir, 'index.html');

    app.use(
      '*',
      serveStatic({
        root: path.relative(process.cwd(), rootDir) || '.',
      }),
    );

    app.get('*', async (c) => {
      if (c.req.path.startsWith('/api/')) {
        return jsonError(c, 404, 'NOT_FOUND', 'API endpoint not found');
      }
      if (fs.existsSync(indexPath)) {
        const html = await fs.promises.readFile(indexPath, 'utf8');
        return c.html(html);
      }
      return c.notFound();
    });
  }

  return app;
}
