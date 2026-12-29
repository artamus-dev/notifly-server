import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentDevice } from '../auth/current-device.decorator.js';
import { AllowHouseholdDevices } from '../auth/device-scope.decorator.js';
import { Public } from '../auth/public.decorator.js';
import { ApiDeviceErrors, ErrorResponseDto } from '../common/api-docs.js';
import type { Device } from '../database/schema.js';
import { ServerIdentityService } from '../server/server-identity.service.js';
import { SUPPORTED_CURRENCIES } from '../transactions/transaction-type.js';
import { DevicesService } from './devices.service.js';
import { CurrentDeviceDto, DeviceDto } from './dto/device.dto.js';
import { PairDeviceResponseDto } from './dto/pair-device-response.dto.js';
import { PairDeviceDto } from './dto/pair-device.dto.js';
import { PairingService } from './pairing.service.js';

@ApiTags('devices')
@Controller('devices')
export class DevicesController {
  constructor(
    private readonly pairing: PairingService,
    private readonly devices: DevicesService,
    private readonly server: ServerIdentityService,
  ) {}

  @ApiOperation({
    summary: 'Pair a device',
    description:
      'Exchanges a one-time code from `notifly pair` for a device token. Limited to 5 attempts ' +
      'per minute per client address.',
  })
  @ApiBadRequestResponse({ description: 'The request failed validation.', type: ErrorResponseDto })
  @ApiForbiddenResponse({
    description: 'The code is wrong, already used or expired, or the client is outside the LAN.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({ description: 'Too many pairing attempts.', type: ErrorResponseDto })
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post()
  pair(@Body() body: PairDeviceDto): PairDeviceResponseDto {
    const { device, token } = this.pairing.pair(body.pairingCode, body.device);
    return {
      token,
      device: DeviceDto.from(device),
      server: { id: this.server.serverId, name: this.server.name, version: this.server.version },
    };
  }

  @ApiOperation({ summary: 'Get the calling device' })
  @ApiBearerAuth('device')
  @ApiDeviceErrors()
  @AllowHouseholdDevices('ANY')
  @Get('me')
  me(@CurrentDevice() device: Device): CurrentDeviceDto {
    return Object.assign(DeviceDto.from(device), {
      syncMode: this.devices.syncMode(device.id),
      syncCurrencies: [...SUPPORTED_CURRENCIES],
      syncAccountNames: true,
    });
  }

  @ApiOperation({
    summary: 'Unpair the calling device',
    description: 'Revokes the token immediately. Transactions already synced stay on the server.',
  })
  @ApiBearerAuth('device')
  @ApiDeviceErrors()
  @AllowHouseholdDevices('ANY')
  @Delete('me')
  @HttpCode(HttpStatus.NO_CONTENT)
  unpair(@CurrentDevice() device: Device): void {
    this.devices.revoke(device.id);
  }
}
