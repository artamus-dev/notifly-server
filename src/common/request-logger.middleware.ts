import { Logger } from '@nestjs/common';
import type { RequestHandler } from 'express';

/** Method, path, status and duration only: no query strings, headers or bodies. */
export function requestLogger(): RequestHandler {
  const logger = new Logger('HTTP');
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - started) / 1e6;
      const path = req.originalUrl.split('?', 1)[0];
      logger.verbose(`${req.method} ${path} ${res.statusCode} ${ms.toFixed(1)}ms`);
    });
    next();
  };
}
