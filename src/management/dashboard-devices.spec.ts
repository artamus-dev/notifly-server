import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { devices } from '../database/schema.js';
import { createTestDatabase } from '../database/testing.js';
import { DevicesService } from '../devices/devices.service.js';
import { LedgerService } from '../ledger/ledger.service.js';
import { ManagementService } from './management.service.js';

class Node {
  dataset = {};
  children: (Node | string)[] = [];
  addEventListener() {}
  setAttribute() {}
  append(...children: (Node | string)[]) {
    this.children.push(...children);
  }
  get text(): string[] {
    return this.children.flatMap((c) => (typeof c === 'string' ? c : c.text));
  }
}

describe('dashboard device actions', () => {
  it('offers the actions that fit what the server reports for each device', () => {
    const page = createContext({
      Node,
      document: {
        documentElement: new Node(),
        querySelector: () => new Node(),
        querySelectorAll: () => [],
        createElement: () => new Node(),
        createTextNode: (text: string) => text,
      },
      window: new Node(),
      localStorage: { getItem: () => null },
      setInterval: () => 0,
    });
    runInContext(readFileSync('public/app.js', 'utf8'), page);

    const db = createTestDatabase();
    const ledger = new LedgerService(db);
    const service = new DevicesService(db, ledger);
    const management = new ManagementService(db, service, ledger);
    management.issueAdminToken();
    const [, full, household] = ['primary', 'full', 'household', 'pending'].map((name) => {
      const id = randomUUID();
      const values = {
        id,
        name: `[TEST] ${name}`,
        appVersion: '[TEST]',
        tokenHash: id,
        createdAt: new Date(),
      };
      db.insert(devices).values(values).run();
      if (name === 'primary') service.approve(id);
      return id;
    });
    service.approve(full!);
    service.approve(household!, 'HOUSEHOLD');

    const labels = Object.fromEntries(
      management.deviceList().map((device) => {
        page.device = device;
        return [device.name, (runInContext('deviceActions(device)', page) as Node).text];
      }),
    );
    expect(labels).toEqual({
      '[TEST] primary': ['Primary device'],
      '[TEST] full': ['Make primary', 'Limit to household only', 'Revoke'],
      '[TEST] household': ['Revoke'],
      '[TEST] pending': ['Approve', 'Approve for household only', 'Reject'],
    });
  });
});
