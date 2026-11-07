import {
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ManagementService } from './management.service.js';

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly management: ManagementService) {}
  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    http.getResponse<Response>().setHeader('Cache-Control', 'no-store');
    const authorization = http.getRequest<Request>().headers.authorization ?? '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    if (!/^nfa_[A-Za-z0-9_-]{43}$/.test(token) || !this.management.authenticateAdmin(token)) {
      throw new UnauthorizedException(
        'Enter the administrator token created with notifly admin-token.',
      );
    }
    return true;
  }
}
