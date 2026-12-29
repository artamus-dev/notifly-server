import { OmitType } from '@nestjs/swagger';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { ApiInt64Property, ApiInt64PropertyOptional } from '../../common/api-docs.js';
import { MAX_SAFE_INTEGER, Trim } from '../../common/validation.js';
import { SUPPORTED_CURRENCIES, TransactionType } from '../transaction-type.js';

// A JS Date holds at most this many ms; larger stored values break insights.
const MAX_DATE_MILLIS = 8_640_000_000_000_000;

@ValidatorConstraint({ name: 'feeOnlyOnTransfers' })
class FeeOnlyOnTransfers implements ValidatorConstraintInterface {
  validate(fee: unknown, { object }: ValidationArguments): boolean {
    return fee === 0 || (object as SyncTransactionDto).type === TransactionType.TRANSFER;
  }

  defaultMessage(): string {
    return 'feeMinor must be 0 unless type is TRANSFER';
  }
}

@ValidatorConstraint({ name: 'amountPlusFeeIsSafe' })
class AmountPlusFeeIsSafe implements ValidatorConstraintInterface {
  validate(fee: unknown, { object }: ValidationArguments): boolean {
    const { amountMinor } = object as SyncTransactionDto;
    return typeof fee !== 'number' || typeof amountMinor !== 'number'
      ? true // the per-field validators report these
      : amountMinor <= MAX_SAFE_INTEGER - fee;
  }

  defaultMessage(): string {
    return `amountMinor + feeMinor must not exceed ${MAX_SAFE_INTEGER}`;
  }
}

@ValidatorConstraint({ name: 'toAccountOnlyOnTransfers' })
class ToAccountOnlyOnTransfers implements ValidatorConstraintInterface {
  validate(_: unknown, { object }: ValidationArguments): boolean {
    return (object as SyncTransactionDto).type === TransactionType.TRANSFER;
  }

  defaultMessage(): string {
    return 'toAccountName is allowed only when type is TRANSFER';
  }
}

/**
 * Wire form of the app's `SyncTransaction`: an explicit allow-list of cloud fields. Unknown
 * properties (notes, notification text, capture ids, account ids and balances) are rejected, never stored.
 *
 * Money is an integer count of the currency's minor units. JSON numbers are exact only up to
 * 2^53 - 1, so larger values are rejected instead of being silently rounded.
 */
export class SyncTransactionDto {
  /** The app's local transaction id (Room primary key). */
  @ApiInt64Property()
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  id: number;

  /** @example "Jollibee" */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  title: string;

  /** Positive amount in minor units. @example 25000 */
  @ApiInt64Property()
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  amountMinor: number;

  /** ISO 4217 code, uppercase. @example "PHP" */
  @IsIn(SUPPORTED_CURRENCIES)
  currency: string;

  @IsEnum(TransactionType)
  type: TransactionType;

  /** Category name as shown in the app. @example "Food" */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  category: string;

  /** When the money moved, in Unix epoch milliseconds. @example 1761638400000 */
  @ApiInt64Property({ maximum: MAX_DATE_MILLIS })
  @IsInt()
  @Min(0)
  @Max(MAX_DATE_MILLIS)
  occurredAtMillis: number;

  /** Transfer fee in minor units, charged on top of amountMinor. Omitted means 0. */
  @ApiInt64PropertyOptional({ default: 0 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(0)
  @Max(MAX_SAFE_INTEGER)
  @Validate(FeeOnlyOnTransfers)
  @Validate(AmountPlusFeeIsSafe)
  feeMinor: number = 0;

  /**
   * Name of the account the money left or, on INCOME, reached. Omitted keeps the stored name, so
   * an app version without this field does not erase it. @example "BPI"
   */
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  accountName?: string;

  /** Name of the account a TRANSFER reached. Omitted keeps the stored name. @example "GCash" */
  @ValidateIf((_, value) => value !== undefined)
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  @Validate(ToAccountOnlyOnTransfers)
  toAccountName?: string;
}

/**
 * For routes whose tables have CHECK currency = 'PHP': manual, webhook and household entries.
 * Account names are refused here, so other household members never receive them.
 */
export class PhpEntryDto extends OmitType(SyncTransactionDto, [
  'id',
  'currency',
  'accountName',
  'toAccountName',
] as const) {
  /** Only PHP is accepted here. @example "PHP" */
  @IsIn(['PHP'])
  currency: string;
}
