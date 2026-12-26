import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import type { PublicUser, UserRole } from '@krikbuzz/shared';

export interface AuthTokenPayload {
  sub: string;
  role: UserRole;
  name: string;
}

export const JWT_ISSUER = 'krikbuzz-live';
export const JWT_AUDIENCE = 'krikbuzz-api';
// Precomputed cost-10 bcrypt hash used for constant-latency login rejection when an email does not exist.
const DUMMY_PASSWORD_HASH = '$2a$10$CwTycUXWue0Thq9StjUM0uJ8hX9jA3G6w5mJ9d5rR3f2X1qP8sY2K';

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

  async verifyPasswordTimingSafe(password: string, hash: string | null | undefined): Promise<boolean> {
    const targetHash = hash || DUMMY_PASSWORD_HASH;
    const matched = await bcrypt.compare(password, targetHash);
    return Boolean(hash) && matched;
  }

  async signToken(user: Pick<PublicUser, 'id' | 'role' | 'name'>): Promise<string> {
    return new SignJWT({ role: user.role, name: user.name })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(JWT_ISSUER)
      .setAudience(JWT_AUDIENCE)
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime('7d')
      .sign(this.secretKey);
  }

  async verifyToken(token: string): Promise<AuthTokenPayload | null> {
    try {
      const { payload } = await jwtVerify(token, this.secretKey, {
        algorithms: ['HS256'],
        issuer: JWT_ISSUER,
        audience: JWT_AUDIENCE,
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
