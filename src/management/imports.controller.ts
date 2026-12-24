import { Body, Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator.js';
import { AdminGuard } from './admin.guard.js';
import { MatchCandidatesDto, ReadPageDto, SaveImportDto } from './imports.dto.js';
import { ImportsService } from './imports.service.js';

@ApiTags('administration')
@ApiBearerAuth('admin')
@Public()
@UseGuards(AdminGuard)
@Controller({ path: 'admin/imports', version: '2' })
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  /** Reads one page with the configured model. Nothing is stored. */
  @Post('read')
  @HttpCode(200)
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  read(@Body() body: ReadPageDto) {
    return this.imports.readPage(body);
  }

  /** Finds likely duplicates, in the order of `candidates`. */
  @Post('matches')
  @HttpCode(200)
  matches(@Body() body: MatchCandidatesDto) {
    return { matches: this.imports.matches(body.candidates) };
  }

  @Post()
  save(@Body() body: SaveImportDto) {
    return this.imports.save(body);
  }

  @Get('accuracy')
  accuracy() {
    return { types: this.imports.accuracy() };
  }
}
