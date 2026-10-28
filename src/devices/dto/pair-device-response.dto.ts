import { DeviceDto } from './device.dto.js';

export class ServerSummaryDto {
  /** Stable server id; match it against the mDNS `id` TXT record after the LAN address changes. */
  id: string;
  name: string;
  version: string;
}

export class PairDeviceResponseDto {
  /**
   * Bearer token for every later request. Store it in encrypted app storage; the server keeps
   * only its hash and cannot show it again.
   */
  token: string;
  device: DeviceDto;
  server: ServerSummaryDto;
}
