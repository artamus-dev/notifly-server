import { Module } from '@nestjs/common';
import { LedgerService } from './ledger.service.js';

/** Storage only. The v3 routes live in the transactions module, which also knows devices. */
@Module({ providers: [LedgerService], exports: [LedgerService] })
export class LedgerModule {}
