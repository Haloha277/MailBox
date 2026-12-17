export type SystemDestination =
  | 'PRIMARY'
  | 'PROMOTIONS'
  | 'SOCIAL'
  | 'UPDATES'
  | 'FORUMS'
  | 'STARRED'
  | 'SNOOZED'
  | 'IMPORTANT'
  | 'SENT'
  | 'SCHEDULED'
  | 'DRAFTS'
  | 'ALL'
  | 'SPAM'
  | 'TRASH';

export type MailDestination = SystemDestination | `LABEL:${string}`;

export interface EmailAddress {
  name: string;
  email: string;
}

export interface EmailAttachment {
  id: string;
  attachmentId?: string;
  filename: string;
  mimeType: string;
  size: number;
  inline?: boolean;
  contentId?: string;
}

export interface EmailMessage {
  id: string;
  threadId: string;
  draftId?: string;
  labelIds: string[];
  snippet: string;
  subject: string;
  from: EmailAddress;
  to: EmailAddress[];
  cc: EmailAddress[];
  bcc: EmailAddress[];
  date: string;
  internalDate: number;
  isUnread: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
  htmlBody: string;
  textBody: string;
  attachments: EmailAttachment[];
}

export interface ThreadListItem {
  id: string;
  threadId: string;
  draftId?: string;
  labelIds: string[];
  snippet: string;
  subject: string;
  from: EmailAddress;
  to: EmailAddress[];
  date: string;
  internalDate: number;
  isUnread: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
  messageCount: number;
}

export interface CategorySummary {
  category: 'UPDATES' | 'PROMOTIONS' | 'SOCIAL' | 'FORUMS';
  labelId: string;
  unreadCount: number;
  previewText: string;
}

export interface GmailLabel {
  id: string;
  name: string;
  type: 'system' | 'user';
  messagesTotal?: number;
  messagesUnread?: number;
  threadsTotal?: number;
  threadsUnread?: number;
}

export interface MailboxListResponse {
  messages: ThreadListItem[];
  nextPageToken?: string;
  resultSizeEstimate: number;
  categorySummaries?: CategorySummary[];
}

export interface ThreadDetailResponse {
  id: string;
  historyId?: string;
  messages: EmailMessage[];
}

export interface AccountProfile {
  id: string;
  email: string;
  name: string;
  avatarUrl: string;
  connectedAt: number;
  needsReauth: boolean;
}

export interface ComposeAttachmentInput {
  filename: string;
  mimeType: string;
  contentBase64: string;
  size: number;
}

export interface ComposePayload {
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
  draftId?: string;
  attachments?: ComposeAttachmentInput[];
}

export interface MailBoxSettings {
  theme: 'dark' | 'light' | 'system';
  language: 'en' | 'id';
  defaultDestination: 'PRIMARY' | 'ALL';
  autoSyncIntervalSec: number;
  desktopNotifications: boolean;
  externalImagesPolicy: 'ask' | 'always';
  signature: string;
  hideBottomNavOnScroll: boolean;
  desktopSplitView: boolean;
}

export type BulkActionType =
  | 'MARK_READ'
  | 'MARK_UNREAD'
  | 'STAR'
  | 'UNSTAR'
  | 'ARCHIVE'
  | 'TRASH'
  | 'UNTRASH'
  | 'SPAM'
  | 'NOT_SPAM'
  | 'DELETE_FOREVER';
