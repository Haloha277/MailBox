import type {
  BulkActionType,
  ComposePayload,
  EmailMessage,
  GmailLabel,
  MailDestination,
  MailboxListResponse,
  ThreadDetailResponse,
} from '../../shared/types/mail.ts';
import {refreshServerSessionToken} from './firebaseAuth.ts';
import {API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';

export class ApiClientError extends Error {
  status: number;
  code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

interface RequestOptions {
  token: string;
  accountEmail: string;
  onTokenExpired?: (email: string) => void;
}

async function apiRequest<T>(
  path: string,
  opts: RequestOptions,
  init: RequestInit = {},
): Promise<T> {
  const buildHeaders = (bearerToken: string) => {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${bearerToken}`);
    headers.set('X-Account-Email', opts.accountEmail);
    headers.set('X-Requested-With', 'MailBox');
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return headers;
  };

  let res: Response;
  const resolvedUrl = apiUrl(path);
  try {
    res = await fetch(resolvedUrl, {
      ...init,
      credentials: API_CREDENTIALS,
      headers: buildHeaders(opts.token),
    });
  } catch {
    throw new ApiClientError(
      'Network unavailable or MailBox backend could not be reached.',
      0,
      'NETWORK_UNAVAILABLE',
    );
  }

  if (res.status === 401) {
    const freshToken = await refreshServerSessionToken(opts.accountEmail);
    if (freshToken) {
      try {
        res = await fetch(resolvedUrl, {
          ...init,
          credentials: API_CREDENTIALS,
          headers: buildHeaders(freshToken),
        });
      } catch {
        throw new ApiClientError(
          'Network unavailable or MailBox backend could not be reached.',
          0,
          'NETWORK_UNAVAILABLE',
        );
      }
    }
    if (res.status === 401) {
      opts.onTokenExpired?.(opts.accountEmail);
    }
  }

  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiClientError(
      (data.error as string) || `Request failed (${res.status})`,
      res.status,
      (data.code as string) || 'API_ERROR',
    );
  }

  return data as T;
}

export async function fetchMessages(
  opts: RequestOptions,
  params: {
    destination: MailDestination;
    q?: string;
    pageToken?: string;
    maxResults?: number;
  },
): Promise<MailboxListResponse> {
  const qs = new URLSearchParams({
    destination: params.destination,
    maxResults: String(params.maxResults || 25),
  });
  if (params.q) qs.set('q', params.q);
  if (params.pageToken) qs.set('pageToken', params.pageToken);

  return apiRequest<MailboxListResponse>(`/api/gmail/messages?${qs.toString()}`, opts);
}

export async function fetchThread(
  opts: RequestOptions,
  threadId: string,
): Promise<ThreadDetailResponse> {
  return apiRequest<ThreadDetailResponse>(
    `/api/gmail/threads/${encodeURIComponent(threadId)}`,
    opts,
  );
}

export async function fetchLabels(opts: RequestOptions): Promise<GmailLabel[]> {
  const data = await apiRequest<{labels: GmailLabel[]}>('/api/gmail/labels', opts);
  return data.labels;
}

export async function createLabel(opts: RequestOptions, name: string): Promise<GmailLabel> {
  const data = await apiRequest<{label: GmailLabel}>('/api/gmail/labels', opts, {
    method: 'POST',
    body: JSON.stringify({name}),
  });
  return data.label;
}

export async function performBulkAction(
  opts: RequestOptions,
  action: BulkActionType,
  messageIds: string[],
): Promise<void> {
  await apiRequest('/api/gmail/messages/bulk', opts, {
    method: 'POST',
    body: JSON.stringify({action, messageIds}),
  });
}

export async function sendEmail(
  opts: RequestOptions,
  payload: ComposePayload,
): Promise<{id: string; threadId: string}> {
  const data = await apiRequest<{sent: {id: string; threadId: string}}>(
    '/api/gmail/send',
    opts,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return data.sent;
}

export async function fetchDraft(
  opts: RequestOptions,
  draftId: string,
): Promise<{draftId: string; message: EmailMessage}> {
  return apiRequest<{draftId: string; message: EmailMessage}>(
    `/api/gmail/drafts/${encodeURIComponent(draftId)}`,
    opts,
  );
}

export async function saveDraft(
  opts: RequestOptions,
  payload: ComposePayload,
  existingDraftId?: string,
): Promise<{id: string}> {
  if (existingDraftId) {
    const data = await apiRequest<{draft: {id: string}}>(
      `/api/gmail/drafts/${encodeURIComponent(existingDraftId)}`,
      opts,
      {
        method: 'PUT',
        body: JSON.stringify(payload),
      },
    );
    return data.draft;
  }
  const data = await apiRequest<{draft: {id: string}}>('/api/gmail/drafts', opts, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.draft;
}

export async function deleteDraft(opts: RequestOptions, draftId: string): Promise<void> {
  await apiRequest(`/api/gmail/drafts/${encodeURIComponent(draftId)}`, opts, {
    method: 'DELETE',
  });
}

export async function syncMailboxStatus(opts: RequestOptions): Promise<{
  email: string;
  historyId: string;
  primaryUnread: number;
  inboxUnread: number;
  checkedAt: number;
}> {
  return apiRequest('/api/gmail/sync', opts);
}

export async function downloadAttachment(
  opts: RequestOptions,
  params: {
    messageId: string;
    attachmentId: string;
    filename: string;
    mimeType: string;
  },
): Promise<void> {
  const qs = new URLSearchParams({
    filename: params.filename,
    mimeType: params.mimeType,
  });
  const targetUrl = apiUrl(
    `/api/gmail/messages/${encodeURIComponent(params.messageId)}/attachments/${encodeURIComponent(
      params.attachmentId,
    )}?${qs.toString()}`,
  );
  let res = await fetch(targetUrl, {
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${opts.token}`,
      'X-Account-Email': opts.accountEmail,
      'X-Requested-With': 'MailBox',
    },
  });
  if (res.status === 401) {
    const freshToken = await refreshServerSessionToken(opts.accountEmail);
    if (freshToken) {
      res = await fetch(targetUrl, {
        credentials: API_CREDENTIALS,
        headers: {
          Authorization: `Bearer ${freshToken}`,
          'X-Account-Email': opts.accountEmail,
          'X-Requested-With': 'MailBox',
        },
      });
    }
    if (res.status === 401) {
      opts.onTokenExpired?.(opts.accountEmail);
    }
  }
  if (!res.ok) {
    throw new ApiClientError('Failed to download attachment.', res.status, 'DOWNLOAD_FAILED');
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = params.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}
