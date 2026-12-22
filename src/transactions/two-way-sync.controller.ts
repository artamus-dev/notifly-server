import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiForbiddenResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentDevice } from '../auth/current-device.decorator.js';
import { ApiDeviceErrors, ErrorResponseDto } from '../common/api-docs.js';
import type { Device } from '../database/schema.js';
import { DevicesService } from '../devices/devices.service.js';
import {
  FeedPageDto,
  FeedQueryDto,
  TwoWayChangesDto,
  TwoWayResponseDto,
} from '../ledger/dto/two-way-sync.dto.js';
import { LedgerService } from '../ledger/ledger.service.js';

@ApiTags('two-way sync')
@ApiBearerAuth('device')
@ApiDeviceErrors()
@ApiForbiddenResponse({
  description: 'The device is not approved, or the server has no administrator credential.',
  type: ErrorResponseDto,
})
@Controller({ path: 'sync/changes', version: '3' })
export class TwoWaySyncController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly devices: DevicesService,
  ) {}

  @ApiOperation({
    summary: 'Read ledger changes',
    description:
      'Returns the current version of every row whose revision is above `after`, in revision ' +
      'order. Deleted rows are included without their financial fields.',
  })
  @Get()
  pull(@CurrentDevice() device: Device, @Query() query: FeedQueryDto): FeedPageDto {
    this.devices.requireTwoWay(device.id);
    return this.ledger.feed(device.id, query.after, query.limit);
  }

  @ApiOperation({
    summary: 'Push revision-based changes',
    description:
      'Applies each change made on the current row revision and reports a CONFLICT for the rest. ' +
      'Any status other than 200 means nothing in the batch was stored.',
  })
  @Post()
  @HttpCode(HttpStatus.OK)
  push(@CurrentDevice() device: Device, @Body() body: TwoWayChangesDto): TwoWayResponseDto {
    this.devices.requireTwoWay(device.id);
    return { results: this.ledger.apply(device.id, body.changes) };
  }
}
