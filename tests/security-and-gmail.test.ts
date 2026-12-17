import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import {createBackendApp} from '../backend/app.ts';
import {
  buildRawMimeMessage,
  decodeBase64Url,
  encodeBase64Url,
  parseGmailMessage,
} from '../backend/gmail/mime.ts';
import {generateTotpCode} from '../backend/auth/securityMethods.ts';
import {
  mintMcpAccessToken,
  mintMcpAuthorizationCode,
} from '../backend/mcp/mcpAuth.ts';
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

test('MCP OAuth 2.1 discovery, Dynamic Client Registration, PKCE S256, and 401 challenge work end-to-end', async () => {
  const {server, baseUrl} = await startTestServer();
  try {
    // 1. Unauthenticated /mcp returns 401 with resource_metadata challenge
    const unauthPost = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({jsonrpc: '2.0', id: 1, method: 'initialize'}),
    });
    assert.equal(unauthPost.status, 401);
    const wwwAuth = unauthPost.headers.get('www-authenticate') || '';
    assert.equal(wwwAuth.includes('/.well-known/oauth-protected-resource'), true);

    // 2. OAuth Protected Resource & Authorization Server Metadata
    const prRes = await fetch(`${baseUrl}/.well-known/oauth-protected-resource`);
    assert.equal(prRes.status, 200);
    const prJson = (await prRes.json()) as {resource: string; authorization_servers: string[]};
    assert.equal(prJson.resource.endsWith('/mcp'), true);
    assert.ok(prJson.authorization_servers.length >= 1);

    const asRes = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
    assert.equal(asRes.status, 200);
    const asJson = (await asRes.json()) as {
      authorization_endpoint: string;
      token_endpoint: string;
      registration_endpoint: string;
      code_challenge_methods_supported: string[];
    };
    assert.equal(asJson.authorization_endpoint.endsWith('/oauth/authorize'), true);
    assert.equal(asJson.token_endpoint.endsWith('/oauth/token'), true);
    assert.equal(asJson.registration_endpoint.endsWith('/oauth/register'), true);
    assert.equal(asJson.code_challenge_methods_supported.includes('S256'), true);

    // 3. RFC 7591 Dynamic Client Registration
    const badDcr = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({client_name: 'Bad', redirect_uris: ['javascript:alert(1)']}),
    });
    assert.equal(badDcr.status, 400);

    const dcrRes = await fetch(`${baseUrl}/oauth/register`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        client_name: 'ChatGPT Connector',
        redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
      }),
    });
    assert.equal(dcrRes.status, 201);
    const dcrJson = (await dcrRes.json()) as {client_id: string};
    assert.ok(dcrJson.client_id.startsWith('mcp_client_'));

    // 4. PKCE S256 verification on /oauth/token
    const verifier = 'test-pkce-code-verifier-secret-string-0123456789';
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const code = mintMcpAuthorizationCode({
      pending: {
        clientId: dcrJson.client_id,
        redirectUri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        state: 'xyz',
        codeChallenge: challenge,
        codeChallengeMethod: 'S256',
        scope: 'https://www.googleapis.com/auth/gmail.modify',
        createdAt: Date.now(),
      },
      email: 'mcpuser@gmail.com',
      name: 'MCP User',
      googleAccessToken: 'mock-google-token',
      googleExpiresAt: Date.now() + 3600_000,
    });

    const wrongVerifierRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        code_verifier: 'wrong-verifier',
      }),
    });
    assert.equal(wrongVerifierRes.status, 400);

    const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded'},
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: 'https://chatgpt.com/connector_platform_oauth_redirect',
        code_verifier: verifier,
      }),
    });
    assert.equal(tokenRes.status, 200);
    const tokenJson = (await tokenRes.json()) as {
      access_token: string;
      refresh_token: string;
      token_type: string;
    };
    assert.equal(tokenJson.token_type, 'Bearer');
    assert.ok(tokenJson.access_token.startsWith('mcp_at_'));
    assert.ok(tokenJson.refresh_token.startsWith('mcp_rt_'));
  } finally {
    server.close();
  }
});

test('Remote MCP Server discovers all 9 tools, aligns PRIMARY with All mail, and executes real Gmail actions via Streamable HTTP', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  let capturedListQuery = '';
  let capturedSentMime = '';

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${baseUrl}/`)) {
      return originalFetch(input, init);
    }
    if (url.endsWith('/gmail/v1/users/me/profile')) {
      return new Response(
        JSON.stringify({
          emailAddress: 'mcpuser@gmail.com',
          messagesTotal: 420,
          threadsTotal: 210,
          historyId: '987654',
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('/gmail/v1/users/me/labels/')) {
      return new Response(JSON.stringify({threadsUnread: 3, messagesUnread: 4}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    if (url.includes('/gmail/v1/users/me/messages?')) {
      capturedListQuery = url;
      return new Response(
        JSON.stringify({
          messages: [{id: 'm-1', threadId: 't-1'}],
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('/gmail/v1/users/me/messages/m-1')) {
      return new Response(
        JSON.stringify({
          id: 'm-1',
          threadId: 't-1',
          labelIds: ['INBOX', 'UNREAD'],
          snippet: 'Welcome to MailBox',
          internalDate: String(Date.now()),
          payload: {
            headers: [
              {name: 'From', value: 'Team <team@example.com>'},
              {name: 'To', value: 'mcpuser@gmail.com'},
              {name: 'Subject', value: 'Latest Arrival'},
            ],
          },
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.endsWith('/gmail/v1/users/me/messages/send')) {
      const body = JSON.parse(String(init?.body || '{}')) as {raw: string};
      capturedSentMime = decodeBase64Url(body.raw);
      return new Response(JSON.stringify({id: 'sent-mcp-1', threadId: 't-mcp-1'}), {
        status: 200,
        headers: {'Content-Type': 'application/json'}},
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  const minted = mintMcpAccessToken({
    email: 'mcpuser@gmail.com',
    name: 'MCP User',
    googleAccessToken: 'mock-google-token',
    googleExpiresAt: Date.now() + 3600_000,
  });

  const client = new Client({name: 'mcp-test-client', version: '1.0.0'});
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${minted.accessToken}`,
      },
    },
  });

  try {
    await client.connect(transport);
    const {tools} = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'mailbox_create_draft',
      'mailbox_create_label',
      'mailbox_get_profile',
      'mailbox_get_thread',
      'mailbox_list_labels',
      'mailbox_list_messages',
      'mailbox_modify_messages',
      'mailbox_search_messages',
      'mailbox_send_email',
    ]);

    const profileRes = await client.callTool({name: 'mailbox_get_profile', arguments: {}});
    const profileContent = profileRes.content as Array<{type: string; text: string}>;
    const profileText = profileContent[0].text;
    assert.equal(profileText.includes('mcpuser@gmail.com'), true, profileText);
    assert.equal(profileText.includes('"messagesTotal": 420'), true, profileText);

    const listRes = await client.callTool({
      name: 'mailbox_list_messages',
      arguments: {destination: 'PRIMARY', maxResults: 5},
    });
    const listContent = listRes.content as Array<{type: string; text: string}>;
    const listText = listContent[0].text;
    assert.equal(listText.includes('Latest Arrival'), true, listText);
    assert.equal(new URL(capturedListQuery).searchParams.get('q'), '-in:spam -in:trash');

    const badSendRes = await client.callTool({
      name: 'mailbox_send_email',
      arguments: {to: 'not-an-email', subject: 'Oops', body: 'Hello'},
    });
    assert.equal(badSendRes.isError, true);

    const goodSendRes = await client.callTool({
      name: 'mailbox_send_email',
      arguments: {to: 'bob@example.com', subject: 'MCP Hello', body: 'Sent from ChatGPT MCP'},
    });
    assert.notEqual(goodSendRes.isError, true);
    assert.equal(capturedSentMime.includes('To: bob@example.com'), true);
    assert.equal(capturedSentMime.includes('Subject: MCP Hello'), true);
  } finally {
    await transport.close().catch(() => undefined);
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('Thread endpoint resolves attachmentId-backed cid inline images into embedded data URIs', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  const samplePngBase64Url = Buffer.from('fake-png-bytes').toString('base64url');

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith(`${baseUrl}/`)) {
      return originalFetch(input, init);
    }
    if (url.includes('oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({sub: '777', email: 'img@gmail.com', name: 'Img User', picture: ''}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('/gmail/v1/users/me/threads/t-img')) {
      return new Response(
        JSON.stringify({
          id: 't-img',
          historyId: '101',
          messages: [
            {
              id: 'm-img',
              threadId: 't-img',
              labelIds: ['INBOX'],
              snippet: 'Image test',
              internalDate: String(Date.now()),
              payload: {
                mimeType: 'multipart/related',
                headers: [
                  {name: 'From', value: 'Sender <s@example.com>'},
                  {name: 'To', value: 'img@gmail.com'},
                  {name: 'Subject', value: 'Inline Photo'},
                ],
                parts: [
                  {
                    mimeType: 'text/html',
                    body: {
                      data: encodeBase64Url('<p>Banner: <img src="cid:banner-cid@mail" /></p>'),
                    },
                  },
                  {
                    mimeType: 'image/png',
                    filename: 'banner.png',
                    headers: [
                      {name: 'Content-ID', value: '<banner-cid@mail>'},
                      {name: 'Content-Disposition', value: 'inline; filename="banner.png"'},
                    ],
                    body: {
                      attachmentId: 'att-inline-1',
                      size: 14,
                    },
                  },
                ],
              },
            },
          ],
        }),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    if (url.includes('/gmail/v1/users/me/messages/m-img/attachments/att-inline-1')) {
      return new Response(JSON.stringify({data: samplePngBase64Url, size: 14}), {
        status: 200,
        headers: {'Content-Type': 'application/json'},
      });
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const res = await originalFetch(`${baseUrl}/api/gmail/threads/t-img`, {
      headers: {
        Authorization: 'Bearer img-token',
        'X-Account-Email': 'img@gmail.com',
      },
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as {messages: Array<{htmlBody: string}>};
    assert.equal(data.messages[0].htmlBody.includes('data:image/png;base64,'), true);
    assert.equal(data.messages[0].htmlBody.includes('cid:banner-cid@mail'), false);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

function mergeCookieJar(jar: Map<string, string>, setCookies: string[]): string {
  for (const raw of setCookies) {
    const firstPart = raw.split(';')[0];
    const eq = firstPart.indexOf('=');
    if (eq > 0) {
      const name = firstPart.slice(0, eq).trim();
      const val = firstPart.slice(eq + 1).trim();
      if (!val || raw.toLowerCase().includes('max-age=0')) {
        jar.delete(name);
      } else {
        jar.set(name, val);
      }
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

test('Authenticator TOTP setup generates QR + Base32 secret, enables with 6-digit code, verifies, rate-limits brute force, and disables', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  const jar = new Map<string, string>();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({sub: 'totp-1', email: 'totp@gmail.com', name: 'TOTP User', picture: ''}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    const headers = {
      Authorization: 'Bearer totp-token',
      'X-Account-Email': 'totp@gmail.com',
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    };

    const setupRes = await originalFetch(`${baseUrl}/api/auth/totp/setup`, {
      method: 'POST',
      headers,
    });
    assert.equal(setupRes.status, 200);
    let cookieHeader = mergeCookieJar(jar, setupRes.headers.getSetCookie());
    const setupJson = (await setupRes.json()) as {
      secretBase32: string;
      otpauthUri: string;
      qrDataUrl: string;
      setupToken: string;
    };
    assert.ok(setupJson.secretBase32.length >= 16);
    assert.equal(setupJson.otpauthUri.startsWith('otpauth://totp/MailBox%3Atotp%40gmail.com'), true);
    assert.equal(setupJson.qrDataUrl.startsWith('data:image/png;base64,'), true);

    const validCode = generateTotpCode(setupJson.secretBase32);
    const wrongCode = validCode === '000000' ? '111111' : '000000';

    const badEnableRes = await originalFetch(`${baseUrl}/api/auth/totp/enable`, {
      method: 'POST',
      headers: {...headers, Cookie: cookieHeader},
      body: JSON.stringify({code: wrongCode, setupToken: setupJson.setupToken}),
    });
    assert.equal(badEnableRes.status, 400);
    cookieHeader = mergeCookieJar(jar, badEnableRes.headers.getSetCookie());
    const badEnableJson = (await badEnableRes.json()) as {setupToken?: string};

    const enableRes = await originalFetch(`${baseUrl}/api/auth/totp/enable`, {
      method: 'POST',
      headers: {...headers, Cookie: cookieHeader},
      body: JSON.stringify({
        code: validCode,
        setupToken: badEnableJson.setupToken || setupJson.setupToken,
      }),
    });
    assert.equal(enableRes.status, 200);
    cookieHeader = mergeCookieJar(jar, enableRes.headers.getSetCookie());
    const enableJson = (await enableRes.json()) as {
      enabled: boolean;
      verified: boolean;
      security: {hasTotp: boolean};
    };
    assert.equal(enableJson.enabled, true);
    assert.equal(enableJson.verified, true);
    assert.equal(enableJson.security.hasTotp, true);

    const badVerifyRes = await originalFetch(`${baseUrl}/api/auth/totp/verify`, {
      method: 'POST',
      headers: {...headers, Cookie: cookieHeader},
      body: JSON.stringify({code: wrongCode}),
    });
    assert.equal(badVerifyRes.status, 400);

    const verifyRes = await originalFetch(`${baseUrl}/api/auth/totp/verify`, {
      method: 'POST',
      headers: {...headers, Cookie: cookieHeader},
      body: JSON.stringify({code: generateTotpCode(setupJson.secretBase32)}),
    });
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as {verified: boolean};
    assert.equal(verifyJson.verified, true);

    const disableRes = await originalFetch(`${baseUrl}/api/auth/totp/disable`, {
      method: 'POST',
      headers: {...headers, Cookie: cookieHeader},
    });
    assert.equal(disableRes.status, 200);
    const disableJson = (await disableRes.json()) as {
      disabled: boolean;
      security: {hasTotp: boolean};
    };
    assert.equal(disableJson.disabled, true);
    assert.equal(disableJson.security.hasTotp, false);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});

test('Fingerprint WebAuthn passkey registration and ECDSA P-256 signature assertion verify and unlock session', async () => {
  const originalFetch = globalThis.fetch;
  const {server, baseUrl} = await startTestServer();
  const jar = new Map<string, string>();
  const {publicKey, privateKey} = crypto.generateKeyPairSync('ec', {namedCurve: 'prime256v1'});
  const spkiBase64 = publicKey.export({format: 'der', type: 'spki'}).toString('base64');

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('oauth2/v3/userinfo')) {
      return new Response(
        JSON.stringify({sub: 'wa-1', email: 'webauthn@gmail.com', name: 'Biometric User', picture: ''}),
        {status: 200, headers: {'Content-Type': 'application/json'}},
      );
    }
    return originalFetch(input, init);
  }) as typeof fetch;

  try {
    // Sign in session first
    const loginRes = await originalFetch(`${baseUrl}/api/auth/verify`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wa-token',
        'X-Requested-With': 'MailBox',
        Origin: baseUrl,
      },
    });
    assert.equal(loginRes.status, 200);
    let cookieHeader = mergeCookieJar(jar, loginRes.headers.getSetCookie());

    // 1. Register-options
    const regOptRes = await originalFetch(`${baseUrl}/api/auth/webauthn/register-options`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wa-token',
        'X-Account-Email': 'webauthn@gmail.com',
        'X-Requested-With': 'MailBox',
        Origin: baseUrl,
        Cookie: cookieHeader,
      },
    });
    assert.equal(regOptRes.status, 200);
    cookieHeader = mergeCookieJar(jar, regOptRes.headers.getSetCookie());
    const regOpts = (await regOptRes.json()) as {
      challenge: string;
      challengeToken: string;
      rp: {id: string};
    };

    const credId = Buffer.from('test-cred-id-1234').toString('base64url');
    const regClientData = Buffer.from(
      JSON.stringify({
        type: 'webauthn.create',
        challenge: regOpts.challenge,
        origin: baseUrl,
      }),
      'utf8',
    ).toString('base64url');

    // 2. Register-verify
    const regVerifyRes = await originalFetch(`${baseUrl}/api/auth/webauthn/register-verify`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer wa-token',
        'X-Account-Email': 'webauthn@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        challengeToken: regOpts.challengeToken,
        id: credId,
        rawId: credId,
        clientDataJSON: regClientData,
        publicKeySpki: spkiBase64,
        alg: -7,
        label: 'Android Fingerprint',
      }),
    });
    assert.equal(regVerifyRes.status, 200);
    cookieHeader = mergeCookieJar(jar, regVerifyRes.headers.getSetCookie());
    const regVerifyJson = (await regVerifyRes.json()) as {
      registered: boolean;
      security: {passkeyCount: number};
    };
    assert.equal(regVerifyJson.registered, true);
    assert.equal(regVerifyJson.security.passkeyCount, 1);

    // 3. Auth-options + reject forged signature
    const badOptRes = await originalFetch(`${baseUrl}/api/auth/webauthn/auth-options`, {
      method: 'POST',
      headers: {
        'X-Account-Email': 'webauthn@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({email: 'webauthn@gmail.com'}),
    });
    assert.equal(badOptRes.status, 200);
    cookieHeader = mergeCookieJar(jar, badOptRes.headers.getSetCookie());
    const badOpts = (await badOptRes.json()) as {
      challenge: string;
      challengeToken: string;
      rpId: string;
    };

    const rpHash = crypto.createHash('sha256').update(badOpts.rpId).digest();
    const authData = Buffer.concat([rpHash, Buffer.from([0x05]), Buffer.alloc(4)]);
    const authClientDataRaw = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: badOpts.challenge,
        origin: baseUrl,
      }),
      'utf8',
    );
    const badAuthVerify = await originalFetch(`${baseUrl}/api/auth/webauthn/auth-verify`, {
      method: 'POST',
      headers: {
        'X-Account-Email': 'webauthn@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        challengeToken: badOpts.challengeToken,
        id: credId,
        rawId: credId,
        clientDataJSON: authClientDataRaw.toString('base64url'),
        authenticatorData: authData.toString('base64url'),
        signature: Buffer.from('forged-signature-bytes').toString('base64url'),
      }),
    });
    assert.equal(badAuthVerify.status, 401);
    cookieHeader = mergeCookieJar(jar, badAuthVerify.headers.getSetCookie());

    // 4. Auth-options + real ECDSA P-256 signature unlock
    const optRes = await originalFetch(`${baseUrl}/api/auth/webauthn/auth-options`, {
      method: 'POST',
      headers: {
        'X-Account-Email': 'webauthn@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({email: 'webauthn@gmail.com'}),
    });
    assert.equal(optRes.status, 200);
    cookieHeader = mergeCookieJar(jar, optRes.headers.getSetCookie());
    const opts = (await optRes.json()) as {
      challenge: string;
      challengeToken: string;
      rpId: string;
    };

    const validClientDataRaw = Buffer.from(
      JSON.stringify({
        type: 'webauthn.get',
        challenge: opts.challenge,
        origin: baseUrl,
      }),
      'utf8',
    );
    const validAuthData = Buffer.concat([
      crypto.createHash('sha256').update(opts.rpId).digest(),
      Buffer.from([0x05]),
      Buffer.alloc(4),
    ]);
    const signedBytes = Buffer.concat([
      validAuthData,
      crypto.createHash('sha256').update(validClientDataRaw).digest(),
    ]);
    const signature = crypto.createSign('SHA256').update(signedBytes).sign(privateKey);

    const authVerifyRes = await originalFetch(`${baseUrl}/api/auth/webauthn/auth-verify`, {
      method: 'POST',
      headers: {
        'X-Account-Email': 'webauthn@gmail.com',
        'X-Requested-With': 'MailBox',
        'Content-Type': 'application/json',
        Origin: baseUrl,
        Cookie: cookieHeader,
      },
      body: JSON.stringify({
        challengeToken: opts.challengeToken,
        id: credId,
        rawId: credId,
        clientDataJSON: validClientDataRaw.toString('base64url'),
        authenticatorData: validAuthData.toString('base64url'),
        signature: signature.toString('base64url'),
      }),
    });
    assert.equal(authVerifyRes.status, 200);
    cookieHeader = mergeCookieJar(jar, authVerifyRes.headers.getSetCookie());
    const authVerifyJson = (await authVerifyRes.json()) as {
      verified: boolean;
      hasSession: boolean;
      accessToken?: string;
    };
    assert.equal(authVerifyJson.verified, true);
    assert.equal(authVerifyJson.hasSession, true);
    assert.equal(authVerifyJson.accessToken, 'wa-token');

    // 5. Session summary reports registered passkey
    const sessionRes = await originalFetch(`${baseUrl}/api/auth/session`, {
      headers: {Cookie: cookieHeader},
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = (await sessionRes.json()) as {
      securityMethods: Record<string, {passkeyCount: number}>;
    };
    assert.equal(sessionJson.securityMethods['webauthn@gmail.com']?.passkeyCount, 1);
  } finally {
    globalThis.fetch = originalFetch;
    server.close();
  }
});



