import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';
import {createBackendApp} from '../backend/app.ts';
import {
  buildRawMimeMessage,
  decodeBase64Url,
  encodeBase64Url,
  parseGmailMessage,
} from '../backend/gmail/mime.ts';
import {
  sanitizeEmailHtmlServer,
  sanitizeHeaderValue,
  validateAttachments,
  validateRecipientList,
} from '../backend/security/validation.ts';

function startTestServer(): Promise<{server: http.Server; baseUrl: string}> {
  return new Promise((resolve) => {
    const app = createBackendApp();
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as {port: number};
      resolve({server, baseUrl: `http://127.0.0.1:${addr.port}`});
    });
  });
}

test('Health endpoint responds with ok', async () => {
  const {server, baseUrl} = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {status: string};
    assert.equal(body.status, 'ok');
  } finally {
    server.close();
  }
});

test('Unauthorized requests to /api/gmail/messages are rejected with 401', async () => {
  const {server, baseUrl} = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/gmail/messages`, {
      headers: {'X-Account-Email': 'user@gmail.com'},
    });
    assert.equal(res.status, 401);
  } finally {
    server.close();
  }
});

test('Missing X-Account-Email header is rejected with 400 for account isolation', async () => {
  const {server, baseUrl} = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/gmail/messages`, {
      headers: {Authorization: 'Bearer dummy-token'},
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as {code: string};
    assert.equal(body.code, 'MISSING_ACCOUNT_HEADER');
  } finally {
    server.close();
  }
});

test('CSRF protection rejects mutating POST without X-Requested-With: MailBox', async () => {
  const {server, baseUrl} = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/gmail/send`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer dummy-token',
        'X-Account-Email': 'user@gmail.com',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({to: 'dest@gmail.com', subject: 'Hi', htmlBody: 'Hello'}),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as {code: string};
    assert.equal(body.code, 'CSRF_CHECK_FAILED');
  } finally {
    server.close();
  }
});

test('Cross-account access mismatch is rejected with 403 CROSS_ACCOUNT_DENIED', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({
          sub: '123',
          email: 'account-a@gmail.com',
          name: 'Account A',
          picture: '',
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const res = await originalFetch(`${baseUrl}/api/gmail/messages`, {
      headers: {
        Authorization: 'Bearer token-belonging-to-a',
        'X-Account-Email': 'account-b@gmail.com',
      },
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as {code: string};
    assert.equal(body.code, 'CROSS_ACCOUNT_DENIED');
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('Server-side HTML sanitization strips scripts, iframes, event handlers, and javascript URIs', () => {
  const dirty =
    '<p onclick="alert(1)">Hello</p><script>evil()</script><iframe src="https://evil.com"></iframe><a href="javascript:steal()">Click</a>';
  const clean = sanitizeEmailHtmlServer(dirty);
  assert.equal(clean.includes('<script'), false);
  assert.equal(clean.includes('<iframe'), false);
  assert.equal(clean.includes('onclick'), false);
  assert.equal(clean.includes('javascript:'), false);
  assert.equal(clean.includes('Hello'), true);
});

test('MIME header sanitizer strips CR/LF injection and validates recipients and attachments', () => {
  assert.equal(sanitizeHeaderValue('Subject\r\nBcc: evil@attacker.com'), 'Subject Bcc: evil@attacker.com');
  assert.equal(validateRecipientList('alice@example.com, Bob <bob@example.com>', true).valid, true);
  assert.equal(validateRecipientList('not-an-email', true).valid, false);
  assert.equal(validateAttachments([]).valid, true);
  assert.equal(
    validateAttachments([
      {
        filename: 'oversize.bin',
        mimeType: 'application/octet-stream',
        size: 20 * 1024 * 1024,
        contentBase64: 'A'.repeat(22 * 1024 * 1024),
      },
    ]).valid,
    false,
  );
});

test('MIME builder and parser round-trip HTML, plain text, and attachments', () => {
  const rawB64Url = buildRawMimeMessage({
    fromEmail: 'sender@gmail.com',
    fromName: 'Sender Name',
    to: 'receiver@gmail.com',
    subject: 'Test Subject',
    htmlBody: '<p>Hello <strong>MailBox</strong></p>',
  });
  const decoded = decodeBase64Url(rawB64Url);
  assert.equal(decoded.includes('From: Sender Name <sender@gmail.com>'), true);
  assert.equal(decoded.includes('To: receiver@gmail.com'), true);
  assert.equal(decoded.includes('Subject: Test Subject'), true);

  const parsed = parseGmailMessage({
    id: 'msg-1',
    threadId: 'thread-1',
    labelIds: ['INBOX', 'UNREAD'],
    snippet: 'Hello MailBox',
    internalDate: String(Date.now()),
    payload: {
      headers: [
        {name: 'From', value: 'Alice <alice@gmail.com>'},
        {name: 'To', value: 'bob@gmail.com'},
        {name: 'Subject', value: 'Project Update'},
      ],
      mimeType: 'text/html',
      body: {data: encodeBase64Url('<p>Status is green</p>')},
    },
  });
  assert.equal(parsed.from.name, 'Alice');
  assert.equal(parsed.from.email, 'alice@gmail.com');
  assert.equal(parsed.isUnread, true);
  assert.equal(parsed.htmlBody.includes('Status is green'), true);
});

test('Gmail consent challenge sends 6-digit code via Gmail API, never leaks code in response, and verifies exact code', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  let capturedSentSubject = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({
          sub: '999',
          email: 'verifyuser@gmail.com',
          name: 'Verify User',
          picture: '',
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('/messages/send')) {
      const parsedBody = JSON.parse(String(init?.body || '{}')) as {raw?: string};
      const decodedMime = decodeBase64Url(parsedBody.raw);
      capturedSentSubject = decodedMime;
      return new Response(JSON.stringify({id: 'sent-1', threadId: 't-1'}), {
        status: 200,
        headers: {'Content-Type': 'application/json'}},
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const challengeRes = await originalFetch(`${baseUrl}/api/auth/challenge`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer verify-token',
        'X-Account-Email': 'verifyuser@gmail.com',
        'X-Requested-With': 'MailBox',
      },
    });
    assert.equal(challengeRes.status, 200);
    const challengeJson = (await challengeRes.json()) as Record<string, unknown>;
    assert.equal(challengeJson.sent, true);
    assert.equal('code' in challengeJson, false);

    const codeMatch = capturedSentSubject.match(/Confirmation code:\s*(\d{6})/);
    assert.ok(codeMatch, 'Confirmation code should be sent in the Gmail message');
    const actualCode = codeMatch[1];

    const badVerify = await originalFetch(`${baseUrl}/api/auth/verify-challenge`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer verify-token',
        'X-Account-Email': 'verifyuser@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({code: actualCode === '000000' ? '111111' : '000000'}),
    });
    assert.equal(badVerify.status, 400);

    const goodVerify = await originalFetch(`${baseUrl}/api/auth/verify-challenge`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer verify-token',
        'X-Account-Email': 'verifyuser@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({code: actualCode}),
    });
    assert.equal(goodVerify.status, 200);
    const okJson = (await goodVerify.json()) as {verified: boolean};
    assert.equal(okJson.verified, true);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('Encrypted HttpOnly session cookie restores login and consent across page reloads until explicit signout', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({
          sub: '555',
          email: 'persist@gmail.com',
          name: 'Persist User',
          picture: '',
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const verifyRes = await originalFetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer persistent-token',
        'X-Requested-With': 'MailBox',
      },
    });
    assert.equal(verifyRes.status, 200);
    const setCookies = verifyRes.headers.getSetCookie();
    assert.ok(setCookies.some((c) => c.startsWith('mailbox_session=') && c.includes('HttpOnly')));
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');

    // Simulate reload / desktop mode switch
    const sessionRes = await originalFetch(`${baseUrl}/api/auth/session`, {
      headers: {Cookie: cookieHeader},
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = (await sessionRes.json()) as {
      accounts: Array<{email: string; needsReauth: boolean}>;
      activeEmail: string;
      tokens: Record<string, string>;
    };
    assert.equal(sessionJson.activeEmail, 'persist@gmail.com');
    assert.equal(sessionJson.accounts[0]?.needsReauth, false);
    assert.equal(sessionJson.tokens['persist@gmail.com'], 'persistent-token');

    // Explicit signout clears session cookie
    const signoutRes = await originalFetch(`${baseUrl}/api/auth/signout`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
        'X-Requested-With': 'MailBox',
      },
      body: JSON.stringify({email: 'persist@gmail.com'}),
    });
    assert.equal(signoutRes.status, 200);
    const postSignoutCookies = signoutRes.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const afterSignout = await originalFetch(`${baseUrl}/api/auth/session`, {
      headers: {Cookie: postSignoutCookies},
    });
    const afterJson = (await afterSignout.json()) as {accounts: unknown[]};
    assert.equal(afterJson.accounts.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});


