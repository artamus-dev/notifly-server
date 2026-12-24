import { OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsDefined,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Trim } from '../common/validation.js';
import { PhpEntryDto } from '../transactions/dto/sync-transaction.dto.js';
import { DOCUMENT_KINDS, type DocumentKind } from './page-reader.js';

const MAX_IMAGE_CHARS = 5_000_000;
/** The dashboard's limit of 20 files with 30 dense pages each stays well below this in practice. */
const MAX_CANDIDATES = 5000;

export const FIXABLE_FIELDS = ['date', 'title', 'amount', 'fee', 'type', 'category'] as const;
export type FixableField = (typeof FIXABLE_FIELDS)[number];

export class ReadPageDto {
  /** One page as a JPEG data URL. It is passed to the model and never stored. */
  @IsString()
  @MaxLength(MAX_IMAGE_CHARS)
  @Matches(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
  image: string;

  /** The person's current date, so the model can place "Today". */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  today: string;

  /** Read from an earlier page of the same file; later pages often omit these. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  source?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  period?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  holder?: string;

  /** A later page often shows only the table, which does not tell the two statements apart. */
  @IsOptional()
  @IsIn(['BANK_STATEMENT', 'CARD_STATEMENT'])
  kind?: 'BANK_STATEMENT' | 'CARD_STATEMENT';
}

export class MatchCandidateDto extends OmitType(PhpEntryDto, ['category'] as const) {
  /** Position of the uploaded file. Rows of one file never match each other. */
  @IsInt()
  @Min(0)
  @Max(MAX_CANDIDATES)
  file: number;
}

export class MatchCandidatesDto {
  @IsArray()
  @ArrayMaxSize(MAX_CANDIDATES)
  @ValidateNested({ each: true })
  @Type(() => MatchCandidateDto)
  candidates: MatchCandidateDto[];
}

export class ImportRowDto {
  /** Stable position in the file's review table, so a repeated save adds nothing. */
  @IsInt()
  @Min(0)
  @Max(MAX_CANDIDATES)
  row: number;

  /** `READ` by the model, `MISSED` and typed by hand, or `INVENTED`: not a transaction. */
  @IsIn(['READ', 'MISSED', 'INVENTED'])
  outcome: 'READ' | 'MISSED' | 'INVENTED';

  /** Fields corrected in review. */
  @IsArray()
  @ArrayUnique()
  @IsIn(FIXABLE_FIELDS, { each: true })
  fixed: FixableField[];

  /** What to add to the ledger. Required unless the row was invented. */
  @ValidateIf((row: ImportRowDto) => row.outcome !== 'INVENTED' || row.entry !== undefined)
  @IsDefined()
  @ValidateNested()
  @Type(() => PhpEntryDto)
  entry?: PhpEntryDto;
}

export class ImportFileDto {
  @IsUUID(4)
  id: string;

  /** The bank, app or shop that issued the document. @example "GCash" */
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  source: string;

  @IsIn(DOCUMENT_KINDS)
  kind: DocumentKind;

  @IsIn(['PDF', 'IMAGE'])
  format: 'PDF' | 'IMAGE';

  /** Reviewed rows only. Leave out skipped rows: nobody checked them, so they are not scored. */
  @IsArray()
  @ArrayMaxSize(MAX_CANDIDATES)
  @ValidateNested({ each: true })
  @Type(() => ImportRowDto)
  rows: ImportRowDto[];
}

export class SaveImportDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ImportFileDto)
  files: ImportFileDto[];
}
