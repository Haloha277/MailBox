import crypto from 'node:crypto';
import type {NextFunction, Request, Response} from 'express';
import {
  readSessionCookie,
  refreshGoogleAccessToken,
  writeSessionCookie,
} from './sessionCookie.ts';

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  name: string;
  avatarUrl: string;
}

export interface AuthenticatedRequest extends Request {
  accessToken?: string;
  accountIdentity?: VerifiedGoogleIdentity;
}

interface CachedIdentity {
  identity: VerifiedGoogleIdentity;
  expiresAt: number;
}

const tokenCache = new Map<string, CachedIdentity>();
const CACHE_TTL_MS = 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export async function resolveGoogleIdentity(accessToken: string): Promise<VerifiedGoogleIdentity> {
  const key = hashToken(accessToken);
  const now = Date.now();
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.identity;
  }

  const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 401) {
    tokenCache.delete(key);
    const err = new Error('Google access token has expired or is invalid.');
    (err as Error & {statusCode?: number; code?: string}).statusCode = 401;
    (err as Error & {statusCode?: number; code?: string}).code = 'TOKEN_EXPIRED';
    throw err;
  }

  if (!res.ok) {
    const err = new Error(`Failed to verify Google account identity (HTTP ${res.status}).`);
    (err as Error & {statusCode?: number; code?: string}).statusCode = res.status;
    (err as Error & {statusCode?: number; code?: string}).code = 'IDENTITY_CHECK_FAILED';
    throw err;
  }

  const data = (await res.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
  };

  if (!data.email) {
    const err = new Error('Google account email could not be verified.');
    (err as Error & {statusCode?: number; code?: string}).statusCode = 403;
    (err as Error & {statusCode?: number; code?: string}).code = 'MISSING_EMAIL_SCOPE';
    throw err;
  }

  const identity: VerifiedGoogleIdentity = {
    sub: data.sub || data.email,
    email: data.email.toLowerCase(),
    name: data.name || data.email.split('@')[0],
    avatarUrl: data.picture || '',
  };

  tokenCache.set(key, {identity, expiresAt: now + CACHE_TTL_MS});
  if (tokenCache.size > 1000) {
    for (const [k, v] of tokenCache.entries()) {
      if (v.expiresAt <= now) tokenCache.delete(k);
    }
  }
  return identity;
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token || token === 'session') return null;
  return token;
}

export async function requireAccountAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  const expectedAccount =
    typeof req.headers['x-account-email'] === 'string'
      ? req.headers['x-account-email'].trim().toLowerCase()
      : '';

  let token = extractBearerToken(req);
  const session = readSessionCookie(req);
  const storedAccount = expectedAccount ? session.accounts[expectedAccount] : undefined;

  if (!token && storedAccount?.accessToken) {
    if (
      storedAccount.refreshToken &&
      storedAccount.expiresAt <= Date.now() &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ) {
      const refreshed = await refreshGoogleAccessToken(
        storedAccount.refreshToken,
        process.env.GOOGLE_CLIENT_ID.trim(),
        process.env.GOOGLE_CLIENT_SECRET.trim(),
      );
      if (refreshed) {
        storedAccount.accessToken = refreshed.accessToken;
        storedAccount.expiresAt = refreshed.expiresAt;
        writeSessionCookie(req, res, session);
      }
    }
    token = storedAccount.accessToken;
  }

  if (!token) {
    if (req.headers.authorization && !expectedAccount) {
      res.status(400).json({
        error: 'Missing X-Account-Email header for account isolation.',
        code: 'MISSING_ACCOUNT_HEADER',
      });
      return;
    }
    res.status(401).json({
      error: 'Authentication required. Please sign in to MailBox.',
      code: 'UNAUTHORIZED',
    });
    return;
  }

  if (!expectedAccount) {
    res.status(400).json({
      error: 'Missing X-Account-Email header for account isolation.',
      code: 'MISSING_ACCOUNT_HEADER',
    });
    return;
  }

  try {
    const identity = await resolveGoogleIdentity(token);
    if (identity.email !== expectedAccount) {
      res.status(403).json({
        error:
          'Cross-account access denied: the provided token does not match the active MailBox account.',
        code: 'CROSS_ACCOUNT_DENIED',
      });
      return;
    }

    req.accessToken = token;
    req.accountIdentity = identity;
    next();
  } catch (error) {
    const err = error as Error & {statusCode?: number; code?: string};
    // Retry once via refreshToken if access token expired mid-session
    if (
      err.statusCode === 401 &&
      storedAccount?.refreshToken &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ) {
      const refreshed = await refreshGoogleAccessToken(
        storedAccount.refreshToken,
        process.env.GOOGLE_CLIENT_ID.trim(),
        process.env.GOOGLE_CLIENT_SECRET.trim(),
      );
      if (refreshed) {
        storedAccount.accessToken = refreshed.accessToken;
        storedAccount.expiresAt = refreshed.expiresAt;
        writeSessionCookie(req, res, session);
        try {
          const identity = await resolveGoogleIdentity(refreshed.accessToken);
          if (identity.email === expectedAccount) {
            req.accessToken = refreshed.accessToken;
            req.accountIdentity = identity;
            next();
            return;
          }
        } catch {
          // Fall through to 401 response
        }
      }
    }

    res.status(err.statusCode || 401).json({
      error: err.message || 'Authentication failed.',
      code: err.code || 'AUTH_FAILED',
    });
  }
}
