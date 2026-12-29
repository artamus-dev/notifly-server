import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentDevice } from '../auth/current-device.decorator.js';
import { Public } from '../auth/public.decorator.js';
import { appConfig, type AppConfigType } from '../config/app.config.js';
import type { Device } from '../database/schema.js';
import { DevicesService } from '../devices/devices.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { PairingService } from '../devices/pairing.service.js';
import { ServerIdentityService } from '../server/server-identity.service.js';
import { displayFingerprint, readFingerprint } from '../server/tls.js';
import { AdminGuard } from './admin.guard.js';
import { AiService } from './ai.service.js';
import { InsightsDto } from './insights.dto.js';
import { calculateCashFlow } from './cash-flow.js';
import { CashFlowDto } from './cash-flow.dto.js';
import { calculateInsights } from './insights.js';
import {
  ApproveDeviceDto,
  CashFlowQueryDto,
  ChatDto,
  InsightsQueryDto,
  LedgerQueryDto,
  ManualEntryDto,
  NameDto,
  OwnerEditsDto,
  OwnerEntryDto,
} from './management.dto.js';
import { ManagementService } from './management.service.js';

@ApiTags('administration')
@ApiBearerAuth('admin')
@Public()
@UseGuards(AdminGuard)
@Controller({ path: 'admin', version: '2' })
export class ManagementController {
  constructor(
    private readonly management: ManagementService,
    private readonly ledgerService: LedgerService,
    private readonly devices: DevicesService,
    private readonly pairing: PairingService,
    private readonly server: ServerIdentityService,
    private readonly ai: AiService,
    @Inject(appConfig.KEY) private readonly config: AppConfigType,
  ) {}

  @Get()
  overview() {
    return {
      server: { id: this.server.serverId, name: this.server.name, version: this.server.version },
      devices: this.management.deviceList(),
    };
  }

  @Post('pairing-code')
  pairingCode() {
    const fingerprint = readFingerprint(this.config);
    return {
      ...this.pairing.createCode(),
      fingerprint: fingerprint ? displayFingerprint(fingerprint) : null,
    };
  }

  @Post('devices/:id/approve')
  approve(@Param('id') id: string, @Body() body: ApproveDeviceDto) {
    this.devices.approve(id, body?.access);
    return { approved: true };
  }

  @Post('devices/:id/primary')
  makePrimary(@Param('id') id: string) {
    this.devices.makePrimary(id);
    return { primary: true };
  }

  @Delete('devices/:id')
  revoke(@Param('id') id: string) {
    return { revoked: this.devices.revoke(id) };
  }

  @Get('webhooks')
  webhooks() {
    return this.management.webhookList();
  }

  @Post('webhooks')
  createWebhook(@Body() body: NameDto) {
    return this.management.createWebhook(body.name);
  }

  @Delete('webhooks/:id')
  revokeWebhook(@Param('id') id: string) {
    this.management.revokeWebhook(id);
    return { revoked: true };
  }

  @Get('ledger')
  ledger(@Query() query: LedgerQueryDto) {
    const rows = this.management.ownerLedger();
    const limit = query.all ? rows.length : 200;
    return { items: rows.slice(0, limit), total: rows.length, limit };
  }

  @Post('ledger')
  manual(@Body() body: OwnerEntryDto) {
    return this.management.addEntry('admin', body);
  }

  @Post('ledger/changes')
  @HttpCode(200)
  editLedger(@Body() body: OwnerEditsDto) {
    return { results: this.ledgerService.edit(body.changes) };
  }

  @Get('insights')
  @ApiOkResponse({
    type: InsightsDto,
    description: 'Period aggregates including monthly category comparisons.',
  })
  insights(@Query() query: InsightsQueryDto): InsightsDto {
    return calculateInsights(
      this.management.ledger(),
      query.period,
      query.timeZone,
      new Date(),
      query.year,
    );
  }

  @Get('cash-flow')
  @ApiOkResponse({
    type: CashFlowDto,
    description: 'Peso transfers between accounts, and every transaction, in a date range.',
  })
  cashFlow(@Query() query: CashFlowQueryDto): CashFlowDto {
    return calculateCashFlow(this.management.ledger(), query.from, query.to, query.timeZone);
  }

  @Get('ai')
  aiConfig() {
    return this.ai.config();
  }

  @Post('ai/chat')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  chat(@Body() body: ChatDto) {
    return this.ai.chat(
      body.message,
      calculateInsights(
        this.management.ledger(),
        body.period,
        body.timeZone,
        new Date(),
        body.year,
      ),
      body.history,
    );
  }
}

@ApiTags('webhooks')
@Public()
@Controller({ path: 'webhooks', version: '2' })
export class WebhooksController {
  constructor(private readonly management: ManagementService) {}
  @Post(':id/transactions')
  @HttpCode(200)
  receive(
    @Param('id') id: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: ManualEntryDto,
  ) {
    return this.management.receiveWebhook(
      id,
      authorization?.startsWith('Bearer ') ? authorization.slice(7) : '',
      body,
    );
  }
}

@ApiTags('manual ledger')
@ApiBearerAuth('device')
@Controller({ path: 'ledger', version: '2' })
export class ManualLedgerController {
  constructor(private readonly management: ManagementService) {}
  @Get()
  ledger() {
    const rows = this.management.ledger();
    return { items: rows.slice(0, 200), total: rows.length, limit: 200 };
  }
  @Post()
  create(@CurrentDevice() device: Device, @Body() body: ManualEntryDto) {
    return this.management.addEntry(`device:${device.id}`, body);
  }
}
