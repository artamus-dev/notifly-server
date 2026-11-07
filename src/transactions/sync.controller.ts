import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentDevice } from '../auth/current-device.decorator.js';
import { ApiDeviceErrors } from '../common/api-docs.js';
import type { Device } from '../database/schema.js';
import { SyncChangesResponseDto } from './dto/sync-changes-response.dto.js';
import { SyncChangesDto } from './dto/sync-changes.dto.js';
import { TransactionsService } from './transactions.service.js';
import { DevicesService } from '../devices/devices.service.js';

@ApiTags('sync')
@ApiBearerAuth('device')
@ApiDeviceErrors()
@Controller('sync')
export class SyncController {
  constructor(
    private readonly transactions: TransactionsService,
    private readonly devices: DevicesService,
  ) {}

  @ApiOperation({
    summary: 'Push pending changes',
    description:
      "Uploads confirmed-transaction changes from the app's pending-change queue. The batch is " +
      'applied atomically: either every change gets a result or nothing is stored. After a 200, ' +
      'acknowledge every change listed in `results`; a 400 means the batch was rejected as a whole.',
  })
  @Post('changes')
  @HttpCode(HttpStatus.OK)
  push(@CurrentDevice() device: Device, @Body() body: SyncChangesDto): SyncChangesResponseDto {
    this.devices.requireSync(device.id);
    return { results: this.transactions.applyChanges(device.id, body.changes) };
  }
}
