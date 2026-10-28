import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { readFileSync } from 'node:fs';
import { AppModule } from './app.module.js';
import { API_PREFIX, configureApp } from './app.setup.js';
import { loadAppConfig } from './config/app.config.js';
import { DevicesService } from './devices/devices.service.js';
import { MdnsAdvertiser } from './discovery/mdns.service.js';
import { createLogger } from './logger.js';
import { SERVER_VERSION } from './server/server-info.js';

async function bootstrap(): Promise<void> {
  const config = loadAppConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: createLogger(config.log),
    httpsOptions: config.tls && {
      cert: readFileSync(config.tls.certFile),
      key: readFileSync(config.tls.keyFile),
    },
  });
  configureApp(app, config);
  app.enableShutdownHooks();

  if (config.host) await app.listen(config.port, config.host);
  else await app.listen(config.port);

  const logger = new Logger('Bootstrap');
  const scheme = config.tls ? 'https' : 'http';
  logger.log(
    `notifly server ${SERVER_VERSION} listening on ${scheme}://${config.host ?? '*'}:${config.port}`,
  );
  if (config.apiDocs) logger.log(`API docs at /${API_PREFIX}/docs`);
  if (config.mdns.enabled) await app.get(MdnsAdvertiser).start();
  if (app.get(DevicesService).countActive() === 0) {
    logger.log(
      'No devices are paired yet. Run `notifly pair` on the server to get a pairing code.',
    );
  }
}

bootstrap().catch((error: unknown) => {
  // Configuration errors are written for people, so print the message without a stack.
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
