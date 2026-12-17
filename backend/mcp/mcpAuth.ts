import crypto from 'node:crypto';
import express, {Router, type Request, type Response} from 'express';
import {MAILBOX_SCOPES} from '../../shared/constants/mail.ts';
import {
  OAUTH_STATE_COOKIE_NAME,
  clearSecureCookie,
  decryptJsonPayload,
  encryptJsonPayload,
  parseCookies,
  readSessionCookie,
  refreshGoogleAccessToken,
  setSecureCookie,
} from '../auth/sessionCookie.ts';
import {resolveGoogleIdentity} from '../auth/verifyAccountToken.ts';

export const MCP_OAUTH_COOKIE_NAME = 'mailbox_mcp_oauth';

export interface McpAuthContext {
  email: string;
  name: string;
  getGoogleAccessToken: () => Promise<string>;
}

interface McpPendingOAuth {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  createdAt: number;
}

interface McpAuthCodePayload {
  type: 'mcp_code';
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  email: string;
  name: string;
  googleAccessToken: string;
  googleRefreshToken?: string;
  googleExpiresAt: number;
  exp: number;
}

interface McpTokenPayload {
  type: 'mcp_at' | 'mcp_rt';
  email: string;
  name: string;
  googleAccessToken: string;
  googleRefreshToken?: string;
  googleExpiresAt: number;
  exp: number;
}

export function getPublicOrigin(req: Request): string {
  const configured =
    process.env.APP_URL?.trim() ||
    process.env.BACKEND_URL?.trim() ||
    process.env.FRONTEND_URL?.trim();
  const host =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : req.headers.host) || 'localhost:3000';
  const proto =
    (typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol) || 'https';

  if (configured && /^https?:\/\//i.test(configured)) {
    try {
      const cfgUrl = new URL(configured);
      // Prefer request host if request host matches a live deployment different from configured APP_URL
      if (host && cfgUrl.host === host) {
        return cfgUrl.origin;
      }
      if (!req.headers.host) {
        return cfgUrl.origin;
      }
    } catch {
      // Fallback to request headers
    }
  }
  return `${proto}://${host}`;
}

function isAllowedOAuthRedirectUri(uri: string): boolean {
  try {
    const parsed = new URL(uri);
    if (parsed.protocol === 'https:') return true;
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function mintMcpAccessToken(params: {
  email: string;
  name: string;
  googleAccessToken: string;
  googleRefreshToken?: string;
  googleExpiresAt?: number;
  ttlSec?: number;
}): {accessToken: string; refreshToken: string; expiresIn: number} {
  const now = Date.now();
  const ttlSec = params.ttlSec || (params.googleRefreshToken ? 7 * 24 * 3600 : 3600);
  const accessPayload: McpTokenPayload = {
    type: 'mcp_at',
    email: params.email.toLowerCase(),
    name: params.name,
    googleAccessToken: params.googleAccessToken,
    googleRefreshToken: params.googleRefreshToken,
    googleExpiresAt: params.googleExpiresAt || now + 50 * 60 * 1000,
    exp: now + ttlSec * 1000,
  };
  const refreshPayload: McpTokenPayload = {
    type: 'mcp_rt',
    email: params.email.toLowerCase(),
    name: params.name,
    googleAccessToken: params.googleAccessToken,
    googleRefreshToken: params.googleRefreshToken,
    googleExpiresAt: params.googleExpiresAt || now + 50 * 60 * 1000,
    exp: now + 30 * 24 * 3600 * 1000,
  };
  return {
    accessToken: `mcp_at_${encryptJsonPayload(accessPayload)}`,
    refreshToken: `mcp_rt_${encryptJsonPayload(refreshPayload)}`,
    expiresIn: ttlSec,
  };
}

export function mintMcpAuthorizationCode(params: {
  pending: McpPendingOAuth;
  email: string;
  name: string;
  googleAccessToken: string;
  googleRefreshToken?: string;
  googleExpiresAt: number;
}): string {
  const payload: McpAuthCodePayload = {
    type: 'mcp_code',
    clientId: params.pending.clientId,
    redirectUri: params.pending.redirectUri,
    codeChallenge: params.pending.codeChallenge,
    codeChallengeMethod: params.pending.codeChallengeMethod,
    email: params.email.toLowerCase(),
    name: params.name,
    googleAccessToken: params.googleAccessToken,
    googleRefreshToken: params.googleRefreshToken,
    googleExpiresAt: params.googleExpiresAt,
    exp: Date.now() + 5 * 60 * 1000,
  };
  return `mcp_code_${encryptJsonPayload(payload)}`;
}

export async function authenticateMcpBearer(req: Request): Promise<McpAuthContext> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    const err = new Error('Missing Bearer access token for MailBox MCP.');
    (err as Error & {statusCode?: number}).statusCode = 401;
    throw err;
  }

  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    const err = new Error('Empty Bearer access token.');
    (err as Error & {statusCode?: number}).statusCode = 401;
    throw err;
  }

  if (rawToken.startsWith('mcp_at_')) {
    const decrypted = decryptJsonPayload<McpTokenPayload>(rawToken.slice('mcp_at_'.length));
    if (!decrypted || decrypted.type !== 'mcp_at' || Date.now() > decrypted.exp) {
      const err = new Error('MCP access token is invalid or expired.');
      (err as Error & {statusCode?: number}).statusCode = 401;
      throw err;
    }

    let currentGoogleToken = decrypted.googleAccessToken;
    let currentGoogleExpiresAt = decrypted.googleExpiresAt;

    return {
      email: decrypted.email,
      name: decrypted.name,
      getGoogleAccessToken: async () => {
        if (
          Date.now() >= currentGoogleExpiresAt - 60_000 &&
          decrypted.googleRefreshToken &&
          process.env.GOOGLE_CLIENT_ID &&
          process.env.GOOGLE_CLIENT_SECRET
        ) {
          const refreshed = await refreshGoogleAccessToken(
            decrypted.googleRefreshToken,
            process.env.GOOGLE_CLIENT_ID.trim(),
            process.env.GOOGLE_CLIENT_SECRET.trim(),
          );
          if (refreshed) {
            currentGoogleToken = refreshed.accessToken;
            currentGoogleExpiresAt = refreshed.expiresAt;
          }
        }
        return currentGoogleToken;
      },
    };
  }

  // Fallback: direct Google OAuth Bearer token (verified live against Google userinfo)
  const identity = await resolveGoogleIdentity(rawToken);
  return {
    email: identity.email,
    name: identity.name,
    getGoogleAccessToken: async () => rawToken,
  };
}

export function buildWwwAuthenticateHeader(req: Request): string {
  const origin = getPublicOrigin(req);
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
}

export const mcpOAuthRouter = Router();

mcpOAuthRouter.use('/oauth', express.urlencoded({extended: false}));

function sendProtectedResourceMetadata(req: Request, res: Response) {
  const origin = getPublicOrigin(req);
  res.json({
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: [...MAILBOX_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'MailBox Gmail MCP Server',
    resource_documentation: `${origin}/privacy`,
  });
}

mcpOAuthRouter.get('/.well-known/oauth-protected-resource', sendProtectedResourceMetadata);
mcpOAuthRouter.get('/.well-known/oauth-protected-resource/mcp', sendProtectedResourceMetadata);

function sendAuthorizationServerMetadata(req: Request, res: Response) {
  const origin = getPublicOrigin(req);
  res.json({
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_post', 'client_secret_basic'],
    scopes_supported: [...MAILBOX_SCOPES],
  });
}

mcpOAuthRouter.get('/.well-known/oauth-authorization-server', sendAuthorizationServerMetadata);
mcpOAuthRouter.get('/.well-known/openid-configuration', sendAuthorizationServerMetadata);

// RFC 7591 Dynamic Client Registration (used automatically by ChatGPT Connectors & MCP Inspector)
mcpOAuthRouter.post('/oauth/register', (req, res) => {
  const body = (req.body || {}) as {
    client_name?: string;
    redirect_uris?: unknown;
    token_endpoint_auth_method?: string;
  };

  const redirectUris = Array.isArray(body.redirect_uris)
    ? body.redirect_uris.filter((u): u is string => typeof u === 'string' && isAllowedOAuthRedirectUri(u))
    : [];

  if (redirectUris.length === 0) {
    res.status(400).json({
      error: 'invalid_redirect_uri',
      error_description: 'At least one valid HTTPS or localhost redirect_uri is required.',
    });
    return;
  }

  const clientName =
    typeof body.client_name === 'string' && body.client_name.trim()
      ? body.client_name.trim().slice(0, 120)
      : 'MCP Client';

  const clientId = `mcp_client_${crypto
    .createHash('sha256')
    .update(`${clientName}:${redirectUris.join(',')}:${Date.now()}`)
    .digest('hex')
    .slice(0, 24)}`;

  res.status(201).json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  });
});

mcpOAuthRouter.get('/oauth/authorize', (req, res) => {
  const responseType = String(req.query.response_type || '');
  const clientId = String(req.query.client_id || '').trim();
  const redirectUri = String(req.query.redirect_uri || '').trim();
  const state = String(req.query.state || '').trim();
  const codeChallenge = String(req.query.code_challenge || '').trim();
  const codeChallengeMethod = String(req.query.code_challenge_method || 'S256').trim();
  const scope = String(req.query.scope || MAILBOX_SCOPES.join(' ')).trim();

  if (responseType !== 'code' || !clientId || !isAllowedOAuthRedirectUri(redirectUri)) {
    res.status(400).json({
      error: 'invalid_request',
      error_description: 'Valid response_type=code, client_id, and redirect_uri are required.',
    });
    return;
  }

  if (codeChallenge && codeChallengeMethod !== 'S256') {
    res.status(400).json({
      error: 'invalid_request',
      error_description: 'Only S256 PKCE code_challenge_method is supported.',
    });
    return;
  }

  const pending: McpPendingOAuth = {
    clientId,
    redirectUri,
    state,
    codeChallenge,
    codeChallengeMethod,
    scope,
    createdAt: Date.now(),
  };

  setSecureCookie(req, res, MCP_OAUTH_COOKIE_NAME, encryptJsonPayload(pending), 600);

  const googleClientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  const origin = getPublicOrigin(req);
  const googleRedirectUri =
    process.env.GOOGLE_REDIRECT_URI?.trim() || `${origin}/api/auth/callback`;

  if (googleClientId && googleClientSecret) {
    const googleState = crypto.randomBytes(24).toString('base64url');
    setSecureCookie(
      req,
      res,
      OAUTH_STATE_COOKIE_NAME,
      encryptJsonPayload({state: googleState, createdAt: Date.now(), mcpFlow: true}),
      600,
    );

    const params = new URLSearchParams({
      client_id: googleClientId,
      redirect_uri: googleRedirectUri,
      response_type: 'code',
      scope: MAILBOX_SCOPES.join(' '),
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: 'select_account consent',
      state: googleState,
    });
    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
    return;
  }

  // Fallback when GOOGLE_CLIENT_SECRET isn't configured: use active MailBox session cookie if signed in
  const session = readSessionCookie(req);
  const active = session.activeEmail ? session.accounts[session.activeEmail] : undefined;
  if (active?.accessToken) {
    const mcpCode = mintMcpAuthorizationCode({
      pending,
      email: active.email,
      name: active.name,
      googleAccessToken: active.accessToken,
      googleRefreshToken: active.refreshToken,
      googleExpiresAt: active.expiresAt,
    });
    clearSecureCookie(req, res, MCP_OAUTH_COOKIE_NAME);
    const dest = new URL(redirectUri);
    dest.searchParams.set('code', mcpCode);
    if (state) dest.searchParams.set('state', state);
    res.redirect(dest.toString());
    return;
  }

  res.status(400).send(
    '<html><body style="font-family:sans-serif;padding:24px;max-width:520px;margin:40px auto"><h2>Sign in to MailBox first</h2><p>Google server OAuth credentials are not configured, or no active MailBox session was found. Open <a href="/">MailBox</a> to sign in first, or configure GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET on the server.</p></body></html>',
  );
});

mcpOAuthRouter.post('/oauth/token', async (req, res) => {
  const body = (req.body || {}) as {
    grant_type?: string;
    code?: string;
    redirect_uri?: string;
    code_verifier?: string;
    refresh_token?: string;
  };

  const grantType = String(body.grant_type || '');

  if (grantType === 'authorization_code') {
    const rawCode = String(body.code || '');
    if (!rawCode.startsWith('mcp_code_')) {
      res.status(400).json({error: 'invalid_grant', error_description: 'Invalid authorization code.'});
      return;
    }

    const decoded = decryptJsonPayload<McpAuthCodePayload>(rawCode.slice('mcp_code_'.length));
    if (!decoded || decoded.type !== 'mcp_code' || Date.now() > decoded.exp) {
      res.status(400).json({error: 'invalid_grant', error_description: 'Authorization code expired or invalid.'});
      return;
    }

    if (body.redirect_uri && body.redirect_uri !== decoded.redirectUri) {
      res.status(400).json({error: 'invalid_grant', error_description: 'redirect_uri mismatch.'});
      return;
    }

    if (decoded.codeChallenge) {
      const verifier = String(body.code_verifier || '');
      if (!verifier) {
        res.status(400).json({error: 'invalid_grant', error_description: 'Missing PKCE code_verifier.'});
        return;
      }
      const computed = crypto.createHash('sha256').update(verifier).digest('base64url');
      const expectedBuf = Buffer.from(decoded.codeChallenge);
      const computedBuf = Buffer.from(computed);
      if (
        expectedBuf.length !== computedBuf.length ||
        !crypto.timingSafeEqual(expectedBuf, computedBuf)
      ) {
        res.status(400).json({error: 'invalid_grant', error_description: 'Invalid PKCE code_verifier.'});
        return;
      }
    }

    const tokens = mintMcpAccessToken({
      email: decoded.email,
      name: decoded.name,
      googleAccessToken: decoded.googleAccessToken,
      googleRefreshToken: decoded.googleRefreshToken,
      googleExpiresAt: decoded.googleExpiresAt,
    });

    res.json({
      access_token: tokens.accessToken,
      token_type: 'Bearer',
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refreshToken,
      scope: MAILBOX_SCOPES.join(' '),
    });
    return;
  }

  if (grantType === 'refresh_token') {
    const rawRefresh = String(body.refresh_token || '');
    if (!rawRefresh.startsWith('mcp_rt_')) {
      res.status(400).json({error: 'invalid_grant', error_description: 'Invalid refresh token.'});
      return;
    }
    const decoded = decryptJsonPayload<McpTokenPayload>(rawRefresh.slice('mcp_rt_'.length));
    if (!decoded || decoded.type !== 'mcp_rt' || Date.now() > decoded.exp) {
      res.status(400).json({error: 'invalid_grant', error_description: 'Refresh token expired or invalid.'});
      return;
    }

    let googleAccessToken = decoded.googleAccessToken;
    let googleExpiresAt = decoded.googleExpiresAt;
    if (
      decoded.googleRefreshToken &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ) {
      const refreshed = await refreshGoogleAccessToken(
        decoded.googleRefreshToken,
        process.env.GOOGLE_CLIENT_ID.trim(),
        process.env.GOOGLE_CLIENT_SECRET.trim(),
      );
      if (refreshed) {
        googleAccessToken = refreshed.accessToken;
        googleExpiresAt = refreshed.expiresAt;
      }
    }

    const tokens = mintMcpAccessToken({
      email: decoded.email,
      name: decoded.name,
      googleAccessToken,
      googleRefreshToken: decoded.googleRefreshToken,
      googleExpiresAt,
    });

    res.json({
      access_token: tokens.accessToken,
      token_type: 'Bearer',
      expires_in: tokens.expiresIn,
      refresh_token: tokens.refreshToken,
      scope: MAILBOX_SCOPES.join(' '),
    });
    return;
  }

  res.status(400).json({
    error: 'unsupported_grant_type',
    error_description: 'Supported grant_types: authorization_code, refresh_token.',
  });
});

export function tryCompleteMcpOAuthCallback(
  req: Request,
  res: Response,
  params: {
    email: string;
    name: string;
    googleAccessToken: string;
    googleRefreshToken?: string;
    googleExpiresAt: number;
  },
): boolean {
  const cookies = parseCookies(req);
  const rawPending = cookies[MCP_OAUTH_COOKIE_NAME];
  if (!rawPending) return false;
  const pending = decryptJsonPayload<McpPendingOAuth>(rawPending);
  clearSecureCookie(req, res, MCP_OAUTH_COOKIE_NAME);
  if (!pending || Date.now() - pending.createdAt > 10 * 60 * 1000) {
    return false;
  }

  const mcpCode = mintMcpAuthorizationCode({
    pending,
    email: params.email,
    name: params.name,
    googleAccessToken: params.googleAccessToken,
    googleRefreshToken: params.googleRefreshToken,
    googleExpiresAt: params.googleExpiresAt,
  });

  const dest = new URL(pending.redirectUri);
  dest.searchParams.set('code', mcpCode);
  if (pending.state) {
    dest.searchParams.set('state', pending.state);
  }
  res.redirect(dest.toString());
  return true;
}
