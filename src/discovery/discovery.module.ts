import { Module } from '@nestjs/common';
import { DiscoveryController } from './discovery.controller.js';
import { MdnsAdvertiser } from './mdns.service.js';

@Module({
  controllers: [DiscoveryController],
  providers: [MdnsAdvertiser],
  exports: [MdnsAdvertiser],
})
export class DiscoveryModule {}
