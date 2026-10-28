import { Module } from '@nestjs/common';
import { DevicesController } from './devices.controller.js';
import { DevicesService } from './devices.service.js';
import { PairingService } from './pairing.service.js';

@Module({
  controllers: [DevicesController],
  providers: [DevicesService, PairingService],
  exports: [DevicesService, PairingService],
})
export class DevicesModule {}
