import {Router} from 'express';
import {SYSTEM_LABEL_QUERY_MAP} from '../../shared/constants/mail.ts';
import type {
  BulkActionType,
  CategorySummary,
  ComposePayload,
  GmailLabel,
  MailDestination,
  SystemDestination,
  ThreadListItem,
} from '../../shared/types/mail.ts';
import {
  type AuthenticatedRequest,
  requireAccountAuth,
} from '../auth/verifyAccountToken.ts';
import {GmailApiError, gmailFetch} from '../gmail/gmailClient.ts';
import {
  type GmailMessagePart,
  type GmailRawMessage,
  buildRawMimeMessage,
  embedInlineCidData,
  extractInlineCidReferences,
  parseGmailMessage,
} from '../gmail/mime.ts';
import {
  sanitizeHeaderValue,
  validateAttachments,
  validateRecipientList,
} from '../security/validation.ts';

export const gmailRouter = Router();

gmailRouter.use(requireAccountAuth);

function hasNonInlineAttachment(part?: GmailMessagePart): boolean {
  if (!part) return false;
  if (part.filename && part.filename.trim().length > 0) {
    const headers = part.headers || [];
    const disp = headers.find((h) => h.name.toLowerCase() === 'content-disposition')?.value || '';
    if (!disp.toLowerCase().startsWith('inline')) {
      return true;
    }
  }
  if (Array.isArray(part.parts)) {
    return part.parts.some((p) => hasNonInlineAttachment(p));
  }
  return false;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let index = 0;
  async function run() {
    while (index < items.length) {
      const current = index++;
      results[current] = await worker(items[current]);
    }
  }
  const runners = Array.from({length: Math.min(concurrency, items.length)}, () => run());
  await Promise.all(runners);
  return results;
}

function handleGmailRouteError(res: import('express').Response, error: unknown) {
  if (error instanceof GmailApiError) {
    res.status(error.statusCode).json({
      error: error.message,
      code: error.code,
    });
    return;
  }
  const err = error as Error;
  res.status(500).json({
    error: err.message || 'Unexpected server error while communicating with Gmail.',
    code: 'INTERNAL_ERROR',
  });
}

function toThreadListItem(raw: GmailRawMessage, draftId?: string): ThreadListItem {
  const parsed = parseGmailMessage(raw, draftId);
  return {
    id: parsed.id,
    threadId: parsed.threadId,
    draftId,
    labelIds: parsed.labelIds,
    snippet: parsed.snippet,
    subject: parsed.subject,
    from: parsed.from,
    to: parsed.to,
    date: parsed.date,
    internalDate: parsed.internalDate,
    isUnread: parsed.isUnread,
    isStarred: parsed.isStarred,
    hasAttachments: parsed.hasAttachments || hasNonInlineAttachment(raw.payload),
    messageCount: 1,
  };
}

async function fetchCategorySummaries(accessToken: string): Promise<CategorySummary[]> {
  const categories: Array<{category: CategorySummary['category']; labelId: string}> = [
    {category: 'UPDATES', labelId: 'CATEGORY_UPDATES'},
    {category: 'PROMOTIONS', labelId: 'CATEGORY_PROMOTIONS'},
    {category: 'SOCIAL', labelId: 'CATEGORY_SOCIAL'},
    {category: 'FORUMS', labelId: 'CATEGORY_FORUMS'},
  ];

  const settled = await Promise.allSettled(
    categories.map(async (cat) => {
      const labelInfo = await gmailFetch<{
        id: string;
        threadsUnread?: number;
        messagesUnread?: number;
      }>(accessToken, `/labels/${cat.labelId}`);

      const unreadCount = labelInfo.threadsUnread ?? labelInfo.messagesUnread ?? 0;
      if (unreadCount <= 0) return null;

      const listRes = await gmailFetch<{messages?: Array<{id: string}>}>(
        accessToken,
        `/messages?maxResults=1&labelIds=INBOX&labelIds=${cat.labelId}`,
      );
      let previewText = '';
      const latestId = listRes.messages?.[0]?.id;
      if (latestId) {
        const msg = await gmailFetch<GmailRawMessage>(
          accessToken,
          `/messages/${latestId}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`,
        );
        const parsed = parseGmailMessage(msg);
        previewText = `${parsed.from.name} — ${parsed.subject}`;
      }
      return {
        category: cat.category,
        labelId: cat.labelId,
        unreadCount,
        previewText,
      } satisfies CategorySummary;
    }),
  );

  return settled
    .filter(
      (r): r is PromiseFulfilledResult<CategorySummary | null> =>
        r.status === 'fulfilled' && r.value !== null,
    )
    .map((r) => r.value as CategorySummary);
}

gmailRouter.get('/messages', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const destination = (String(req.query.destination || 'PRIMARY')) as MailDestination;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const pageToken = typeof req.query.pageToken === 'string' ? req.query.pageToken.trim() : '';
    const maxResults = Math.min(Math.max(Number(req.query.maxResults) || 25, 1), 50);

    // Drafts use the official Drafts API so draftId is always available
    if (destination === 'DRAFTS' && !q) {
      const draftQuery = new URLSearchParams({maxResults: String(maxResults)});
      if (pageToken) draftQuery.set('pageToken', pageToken);
      const draftsList = await gmailFetch<{
        drafts?: Array<{id: string; message: {id: string; threadId: string}}>;
        nextPageToken?: string;
        resultSizeEstimate?: number;
      }>(token, `/drafts?${draftQuery.toString()}`);

      const draftRefs = draftsList.drafts || [];
      const items = await mapWithConcurrency(draftRefs, 8, async (d) => {
        const fullDraft = await gmailFetch<{id: string; message: GmailRawMessage}>(
          token,
          `/drafts/${encodeURIComponent(d.id)}?format=full`,
        );
        return toThreadListItem(fullDraft.message, fullDraft.id);
      });

      res.json({
        messages: items,
        nextPageToken: draftsList.nextPageToken,
        resultSizeEstimate: draftsList.resultSizeEstimate || items.length,
      });
      return;
    }

    const params = new URLSearchParams({maxResults: String(maxResults)});
    if (pageToken) params.set('pageToken', pageToken);

    if (q) {
      params.set('q', q);
    } else if (destination.startsWith('LABEL:')) {
      const labelId = destination.slice('LABEL:'.length);
      params.append('labelIds', labelId);
    } else {
      const mapping = SYSTEM_LABEL_QUERY_MAP[destination as SystemDestination];
      if (mapping?.labelIds) {
        for (const lbl of mapping.labelIds) {
          params.append('labelIds', lbl);
        }
      }
      if (mapping?.q) {
        params.set('q', mapping.q);
      }
    }

    const listData = await gmailFetch<{
      messages?: Array<{id: string; threadId: string}>;
      nextPageToken?: string;
      resultSizeEstimate?: number;
    }>(token, `/messages?${params.toString()}`);

    const refs = listData.messages || [];
    const detailed = await mapWithConcurrency(refs, 8, async (ref) => {
      const msg = await gmailFetch<GmailRawMessage>(
        token,
        `/messages/${encodeURIComponent(ref.id)}?format=full`,
      );
      return toThreadListItem(msg);
    });

    // Deduplicate by threadId keeping the newest message per thread for clean Inbox rows
    const threadMap = new Map<string, ThreadListItem>();
    for (const item of detailed) {
      const existing = threadMap.get(item.threadId);
      if (!existing) {
        threadMap.set(item.threadId, item);
      } else {
        existing.messageCount += 1;
        if (item.internalDate > existing.internalDate) {
          threadMap.set(item.threadId, {
            ...item,
            messageCount: existing.messageCount,
            isUnread: existing.isUnread || item.isUnread,
            isStarred: existing.isStarred || item.isStarred,
          });
        } else {
          existing.isUnread = existing.isUnread || item.isUnread;
          existing.isStarred = existing.isStarred || item.isStarred;
        }
      }
    }

    const messages = Array.from(threadMap.values()).sort(
      (a, b) => b.internalDate - a.internalDate,
    );

    let categorySummaries: CategorySummary[] | undefined;
    if (destination === 'PRIMARY' && !q && !pageToken) {
      categorySummaries = await fetchCategorySummaries(token);
    }

    res.json({
      messages,
      nextPageToken: listData.nextPageToken,
      resultSizeEstimate: listData.resultSizeEstimate || messages.length,
      categorySummaries,
    });
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

async function resolveMessageInlineImages(
  accessToken: string,
  raw: GmailRawMessage,
  parsed: ReturnType<typeof parseGmailMessage>,
) {
  if (!parsed.htmlBody || !parsed.htmlBody.includes('cid:')) {
    return parsed;
  }
  const refs = extractInlineCidReferences(raw.payload).filter(
    (r) => r.size <= 5 * 1024 * 1024,
  );
  if (refs.length === 0) return parsed;

  const cidMap = new Map<string, {mimeType: string; data: string}>();
  await mapWithConcurrency(refs.slice(0, 12), 4, async (ref) => {
    try {
      const att = await gmailFetch<{data?: string}>(
        accessToken,
        `/messages/${encodeURIComponent(raw.id)}/attachments/${encodeURIComponent(ref.attachmentId)}`,
      );
      if (att.data) {
        const stdBase64 = att.data.replace(/-/g, '+').replace(/_/g, '/');
        cidMap.set(ref.cid, {mimeType: ref.mimeType, data: stdBase64});
      }
    } catch {
      // Non-blocking fallback
    }
  });

  if (cidMap.size > 0) {
    parsed.htmlBody = embedInlineCidData(parsed.htmlBody, cidMap);
  }
  return parsed;
}

gmailRouter.get('/threads/:threadId', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const threadId = String(req.params.threadId || '').trim();
    if (!threadId) {
      res.status(400).json({error: 'Thread ID is required.', code: 'MISSING_THREAD_ID'});
      return;
    }

    const rawThread = await gmailFetch<{
      id: string;
      historyId?: string;
      messages?: GmailRawMessage[];
    }>(token, `/threads/${encodeURIComponent(threadId)}?format=full`);

    const messages = await Promise.all(
      (rawThread.messages || []).map((m) =>
        resolveMessageInlineImages(token, m, parseGmailMessage(m)),
      ),
    );
    res.json({
      id: rawThread.id,
      historyId: rawThread.historyId,
      messages,
    });
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.get(
  '/messages/:messageId/attachments/:attachmentId',
  async (req: AuthenticatedRequest, res) => {
    try {
      const token = req.accessToken!;
      const messageId = String(req.params.messageId || '').trim();
      const attachmentId = String(req.params.attachmentId || '').trim();
      const filename = sanitizeHeaderValue(String(req.query.filename || 'attachment'));
      const mimeType = sanitizeHeaderValue(
        String(req.query.mimeType || 'application/octet-stream'),
      );

      const data = await gmailFetch<{data?: string; size?: number}>(
        token,
        `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
      );

      if (!data.data) {
        res.status(404).json({error: 'Attachment data not found.', code: 'ATTACHMENT_NOT_FOUND'});
        return;
      }

      const b64 = data.data.replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const buffer = Buffer.from(padded, 'base64');

      res.setHeader('Content-Type', mimeType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename.replace(/"/g, "'")}"`,
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (error) {
      handleGmailRouteError(res, error);
    }
  },
);

gmailRouter.get('/labels', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const listRes = await gmailFetch<{labels?: GmailLabel[]}>(token, '/labels');
    const labels = listRes.labels || [];

    const keySystemIds = new Set([
      'INBOX',
      'STARRED',
      'IMPORTANT',
      'SENT',
      'DRAFT',
      'SPAM',
      'TRASH',
      'CATEGORY_PERSONAL',
      'CATEGORY_PROMOTIONS',
      'CATEGORY_SOCIAL',
      'CATEGORY_UPDATES',
      'CATEGORY_FORUMS',
    ]);

    const targets = labels.filter((l) => l.type === 'user' || keySystemIds.has(l.id));
    const enriched = await mapWithConcurrency(targets, 8, async (lbl) => {
      try {
        return await gmailFetch<GmailLabel>(token, `/labels/${encodeURIComponent(lbl.id)}`);
      } catch {
        return lbl;
      }
    });

    res.json({labels: enriched});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.post('/labels', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const name = typeof req.body?.name === 'string' ? sanitizeHeaderValue(req.body.name) : '';
    if (!name || name.length > 64) {
      res.status(400).json({
        error: 'Label name must be between 1 and 64 characters.',
        code: 'INVALID_LABEL_NAME',
      });
      return;
    }

    const created = await gmailFetch<GmailLabel>(token, '/labels', {
      method: 'POST',
      body: JSON.stringify({
        name,
        labelListVisibility: 'labelShow',
        messageListVisibility: 'show',
      }),
    });

    res.status(201).json({label: created});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.post('/messages/bulk', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const action = req.body?.action as BulkActionType | undefined;
    const messageIds = Array.isArray(req.body?.messageIds)
      ? (req.body.messageIds as unknown[]).filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : [];

    if (!action || messageIds.length === 0) {
      res.status(400).json({
        error: 'Valid action and non-empty messageIds are required.',
        code: 'INVALID_BULK_REQUEST',
      });
      return;
    }

    if (action === 'TRASH') {
      await mapWithConcurrency(messageIds, 5, (id) =>
        gmailFetch(token, `/messages/${encodeURIComponent(id)}/trash`, {method: 'POST'}),
      );
      res.json({ok: true, count: messageIds.length});
      return;
    }

    if (action === 'UNTRASH') {
      await mapWithConcurrency(messageIds, 5, (id) =>
        gmailFetch(token, `/messages/${encodeURIComponent(id)}/untrash`, {method: 'POST'}),
      );
      res.json({ok: true, count: messageIds.length});
      return;
    }

    if (action === 'DELETE_FOREVER') {
      try {
        await mapWithConcurrency(messageIds, 5, (id) =>
          gmailFetch(token, `/messages/${encodeURIComponent(id)}`, {method: 'DELETE'}),
        );
        res.json({ok: true, count: messageIds.length});
        return;
      } catch (err) {
        if (err instanceof GmailApiError && err.statusCode === 403) {
          res.status(403).json({
            error:
              'Permanent deletion requires full mailbox scope (https://mail.google.com/). Messages in Trash are automatically purged by Gmail after 30 days.',
            code: 'PERMANENT_DELETE_REQUIRES_FULL_SCOPE',
          });
          return;
        }
        throw err;
      }
    }

    let addLabelIds: string[] = [];
    let removeLabelIds: string[] = [];

    switch (action) {
      case 'MARK_READ':
        removeLabelIds = ['UNREAD'];
        break;
      case 'MARK_UNREAD':
        addLabelIds = ['UNREAD'];
        break;
      case 'STAR':
        addLabelIds = ['STARRED'];
        break;
      case 'UNSTAR':
        removeLabelIds = ['STARRED'];
        break;
      case 'ARCHIVE':
        removeLabelIds = ['INBOX'];
        break;
      case 'SPAM':
        addLabelIds = ['SPAM'];
        removeLabelIds = ['INBOX'];
        break;
      case 'NOT_SPAM':
        removeLabelIds = ['SPAM'];
        addLabelIds = ['INBOX'];
        break;
      default:
        res.status(400).json({error: 'Unsupported action.', code: 'UNSUPPORTED_ACTION'});
        return;
    }

    await gmailFetch(token, '/messages/batchModify', {
      method: 'POST',
      body: JSON.stringify({
        ids: messageIds,
        addLabelIds,
        removeLabelIds,
      }),
    });

    res.json({ok: true, count: messageIds.length});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.post('/send', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const identity = req.accountIdentity!;
    const payload = (req.body || {}) as ComposePayload;

    const toCheck = validateRecipientList(payload.to, true);
    if (!toCheck.valid) {
      res.status(400).json({error: toCheck.error, code: 'INVALID_TO'});
      return;
    }
    const ccCheck = validateRecipientList(payload.cc, false);
    if (!ccCheck.valid) {
      res.status(400).json({error: ccCheck.error, code: 'INVALID_CC'});
      return;
    }
    const bccCheck = validateRecipientList(payload.bcc, false);
    if (!bccCheck.valid) {
      res.status(400).json({error: bccCheck.error, code: 'INVALID_BCC'});
      return;
    }
    const attCheck = validateAttachments(payload.attachments);
    if (!attCheck.valid) {
      res.status(400).json({error: attCheck.error, code: 'INVALID_ATTACHMENTS'});
      return;
    }

    const raw = buildRawMimeMessage({
      fromEmail: identity.email,
      fromName: identity.name,
      to: payload.to,
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject || '',
      htmlBody: payload.htmlBody || '',
      textBody: payload.textBody,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
      attachments: payload.attachments,
    });

    const sent = await gmailFetch<{id: string; threadId: string; labelIds?: string[]}>(
      token,
      '/messages/send',
      {
        method: 'POST',
        body: JSON.stringify({
          raw,
          ...(payload.threadId ? {threadId: payload.threadId} : {}),
        }),
      },
    );

    if (payload.draftId) {
      await gmailFetch(token, `/drafts/${encodeURIComponent(payload.draftId)}`, {
        method: 'DELETE',
      }).catch(() => undefined);
    }

    res.json({sent});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.get('/drafts/:draftId', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const draftId = String(req.params.draftId || '').trim();
    const rawDraft = await gmailFetch<{id: string; message: GmailRawMessage}>(
      token,
      `/drafts/${encodeURIComponent(draftId)}?format=full`,
    );
    const parsed = await resolveMessageInlineImages(
      token,
      rawDraft.message,
      parseGmailMessage(rawDraft.message, rawDraft.id),
    );
    res.json({draftId: rawDraft.id, message: parsed});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.post('/drafts', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const identity = req.accountIdentity!;
    const payload = (req.body || {}) as ComposePayload;

    const ccCheck = validateRecipientList(payload.cc, false);
    if (!ccCheck.valid) {
      res.status(400).json({error: ccCheck.error, code: 'INVALID_CC'});
      return;
    }
    const bccCheck = validateRecipientList(payload.bcc, false);
    if (!bccCheck.valid) {
      res.status(400).json({error: bccCheck.error, code: 'INVALID_BCC'});
      return;
    }
    const attCheck = validateAttachments(payload.attachments);
    if (!attCheck.valid) {
      res.status(400).json({error: attCheck.error, code: 'INVALID_ATTACHMENTS'});
      return;
    }

    const raw = buildRawMimeMessage({
      fromEmail: identity.email,
      fromName: identity.name,
      to: payload.to || '',
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject || '',
      htmlBody: payload.htmlBody || '',
      textBody: payload.textBody,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
      attachments: payload.attachments,
    });

    const draft = await gmailFetch<{id: string; message: {id: string; threadId: string}}>(
      token,
      '/drafts',
      {
        method: 'POST',
        body: JSON.stringify({
          message: {
            raw,
            ...(payload.threadId ? {threadId: payload.threadId} : {}),
          },
        }),
      },
    );

    res.status(201).json({draft});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.put('/drafts/:draftId', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const identity = req.accountIdentity!;
    const draftId = String(req.params.draftId || '').trim();
    const payload = (req.body || {}) as ComposePayload;

    const attCheck = validateAttachments(payload.attachments);
    if (!attCheck.valid) {
      res.status(400).json({error: attCheck.error, code: 'INVALID_ATTACHMENTS'});
      return;
    }

    const raw = buildRawMimeMessage({
      fromEmail: identity.email,
      fromName: identity.name,
      to: payload.to || '',
      cc: payload.cc,
      bcc: payload.bcc,
      subject: payload.subject || '',
      htmlBody: payload.htmlBody || '',
      textBody: payload.textBody,
      inReplyTo: payload.inReplyTo,
      references: payload.references,
      attachments: payload.attachments,
    });

    const draft = await gmailFetch<{id: string; message: {id: string; threadId: string}}>(
      token,
      `/drafts/${encodeURIComponent(draftId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: {
            raw,
            ...(payload.threadId ? {threadId: payload.threadId} : {}),
          },
        }),
      },
    );

    res.json({draft});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.delete('/drafts/:draftId', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const draftId = String(req.params.draftId || '').trim();
    await gmailFetch(token, `/drafts/${encodeURIComponent(draftId)}`, {method: 'DELETE'});
    res.json({deleted: true});
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});

gmailRouter.get('/sync', async (req: AuthenticatedRequest, res) => {
  try {
    const token = req.accessToken!;
    const [profile, primaryLabel, inboxLabel] = await Promise.all([
      gmailFetch<{emailAddress: string; messagesTotal: number; historyId: string}>(
        token,
        '/profile',
      ),
      gmailFetch<{threadsUnread?: number; messagesUnread?: number}>(
        token,
        '/labels/CATEGORY_PERSONAL',
      ).catch(() => ({threadsUnread: 0, messagesUnread: 0})),
      gmailFetch<{threadsUnread?: number; messagesUnread?: number}>(
        token,
        '/labels/INBOX',
      ).catch(() => ({threadsUnread: 0, messagesUnread: 0})),
    ]);

    res.json({
      email: profile.emailAddress,
      historyId: profile.historyId,
      primaryUnread: primaryLabel.threadsUnread ?? primaryLabel.messagesUnread ?? 0,
      inboxUnread: inboxLabel.threadsUnread ?? inboxLabel.messagesUnread ?? 0,
      checkedAt: Date.now(),
    });
  } catch (error) {
    handleGmailRouteError(res, error);
  }
});
