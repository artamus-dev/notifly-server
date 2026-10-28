import { Inject, Injectable, Logger, type OnApplicationShutdown } from '@nestjs/common';
import { getResponder, type CiaoService, type Responder } from '@homebridge/ciao';
import { appConfig, type AppConfigType } from '../config/app.config.js';
import { API_VERSIONS } from '../server/server-info.js';
import { ServerIdentityService } from '../server/server-identity.service.js';

/** DNS-SD service type: `_notifly._tcp.local.` */
export const MDNS_SERVICE_TYPE = 'notifly';

/**
 * Advertises the server on the LAN, like Home Assistant's `_home-assistant._tcp`, so the app
 * can find it without the user typing an IP address. mDNS is multicast: in Docker it needs
 * `network_mode: host`.
 */
@Injectable()
export class MdnsAdvertiser implements OnApplicationShutdown {
  private readonly logger = new Logger(MdnsAdvertiser.name);
  private responder: Responder | undefined;
  private service: CiaoService | undefined;

  constructor(
    @Inject(appConfig.KEY) private readonly config: AppConfigType,
    private readonly server: ServerIdentityService,
  ) {}

  /** Starts advertising. Failure is logged, not fatal: the app can still use a typed address. */
  async start(): Promise<void> {
    const { interfaces } = this.config.mdns;
    try {
      this.responder = getResponder(interfaces.length > 0 ? { interface: interfaces } : undefined);
      this.service = this.responder.createService({
        name: this.server.name,
        type: MDNS_SERVICE_TYPE,
        port: this.config.port,
        txt: {
          id: this.server.serverId,
          version: this.server.version,
          api: API_VERSIONS.join(','),
          path: '/api',
          scheme: this.config.tls ? 'https' : 'http',
        },
      });
      this.service.on('name-change' as never, (name: string) =>
        this.logger.warn(`Another device uses this name on the network; advertising as "${name}"`),
      );
      await this.service.advertise();
      this.logger.log(`Advertising _${MDNS_SERVICE_TYPE}._tcp as "${this.server.name}"`);
    } catch (error) {
      this.logger.warn(
        `mDNS advertising failed (${(error as Error).message}). ` +
          'The app can still connect with the server address.',
      );
    }
  }

  async onApplicationShutdown(): Promise<void> {
    // Sends goodbye packets so phones drop the record immediately.
    await this.responder?.shutdown();
  }
}
