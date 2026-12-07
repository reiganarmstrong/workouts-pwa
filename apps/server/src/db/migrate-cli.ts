import { createDatabase } from './client.js';
import { runMigrations } from './migrate.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('DATABASE_URL environment variable is required');
  process.exit(1);
}

const conn = createDatabase(databaseUrl);
try {
  await runMigrations(conn.db);
  console.log('Database migrations applied successfully.');
} finally {
  await conn.close();
}
