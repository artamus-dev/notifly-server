export class DiscoveryDto {
  /** Stable id for this installation. Also published as the mDNS `id` TXT record. */
  serverId: string;
  /** Display name set with NOTIFLY_SERVER_NAME. */
  name: string;
  /** Server release. @example "0.1.0" */
  version: string;
  /** App-facing API versions; paths are prefixed `/api/v{n}`. @example ["1"] */
  apiVersions: string[];
}
