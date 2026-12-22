import { Module } from '@nestjs/common';
import { LedgerModule } from '../ledger/ledger.module.js';
import { DevicesController } from './devices.controller.js';
import { DevicesService } from './devices.service.js';
import { PairingService } from './pairing.service.js';

@Module({
  imports: [LedgerModule],
  controllers: [DevicesController],
  providers: [DevicesService, PairingService],
  exports: [DevicesService, PairingService],
})
export class DevicesModule {}
