import { Module } from '@nestjs/common';
import { SyncController } from './sync.controller.js';
import { TransactionsController } from './transactions.controller.js';
import { TransactionsService } from './transactions.service.js';
import { TwoWaySyncController } from './two-way-sync.controller.js';
import { DevicesModule } from '../devices/devices.module.js';
import { LedgerModule } from '../ledger/ledger.module.js';

@Module({
  imports: [DevicesModule, LedgerModule],
  controllers: [SyncController, TransactionsController, TwoWaySyncController],
  providers: [TransactionsService],
})
export class TransactionsModule {}
