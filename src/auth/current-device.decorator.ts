import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { Device } from '../database/schema.js';

export interface AuthenticatedRequest {
  device?: Device;
}

/** The device that authenticated the request. Only valid on non-public routes. */
export const CurrentDevice = createParamDecorator((_: unknown, context: ExecutionContext) => {
  const device = context.switchToHttp().getRequest<AuthenticatedRequest>().device;
  if (!device) throw new Error('CurrentDevice used on a route without device authentication');
  return device;
});
