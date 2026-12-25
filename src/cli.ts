import { NestFactory } from '@nestjs/core';
import type Sqlite from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { CliModule } from './cli.module.js';
import { appConfig, type AppConfigType } from './config/app.config.js';
import { SQLITE } from './database/database.js';
import type { Device } from './database/schema.js';
import { HouseholdsService } from './households/households.service.js';
import { DevicesService } from './devices/devices.service.js';
import { formatPairingCode } from './devices/pairing-code.js';
import { PairingService } from './devices/pairing.service.js';
import { ServerIdentityService } from './server/server-identity.service.js';
import { displayFingerprint, loadOrCreateTls } from './server/tls.js';
import { ManagementService } from './management/management.service.js';

const USAGE = `Usage: notifly <command>

Commands:
  admin-token            Enable device approvals and issue/rotate the dashboard admin token
  pair                   Create a one-time code to pair the notifly app
  devices                List paired devices
  devices revoke <id>    Stop a device from syncing (its synced data is kept)
  devices primary <id>   Make another approved device the primary, e.g. before revoking a lost one
  households             List household ledgers and their members (no transactions)
  households transfer <household id> <member id>
                         Make a full member the owner when the owner lost every phone
  backup [file]          Make an encrypted copy of the database while the server runs
                         (default: <data dir>/backups/notifly-<timestamp>.db)
  help                   Show this help

In Docker: docker compose exec notifly-server notifly <command>`;

function formatDate(date: Date | null): string {
  return date ? date.toISOString().replace('T', ' ').slice(0, 16) + 'Z' : '-';
}

function printTable(header: string[], rows: string[][]): void {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  for (const row of [header, ...rows]) {
    console.log(
      row
        .map((cell, i) => cell.padEnd(widths[i]!))
        .join('  ')
        .trimEnd(),
    );
  }
}

function printDevices(devices: Device[]): void {
  if (devices.length === 0) {
    console.log('No devices are paired. Run `notifly pair` to pair one.');
    return;
  }
  const rows = devices.map((d) => [
    d.id,
    d.name,
    d.appVersion,
    formatDate(d.createdAt),
    formatDate(d.lastSeenAt),
    d.revokedAt ? `revoked ${formatDate(d.revokedAt)}` : 'active',
  ]);
  printTable(['ID', 'NAME', 'APP', 'PAIRED', 'LAST SEEN', 'STATUS'], rows);
}

async function run(args: string[]): Promise<number> {
  const [command, subcommand, argument, secondArgument] = args;
  if (!command || ['help', '--help', '-h'].includes(command)) {
    console.log(USAGE);
    return command ? 0 : 1;
  }

  const app = await NestFactory.createApplicationContext(CliModule, { logger: ['error', 'warn'] });
  try {
    if (command === 'admin-token' && !subcommand) {
      console.log(`Administrator token: ${app.get(ManagementService).issueAdminToken()}`);
      console.log(
        'Shown once. Existing tokens stop working. Open /dashboard/ and approve devices.',
      );
      return 0;
    }
    if (command === 'pair' && !subcommand) {
      const { code, expiresAt } = app.get(PairingService).createCode();
      const server = app.get(ServerIdentityService);
      const minutes = Math.round((expiresAt.getTime() - Date.now()) / 60_000);
      console.log(`Pairing code: ${formatPairingCode(code)}`);
      console.log(`Valid once, for ${minutes} minutes. Enter it in the notifly app.`);
      console.log(`Server: ${server.name} (${server.serverId})`);
      const { fingerprint } = await loadOrCreateTls(app.get<AppConfigType>(appConfig.KEY));
      console.log(`Fingerprint: ${displayFingerprint(fingerprint)}`);
      console.log('Check that the app shows this fingerprint before entering the code.');
      return 0;
    }
    if (command === 'devices' && (!subcommand || subcommand === 'list')) {
      printDevices(app.get(DevicesService).list());
      return 0;
    }
    if (command === 'devices' && subcommand === 'revoke' && argument) {
      if (app.get(DevicesService).revoke(argument)) {
        console.log(`Revoked ${argument}. It can no longer sync; pair it again to resume.`);
        return 0;
      }
      console.error(`No active device with id ${argument}. Run \`notifly devices\` to list them.`);
      return 1;
    }
    if (command === 'devices' && subcommand === 'primary' && argument) {
      app.get(DevicesService).makePrimary(argument);
      console.log(`${argument} is now the primary device. The previous one can be revoked.`);
      return 0;
    }
    if (command === 'households' && (!subcommand || subcommand === 'list')) {
      const rows = app.get(HouseholdsService).listForAdministrator();
      if (rows.length === 0) console.log('There are no household ledgers.');
      else
        printTable(
          ['HOUSEHOLD ID', 'HOUSEHOLD', 'MEMBER ID', 'MEMBER', 'ROLE'],
          rows.map((r) => [r.householdId, r.householdName, r.memberId, r.memberName, r.role]),
        );
      return 0;
    }
    if (command === 'households' && subcommand === 'transfer' && argument && secondArgument) {
      app.get(HouseholdsService).transferAsAdministrator(argument, secondArgument);
      console.log(`${secondArgument} now owns household ${argument}. Members can see this change.`);
      return 0;
    }
    if (command === 'backup' && !argument) {
      const { dataDir } = app.get<AppConfigType>(appConfig.KEY);
      const stamp = new Date().toISOString().replaceAll(/[:.]/g, '-');
      const target = resolve(subcommand ?? join(dataDir, 'backups', `notifly-${stamp}.db`));
      mkdirSync(dirname(target), { recursive: true });
      if (existsSync(target)) {
        console.error(`Refusing to overwrite ${target}. Choose a new file name.`);
        return 1;
      }
      // The target inherits the source cipher and key, so the backup stays encrypted.
      app.get<Sqlite.Database>(SQLITE).prepare('VACUUM INTO ?').run(target);
      console.log(
        `Backed up to ${target} (encrypted with the database key; keep the key to restore it).`,
      );
      return 0;
    }
    console.error(`Unknown command: ${args.join(' ')}\n\n${USAGE}`);
    return 1;
  } finally {
    await app.close();
  }
}

process.exitCode = await run(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  return 1;
});
