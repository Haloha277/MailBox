import crypto from 'node:crypto';
import type {Request, Response} from 'express';

export const SESSION_COOKIE_NAME = 'mailbox_session';
export const CONSENT_COOKIE_NAME = 'mailbox_consent';
export const OAUTH_STATE_COOKIE_NAME = 'mailbox_oauth_state';
export const CHALLENGE_COOKIE_NAME = 'mailbox_challenge';

export interface StoredSessionAccount {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  connectedAt: number;
  consentVerified: boolean;
}

export interface SessionCookiePayload {
  activeEmail: string | null;
  accounts: Record<string, StoredSessionAccount>;
}

const EPHEMERAL_FALLBACK_KEY = crypto.randomBytes(32);

function getCipherKey(): Buffer {
  const raw =
    process.env.TOKEN_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    '';
  if (raw.length >= 16) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  const googleSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  if (googleSecret.length >= 12) {
    return crypto
      .createHmac('sha256', googleSecret)
      .update('mailbox-serverless-cipher-v1')
      .digest();
  }
  return EPHEMERAL_FALLBACK_KEY;
}

export function encryptJsonPayload(data: unknown): string {
  const key = getCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const json = JSON.stringify(data);
  const encrypted = Buffer.concat([cipher.update(json, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptJsonPayload<T>(token: string): T | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [ivB64, tagB64, encB64] = parts;
    const iv = Buffer.from(ivB64, 'base64url');
    const tag = Buffer.from(tagB64, 'base64url');
    const enc = Buffer.from(encB64, 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;

    const decipher = crypto.createDecipheriv('aes-256-gcm', getCipherKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted) as T;
  } catch {
    return null;
  }
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const result: Record<string, string> = {};
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx === -1) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!name) continue;
    try {
      result[name] = decodeURIComponent(val);
    } catch {
      result[name] = val;
    }
  }
  return result;
}

export function isHttpsRequest(req: Request): boolean {
  const forwardedProto =
    typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
      : '';
  return req.secure || forwardedProto === 'https';
}

function appendSetCookie(res: Response, cookieString: string) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieString]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing.map(String), cookieString]);
  } else {
    res.setHeader('Set-Cookie', [String(existing), cookieString]);
  }
}

export function setSecureCookie(
  req: Request,
  res: Response,
  name: string,
  value: string,
  maxAgeSec: number,
) {
  const https = isHttpsRequest(req);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    'HttpOnly',
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookie(res, parts.join('; '));
}

export function clearSecureCookie(req: Request, res: Response, name: string) {
  const https = isHttpsRequest(req);
  const parts = [`${name}=`, 'Path=/', 'Max-Age=0', 'HttpOnly'];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  appendSetCookie(res, parts.join('; '));
}

export function readSessionCookie(req: Request): SessionCookiePayload {
  const cookies = parseCookies(req);
  const raw = cookies[SESSION_COOKIE_NAME];
  if (!raw) return {activeEmail: null, accounts: {}};
  const parsed = decryptJsonPayload<SessionCookiePayload>(raw);
  if (!parsed || typeof parsed !== 'object' || !parsed.accounts) {
    return {activeEmail: null, accounts: {}};
  }
  return {
    activeEmail: parsed.activeEmail || null,
    accounts: parsed.accounts,
  };
}

export function writeSessionCookie(
  req: Request,
  res: Response,
  payload: SessionCookiePayload,
) {
  const accountEntries = Object.values(payload.accounts);
  if (accountEntries.length === 0) {
    clearSecureCookie(req, res, SESSION_COOKIE_NAME);
    return;
  }
  // Keep up to 5 most recent accounts so the encrypted cookie stays safely under browser 4KB limits
  if (accountEntries.length > 5) {
    accountEntries.sort((a, b) => b.connectedAt - a.connectedAt);
    const trimmed: Record<string, StoredSessionAccount> = {};
    for (const acc of accountEntries.slice(0, 5)) {
      trimmed[acc.email] = acc;
    }
    payload = {activeEmail: payload.activeEmail, accounts: trimmed};
  }
  const encoded = encryptJsonPayload(payload);
  setSecureCookie(req, res, SESSION_COOKIE_NAME, encoded, 30 * 24 * 60 * 60);
}

export function readConsentedEmailsCookie(req: Request): Set<string> {
  const cookies = parseCookies(req);
  const raw = cookies[CONSENT_COOKIE_NAME];
  if (!raw) return new Set();
  const parsed = decryptJsonPayload<{emails?: string[]}>(raw);
  if (!parsed || !Array.isArray(parsed.emails)) return new Set();
  return new Set(parsed.emails.map((e) => e.toLowerCase()));
}

export function writeConsentedEmailsCookie(
  req: Request,
  res: Response,
  emails: Set<string>,
) {
  if (emails.size === 0) {
    clearSecureCookie(req, res, CONSENT_COOKIE_NAME);
    return;
  }
  const encoded = encryptJsonPayload({emails: Array.from(emails).slice(0, 20)});
  setSecureCookie(req, res, CONSENT_COOKIE_NAME, encoded, 180 * 24 * 60 * 60);
}

export async function refreshGoogleAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
): Promise<{accessToken: string; expiresAt: number} | null> {
  if (!refreshToken || !clientId || !clientSecret) return null;
  try {
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: 'refresh_token',
      }).toString(),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {access_token?: string; expires_in?: number};
    if (!data.access_token) return null;
    const expiresInMs = (typeof data.expires_in === 'number' ? data.expires_in : 3600) * 1000;
    return {
      accessToken: data.access_token,
      expiresAt: Date.now() + Math.max(60_000, expiresInMs - 120_000),
    };
  } catch {
    return null;
  }
}
