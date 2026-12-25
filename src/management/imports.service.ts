import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { desc } from 'drizzle-orm';
import { InjectDatabase, type Database } from '../database/database.js';
import { importScores } from '../database/schema.js';
import { AiService } from './ai.service.js';
import { matchCandidates, type MatchCandidate } from './candidate-matches.js';
import type {
  FixableField,
  ImportFileDto,
  ImportRowDto,
  ReadPageDto,
  SaveImportDto,
} from './imports.dto.js';
import { ManagementService } from './management.service.js';
import { PAGE_INSTRUCTIONS, PAGE_SCHEMA, parsePage, type PageReading } from './page-reader.js';

/** Below this many scored rows a percentage says more about luck than about the model. */
export const MIN_SCORED_ROWS = 20;

@Injectable()
export class ImportsService {
  private readonly logger = new Logger(ImportsService.name);

  constructor(
    @InjectDatabase() private readonly db: Database,
    private readonly ai: AiService,
    private readonly management: ManagementService,
  ) {}

  async readPage(page: ReadPageDto): Promise<PageReading> {
    const context = [
      `Today is ${page.today}.`,
      page.source && `This is a later page of a document from ${JSON.stringify(page.source)}.`,
      page.period && `Its statement period or date is ${JSON.stringify(page.period)}.`,
      page.holder && `The holder is ${JSON.stringify(page.holder)}.`,
    ];
    const answer = await this.ai.readImage(
      PAGE_INSTRUCTIONS,
      context.filter(Boolean).join(' '),
      page.image,
      PAGE_SCHEMA,
    );
    return parsePage(answer, page.holder, page.kind);
  }

  matches(candidates: readonly MatchCandidate[]) {
    // Imports are in pesos, and equal minor units in another currency are not the same money.
    const pesos = this.management.ledger().filter((entry) => entry.currency === 'PHP');
    return matchCandidates(candidates, pesos);
  }

  /** Adds the reviewed entries and scores their files, all or nothing. */
  save({ files }: SaveImportDto, now = new Date()) {
    const model = this.ai.config().model;
    const added = this.db.transaction(
      (tx) => {
        let count = 0;
        for (const file of files) {
          for (const { row, outcome, entry } of file.rows) {
            if (outcome === 'INVENTED') continue;
            if (!entry) throw new BadRequestException('A reviewed row has no transaction.');
            const eventId = `import-${file.id}-${row}`;
            if (!this.management.addEntry('admin', { ...entry, eventId }).duplicate) count++;
          }
          if (file.rows.length)
            tx.insert(importScores)
              .values({ ...score(file), model, createdAt: now })
              .onConflictDoNothing()
              .run();
        }
        return count;
      },
      { behavior: 'immediate' },
    );
    this.logger.log(`Imported ${added} ledger entries from ${files.length} file(s)`);
    return { added };
  }

  /** Accuracy per document type and model, most used first. */
  accuracy() {
    const scores = this.db.select().from(importScores).orderBy(desc(importScores.createdAt)).all();
    const groups = Map.groupBy(scores, (s) =>
      JSON.stringify([s.source.toLowerCase(), s.kind, s.format, s.model]),
    );
    return [...groups.values()]
      .map((group) => {
        const sum = (key: 'correct' | 'corrected' | 'missed' | 'invented' | FixedColumn) =>
          group.reduce((total, s) => total + s[key], 0);
        const { source, kind, format, model } = group[0]!;
        const correct = sum('correct');
        const rows = correct + sum('corrected') + sum('missed') + sum('invented');
        return {
          source,
          kind,
          format,
          model,
          files: group.length,
          rows,
          /** Rounded down, so 100 means every row. Null until there are enough rows. */
          accuracyPercent: rows < MIN_SCORED_ROWS ? null : Math.floor((correct * 100) / rows),
          missed: sum('missed'),
          invented: sum('invented'),
          fixed: {
            date: sum('fixedDate'),
            title: sum('fixedTitle'),
            amount: sum('fixedAmount'),
            fee: sum('fixedFee'),
            type: sum('fixedType'),
            category: sum('fixedCategory'),
          } satisfies Record<FixableField, number>,
        };
      })
      .sort((a, b) => b.rows - a.rows);
  }
}

type FixedColumn = `fixed${Capitalize<FixableField>}`;

const read = (row: ImportRowDto) => row.outcome === 'READ';
const misread = (row: ImportRowDto) => row.fixed.some((field) => field !== 'category');

function score({ id, source, kind, format, rows }: ImportFileDto) {
  const count = (test: (row: ImportRowDto) => boolean) => rows.filter(test).length;
  const fixed = (field: FixableField) => count((row) => read(row) && row.fixed.includes(field));
  return {
    id,
    source,
    kind,
    format,
    correct: count((row) => read(row) && !misread(row)),
    corrected: count((row) => read(row) && misread(row)),
    missed: count((row) => row.outcome === 'MISSED'),
    invented: count((row) => row.outcome === 'INVENTED'),
    fixedDate: fixed('date'),
    fixedTitle: fixed('title'),
    fixedAmount: fixed('amount'),
    fixedFee: fixed('fee'),
    fixedType: fixed('type'),
    fixedCategory: fixed('category'),
  };
}
