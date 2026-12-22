import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';
import { ServerModule } from '../server/server.module.js';
import { AdminGuard } from './admin.guard.js';
import { AiService } from './ai.service.js';
import { ImportsController } from './imports.controller.js';
import { ImportsService } from './imports.service.js';
import {
  ManagementController,
  ManualLedgerController,
  WebhooksController,
} from './management.controller.js';
import { ManagementService } from './management.service.js';

@Module({
  imports: [DevicesModule, LedgerModule, ServerModule],
  providers: [ManagementService, AdminGuard, AiService, ImportsService],
  controllers: [
    ManagementController,
    ImportsController,
    ManualLedgerController,
    WebhooksController,
  ],
})
export class ManagementModule {}
