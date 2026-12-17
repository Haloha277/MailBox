const GMAIL_API_BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

export class GmailApiError extends Error {
  statusCode: number;
  code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function gmailFetch<T = unknown>(
  accessToken: string,
  path: string,
  init: RequestInit = {},
  attempt = 0,
): Promise<T> {
  const url = path.startsWith('http') ? path : `${GMAIL_API_BASE}${path}`;
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers,
    });
  } catch {
    if (attempt < 2) {
      await sleep(300 * Math.pow(2, attempt));
      return gmailFetch<T>(accessToken, path, init, attempt + 1);
    }
    throw new GmailApiError('Unable to reach Gmail servers. Check your connection.', 503, 'NETWORK_ERROR');
  }

  if ((response.status === 429 || response.status >= 500) && attempt < 3) {
    const retryAfter = Number(response.headers.get('retry-after') || '0');
    const delayMs = retryAfter > 0 ? Math.min(retryAfter * 1000, 4000) : 350 * Math.pow(2, attempt);
    await sleep(delayMs);
    return gmailFetch<T>(accessToken, path, init, attempt + 1);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      parsed = JSON.parse(text) as Record<string, unknown>;
    } catch {
      parsed = {message: text};
    }
  }

  if (!response.ok) {
    const gmailErr = parsed.error as
      | {message?: string; status?: string; errors?: Array<{reason?: string; message?: string}>}
      | undefined;
    const rawMsg = gmailErr?.message || (parsed.message as string) || `Gmail API error (${response.status})`;
    const reason = gmailErr?.errors?.[0]?.reason || gmailErr?.status || 'GMAIL_API_ERROR';

    if (response.status === 401) {
      throw new GmailApiError('Your MailBox session expired. Please reconnect this account.', 401, 'TOKEN_EXPIRED');
    }
    if (response.status === 403 && (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || reason === 'quotaExceeded')) {
      throw new GmailApiError('Gmail API rate limit reached. Please try again in a moment.', 429, 'QUOTA_EXCEEDED');
    }
    if (response.status === 403) {
      throw new GmailApiError(
        `Permission denied by Gmail (${rawMsg}). Check account permissions or organization policy.`,
        403,
        'PERMISSION_DENIED',
      );
    }
    if (response.status === 404) {
      throw new GmailApiError('The requested message or draft was not found.', 404, 'NOT_FOUND');
    }
    throw new GmailApiError(rawMsg, response.status, String(reason));
  }

  return parsed as T;
}
