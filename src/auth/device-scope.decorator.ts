import { SetMetadata } from '@nestjs/common';

export const DEVICE_SCOPE = 'notifly:deviceScope';
export type DeviceScope = 'HOUSEHOLD' | 'ANY';

/**
 * Opens a route to devices approved for households only. Routes without it need ledger access,
 * so a new route never becomes reachable by household members' phones by accident.
 */
export const AllowHouseholdDevices = (scope: DeviceScope) => SetMetadata(DEVICE_SCOPE, scope);
