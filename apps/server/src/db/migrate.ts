import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { Database } from './client.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
// Works from both src/db/migrate.ts and dist/db/migrate.js -> apps/server/drizzle
const migrationsFolder = path.resolve(currentDir, '../../drizzle');

export async function runMigrations(db: Database): Promise<void> {
  await migrate(db, { migrationsFolder });
}
