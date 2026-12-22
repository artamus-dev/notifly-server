import { Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { DeviceAuthGuard } from './auth/device-auth.guard.js';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DevicesModule } from './devices/devices.module.js';
import { DiscoveryModule } from './discovery/discovery.module.js';
import { HouseholdsModule } from './households/households.module.js';
import { HealthModule } from './health/health.module.js';
import { ServerModule } from './server/server.module.js';
import { TransactionsModule } from './transactions/transactions.module.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { ManagementModule } from './management/management.module.js';

@Module({
  imports: [
    AppConfigModule,
    DatabaseModule,
    ServerModule,
    ThrottlerModule.forRoot([{ name: 'default', ttl: 60_000, limit: 300 }]),
    HealthModule,
    DiscoveryModule,
    DevicesModule,
    TransactionsModule,
    ManagementModule,
    HouseholdsModule,
    LedgerModule,
  ],
  providers: [
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        // Unknown fields are an error, not silently dropped: the server enforces the app's
        // allow-list of syncable fields instead of trusting every client build.
        forbidNonWhitelisted: true,
        transform: true,
        transformOptions: { enableImplicitConversion: false },
        validationError: { target: false, value: false },
      }),
    },
    // Order matters: rate-limit before authenticating.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: DeviceAuthGuard },
  ],
})
export class AppModule {}
