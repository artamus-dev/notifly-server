import { ApiInt64Property } from '../../common/api-docs.js';

export enum ChangeOutcome {
  /** Stored. */
  APPLIED = 'APPLIED',
  /** Ignored because a newer change for the same transaction was already applied. */
  SUPERSEDED = 'SUPERSEDED',
}

export class ChangeResultDto {
  @ApiInt64Property()
  changeId: number;
  @ApiInt64Property()
  transactionId: number;
  outcome: ChangeOutcome;
}

export class SyncChangesResponseDto {
  /**
   * One result per submitted change, in request order. Both outcomes are final: the app can
   * acknowledge (delete) every listed pending change.
   */
  results: ChangeResultDto[];
}
