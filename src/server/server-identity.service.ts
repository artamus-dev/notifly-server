import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { appConfig, type AppConfigType } from '../config/app.config.js';
import { InjectDatabase, type Database } from '../database/database.js';
import { serverMeta } from '../database/schema.js';
import { SERVER_VERSION } from './server-info.js';

const SERVER_ID_KEY = 'server_id';

/**
 * A stable identity for this installation. The app stores it at pairing time and uses it to
 * find the same server again over mDNS after its LAN address changes.
 */
@Injectable()
export class ServerIdentityService implements OnModuleInit {
  private id: string | undefined;

  constructor(
    @InjectDatabase() private readonly db: Database,
    @Inject(appConfig.KEY) private readonly config: AppConfigType,
  ) {}

  onModuleInit(): void {
    this.id = this.db.transaction(
      (tx) => {
        const existing = tx
          .select()
          .from(serverMeta)
          .where(eq(serverMeta.key, SERVER_ID_KEY))
          .get();
        if (existing) return existing.value;
        const id = randomUUID();
        tx.insert(serverMeta).values({ key: SERVER_ID_KEY, value: id }).run();
        return id;
      },
      { behavior: 'immediate' },
    );
  }

  get serverId(): string {
    if (!this.id) throw new Error('ServerIdentityService used before module init');
    return this.id;
  }

  get name(): string {
    return this.config.serverName;
  }

  get version(): string {
    return SERVER_VERSION;
  }
}
