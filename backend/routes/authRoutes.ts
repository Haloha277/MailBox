import crypto from 'node:crypto';
import {Router} from 'express';
import {
  extractBearerToken,
  requireAccountAuth,
  resolveGoogleIdentity,
  type AuthenticatedRequest,
} from '../auth/verifyAccountToken.ts';
import {GmailApiError, gmailFetch} from '../gmail/gmailClient.ts';
import {buildRawMimeMessage} from '../gmail/mime.ts';

export const authRouter = Router();

const CHALLENGE_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface ChallengeRecord {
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
    .createHmac('sha256', CHALLENGE_SECRET)
    .update(`${email.toLowerCase()}:${code}`)
    .digest('hex');
}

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
    res.json({
      verified: true,
      account: {
        id: identity.sub,
        email: identity.email,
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

    activeChallenges.set(email, {
      codeHash,
      expiresAt: now + CHALLENGE_TTL_MS,
      attempts: 0,
      lastSentAt: now,
    });

    res.json({
      sent: true,
      email: identity.email,
      expiresInSec: Math.floor(CHALLENGE_TTL_MS / 1000),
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

  if (!/^\d{6}$/.test(submittedCode)) {
    res.status(400).json({
      error: 'Please enter the 6-digit confirmation code sent to your Gmail.',
      code: 'INVALID_CODE_FORMAT',
    });
    return;
  }

  const record = activeChallenges.get(email);
  if (!record) {
    res.status(400).json({
      error: 'No active confirmation code found. Please request a new code.',
      code: 'NO_ACTIVE_CHALLENGE',
    });
    return;
  }

  if (Date.now() > record.expiresAt) {
    activeChallenges.delete(email);
    res.status(400).json({
      error: 'Confirmation code expired. Please request a new code.',
      code: 'CODE_EXPIRED',
    });
    return;
  }

  if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
    activeChallenges.delete(email);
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
    res.status(400).json({
      error: 'Incorrect confirmation code. Please check your Gmail inbox and try again.',
      code: 'CODE_MISMATCH',
      remainingAttempts: Math.max(0, MAX_VERIFY_ATTEMPTS - record.attempts),
    });
    return;
  }

  activeChallenges.delete(email);
  res.json({verified: true, email});
});

authRouter.post('/revoke', async (req, res) => {
  const token = extractBearerToken(req);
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
