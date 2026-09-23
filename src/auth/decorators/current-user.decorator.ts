import {
  createParamDecorator,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { isMongoPersistence } from '../../persistence/persistence.config';

export interface RequestUser {
  userId: string;
  email: string;
}

/**
 * The single local-dev identity used when persistence is `memory`.
 *
 * Memory mode loads no AuthModule and therefore no guard (see app.module.ts),
 * so `request.user` is never populated. Every owner-scoped route would then
 * dereference `undefined` and return 500 — which is what already happened to
 * /agents, /calls and /session/start, making "memory mode is open for local
 * dev" quietly untrue. Giving that mode one fixed identity keeps it working
 * AND keeps it genuinely single-tenant: everything is owned by this user, so
 * ownership checks behave exactly as they do in production.
 */
export const LOCAL_DEV_USER: RequestUser = {
  userId: 'local-dev',
  email: 'local-dev@localhost',
};

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RequestUser => {
    const request = ctx.switchToHttp().getRequest<{ user?: RequestUser }>();
    if (request.user) return request.user;

    // In mongodb mode the guard always populates this. Reaching here means a
    // route escaped the guard — fail closed rather than invent an identity.
    if (isMongoPersistence()) {
      throw new UnauthorizedException('Missing authenticated user');
    }
    return LOCAL_DEV_USER;
  },
);
