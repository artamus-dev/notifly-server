import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentDevice } from '../auth/current-device.decorator.js';
import { AllowHouseholdDevices } from '../auth/device-scope.decorator.js';
import { ApiDeviceErrors, ErrorResponseDto } from '../common/api-docs.js';
import type { Device } from '../database/schema.js';
import { ListTransactionsQueryDto } from '../transactions/dto/list-transactions-query.dto.js';
import { HouseholdLedgerService } from './household-ledger.service.js';
import {
  AcceptInvitationDto,
  AcceptedInvitationDto,
  ChangeRoleDto,
  ConfirmCodeDto,
  CreateHouseholdDto,
  CreateInvitationDto,
  CreatedInvitationDto,
  EndMembershipQueryDto,
  HouseholdChangesDto,
  HouseholdChangesResponseDto,
  HouseholdDto,
  HouseholdFeedDto,
  HouseholdPhoneDto,
  InvitationPreviewDto,
  InvitationTokenDto,
  OfferOwnershipDto,
  PendingInvitationDto,
} from './household.dto.js';
import { HouseholdsService } from './households.service.js';

const HouseholdRoutes = () =>
  applyDecorators(
    ApiTags('households'),
    ApiBearerAuth('device'),
    ApiDeviceErrors(),
    ApiForbiddenResponse({
      description: "The device is not approved, or the caller's role does not allow this.",
      type: ErrorResponseDto,
    }),
    ApiNotFoundResponse({
      description:
        'Unknown, not a member, expired, used or revoked. The answer is always the same.',
      type: ErrorResponseDto,
    }),
    ApiConflictResponse({
      description: 'The request does not fit the current state, or a limit is reached.',
      type: ErrorResponseDto,
    }),
    AllowHouseholdDevices('HOUSEHOLD'),
  );

@HouseholdRoutes()
@Controller({ path: 'households', version: '2' })
export class HouseholdsController {
  constructor(
    private readonly households: HouseholdsService,
    private readonly ledger: HouseholdLedgerService,
  ) {}

  @Post()
  create(@CurrentDevice() device: Device, @Body() body: CreateHouseholdDto): HouseholdDto {
    return this.households.create(device.id, body.name, body.memberName);
  }

  @Get()
  list(@CurrentDevice() device: Device): HouseholdDto[] {
    return this.households.list(device.id);
  }

  @Get(':id')
  get(@CurrentDevice() device: Device, @Param('id') id: string): HouseholdDto {
    return this.households.get(device.id, id);
  }

  @ApiOperation({
    summary: 'Read shared transactions changed after a revision',
    description: 'Pass `nextAfter` as `after` until `hasMore` is false, then keep it as a cursor.',
  })
  @Header('Cache-Control', 'no-store')
  @Get(':id/changes')
  feed(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Query() query: ListTransactionsQueryDto,
  ): HouseholdFeedDto {
    return this.ledger.feed(device.id, id, query.after, query.limit);
  }

  @ApiOperation({ summary: 'Share, edit or remove transactions' })
  @Post(':id/changes')
  @HttpCode(HttpStatus.OK)
  push(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Body() body: HouseholdChangesDto,
  ): HouseholdChangesResponseDto {
    return { results: this.ledger.applyChanges(device.id, id, body.changes) };
  }

  @Post(':id/invitations')
  invite(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Body() body: CreateInvitationDto,
  ): CreatedInvitationDto {
    return this.households.invite(device.id, id, body.role);
  }

  @Get(':id/invitations')
  invitations(@CurrentDevice() device: Device, @Param('id') id: string): PendingInvitationDto[] {
    return this.households.invitations(device.id, id);
  }

  @ApiOperation({ summary: 'Admit the person who accepted, after comparing codes' })
  @Post(':id/invitations/:invitationId/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Param('invitationId') invitationId: string,
    @Body() body: ConfirmCodeDto,
  ): HouseholdDto {
    return this.households.confirm(device.id, id, invitationId, body.code);
  }

  @ApiOperation({ summary: 'Revoke an invitation or reject the person who accepted it' })
  @Delete(':id/invitations/:invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeInvitation(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Param('invitationId') invitationId: string,
  ): void {
    this.households.revokeInvitation(device.id, id, invitationId);
  }

  @Patch(':id/members/:memberId')
  changeRole(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Body() body: ChangeRoleDto,
  ): HouseholdDto {
    return this.households.changeRole(device.id, id, memberId, body.role, body.sharedRows);
  }

  @ApiOperation({ summary: 'Leave the household, or remove a member as its owner' })
  @Delete(':id/members/:memberId')
  @HttpCode(HttpStatus.NO_CONTENT)
  endMembership(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Param('memberId') memberId: string,
    @Query() query: EndMembershipQueryDto,
  ): void {
    this.households.endMembership(device.id, id, memberId, query.sharedRows);
  }

  @Post(':id/transfer')
  @HttpCode(HttpStatus.OK)
  offerOwnership(
    @CurrentDevice() device: Device,
    @Param('id') id: string,
    @Body() body: OfferOwnershipDto,
  ): HouseholdDto {
    return this.households.offerOwnership(device.id, id, body.memberId);
  }

  @Post(':id/transfer/accept')
  @HttpCode(HttpStatus.OK)
  acceptOwnership(@CurrentDevice() device: Device, @Param('id') id: string): HouseholdDto {
    return this.households.acceptOwnership(device.id, id);
  }

  @ApiOperation({ summary: 'Withdraw or decline an ownership offer' })
  @Delete(':id/transfer')
  @HttpCode(HttpStatus.NO_CONTENT)
  cancelOwnershipOffer(@CurrentDevice() device: Device, @Param('id') id: string): void {
    this.households.cancelOwnershipOffer(device.id, id);
  }

  @ApiOperation({ summary: 'Announce that the household ends in 24 hours' })
  @Post(':id/dissolution')
  @HttpCode(HttpStatus.OK)
  dissolve(@CurrentDevice() device: Device, @Param('id') id: string): HouseholdDto {
    return this.households.dissolve(device.id, id);
  }

  @Delete(':id/dissolution')
  cancelDissolve(@CurrentDevice() device: Device, @Param('id') id: string): HouseholdDto {
    return this.households.cancelDissolve(device.id, id);
  }
}

/** The invitee's side. The secret travels in the body because request paths are logged. */
@HouseholdRoutes()
@Controller({ path: 'household-invitations', version: '2' })
export class HouseholdInvitationsController {
  constructor(private readonly households: HouseholdsService) {}

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  preview(@CurrentDevice() device: Device, @Body() body: InvitationTokenDto): InvitationPreviewDto {
    return this.households.preview(device.id, body.token);
  }

  @Post('accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentDevice() device: Device,
    @Body() body: AcceptInvitationDto,
  ): AcceptedInvitationDto {
    return this.households.accept(device.id, body.token, body.memberName);
  }

  @Post('decline')
  @HttpCode(HttpStatus.NO_CONTENT)
  decline(@CurrentDevice() device: Device, @Body() body: InvitationTokenDto): void {
    this.households.decline(device.id, body.token);
  }
}

/** The phones that act for the calling person. */
@HouseholdRoutes()
@Controller({ path: 'household-phones', version: '2' })
export class HouseholdPhonesController {
  constructor(private readonly households: HouseholdsService) {}

  @Get()
  phones(@CurrentDevice() device: Device): HouseholdPhoneDto[] {
    return this.households.phones(device.id);
  }

  @Delete(':deviceId')
  @HttpCode(HttpStatus.NO_CONTENT)
  unlink(@CurrentDevice() device: Device, @Param('deviceId') deviceId: string): void {
    this.households.unlinkPhone(device.id, deviceId);
  }

  @Get('invitations')
  invitations(@CurrentDevice() device: Device): PendingInvitationDto[] {
    return this.households.phoneInvitations(device.id);
  }

  @Post('invitations')
  invite(@CurrentDevice() device: Device): CreatedInvitationDto {
    return this.households.invitePhone(device.id);
  }

  @Post('invitations/:invitationId/confirm')
  @HttpCode(HttpStatus.NO_CONTENT)
  confirm(
    @CurrentDevice() device: Device,
    @Param('invitationId') invitationId: string,
    @Body() body: ConfirmCodeDto,
  ): void {
    this.households.confirmPhone(device.id, invitationId, body.code);
  }

  @Delete('invitations/:invitationId')
  @HttpCode(HttpStatus.NO_CONTENT)
  revokeInvitation(
    @CurrentDevice() device: Device,
    @Param('invitationId') invitationId: string,
  ): void {
    this.households.revokePhoneInvitation(device.id, invitationId);
  }
}
