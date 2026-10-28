import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  Max,
  Min,
  Validate,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { ApiInt64Property } from '../../common/api-docs.js';
import { MAX_SAFE_INTEGER } from '../../common/validation.js';
import { SyncTransactionDto } from './sync-transaction.dto.js';

/** Mirrors `PendingChangeEntity.operation` in the app. */
export enum ChangeOperation {
  UPSERT = 'UPSERT',
  DELETE = 'DELETE',
}

export const MAX_CHANGES_PER_REQUEST = 500;

@ValidatorConstraint({ name: 'payloadMatchesOperation' })
class PayloadMatchesOperation implements ValidatorConstraintInterface {
  validate(operation: unknown, { object }: ValidationArguments): boolean {
    const change = object as TransactionChangeDto;
    if (operation === ChangeOperation.DELETE) return change.transaction === undefined;
    if (operation === ChangeOperation.UPSERT) {
      return (
        typeof change.transaction === 'object' && change.transaction?.id === change.transactionId
      );
    }
    return true; // IsEnum reports unknown operations
  }

  defaultMessage(): string {
    return '$property UPSERT needs a transaction whose id equals transactionId; DELETE must omit transaction';
  }
}

/** One row of the app's `pending_changes` queue. */
export class TransactionChangeDto {
  /**
   * The pending change's id. The app's ids only increase, and replacing a queued change
   * creates a new id, so a lower id than the last one applied means an older edit.
   */
  @ApiInt64Property()
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  changeId: number;

  /** The app's local transaction id the change applies to. */
  @ApiInt64Property()
  @IsInt()
  @Min(1)
  @Max(MAX_SAFE_INTEGER)
  transactionId: number;

  @IsEnum(ChangeOperation)
  @Validate(PayloadMatchesOperation)
  operation: ChangeOperation;

  /** Present for UPSERT, absent for DELETE. */
  @IsOptional()
  @ValidateNested()
  @Type(() => SyncTransactionDto)
  transaction?: SyncTransactionDto;
}

export class SyncChangesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CHANGES_PER_REQUEST)
  @ValidateNested({ each: true })
  @Type(() => TransactionChangeDto)
  changes: TransactionChangeDto[];
}
