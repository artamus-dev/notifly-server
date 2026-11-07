import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { SERVER_VERSION } from './server/server-info.js';

export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('notifly server')
    .setDescription(
      'Self-hosted LAN sync API for the notifly Android app. See docs/PROTOCOL.md for the ' +
        'discovery, pairing and sync flow.',
    )
    .setVersion(SERVER_VERSION)
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        description: 'Administrator credential issued by notifly admin-token',
      },
      'admin',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        description: 'Device token returned by POST /api/v1/devices',
      },
      'device',
    )
    .build();
  return SwaggerModule.createDocument(app, config);
}
