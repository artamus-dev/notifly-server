import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { writeFileSync } from 'node:fs';
import { AppModule } from './app.module.js';
import { configureApp } from './app.setup.js';
import { loadAppConfig } from './config/app.config.js';
import { createOpenApiDocument } from './swagger.js';

// Writes the OpenAPI contract for the app team: `npm run build && npm run openapi`.
// Uses a throwaway in-memory database; no server is started.
process.env.NOTIFLY_DATABASE_FILE = ':memory:';
process.env.NOTIFLY_MDNS_ENABLED = 'false';

const output = process.argv[2] ?? 'openapi.json';
const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
configureApp(app, loadAppConfig());
await app.init();
writeFileSync(output, `${JSON.stringify(createOpenApiDocument(app), null, 2)}\n`);
await app.close();
console.log(`Wrote ${output}`);
