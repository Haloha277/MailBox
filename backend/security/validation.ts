import type {NextFunction, Request, Response} from 'express';
import {
  MAX_ATTACHMENT_TOTAL_BYTES,
  MAX_SINGLE_ATTACHMENT_BYTES,
} from '../../shared/constants/mail.ts';
import type {ComposeAttachmentInput} from '../../shared/types/mail.ts';

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

export function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n\0]+/g, ' ').trim();
}

export function extractEmailAddresses(raw: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((entry) => {
      const match = entry.match(/<([^<>]+)>/);
      return (match ? match[1] : entry).trim();
    });
}

export function validateRecipientList(raw: string | undefined, required = false): {
  valid: boolean;
  emails: string[];
  error?: string;
} {
  if (!raw || !raw.trim()) {
    if (required) {
      return {valid: false, emails: [], error: 'At least one recipient is required.'};
    }
    return {valid: true, emails: []};
  }
  const emails = extractEmailAddresses(raw);
  if (emails.length === 0 && required) {
    return {valid: false, emails: [], error: 'At least one valid recipient is required.'};
  }
  for (const email of emails) {
    if (!EMAIL_PATTERN.test(email)) {
      return {valid: false, emails: [], error: `Invalid email address: ${email}`};
    }
  }
  return {valid: true, emails};
}

export function validateAttachments(attachments?: ComposeAttachmentInput[]): {
  valid: boolean;
  error?: string;
} {
  if (!attachments || attachments.length === 0) {
    return {valid: true};
  }
  if (attachments.length > 20) {
    return {valid: false, error: 'Too many attachments (maximum 20 files).'};
  }
  let totalBytes = 0;
  for (const file of attachments) {
    if (!file.filename || typeof file.filename !== 'string') {
      return {valid: false, error: 'Attachment filename is missing.'};
    }
    if (typeof file.contentBase64 !== 'string' || file.contentBase64.length === 0) {
      return {valid: false, error: `Attachment "${file.filename}" has empty content.`};
    }
    const approxBytes = Math.floor((file.contentBase64.length * 3) / 4);
    if (approxBytes > MAX_SINGLE_ATTACHMENT_BYTES) {
      return {
        valid: false,
        error: `Attachment "${file.filename}" exceeds the 15 MB per-file limit.`,
      };
    }
    totalBytes += approxBytes;
  }
  if (totalBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
    return {valid: false, error: 'Total attachments exceed the 18 MB limit.'};
  }
  return {valid: true};
}

/**
 * Defense-in-depth server-side HTML sanitizer for email content.
 * Strips script/iframe/object/embed tags, inline event handlers, and javascript: URIs.
 * Client still runs full DOMPurify sanitization before rendering.
 */
export function sanitizeEmailHtmlServer(html: string): string {
  if (!html) return '';
  return html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '')
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, '')
    .replace(/<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi, '')
    .replace(/<embed\b[^>]*>/gi, '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action|formaction)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1=$2#$2');
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function createRateLimiter(options: {windowMs: number; maxRequests: number}) {
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const accountHeader =
      typeof req.headers['x-account-email'] === 'string'
        ? req.headers['x-account-email'].toLowerCase()
        : 'anon';
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${ip}:${accountHeader}`;

    const existing = rateBuckets.get(key);
    if (!existing || existing.resetAt <= now) {
      rateBuckets.set(key, {count: 1, resetAt: now + options.windowMs});
      if (rateBuckets.size > 5000) {
        for (const [k, v] of rateBuckets.entries()) {
          if (v.resetAt <= now) rateBuckets.delete(k);
        }
      }
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait briefly before retrying.',
        code: 'RATE_LIMITED',
        retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

const CAPACITOR_ORIGINS = new Set([
  'capacitor://localhost',
  'ionic://localhost',
  'http://localhost',
  'https://localhost',
]);

export function verifyCsrfAndOrigin(req: Request, res: Response, next: NextFunction) {
  const mutatingMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
  if (mutatingMethods.includes(req.method.toUpperCase())) {
    const xRequestedWith = req.headers['x-requested-with'];
    if (xRequestedWith !== 'MailBox') {
      res.status(403).json({
        error: 'Missing required CSRF protection header.',
        code: 'CSRF_CHECK_FAILED',
      });
      return;
    }
  }

  const origin = req.headers.origin;
  if (origin && !CAPACITOR_ORIGINS.has(origin)) {
    try {
      const originHost = new URL(origin).host;
      const forwardedHost =
        typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host'].split(',')[0].trim()
          : undefined;
      const host = forwardedHost || req.headers.host;
      const allowedFrontends = [
        process.env.FRONTEND_URL,
        process.env.APP_URL,
      ]
        .filter(Boolean)
        .map((urlStr) => {
          try {
            return new URL(urlStr as string).host;
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      if (originHost !== host && !allowedFrontends.includes(originHost)) {
        res.status(403).json({
          error: 'Origin mismatch rejected by server policy.',
          code: 'ORIGIN_MISMATCH',
        });
        return;
      }
    } catch {
      res.status(403).json({error: 'Invalid Origin header.', code: 'INVALID_ORIGIN'});
      return;
    }
  }

  next();
}
