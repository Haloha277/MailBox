import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {Router} from 'express';
import {z} from 'zod';
import {SYSTEM_LABEL_QUERY_MAP} from '../../shared/constants/mail.ts';
import type {SystemDestination} from '../../shared/types/mail.ts';
import {GmailApiError, gmailFetch} from '../gmail/gmailClient.ts';
import {
  type GmailRawMessage,
  buildRawMimeMessage,
  parseGmailMessage,
} from '../gmail/mime.ts';
import {
  createRateLimiter,
  sanitizeHeaderValue,
  validateRecipientList,
} from '../security/validation.ts';
import {
  type McpAuthContext,
  authenticateMcpBearer,
  buildWwwAuthenticateHeader,
} from './mcpAuth.ts';

function stripHtmlTagsForMcp(html: string): string {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function formatToolError(err: unknown) {
  const message =
    err instanceof GmailApiError
      ? `Gmail API error (${err.statusCode}): ${err.message}`
      : err instanceof Error
        ? err.message
        : 'Unexpected MailBox MCP error.';
  return {
    isError: true,
    content: [{type: 'text' as const, text: message}],
  };
}

function formatToolJson(payload: unknown) {
  return {
    content: [{type: 'text' as const, text: JSON.stringify(payload, null, 2)}],
  };
}

export function createMailBoxMcpServer(auth: McpAuthContext): McpServer {
  const server = new McpServer(
    {
      name: 'MailBox Gmail MCP Server',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.registerTool(
    'mailbox_get_profile',
    {
      title: 'Get MailBox Profile & Unread Summary',
      description:
        'Retrieve the authenticated user Gmail address, total messages count, historyId, and unread counts for Primary and Inbox.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const token = await auth.getGoogleAccessToken();
        const [profile, primaryLabel, inboxLabel] = await Promise.all([
          gmailFetch<{
            emailAddress: string;
            messagesTotal: number;
            threadsTotal: number;
            historyId: string;
          }>(token, '/profile'),
          gmailFetch<{threadsUnread?: number; messagesUnread?: number}>(
            token,
            '/labels/CATEGORY_PERSONAL',
          ).catch(() => ({threadsUnread: 0, messagesUnread: 0})),
          gmailFetch<{threadsUnread?: number; messagesUnread?: number}>(
            token,
            '/labels/INBOX',
          ).catch(() => ({threadsUnread: 0, messagesUnread: 0})),
        ]);

        return formatToolJson({
          email: profile.emailAddress,
          name: auth.name,
          messagesTotal: profile.messagesTotal,
          threadsTotal: profile.threadsTotal,
          historyId: profile.historyId,
          primaryUnread: primaryLabel.threadsUnread ?? primaryLabel.messagesUnread ?? 0,
          inboxUnread: inboxLabel.threadsUnread ?? inboxLabel.messagesUnread ?? 0,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_list_labels',
    {
      title: 'List Gmail Labels',
      description:
        'List all Gmail system and custom user labels along with unread and total counts.',
      inputSchema: {},
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async () => {
      try {
        const token = await auth.getGoogleAccessToken();
        const listRes = await gmailFetch<{
          labels?: Array<{id: string; name: string; type?: string}>;
        }>(token, '/labels');
        const labels = (listRes.labels || []).map((l) => ({
          id: l.id,
          name: l.name,
          type: l.type || 'system',
        }));
        return formatToolJson({count: labels.length, labels});
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_list_messages',
    {
      title: 'List Emails in MailBox Folder or Label',
      description:
        'List recent emails from a MailBox folder (PRIMARY, ALL, SENT, STARRED, IMPORTANT, DRAFTS, UPDATES, PROMOTIONS, SOCIAL, FORUMS, SPAM, TRASH, or LABEL:<id>). PRIMARY includes all non-spam, non-trash mail so newly arrived emails are always visible.',
      inputSchema: {
        destination: z
          .string()
          .optional()
          .default('PRIMARY')
          .describe(
            'Folder name: PRIMARY, ALL, SENT, STARRED, IMPORTANT, DRAFTS, UPDATES, PROMOTIONS, SOCIAL, FORUMS, SPAM, TRASH, or LABEL:<labelId>',
          ),
        maxResults: z
          .number()
          .int()
          .min(1)
          .max(30)
          .optional()
          .default(15)
          .describe('Maximum number of threads/messages to fetch (1-30).'),
        pageToken: z
          .string()
          .optional()
          .describe('Optional Gmail nextPageToken for pagination.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({destination, maxResults, pageToken}) => {
      try {
        const token = await auth.getGoogleAccessToken();
        const dest = (destination || 'PRIMARY').trim();
        const limit = Math.min(Math.max(maxResults || 15, 1), 30);

        if (dest === 'DRAFTS') {
          const qs = new URLSearchParams({maxResults: String(limit)});
          if (pageToken) qs.set('pageToken', pageToken);
          const draftsList = await gmailFetch<{
            drafts?: Array<{id: string}>;
            nextPageToken?: string;
          }>(token, `/drafts?${qs.toString()}`);

          const items = await Promise.all(
            (draftsList.drafts || []).map(async (d) => {
              const fullDraft = await gmailFetch<{id: string; message: GmailRawMessage}>(
                token,
                `/drafts/${encodeURIComponent(d.id)}?format=full`,
              );
              const parsed = parseGmailMessage(fullDraft.message, fullDraft.id);
              return {
                id: parsed.id,
                threadId: parsed.threadId,
                draftId: parsed.draftId,
                subject: parsed.subject,
                from: parsed.from,
                to: parsed.to,
                date: parsed.date,
                snippet: parsed.snippet,
              };
            }),
          );
          return formatToolJson({
            destination: dest,
            count: items.length,
            nextPageToken: draftsList.nextPageToken,
            messages: items,
          });
        }

        const qs = new URLSearchParams({maxResults: String(limit)});
        if (pageToken) qs.set('pageToken', pageToken);

        if (dest.startsWith('LABEL:')) {
          qs.append('labelIds', dest.slice('LABEL:'.length));
        } else {
          const mapping = SYSTEM_LABEL_QUERY_MAP[dest as SystemDestination] || SYSTEM_LABEL_QUERY_MAP.PRIMARY;
          if (mapping.labelIds) {
            for (const lbl of mapping.labelIds) qs.append('labelIds', lbl);
          }
          if (mapping.q) qs.set('q', mapping.q);
        }

        const listRes = await gmailFetch<{
          messages?: Array<{id: string; threadId: string}>;
          nextPageToken?: string;
        }>(token, `/messages?${qs.toString()}`);

        const refs = listRes.messages || [];
        const items = await Promise.all(
          refs.map(async (r) => {
            const raw = await gmailFetch<GmailRawMessage>(
              token,
              `/messages/${encodeURIComponent(r.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            );
            const parsed = parseGmailMessage(raw);
            return {
              id: parsed.id,
              threadId: parsed.threadId,
              subject: parsed.subject,
              from: parsed.from,
              to: parsed.to,
              date: parsed.date,
              snippet: parsed.snippet,
              isUnread: parsed.isUnread,
              isStarred: parsed.isStarred,
              labelIds: parsed.labelIds,
            };
          }),
        );

        return formatToolJson({
          destination: dest,
          count: items.length,
          nextPageToken: listRes.nextPageToken,
          messages: items,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_search_messages',
    {
      title: 'Search Gmail Messages',
      description:
        'Search emails using Gmail query operators such as from:, to:, subject:, is:unread, has:attachment, newer_than:7d, or free text.',
      inputSchema: {
        query: z
          .string()
          .min(1)
          .max(500)
          .describe('Gmail search query (e.g. "from:boss@company.com is:unread" or "invoice").'),
        maxResults: z.number().int().min(1).max(30).optional().default(15),
        pageToken: z.string().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({query, maxResults, pageToken}) => {
      try {
        const token = await auth.getGoogleAccessToken();
        const qs = new URLSearchParams({
          q: query.trim(),
          maxResults: String(Math.min(Math.max(maxResults || 15, 1), 30)),
        });
        if (pageToken) qs.set('pageToken', pageToken);

        const listRes = await gmailFetch<{
          messages?: Array<{id: string; threadId: string}>;
          nextPageToken?: string;
        }>(token, `/messages?${qs.toString()}`);

        const items = await Promise.all(
          (listRes.messages || []).map(async (r) => {
            const raw = await gmailFetch<GmailRawMessage>(
              token,
              `/messages/${encodeURIComponent(r.id)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`,
            );
            const parsed = parseGmailMessage(raw);
            return {
              id: parsed.id,
              threadId: parsed.threadId,
              subject: parsed.subject,
              from: parsed.from,
              to: parsed.to,
              date: parsed.date,
              snippet: parsed.snippet,
              isUnread: parsed.isUnread,
              isStarred: parsed.isStarred,
            };
          }),
        );

        return formatToolJson({
          query: query.trim(),
          count: items.length,
          nextPageToken: listRes.nextPageToken,
          messages: items,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_get_thread',
    {
      title: 'Read Full Email Thread',
      description:
        'Read every message inside a Gmail thread by threadId, including sender, recipients, date, clean readable text body, and attachment metadata.',
      inputSchema: {
        threadId: z.string().min(1).describe('Gmail threadId to retrieve.'),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({threadId}) => {
      try {
        const token = await auth.getGoogleAccessToken();
        const rawThread = await gmailFetch<{
          id: string;
          historyId?: string;
          messages?: GmailRawMessage[];
        }>(token, `/threads/${encodeURIComponent(threadId.trim())}?format=full`);

        const messages = (rawThread.messages || []).map((m) => {
          const parsed = parseGmailMessage(m);
          return {
            id: parsed.id,
            threadId: parsed.threadId,
            subject: parsed.subject,
            from: parsed.from,
            to: parsed.to,
            cc: parsed.cc,
            date: parsed.date,
            isUnread: parsed.isUnread,
            isStarred: parsed.isStarred,
            bodyText: parsed.textBody || stripHtmlTagsForMcp(parsed.htmlBody) || parsed.snippet,
            attachments: parsed.attachments.map((a) => ({
              filename: a.filename,
              mimeType: a.mimeType,
              size: a.size,
              inline: a.inline,
            })),
          };
        });

        return formatToolJson({
          threadId: rawThread.id,
          messageCount: messages.length,
          messages,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_create_draft',
    {
      title: 'Create Gmail Draft',
      description:
        'Save a new draft email in the user Gmail Drafts folder without sending it.',
      inputSchema: {
        to: z.string().optional().default('').describe('Comma-separated recipient email(s).'),
        cc: z.string().optional().describe('Comma-separated CC email(s).'),
        bcc: z.string().optional().describe('Comma-separated BCC email(s).'),
        subject: z.string().max(500).describe('Email subject line.'),
        body: z.string().describe('Email body text (or HTML if isHtml is true).'),
        isHtml: z.boolean().optional().default(false),
        threadId: z.string().optional().describe('Optional threadId to attach draft as a reply.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({to, cc, bcc, subject, body, isHtml, threadId}) => {
      try {
        if (to) {
          const toCheck = validateRecipientList(to, false);
          if (!toCheck.valid) return formatToolError(new Error(toCheck.error));
        }
        const ccCheck = validateRecipientList(cc, false);
        if (!ccCheck.valid) return formatToolError(new Error(ccCheck.error));
        const bccCheck = validateRecipientList(bcc, false);
        if (!bccCheck.valid) return formatToolError(new Error(bccCheck.error));

        const token = await auth.getGoogleAccessToken();
        const htmlBody = isHtml ? body : body.replace(/\n/g, '<br/>');
        const raw = buildRawMimeMessage({
          fromEmail: auth.email,
          fromName: auth.name,
          to: to || '',
          cc,
          bcc,
          subject: subject || '',
          htmlBody,
          textBody: isHtml ? stripHtmlTagsForMcp(body) : body,
        });

        const draft = await gmailFetch<{id: string; message: {id: string; threadId: string}}>(
          token,
          '/drafts',
          {
            method: 'POST',
            body: JSON.stringify({
              message: {
                raw,
                ...(threadId ? {threadId} : {}),
              },
            }),
          },
        );

        return formatToolJson({
          created: true,
          draftId: draft.id,
          messageId: draft.message?.id,
          threadId: draft.message?.threadId,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_send_email',
    {
      title: 'Send Email via Gmail',
      description:
        'Send a real email from the authenticated MailBox Gmail account. Only call this when the user explicitly requests sending an email.',
      inputSchema: {
        to: z.string().min(3).describe('Comma-separated recipient email(s).'),
        cc: z.string().optional().describe('Comma-separated CC email(s).'),
        bcc: z.string().optional().describe('Comma-separated BCC email(s).'),
        subject: z.string().min(1).max(500).describe('Email subject line.'),
        body: z.string().min(1).describe('Email body text (or HTML if isHtml is true).'),
        isHtml: z.boolean().optional().default(false),
        threadId: z.string().optional().describe('Optional threadId to reply within an existing thread.'),
        draftId: z.string().optional().describe('Optional draftId to delete after sending.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({to, cc, bcc, subject, body, isHtml, threadId, draftId}) => {
      try {
        const toCheck = validateRecipientList(to, true);
        if (!toCheck.valid) return formatToolError(new Error(toCheck.error));
        const ccCheck = validateRecipientList(cc, false);
        if (!ccCheck.valid) return formatToolError(new Error(ccCheck.error));
        const bccCheck = validateRecipientList(bcc, false);
        if (!bccCheck.valid) return formatToolError(new Error(bccCheck.error));

        const token = await auth.getGoogleAccessToken();
        const htmlBody = isHtml ? body : body.replace(/\n/g, '<br/>');
        const raw = buildRawMimeMessage({
          fromEmail: auth.email,
          fromName: auth.name,
          to,
          cc,
          bcc,
          subject,
          htmlBody,
          textBody: isHtml ? stripHtmlTagsForMcp(body) : body,
        });

        const sent = await gmailFetch<{id: string; threadId: string; labelIds?: string[]}>(
          token,
          '/messages/send',
          {
            method: 'POST',
            body: JSON.stringify({
              raw,
              ...(threadId ? {threadId} : {}),
            }),
          },
        );

        if (draftId) {
          await gmailFetch(token, `/drafts/${encodeURIComponent(draftId)}`, {
            method: 'DELETE',
          }).catch(() => undefined);
        }

        return formatToolJson({
          sent: true,
          id: sent.id,
          threadId: sent.threadId,
          from: auth.email,
          to,
          subject,
        });
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_modify_messages',
    {
      title: 'Organize or Update Gmail Messages',
      description:
        'Apply actions to one or more Gmail message IDs: MARK_READ, MARK_UNREAD, STAR, UNSTAR, ARCHIVE, TRASH, UNTRASH, SPAM, NOT_SPAM.',
      inputSchema: {
        action: z.enum([
          'MARK_READ',
          'MARK_UNREAD',
          'STAR',
          'UNSTAR',
          'ARCHIVE',
          'TRASH',
          'UNTRASH',
          'SPAM',
          'NOT_SPAM',
        ]),
        messageIds: z
          .array(z.string().min(1))
          .min(1)
          .max(50)
          .describe('List of Gmail message IDs (not threadIds) to update.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({action, messageIds}) => {
      try {
        const token = await auth.getGoogleAccessToken();
        if (action === 'TRASH') {
          await Promise.all(
            messageIds.map((id) =>
              gmailFetch(token, `/messages/${encodeURIComponent(id)}/trash`, {method: 'POST'}),
            ),
          );
          return formatToolJson({ok: true, action, count: messageIds.length});
        }
        if (action === 'UNTRASH') {
          await Promise.all(
            messageIds.map((id) =>
              gmailFetch(token, `/messages/${encodeURIComponent(id)}/untrash`, {method: 'POST'}),
            ),
          );
          return formatToolJson({ok: true, action, count: messageIds.length});
        }

        const addLabelIds: string[] = [];
        const removeLabelIds: string[] = [];
        switch (action) {
          case 'MARK_READ':
            removeLabelIds.push('UNREAD');
            break;
          case 'MARK_UNREAD':
            addLabelIds.push('UNREAD');
            break;
          case 'STAR':
            addLabelIds.push('STARRED');
            break;
          case 'UNSTAR':
            removeLabelIds.push('STARRED');
            break;
          case 'ARCHIVE':
            removeLabelIds.push('INBOX');
            break;
          case 'SPAM':
            addLabelIds.push('SPAM');
            removeLabelIds.push('INBOX');
            break;
          case 'NOT_SPAM':
            removeLabelIds.push('SPAM');
            addLabelIds.push('INBOX');
            break;
        }

        await gmailFetch(token, '/messages/batchModify', {
          method: 'POST',
          body: JSON.stringify({ids: messageIds, addLabelIds, removeLabelIds}),
        });

        return formatToolJson({ok: true, action, count: messageIds.length});
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  server.registerTool(
    'mailbox_create_label',
    {
      title: 'Create Gmail Label',
      description: 'Create a new custom Gmail label in the user mailbox.',
      inputSchema: {
        name: z.string().min(1).max(64).describe('Label name (1-64 characters).'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({name}) => {
      try {
        const cleanName = sanitizeHeaderValue(name);
        if (!cleanName || cleanName.length > 64) {
          return formatToolError(new Error('Label name must be between 1 and 64 characters.'));
        }
        const token = await auth.getGoogleAccessToken();
        const created = await gmailFetch<{id: string; name: string}>(token, '/labels', {
          method: 'POST',
          body: JSON.stringify({
            name: cleanName,
            labelListVisibility: 'labelShow',
            messageListVisibility: 'show',
          }),
        });
        return formatToolJson({created: true, label: created});
      } catch (err) {
        return formatToolError(err);
      }
    },
  );

  return server;
}

export const mcpRouter = Router();

const mcpRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 120,
});

mcpRouter.use(mcpRateLimiter);

mcpRouter.post('/', async (req, res) => {
  let auth: McpAuthContext;
  try {
    auth = await authenticateMcpBearer(req);
  } catch (err) {
    res.setHeader('WWW-Authenticate', buildWwwAuthenticateHeader(req));
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: err instanceof Error ? err.message : 'Unauthorized',
      },
      id: null,
    });
    return;
  }

  const server = createMailBoxMcpServer(auth);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on('close', () => {
    void transport.close().catch(() => undefined);
    void server.close().catch(() => undefined);
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : 'Internal MCP server error',
        },
        id: null,
      });
    }
  }
});

mcpRouter.get('/', async (req, res) => {
  try {
    await authenticateMcpBearer(req);
  } catch (err) {
    res.setHeader('WWW-Authenticate', buildWwwAuthenticateHeader(req));
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: err instanceof Error ? err.message : 'Unauthorized',
      },
      id: null,
    });
    return;
  }

  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Method not allowed in stateless Streamable HTTP mode. Use POST /mcp.',
    },
    id: null,
  });
});

mcpRouter.delete('/', async (req, res) => {
  try {
    await authenticateMcpBearer(req);
  } catch (err) {
    res.setHeader('WWW-Authenticate', buildWwwAuthenticateHeader(req));
    res.status(401).json({
      jsonrpc: '2.0',
      error: {
        code: -32001,
        message: err instanceof Error ? err.message : 'Unauthorized',
      },
      id: null,
    });
    return;
  }

  res.status(405).json({
    jsonrpc: '2.0',
    error: {
      code: -32000,
      message: 'Session termination is not required in stateless Streamable HTTP mode.',
    },
    id: null,
  });
});
