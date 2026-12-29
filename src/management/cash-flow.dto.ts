import { ApiProperty } from '@nestjs/swagger';
import { ApiInt64Property } from '../common/api-docs.js';
import { OtherCurrencyDto } from './insights.dto.js';

export class AccountFlowDto {
  /** Null when the ledger has no name for the account. */
  @ApiProperty({ type: String, nullable: true })
  fromAccount: string | null;
  @ApiProperty({ type: String, nullable: true })
  toAccount: string | null;
  /** Total that arrived, without fees. */
  @ApiInt64Property()
  amountMinor: number;
  /** Fees charged to the sending account on top of `amountMinor`. */
  @ApiInt64Property()
  feeMinor: number;
  transfers: number;
}

export class CashFlowItemDto {
  id: string;
  title: string;
  @ApiInt64Property()
  amountMinor: number;
  currency: string;
  type: string;
  category: string;
  @ApiInt64Property()
  occurredAtMillis: number;
  @ApiInt64Property()
  feeMinor: number;
  @ApiProperty({ type: String, nullable: true })
  accountName: string | null;
  @ApiProperty({ type: String, nullable: true })
  toAccountName: string | null;
  source: string;
  sourceId: string;
}

export class CashFlowDto {
  from: string;
  to: string;
  timeZone: string;
  currency: string;
  /** Peso transfers by account pair, largest first. */
  flows: AccountFlowDto[];
  /** Transfers of the period that the peso flows leave out. */
  otherCurrencies: OtherCurrencyDto[];
  /** Every transaction of the period, in any currency, newest first. */
  items: CashFlowItemDto[];
}
