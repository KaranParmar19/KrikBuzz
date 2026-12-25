import type { FastifyReply, FastifyRequest } from 'fastify';
import type { UserRole } from '@krikbuzz/shared';
import { AppError } from '../errors.js';
import { extractBearerToken, type AuthService, type AuthTokenPayload } from './service.js';

declare module 'fastify' {
  interface FastifyRequest {
    authUser: AuthTokenPayload | null;
  }
}

export function createAuthGuards(auth: AuthService) {
  const resolveAuth = async (req: FastifyRequest): Promise<AuthTokenPayload | null> => {
    if (req.authUser) return req.authUser;
    const token = extractBearerToken(req.headers.authorization);
    if (!token) return null;
    const payload = await auth.verifyToken(token);
    req.authUser = payload;
    return payload;
  };

  const optionalAuth = async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    await resolveAuth(req);
  };

  const requireAuth = async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    const user = await resolveAuth(req);
    if (!user) {
      throw new AppError(401, 'unauthorized', 'Authentication required');
    }
  };

  const requireRole =
    (role: UserRole) =>
    async (req: FastifyRequest, _reply: FastifyReply): Promise<void> => {
      const user = await resolveAuth(req);
      if (!user) {
        throw new AppError(401, 'unauthorized', 'Authentication required');
      }
      if (user.role !== role) {
        throw new AppError(403, 'forbidden', 'Insufficient permissions');
      }
    };

  return { optionalAuth, requireAuth, requireRole };
}
