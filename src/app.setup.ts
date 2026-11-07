import { VersioningType } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { fileURLToPath } from 'node:url';
import { requestLogger } from './common/request-logger.middleware.js';
import type { AppConfig } from './config/app.config.js';
import { lanOnly } from './network/lan-only.middleware.js';
import { createOpenApiDocument } from './swagger.js';

export const API_PREFIX = 'api';

/** HTTP-level setup shared by the server, the e2e tests and the OpenAPI export. */
export function configureApp(app: NestExpressApplication, config: AppConfig): void {
  app.use(lanOnly(config.allowedNetworks));
  app.use(requestLogger());
  app.use(
    helmet({
      // A JSON API: nothing to load. Swagger UI needs its own scripts when enabled.
      contentSecurityPolicy: config.apiDocs
        ? false
        : {
            useDefaults: false,
            directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
          },
      // LAN servers often run plain HTTP or a self-managed certificate; HSTS would only get in the way.
      strictTransportSecurity: false,
    }),
  );
  app.set('trust proxy', false);
  app.use('/dashboard', (_req: unknown, res: import('express').Response, next: () => void) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useStaticAssets(fileURLToPath(new URL('../public/', import.meta.url)), {
    prefix: '/dashboard/',
    index: 'index.html',
    redirect: true,
  });
  app.useBodyParser('json', { limit: '1mb' });
  app.setGlobalPrefix(API_PREFIX);
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  if (config.apiDocs) {
    SwaggerModule.setup(`${API_PREFIX}/docs`, app, () => createOpenApiDocument(app));
  }
}
