import { ConsoleLogger, type LogLevel } from '@nestjs/common';
import { LOG_LEVELS, type AppConfig } from './config/app.config.js';

/**
 * Logs carry ids, counts and statuses only. Never log request bodies, transaction fields or
 * tokens: the payloads are personal financial data.
 */
export function createLogger({ level, format }: AppConfig['log']): ConsoleLogger {
  return new ConsoleLogger({
    prefix: 'notifly',
    json: format === 'json',
    colors: format === 'text' && Boolean(process.stdout.isTTY),
    logLevels: LOG_LEVELS.slice(0, LOG_LEVELS.indexOf(level) + 1) as LogLevel[],
  });
}
