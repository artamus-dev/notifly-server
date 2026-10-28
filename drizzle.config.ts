import { defineConfig } from 'drizzle-kit';

// `npm run db:generate` writes a new SQL migration to ./drizzle after a schema change.
// The server applies pending migrations on startup.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/database/schema.ts',
  out: './drizzle',
  strict: true,
  verbose: true,
});
