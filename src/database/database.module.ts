import { Global, Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import type Sqlite from 'better-sqlite3';
import { appConfig, type AppConfigType } from '../config/app.config.js';
import { createDatabase, DATABASE, openSqlite, SQLITE } from './database.js';

@Global()
@Module({
  providers: [
    {
      provide: SQLITE,
      inject: [appConfig.KEY],
      useFactory: (config: AppConfigType) => openSqlite(config.databaseFile, config.databaseKey),
    },
    {
      provide: DATABASE,
      inject: [SQLITE],
      useFactory: createDatabase,
    },
  ],
  exports: [DATABASE, SQLITE],
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(@Inject(SQLITE) private readonly sqlite: Sqlite.Database) {}

  onApplicationShutdown(): void {
    if (this.sqlite.open) this.sqlite.close();
  }
}
