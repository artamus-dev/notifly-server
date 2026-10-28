import { ApiInt64Property } from '../../common/api-docs.js';
import { SyncTransactionDto } from './sync-transaction.dto.js';

export class TransactionPageDto {
  items: SyncTransactionDto[];
  /** Pass as `after` to fetch the next page; null on the last page. */
  @ApiInt64Property({ nullable: true })
  nextAfter: number | null;
}
