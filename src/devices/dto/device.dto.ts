import { SyncMode } from '../devices.service.js';
import type { Device } from '../../database/schema.js';

export class DeviceDto {
  /** Server-assigned device id. @example "0b7c6f0e-4c1a-4a43-9c4f-2f1d8e1f6a52" */
  id: string;
  name: string;
  manufacturer: string | null;
  model: string | null;
  osVersion: string | null;
  appVersion: string;
  pairedAt: Date;
  lastSeenAt: Date | null;

  static from(device: Device): DeviceDto {
    return Object.assign(new DeviceDto(), {
      id: device.id,
      name: device.name,
      manufacturer: device.manufacturer,
      model: device.model,
      osVersion: device.osVersion,
      appVersion: device.appVersion,
      pairedAt: device.createdAt,
      lastSeenAt: device.lastSeenAt,
    });
  }
}

export class CurrentDeviceDto extends DeviceDto {
  /** TWO_WAY allows the v3 sync routes; servers older than v3 omit this field. */
  syncMode: SyncMode;

  /** Currency codes the sync routes accept; servers that omit it accept only PHP. */
  syncCurrencies: string[];

  /** True when the sync routes accept `accountName` and `toAccountName`; older servers omit it. */
  syncAccountNames: boolean;
}
