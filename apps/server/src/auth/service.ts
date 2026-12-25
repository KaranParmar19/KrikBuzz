import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import type { PublicUser, UserRole } from '@krikbuzz/shared';

export interface AuthTokenPayload {
  sub: string;
  role: UserRole;
  name: string;
}

export class AuthService {
  private readonly secretKey: Uint8Array;

  constructor(jwtSecret: string) {
    this.secretKey = new TextEncoder().encode(jwtSecret);
  }

  async hashPassword(password: string): Promise<string> {
    return bcrypt.hash(password, 10);
  }

  async verifyPassword(password: string, hash: string): Promise<boolean> {
    return bcrypt.compare(password, hash);
  }

  async signToken(user: Pick<PublicUser, 'id' | 'role' | 'name'>): Promise<string> {
    return new SignJWT({ role: user.role, name: user.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(this.secretKey);
  }

  async verifyToken(token: string): Promise<AuthTokenPayload | null> {
    try {
      const { payload } = await jwtVerify(token, this.secretKey, {
        algorithms: ['HS256'],
      });
      if (
        typeof payload.sub !== 'string' ||
        (payload.role !== 'fan' && payload.role !== 'admin') ||
        typeof payload.name !== 'string'
      ) {
        return null;
      }
      return { sub: payload.sub, role: payload.role, name: payload.name };
    } catch {
      return null;
    }
  }
}

export function extractBearerToken(authorization: string | undefined): string | null {
  if (!authorization) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
  return match?.[1]?.trim() || null;
}
