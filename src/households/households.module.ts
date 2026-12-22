import { Module } from '@nestjs/common';
import { DevicesModule } from '../devices/devices.module.js';
import { HouseholdLedgerService } from './household-ledger.service.js';
import {
  HouseholdInvitationsController,
  HouseholdPhonesController,
  HouseholdsController,
} from './households.controller.js';
import { HouseholdsService } from './households.service.js';

@Module({
  imports: [DevicesModule],
  providers: [HouseholdsService, HouseholdLedgerService],
  controllers: [HouseholdsController, HouseholdInvitationsController, HouseholdPhonesController],
})
export class HouseholdsModule {}
