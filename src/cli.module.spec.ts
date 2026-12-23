import { Test } from '@nestjs/testing';
import { CliModule } from './cli.module.js';
import { appConfig, loadAppConfig } from './config/app.config.js';
import { PairingService } from './devices/pairing.service.js';
import { ManagementService } from './management/management.service.js';

describe('CliModule', () => {
  it('wires every service the commands use', async () => {
    const config = loadAppConfig({ NOTIFLY_DATABASE_FILE: ':memory:' });
    const app = await Test.createTestingModule({ imports: [CliModule] })
      .overrideProvider(appConfig.KEY)
      .useValue(config)
      .compile();
    expect(app.get(PairingService).createCode().code).toBeTruthy();
    expect(app.get(ManagementService).issueAdminToken()).toMatch(/^nfa_/);
    await app.close();
  });
});
