import { HttpStatus, Logger } from '@nestjs/common';
import type { RequestHandler } from 'express';
import { createAddressMatcher } from './address-matcher.js';

/**
 * Rejects clients outside the allowed networks before any routing or body parsing. The server
 * is LAN-only by design; this keeps an accidental port forward from exposing it.
 *
 * Uses the TCP peer address, never `X-Forwarded-For`, which any client can set.
 */
export function lanOnly(allowedNetworks: readonly string[]): RequestHandler {
  const isAllowed = createAddressMatcher(allowedNetworks);
  const logger = new Logger('LanOnly');
  return (req, res, next) => {
    const address = req.socket.remoteAddress;
    if (isAllowed(address)) return next();
    logger.warn(
      `Rejected a request from ${address ?? 'an unknown address'} outside the allowed networks`,
    );
    res.status(HttpStatus.FORBIDDEN).json({
      statusCode: HttpStatus.FORBIDDEN,
      message: 'This server only accepts requests from the local network',
      error: 'Forbidden',
    });
  };
}
