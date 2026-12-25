import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { DevicesService } from '../devices/devices.service.js';
import type { AuthenticatedRequest } from './current-device.decorator.js';
import { DEVICE_SCOPE, type DeviceScope } from './device-scope.decorator.js';
import { IS_PUBLIC } from './public.decorator.js';
import { DEVICE_TOKEN_PATTERN } from './secrets.js';

/** Global guard: every route needs `Authorization: Bearer <device token>` unless `@Public()`. */
@Injectable()
export class DeviceAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly devices: DevicesService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const http = context.switchToHttp();
    const request = http.getRequest<Request & AuthenticatedRequest>();
    const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
    const device =
      scheme === 'Bearer' && token && DEVICE_TOKEN_PATTERN.test(token)
        ? this.devices.authenticate(token)
        : undefined;
    if (!device) {
      http.getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer realm="notifly"');
      throw new UnauthorizedException('A valid device token is required. Pair this device first.');
    }
    request.device = device;
    // A device waiting for approval may check its status and unpair itself.
    if (!(
      ['GET', 'DELETE'].includes(request.method) &&
      /^\/api\/v[12]\/devices\/me\/?$/.test(request.path)
    )) {
      this.devices.requireApproved(device.id);
    }
    const scope = this.reflector.getAllAndOverride<DeviceScope | undefined>(DEVICE_SCOPE, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (scope === 'HOUSEHOLD') this.devices.requireHouseholdAccess(device.id);
    else if (scope !== 'ANY') this.devices.requireLedgerAccess(device.id);
    return true;
  }
}
