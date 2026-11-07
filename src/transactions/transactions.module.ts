import { Module } from '@nestjs/common';
import { SyncController } from './sync.controller.js';
import { TransactionsController } from './transactions.controller.js';
import { TransactionsService } from './transactions.service.js';
import { DevicesModule } from '../devices/devices.module.js';

@Module({
  imports: [DevicesModule],
  controllers: [SyncController, TransactionsController],
  providers: [TransactionsService],
})
export class TransactionsModule {}
