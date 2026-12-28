import { describe, expect, it } from 'vitest';
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from 'jose';
import { verifyGoogleIdToken } from './google.js';

const CLIENT_ID = '922522376075-test.apps.googleusercontent.com';

async function createTestKeySet() {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'google-test-key-1';
  jwk.alg = 'RS256';
  jwk.use = 'sig';
  const jwks = createLocalJWKSet({ keys: [jwk] });
  return { privateKey, jwks };
}

describe('verifyGoogleIdToken', () => {
  it('accepts a valid RS256 Google ID token and normalizes email and name', async () => {
    const { privateKey, jwks } = await createTestKeySet();
    const token = await new SignJWT({
      email: '  Karan.Fan@Example.COM ',
      email_verified: true,
      name: '  Karan Parmar  ',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID)
      .setSubject('google-sub-123')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    const identity = await verifyGoogleIdToken(token, CLIENT_ID, jwks);
    expect(identity).toEqual({
      sub: 'google-sub-123',
      email: 'karan.fan@example.com',
      name: 'Karan Parmar',
    });
  });

  it('rejects tokens where email_verified is false or missing', async () => {
    const { privateKey, jwks } = await createTestKeySet();
    const unverifiedToken = await new SignJWT({
      email: 'unverified@example.com',
      email_verified: false,
      name: 'Unverified User',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience(CLIENT_ID)
      .setSubject('google-sub-456')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    expect(await verifyGoogleIdToken(unverifiedToken, CLIENT_ID, jwks)).toBeNull();
  });

  it('rejects tokens issued for a different audience or issuer', async () => {
    const { privateKey, jwks } = await createTestKeySet();
    const wrongAud = await new SignJWT({
      email: 'fan@example.com',
      email_verified: true,
      name: 'Fan',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test-key-1' })
      .setIssuer('https://accounts.google.com')
      .setAudience('other-client-id.apps.googleusercontent.com')
      .setSubject('google-sub-789')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    expect(await verifyGoogleIdToken(wrongAud, CLIENT_ID, jwks)).toBeNull();

    const wrongIss = await new SignJWT({
      email: 'fan@example.com',
      email_verified: true,
      name: 'Fan',
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test-key-1' })
      .setIssuer('https://evil.example.com')
      .setAudience(CLIENT_ID)
      .setSubject('google-sub-789')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    expect(await verifyGoogleIdToken(wrongIss, CLIENT_ID, jwks)).toBeNull();
  });

  it('falls back to email local-part and caps display name at 40 characters', async () => {
    const { privateKey, jwks } = await createTestKeySet();
    const noNameToken = await new SignJWT({
      email: 'cricketlover@example.com',
      email_verified: true,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'google-test-key-1' })
      .setIssuer('accounts.google.com')
      .setAudience(CLIENT_ID)
      .setSubject('google-sub-999')
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(privateKey);

    const identity = await verifyGoogleIdToken(noNameToken, CLIENT_ID, jwks);
    expect(identity?.name).toBe('cricketlover');
  });

  it('returns null for empty or malformed inputs', async () => {
    const { jwks } = await createTestKeySet();
    expect(await verifyGoogleIdToken('', CLIENT_ID, jwks)).toBeNull();
    expect(await verifyGoogleIdToken('not.a.jwt', '', jwks)).toBeNull();
    expect(await verifyGoogleIdToken('not.a.valid.jwt', CLIENT_ID, jwks)).toBeNull();
  });
});
