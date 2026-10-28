import { Controller, Get, VERSION_NEUTRAL } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../auth/public.decorator.js';
import { API_VERSIONS } from '../server/server-info.js';
import { ServerIdentityService } from '../server/server-identity.service.js';
import { DiscoveryDto } from './dto/discovery.dto.js';

@ApiTags('server')
@Public()
@Controller({ path: 'discovery', version: VERSION_NEUTRAL })
export class DiscoveryController {
  constructor(private readonly server: ServerIdentityService) {}

  @ApiOperation({
    summary: 'Identify the server',
    description:
      'Lets the app confirm that an address it found (via mDNS or typed by the user) is a ' +
      'notifly server, and which API versions it speaks, before pairing.',
  })
  @Get()
  discover(): DiscoveryDto {
    return {
      serverId: this.server.serverId,
      name: this.server.name,
      version: this.server.version,
      apiVersions: [...API_VERSIONS],
    };
  }
}
