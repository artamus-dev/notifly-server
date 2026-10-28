import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentDevice } from '../auth/current-device.decorator.js';
import { ApiDeviceErrors } from '../common/api-docs.js';
import type { Device } from '../database/schema.js';
import { ListTransactionsQueryDto } from './dto/list-transactions-query.dto.js';
import { TransactionPageDto } from './dto/transaction-page.dto.js';
import { TransactionsService } from './transactions.service.js';

@ApiTags('transactions')
@ApiBearerAuth('device')
@ApiDeviceErrors()
@Controller('transactions')
export class TransactionsController {
  constructor(private readonly transactions: TransactionsService) {}

  @ApiOperation({
    summary: 'List synced transactions',
    description:
      "Returns the calling device's synced, non-deleted transactions in local id order. Ids are " +
      "the device's own local ids, so other devices' rows are not included.",
  })
  @Get()
  list(
    @CurrentDevice() device: Device,
    @Query() query: ListTransactionsQueryDto,
  ): TransactionPageDto {
    return this.transactions.list(device.id, query.after, query.limit);
  }
}
