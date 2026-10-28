import { ConfigModule } from '@nestjs/config';
import { appConfig } from './app.config.js';

/** Global, typed configuration. Inject with `@Inject(appConfig.KEY) config: AppConfigType`. */
export const AppConfigModule = ConfigModule.forRoot({
  isGlobal: true,
  cache: true,
  load: [appConfig],
});
