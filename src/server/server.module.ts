import { Global, Module } from '@nestjs/common';
import { ServerIdentityService } from './server-identity.service.js';

@Global()
@Module({
  providers: [ServerIdentityService],
  exports: [ServerIdentityService],
})
export class ServerModule {}
