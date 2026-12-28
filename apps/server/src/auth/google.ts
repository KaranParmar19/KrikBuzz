import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

const GOOGLE_JWKS_URL = new URL('https://www.googleapis.com/oauth2/v3/certs');
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let cachedJwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getGoogleJwks() {
  if (!cachedJwks) {
    cachedJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);
  }
  return cachedJwks;
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  name: string;
}

/**
 * Cryptographically verifies a Google Identity Services (OIDC) ID token
 * against Google's official JWKS keys, validating signature, issuer,
 * audience (clientId), expiration, and verified email status.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  clientId: string,
  jwksOverride?: JWTVerifyGetKey,
): Promise<VerifiedGoogleIdentity | null> {
  if (!idToken || !clientId) return null;

  try {
    const { payload } = await jwtVerify(idToken, jwksOverride ?? getGoogleJwks(), {
      issuer: GOOGLE_ISSUERS,
      audience: clientId,
    });

    const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
    const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
    const emailVerified = payload.email_verified === true;
    const rawName = typeof payload.name === 'string' ? payload.name.trim() : '';

    if (!sub || !email || !emailVerified) {
      return null;
    }

    const fallbackName = email.split('@')[0] || 'Cricket Fan';
    const name = (rawName || fallbackName).slice(0, 40);

    return { sub, email, name };
  } catch {
    return null;
  }
}
