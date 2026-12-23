import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/app-config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { DevicesService } from './devices/devices.service.js';
import { PairingService } from './devices/pairing.service.js';
import { HouseholdsService } from './households/households.service.js';
import { LedgerModule } from './ledger/ledger.module.js';
import { ServerModule } from './server/server.module.js';
import { ManagementService } from './management/management.service.js';

/** The admin CLI shares the database with a running server; it starts no HTTP or mDNS. */
@Module({
  imports: [AppConfigModule, DatabaseModule, LedgerModule, ServerModule],
  providers: [DevicesService, PairingService, ManagementService, HouseholdsService],
})
export class CliModule {}
