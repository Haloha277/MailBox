import crypto from 'node:crypto';
import {Router, type Request} from 'express';
import QRCode from 'qrcode';
import {MAILBOX_SCOPES} from '../../shared/constants/mail.ts';
import {
  getAccountSecurityRecord,
  readAndClearTotpSetupCookie,
  readAndClearWebAuthnChallengeCookie,
  readSecurityMethodsCookie,
  resolveRpId,
  setTotpSetupCookie,
  setWebAuthnChallengeCookie,
  summarizeSecurityMethods,
  verifyTotpCode,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
  writeSecurityMethodsCookie,
  buildOtpAuthUri,
  generateTotpSecretBase32,
} from '../auth/securityMethods.ts';
import {
  CHALLENGE_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
  clearSecureCookie,
  decryptJsonPayload,
  encryptJsonPayload,
  parseCookies,
  readConsentedEmailsCookie,
  readSessionCookie,
  refreshGoogleAccessToken,
  setSecureCookie,
  writeConsentedEmailsCookie,
  writeSessionCookie,
} from '../auth/sessionCookie.ts';
import {
  extractBearerToken,
  requireAccountAuth,
  resolveGoogleIdentity,
  type AuthenticatedRequest,
} from '../auth/verifyAccountToken.ts';
import {GmailApiError, gmailFetch} from '../gmail/gmailClient.ts';
import {buildRawMimeMessage} from '../gmail/mime.ts';
import {mintMcpAccessToken, tryCompleteMcpOAuthCallback} from '../mcp/mcpAuth.ts';

export const authRouter = Router();

const EPHEMERAL_CHALLENGE_SECRET = crypto.randomBytes(32).toString('hex');

function getChallengeSecret(): string {
  const configured =
    process.env.SESSION_SECRET?.trim() || process.env.TOKEN_ENCRYPTION_KEY?.trim() || '';
  if (configured.length >= 16) return configured;
  const googleSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  if (googleSecret.length >= 12) {
    return crypto
      .createHmac('sha256', googleSecret)
      .update('mailbox-challenge-secret-v1')
      .digest('hex');
  }
  return EPHEMERAL_CHALLENGE_SECRET;
}

interface ChallengeRecord {
  email: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  lastSentAt: number;
}

const activeChallenges = new Map<string, ChallengeRecord>();
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 25 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;

function hashChallengeCode(email: string, code: string): string {
  return crypto
    .createHmac('sha256', getChallengeSecret())
    .update(`${email.toLowerCase()}:${code}`)
    .digest('hex');
}

function resolveOAuthConfig(req: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  const configuredRedirect = process.env.GOOGLE_REDIRECT_URI?.trim() || '';

  const proto =
    (typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol) || 'https';
  const host =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : req.headers.host) || '';
  const derivedRedirect = host ? `${proto}://${host}/api/auth/callback` : '';
  const redirectUri = configuredRedirect || derivedRedirect;

  return {
    clientId,
    clientSecret,
    redirectUri,
    enabled: Boolean(clientId && clientSecret && redirectUri),
  };
}

authRouter.get('/session', async (req, res) => {
  const session = readSessionCookie(req);
  const consented = readConsentedEmailsCookie(req);
  const oauth = resolveOAuthConfig(req);
  const now = Date.now();
  let sessionMutated = false;

  const accounts: Array<{
    id: string;
    email: string;
    name: string;
    avatarUrl: string;
    connectedAt: number;
    needsReauth: boolean;
  }> = [];
  const tokens: Record<string, string> = {};

  for (const stored of Object.values(session.accounts)) {
    const email = stored.email.toLowerCase();
    let validToken: string | null = stored.accessToken || null;
    let needsReauth = false;

    if (
      stored.refreshToken &&
      (!validToken || stored.expiresAt <= now) &&
      oauth.clientId &&
      oauth.clientSecret
    ) {
      const refreshed = await refreshGoogleAccessToken(
        stored.refreshToken,
        oauth.clientId,
        oauth.clientSecret,
      );
      if (refreshed) {
        stored.accessToken = refreshed.accessToken;
        stored.expiresAt = refreshed.expiresAt;
        validToken = refreshed.accessToken;
        sessionMutated = true;
      } else {
        needsReauth = true;
        validToken = null;
      }
    } else if (validToken) {
      try {
        await resolveGoogleIdentity(validToken);
      } catch (err) {
        const status = (err as {statusCode?: number}).statusCode;
        if (status === 401 && stored.refreshToken && oauth.clientId && oauth.clientSecret) {
          const refreshed = await refreshGoogleAccessToken(
            stored.refreshToken,
            oauth.clientId,
            oauth.clientSecret,
          );
          if (refreshed) {
            stored.accessToken = refreshed.accessToken;
            stored.expiresAt = refreshed.expiresAt;
            validToken = refreshed.accessToken;
            sessionMutated = true;
          } else {
            needsReauth = true;
            validToken = null;
          }
        } else if (status === 401) {
          needsReauth = true;
          validToken = null;
        }
      }
    } else {
      needsReauth = true;
    }

    if (stored.consentVerified) {
      consented.add(email);
    }

    accounts.push({
      id: stored.id,
      email,
      name: stored.name,
      avatarUrl: stored.avatarUrl,
      connectedAt: stored.connectedAt,
      needsReauth,
    });

    if (validToken && !needsReauth) {
      tokens[email] = validToken;
    }
  }

  if (sessionMutated) {
    writeSessionCookie(req, res, session);
  }

  const secMap = readSecurityMethodsCookie(req);
  const securityMethods: Record<
    string,
    ReturnType<typeof summarizeSecurityMethods>
  > = {};
  const allEmails = new Set([
    ...Object.keys(session.accounts),
    ...Object.keys(secMap),
  ]);
  for (const em of allEmails) {
    const summary = summarizeSecurityMethods(secMap, em);
    if (summary.hasTotp || summary.passkeyCount > 0 || session.accounts[em]) {
      securityMethods[em] = summary;
    }
  }

  res.json({
    accounts,
    activeEmail: session.activeEmail,
    tokens,
    consentedEmails: Array.from(consented),
    offlineOAuthEnabled: oauth.enabled,
    securityMethods,
  });
});

authRouter.post('/verify', async (req, res) => {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({
      error: 'Missing Bearer access token.',
      code: 'UNAUTHORIZED',
    });
    return;
  }

  try {
    const identity = await resolveGoogleIdentity(token);
    const email = identity.email.toLowerCase();
    const session = readSessionCookie(req);
    const consented = readConsentedEmailsCookie(req);
    const existing = session.accounts[email];
    const isConsented = Boolean(existing?.consentVerified || consented.has(email));

    session.accounts[email] = {
      id: identity.sub,
      email,
      name: identity.name,
      avatarUrl: identity.avatarUrl,
      accessToken: token,
      refreshToken: existing?.refreshToken,
      expiresAt: Date.now() + 50 * 60 * 1000,
      connectedAt: existing?.connectedAt || Date.now(),
      consentVerified: isConsented,
    };
    session.activeEmail = email;
    writeSessionCookie(req, res, session);

    res.json({
      verified: true,
      consentVerified: isConsented,
      account: {
        id: identity.sub,
        email,
        name: identity.name,
        avatarUrl: identity.avatarUrl,
      },
    });
  } catch (error) {
    const err = error as Error & {statusCode?: number; code?: string};
    res.status(err.statusCode || 401).json({
      error: err.message || 'Unable to verify Google account.',
      code: err.code || 'VERIFY_FAILED',
    });
  }
});

authRouter.post('/refresh', async (req, res) => {
  const expectedEmail =
    typeof req.headers['x-account-email'] === 'string'
      ? req.headers['x-account-email'].trim().toLowerCase()
      : '';

  if (!expectedEmail) {
    res.status(400).json({error: 'Missing X-Account-Email header.', code: 'MISSING_ACCOUNT_HEADER'});
    return;
  }

  const session = readSessionCookie(req);
  const stored = session.accounts[expectedEmail];
  const oauth = resolveOAuthConfig(req);

  if (!stored?.refreshToken || !oauth.clientId || !oauth.clientSecret) {
    res.status(401).json({
      error: 'Session expired. Please reconnect your Google account.',
      code: 'REFRESH_UNAVAILABLE',
    });
    return;
  }

  const refreshed = await refreshGoogleAccessToken(
    stored.refreshToken,
    oauth.clientId,
    oauth.clientSecret,
  );

  if (!refreshed) {
    res.status(401).json({
      error: 'Google authorization expired or was revoked. Please sign in again.',
      code: 'REFRESH_FAILED',
    });
    return;
  }

  stored.accessToken = refreshed.accessToken;
  stored.expiresAt = refreshed.expiresAt;
  writeSessionCookie(req, res, session);

  res.json({
    refreshed: true,
    email: expectedEmail,
    accessToken: refreshed.accessToken,
  });
});

authRouter.post('/switch', (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const session = readSessionCookie(req);
  if (email && session.accounts[email]) {
    session.activeEmail = email;
    writeSessionCookie(req, res, session);
  }
  res.json({ok: true, activeEmail: session.activeEmail});
});

authRouter.post('/signout', (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const all = Boolean(req.body?.all);

  if (all || !email) {
    clearSecureCookie(req, res, 'mailbox_session');
    res.json({ok: true});
    return;
  }

  const session = readSessionCookie(req);
  delete session.accounts[email];
  if (session.activeEmail === email) {
    const remaining = Object.keys(session.accounts);
    session.activeEmail = remaining[0] || null;
  }
  writeSessionCookie(req, res, session);
  res.json({ok: true});
});

authRouter.get('/google/start', (req, res) => {
  const oauth = resolveOAuthConfig(req);
  if (!oauth.enabled) {
    res.redirect('/?auth_error=' + encodeURIComponent('Server OAuth is not configured yet.'));
    return;
  }

  const state = crypto.randomBytes(24).toString('base64url');
  const loginHint =
    typeof req.query.login_hint === 'string' ? req.query.login_hint.trim() : '';

  setSecureCookie(
    req,
    res,
    OAUTH_STATE_COOKIE_NAME,
    encryptJsonPayload({state, createdAt: Date.now()}),
    600,
  );

  const params = new URLSearchParams({
    client_id: oauth.clientId,
    redirect_uri: oauth.redirectUri,
    response_type: 'code',
    scope: MAILBOX_SCOPES.join(' '),
    access_type: 'offline',
    include_granted_scopes: 'true',
    prompt: 'select_account consent',
    state,
  });
  if (loginHint) {
    params.set('login_hint', loginHint);
  }

  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

authRouter.get('/callback', async (req, res) => {
  const oauthError = typeof req.query.error === 'string' ? req.query.error : '';
  if (oauthError) {
    clearSecureCookie(req, res, OAUTH_STATE_COOKIE_NAME);
    res.redirect('/?auth_error=' + encodeURIComponent(`Google sign-in canceled or denied (${oauthError}).`));
    return;
  }

  const code = typeof req.query.code === 'string' ? req.query.code : '';
  const state = typeof req.query.state === 'string' ? req.query.state : '';
  const cookies = parseCookies(req);
  const storedStatePayload = cookies[OAUTH_STATE_COOKIE_NAME]
    ? decryptJsonPayload<{state: string; createdAt: number; mcpFlow?: boolean}>(
        cookies[OAUTH_STATE_COOKIE_NAME],
      )
    : null;
  clearSecureCookie(req, res, OAUTH_STATE_COOKIE_NAME);

  if (
    !code ||
    !state ||
    !storedStatePayload ||
    storedStatePayload.state !== state ||
    Date.now() - storedStatePayload.createdAt > 10 * 60 * 1000
  ) {
    res.redirect(
      '/?auth_error=' + encodeURIComponent('Sign-in state expired or could not be verified. Please try again.'),
    );
    return;
  }

  const oauth = resolveOAuthConfig(req);
  if (!oauth.enabled) {
    res.redirect('/?auth_error=' + encodeURIComponent('Server OAuth configuration is incomplete.'));
    return;
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        code,
        client_id: oauth.clientId,
        client_secret: oauth.clientSecret,
        redirect_uri: oauth.redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    if (!tokenRes.ok) {
      res.redirect(
        '/?auth_error=' +
          encodeURIComponent(
            'Unable to exchange Google authorization code. Verify GOOGLE_REDIRECT_URI matches Google Cloud Console.',
          ),
      );
      return;
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
    };

    if (!tokenJson.access_token) {
      res.redirect('/?auth_error=' + encodeURIComponent('Google did not return an access token.'));
      return;
    }

    const identity = await resolveGoogleIdentity(tokenJson.access_token);
    const email = identity.email.toLowerCase();
    const session = readSessionCookie(req);
    const consented = readConsentedEmailsCookie(req);
    const existing = session.accounts[email];
    const isConsented = Boolean(existing?.consentVerified || consented.has(email));
    const expiresInMs =
      (typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3600) * 1000;

    const expiresAt = Date.now() + Math.max(60_000, expiresInMs - 120_000);
    const effectiveRefreshToken = tokenJson.refresh_token || existing?.refreshToken;

    session.accounts[email] = {
      id: identity.sub,
      email,
      name: identity.name,
      avatarUrl: identity.avatarUrl,
      accessToken: tokenJson.access_token,
      refreshToken: effectiveRefreshToken,
      expiresAt,
      connectedAt: existing?.connectedAt || Date.now(),
      consentVerified: isConsented,
    };
    session.activeEmail = email;
    writeSessionCookie(req, res, session);

    if (
      storedStatePayload.mcpFlow &&
      tryCompleteMcpOAuthCallback(req, res, {
        email,
        name: identity.name,
        googleAccessToken: tokenJson.access_token,
        googleRefreshToken: effectiveRefreshToken,
        googleExpiresAt: expiresAt,
      })
    ) {
      return;
    }

    res.redirect('/');
  } catch {
    res.redirect('/?auth_error=' + encodeURIComponent('Google sign-in failed while connecting your account.'));
  }
});

authRouter.post('/mcp-token', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const identity = req.accountIdentity!;
  const googleToken = req.accessToken!;
  const email = identity.email.toLowerCase();
  const session = readSessionCookie(req);
  const stored = session.accounts[email];

  const minted = mintMcpAccessToken({
    email,
    name: identity.name,
    googleAccessToken: googleToken,
    googleRefreshToken: stored?.refreshToken,
    googleExpiresAt: stored?.expiresAt || Date.now() + 50 * 60 * 1000,
    ttlSec: stored?.refreshToken ? 7 * 24 * 3600 : 3600,
  });

  res.json({
    token: minted.accessToken,
    expiresIn: minted.expiresIn,
    hasRefreshToken: Boolean(stored?.refreshToken),
    email,
  });
});

authRouter.post('/challenge', requireAccountAuth, async (req: AuthenticatedRequest, res) => {
  const token = req.accessToken!;
  const identity = req.accountIdentity!;
  const email = identity.email.toLowerCase();
  const now = Date.now();

  const existing = activeChallenges.get(email);
  if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
    const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000);
    res.status(429).json({
      error: `Please wait ${waitSec}s before requesting another confirmation code.`,
      code: 'COOLDOWN_ACTIVE',
      retryAfterSec: waitSec,
    });
    return;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const codeHash = hashChallengeCode(email, code);
  const record: ChallengeRecord = {
    email,
    codeHash,
    expiresAt: now + CHALLENGE_TTL_MS,
    attempts: 0,
    lastSentAt: now,
  };

  const htmlBody = `
    <div style="font-family:sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:16px">
      <h2 style="margin:0 0 12px;color:#111827">MailBox Consent Confirmation</h2>
      <p style="color:#374151;font-size:14px;line-height:1.6">
        You are connecting <strong>${identity.email}</strong> to <strong>MailBox</strong>.
        Enter this 6-digit confirmation code inside MailBox to verify ownership and confirm
        that you agree to share Gmail access with MailBox:
      </p>
      <div style="margin:20px 0;padding:16px;background:#f3f4f6;border-radius:12px;text-align:center;font-size:28px;font-weight:700;letter-spacing:6px;color:#111827">
        ${code}
      </div>
      <p style="color:#6b7280;font-size:12px;line-height:1.5">
        This code expires in 5 minutes. If you did not initiate this connection, ignore this email
        and revoke access in your Google Account security settings.
      </p>
    </div>
  `;

  try {
    const raw = buildRawMimeMessage({
      fromEmail: identity.email,
      fromName: 'MailBox Security',
      to: identity.email,
      subject: `[MailBox] Confirmation code: ${code}`,
      htmlBody,
      textBody: `MailBox confirmation code for ${identity.email}: ${code}\n\nEnter this code in MailBox to confirm Gmail access. Expires in 5 minutes.`,
    });

    await gmailFetch(token, '/messages/send', {
      method: 'POST',
      body: JSON.stringify({raw}),
    });

    activeChallenges.set(email, record);
    const challengeToken = encryptJsonPayload(record);
    setSecureCookie(req, res, CHALLENGE_COOKIE_NAME, challengeToken, 300);

    res.json({
      sent: true,
      email: identity.email,
      expiresInSec: Math.floor(CHALLENGE_TTL_MS / 1000),
      challengeToken,
    });
  } catch (err) {
    if (err instanceof GmailApiError) {
      res.status(err.statusCode).json({
        error: err.message,
        code: err.code,
      });
      return;
    }
    res.status(502).json({
      error: 'Unable to send confirmation code via Gmail API.',
      code: 'CHALLENGE_SEND_FAILED',
    });
  }
});

authRouter.post('/verify-challenge', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const identity = req.accountIdentity!;
  const email = identity.email.toLowerCase();
  const submittedCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const bodyToken = typeof req.body?.challengeToken === 'string' ? req.body.challengeToken.trim() : '';

  if (!/^\d{6}$/.test(submittedCode)) {
    res.status(400).json({
      error: 'Please enter the 6-digit confirmation code sent to your Gmail.',
      code: 'INVALID_CODE_FORMAT',
    });
    return;
  }

  let record = activeChallenges.get(email) || null;
  if (!record) {
    const cookies = parseCookies(req);
    const rawCandidate = bodyToken || cookies[CHALLENGE_COOKIE_NAME] || '';
    const decrypted = rawCandidate
      ? decryptJsonPayload<ChallengeRecord>(rawCandidate)
      : null;
    if (decrypted && decrypted.email === email) {
      record = decrypted;
    }
  }

  if (!record) {
    res.status(400).json({
      error: 'No active confirmation code found. Please request a new code.',
      code: 'NO_ACTIVE_CHALLENGE',
    });
    return;
  }

  if (Date.now() > record.expiresAt) {
    activeChallenges.delete(email);
    clearSecureCookie(req, res, CHALLENGE_COOKIE_NAME);
    res.status(400).json({
      error: 'Confirmation code expired. Please request a new code.',
      code: 'CODE_EXPIRED',
    });
    return;
  }

  if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
    activeChallenges.delete(email);
    clearSecureCookie(req, res, CHALLENGE_COOKIE_NAME);
    res.status(429).json({
      error: 'Too many failed attempts. Please request a new confirmation code.',
      code: 'TOO_MANY_ATTEMPTS',
    });
    return;
  }

  const expectedBuf = Buffer.from(record.codeHash, 'hex');
  const submittedBuf = Buffer.from(hashChallengeCode(email, submittedCode), 'hex');
  const matches =
    expectedBuf.length === submittedBuf.length &&
    crypto.timingSafeEqual(expectedBuf, submittedBuf);

  if (!matches) {
    record.attempts += 1;
    const updatedToken = encryptJsonPayload(record);
    setSecureCookie(req, res, CHALLENGE_COOKIE_NAME, updatedToken, 300);
    res.status(400).json({
      error: 'Incorrect confirmation code. Please check your Gmail inbox and try again.',
      code: 'CODE_MISMATCH',
      remainingAttempts: Math.max(0, MAX_VERIFY_ATTEMPTS - record.attempts),
      challengeToken: updatedToken,
    });
    return;
  }

  activeChallenges.delete(email);
  clearSecureCookie(req, res, CHALLENGE_COOKIE_NAME);

  // Persist consent verification in both session and long-lived consent cookies
  const session = readSessionCookie(req);
  if (session.accounts[email]) {
    session.accounts[email].consentVerified = true;
    writeSessionCookie(req, res, session);
  }
  const consented = readConsentedEmailsCookie(req);
  consented.add(email);
  writeConsentedEmailsCookie(req, res, consented);

  res.json({verified: true, email});
});

// ---- Multi-Method Verification: Authenticator App (TOTP) & Fingerprint (WebAuthn Passkeys) ----

const totpFailures = new Map<string, {count: number; resetAt: number}>();

authRouter.get('/methods/status', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const secMap = readSecurityMethodsCookie(req);
  res.json({
    email,
    ...summarizeSecurityMethods(secMap, email),
  });
});

authRouter.post('/totp/setup', requireAccountAuth, async (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const secretBase32 = generateTotpSecretBase32(20);
  const otpauthUri = buildOtpAuthUri(email, secretBase32);

  try {
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
      width: 220,
      margin: 1,
      color: {dark: '#111827', light: '#FFFFFF'},
    });
    const setupToken = setTotpSetupCookie(req, res, {
      email,
      secretBase32,
      createdAt: Date.now(),
    });
    res.json({
      email,
      secretBase32,
      otpauthUri,
      qrDataUrl,
      setupToken,
    });
  } catch {
    res.status(500).json({
      error: 'Unable to generate Authenticator QR code.',
      code: 'TOTP_SETUP_FAILED',
    });
  }
});

authRouter.post('/totp/enable', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
  const setupToken = typeof req.body?.setupToken === 'string' ? req.body.setupToken.trim() : '';

  if (!/^\d{6}$/.test(code)) {
    res.status(400).json({
      error: 'Enter the 6-digit code shown in your Authenticator app.',
      code: 'INVALID_TOTP_FORMAT',
    });
    return;
  }

  const pending = readAndClearTotpSetupCookie(req, res, setupToken);
  if (!pending || pending.email !== email) {
    res.status(400).json({
      error: 'Authenticator setup session expired. Click Generate QR / Key again.',
      code: 'TOTP_SETUP_EXPIRED',
    });
    return;
  }

  if (!verifyTotpCode(pending.secretBase32, code, 1)) {
    // Re-issue setup cookie so user can retry without scanning again
    const retrySetupToken = setTotpSetupCookie(req, res, pending);
    res.status(400).json({
      error: 'Code did not match. Check your device clock and enter the current 6-digit code.',
      code: 'TOTP_MISMATCH',
      setupToken: retrySetupToken,
    });
    return;
  }

  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);
  rec.totpSecretBase32 = pending.secretBase32;
  rec.totpEnabledAt = Date.now();
  secMap[email] = rec;
  writeSecurityMethodsCookie(req, res, secMap);

  const session = readSessionCookie(req);
  if (session.accounts[email]) {
    session.accounts[email].consentVerified = true;
    writeSessionCookie(req, res, session);
  }
  const consented = readConsentedEmailsCookie(req);
  consented.add(email);
  writeConsentedEmailsCookie(req, res, consented);

  res.json({
    enabled: true,
    verified: true,
    email,
    security: summarizeSecurityMethods(secMap, email),
  });
});

authRouter.post('/totp/verify', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

  if (!/^\d{6}$/.test(code)) {
    res.status(400).json({
      error: 'Enter the 6-digit code from your Authenticator app.',
      code: 'INVALID_TOTP_FORMAT',
    });
    return;
  }

  const now = Date.now();
  const failBucket = totpFailures.get(email);
  if (failBucket && failBucket.resetAt > now && failBucket.count >= 5) {
    res.status(429).json({
      error: 'Too many failed Authenticator attempts. Wait a few minutes or use another method.',
      code: 'TOO_MANY_ATTEMPTS',
    });
    return;
  }

  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);
  if (!rec.totpSecretBase32) {
    res.status(404).json({
      error: 'Authenticator app is not configured on this browser for this account yet.',
      code: 'TOTP_NOT_CONFIGURED',
    });
    return;
  }

  if (!verifyTotpCode(rec.totpSecretBase32, code, 1)) {
    const nextCount = failBucket && failBucket.resetAt > now ? failBucket.count + 1 : 1;
    totpFailures.set(email, {count: nextCount, resetAt: now + 5 * 60 * 1000});
    res.status(400).json({
      error: 'Incorrect Authenticator code. Enter the latest 6-digit code.',
      code: 'TOTP_MISMATCH',
    });
    return;
  }

  totpFailures.delete(email);

  const session = readSessionCookie(req);
  if (session.accounts[email]) {
    session.accounts[email].consentVerified = true;
    writeSessionCookie(req, res, session);
  }
  const consented = readConsentedEmailsCookie(req);
  consented.add(email);
  writeConsentedEmailsCookie(req, res, consented);

  res.json({verified: true, email});
});

authRouter.post('/totp/disable', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);
  delete rec.totpSecretBase32;
  delete rec.totpEnabledAt;
  secMap[email] = rec;
  writeSecurityMethodsCookie(req, res, secMap);
  res.json({disabled: true, email, security: summarizeSecurityMethods(secMap, email)});
});

authRouter.post('/webauthn/register-options', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const identity = req.accountIdentity!;
  const email = identity.email.toLowerCase();
  const challenge = crypto.randomBytes(32).toString('base64url');
  const rpId = resolveRpId(req);
  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);

  const challengeToken = setWebAuthnChallengeCookie(req, res, {
    challenge,
    email,
    type: 'register',
    createdAt: Date.now(),
  });

  res.json({
    challenge,
    challengeToken,
    rp: {name: 'MailBox', id: rpId},
    user: {
      id: Buffer.from(email, 'utf8').toString('base64url'),
      name: email,
      displayName: identity.name || email,
    },
    pubKeyCredParams: [
      {type: 'public-key', alg: -7},
      {type: 'public-key', alg: -257},
    ],
    authenticatorSelection: {
      authenticatorAttachment: 'platform',
      userVerification: 'required',
      residentKey: 'preferred',
    },
    excludeCredentials: rec.passkeys.map((p) => ({type: 'public-key', id: p.credentialId})),
    timeout: 60000,
    attestation: 'none',
  });
});

authRouter.post('/webauthn/register-verify', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const challengeToken =
    typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : undefined;
  const challengeRecord = readAndClearWebAuthnChallengeCookie(req, res, challengeToken);

  if (!challengeRecord || challengeRecord.type !== 'register' || challengeRecord.email !== email) {
    res.status(400).json({
      error: 'Fingerprint registration challenge expired. Please try again.',
      code: 'WEBAUTHN_CHALLENGE_EXPIRED',
    });
    return;
  }

  try {
    const credentialIdB64Url = String(req.body?.id || req.body?.rawId || '');
    const clientDataJSONB64Url = String(req.body?.clientDataJSON || '');
    const attestationObjectB64Url =
      typeof req.body?.attestationObject === 'string' ? req.body.attestationObject : undefined;
    const publicKeySpkiB64 =
      typeof req.body?.publicKeySpki === 'string' ? req.body.publicKeySpki : undefined;
    const alg = typeof req.body?.alg === 'number' ? req.body.alg : -7;
    const label =
      typeof req.body?.label === 'string' && req.body.label.trim()
        ? req.body.label.trim().slice(0, 60)
        : 'Device Biometric / Fingerprint';

    const verifiedCred = verifyWebAuthnRegistration({
      expectedChallenge: challengeRecord.challenge,
      rpId: resolveRpId(req),
      clientDataJSONB64Url,
      attestationObjectB64Url,
      publicKeySpkiB64,
      alg,
      credentialIdB64Url,
    });

    const secMap = readSecurityMethodsCookie(req);
    const rec = getAccountSecurityRecord(secMap, email);
    const filtered = rec.passkeys.filter((p) => p.credentialId !== verifiedCred.credentialId);
    filtered.unshift({
      credentialId: verifiedCred.credentialId,
      publicKeySpkiBase64: verifiedCred.publicKeySpkiBase64,
      alg: verifiedCred.alg,
      label,
      createdAt: Date.now(),
    });
    rec.passkeys = filtered.slice(0, 5);
    secMap[email] = rec;
    writeSecurityMethodsCookie(req, res, secMap);

    const session = readSessionCookie(req);
    if (session.accounts[email]) {
      session.accounts[email].consentVerified = true;
      writeSessionCookie(req, res, session);
    }
    const consented = readConsentedEmailsCookie(req);
    consented.add(email);
    writeConsentedEmailsCookie(req, res, consented);

    res.json({
      registered: true,
      verified: true,
      email,
      security: summarizeSecurityMethods(secMap, email),
    });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Unable to register fingerprint passkey.',
      code: 'WEBAUTHN_REGISTER_FAILED',
    });
  }
});

authRouter.post('/webauthn/auth-options', (req, res) => {
  const session = readSessionCookie(req);
  const rawEmail =
    (typeof req.body?.email === 'string' ? req.body.email : '') ||
    (typeof req.headers['x-account-email'] === 'string' ? req.headers['x-account-email'] : '') ||
    session.activeEmail ||
    '';
  const email = rawEmail.trim().toLowerCase();

  if (!email) {
    res.status(400).json({
      error: 'Select or sign in with an account email first.',
      code: 'MISSING_ACCOUNT_EMAIL',
    });
    return;
  }

  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);
  if (rec.passkeys.length === 0) {
    res.status(404).json({
      error: 'No Fingerprint / Passkey registered on this browser for this account yet.',
      code: 'NO_PASSKEY',
    });
    return;
  }

  const challenge = crypto.randomBytes(32).toString('base64url');
  const challengeToken = setWebAuthnChallengeCookie(req, res, {
    challenge,
    email,
    type: 'auth',
    createdAt: Date.now(),
  });

  res.json({
    email,
    challenge,
    challengeToken,
    rpId: resolveRpId(req),
    allowCredentials: rec.passkeys.map((p) => ({
      type: 'public-key',
      id: p.credentialId,
    })),
    userVerification: 'required',
    timeout: 60000,
  });
});

authRouter.post('/webauthn/auth-verify', async (req, res) => {
  const challengeToken =
    typeof req.body?.challengeToken === 'string' ? req.body.challengeToken : undefined;
  const challengeRecord = readAndClearWebAuthnChallengeCookie(req, res, challengeToken);

  if (!challengeRecord || challengeRecord.type !== 'auth') {
    res.status(400).json({
      error: 'Fingerprint verification challenge expired. Please try again.',
      code: 'WEBAUTHN_CHALLENGE_EXPIRED',
    });
    return;
  }

  const email = challengeRecord.email;
  const credentialId = String(req.body?.id || req.body?.rawId || '');
  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);
  const storedKey = rec.passkeys.find((p) => p.credentialId === credentialId);

  if (!storedKey) {
    res.status(401).json({
      error: 'Fingerprint credential not recognized for this account.',
      code: 'PASSKEY_NOT_FOUND',
    });
    return;
  }

  try {
    verifyWebAuthnAssertion({
      expectedChallenge: challengeRecord.challenge,
      rpId: resolveRpId(req),
      publicKeySpkiBase64: storedKey.publicKeySpkiBase64,
      clientDataJSONB64Url: String(req.body?.clientDataJSON || ''),
      authenticatorDataB64Url: String(req.body?.authenticatorData || ''),
      signatureB64Url: String(req.body?.signature || ''),
    });

    const consented = readConsentedEmailsCookie(req);
    consented.add(email);
    writeConsentedEmailsCookie(req, res, consented);

    const session = readSessionCookie(req);
    const storedAccount = session.accounts[email];
    const oauth = resolveOAuthConfig(req);
    let accessToken: string | null = storedAccount?.accessToken || null;

    if (storedAccount) {
      storedAccount.consentVerified = true;
      if (
        storedAccount.refreshToken &&
        (!accessToken || storedAccount.expiresAt <= Date.now()) &&
        oauth.clientId &&
        oauth.clientSecret
      ) {
        const refreshed = await refreshGoogleAccessToken(
          storedAccount.refreshToken,
          oauth.clientId,
          oauth.clientSecret,
        );
        if (refreshed) {
          storedAccount.accessToken = refreshed.accessToken;
          storedAccount.expiresAt = refreshed.expiresAt;
          accessToken = refreshed.accessToken;
        } else {
          accessToken = null;
        }
      }
      session.activeEmail = email;
      writeSessionCookie(req, res, session);
    }

    res.json({
      verified: true,
      email,
      hasSession: Boolean(storedAccount && accessToken),
      accessToken: accessToken || undefined,
      account: storedAccount
        ? {
            id: storedAccount.id,
            email: storedAccount.email,
            name: storedAccount.name,
            avatarUrl: storedAccount.avatarUrl,
            connectedAt: storedAccount.connectedAt,
            needsReauth: !accessToken,
          }
        : undefined,
    });
  } catch (err) {
    res.status(401).json({
      error: err instanceof Error ? err.message : 'Fingerprint verification failed.',
      code: 'WEBAUTHN_VERIFY_FAILED',
    });
  }
});

authRouter.post('/webauthn/remove', requireAccountAuth, (req: AuthenticatedRequest, res) => {
  const email = req.accountIdentity!.email.toLowerCase();
  const credentialId = typeof req.body?.credentialId === 'string' ? req.body.credentialId : '';
  const secMap = readSecurityMethodsCookie(req);
  const rec = getAccountSecurityRecord(secMap, email);
  rec.passkeys = rec.passkeys.filter((p) => p.credentialId !== credentialId);
  secMap[email] = rec;
  writeSecurityMethodsCookie(req, res, secMap);
  res.json({removed: true, email, security: summarizeSecurityMethods(secMap, email)});
});

authRouter.post('/revoke', async (req, res) => {
  const expectedEmail =
    typeof req.headers['x-account-email'] === 'string'
      ? req.headers['x-account-email'].trim().toLowerCase()
      : '';
  let token = extractBearerToken(req);
  const session = readSessionCookie(req);
  if (!token && expectedEmail && session.accounts[expectedEmail]) {
    token = session.accounts[expectedEmail].accessToken;
  }

  if (expectedEmail) {
    delete session.accounts[expectedEmail];
    if (session.activeEmail === expectedEmail) {
      session.activeEmail = Object.keys(session.accounts)[0] || null;
    }
    writeSessionCookie(req, res, session);

    const consented = readConsentedEmailsCookie(req);
    if (consented.delete(expectedEmail)) {
      writeConsentedEmailsCookie(req, res, consented);
    }
  }

  if (!token) {
    res.status(400).json({
      error: 'Access token is required to revoke MailBox authorization.',
      code: 'MISSING_TOKEN',
    });
    return;
  }

  try {
    const revokeRes = await fetch(
      `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`,
      {
        method: 'POST',
        headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      },
    );
    if (!revokeRes.ok) {
      const bodyText = await revokeRes.text();
      res.status(revokeRes.status).json({
        error: 'Google authorization revocation did not complete cleanly.',
        details: bodyText,
        code: 'REVOKE_FAILED',
      });
      return;
    }
    res.json({revoked: true});
  } catch {
    res.status(502).json({
      error: 'Failed to reach Google revocation service.',
      code: 'REVOKE_NETWORK_ERROR',
    });
  }
});
