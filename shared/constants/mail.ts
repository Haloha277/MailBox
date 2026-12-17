import type {MailBoxSettings, SystemDestination} from '../types/mail.ts';

export const MAILBOX_SCOPES = [
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
] as const;

export const MAILBOX_BRAND_LOGO = '/assets/aistudio/gmail_abstract_logo_under_1mb_0d3e0ea0.png';

export const SYSTEM_LABEL_QUERY_MAP: Record<
  SystemDestination,
  {labelIds?: string[]; q?: string}
> = {
  PRIMARY: {labelIds: ['INBOX', 'CATEGORY_PERSONAL']},
  PROMOTIONS: {labelIds: ['INBOX', 'CATEGORY_PROMOTIONS']},
  SOCIAL: {labelIds: ['INBOX', 'CATEGORY_SOCIAL']},
  UPDATES: {labelIds: ['INBOX', 'CATEGORY_UPDATES']},
  FORUMS: {labelIds: ['INBOX', 'CATEGORY_FORUMS']},
  STARRED: {labelIds: ['STARRED']},
  SNOOZED: {q: 'in:snoozed'},
  IMPORTANT: {labelIds: ['IMPORTANT']},
  SENT: {labelIds: ['SENT']},
  SCHEDULED: {q: 'in:scheduled'},
  DRAFTS: {labelIds: ['DRAFT']},
  ALL: {q: '-in:spam -in:trash'},
  SPAM: {labelIds: ['SPAM']},
  TRASH: {labelIds: ['TRASH']},
};

export const DEFAULT_SETTINGS: MailBoxSettings = {
  theme: 'dark',
  language: 'en',
  defaultDestination: 'PRIMARY',
  autoSyncIntervalSec: 60,
  desktopNotifications: false,
  externalImagesPolicy: 'ask',
  signature: '',
  hideBottomNavOnScroll: true,
  desktopSplitView: true,
};

export const MAX_ATTACHMENT_TOTAL_BYTES = 18 * 1024 * 1024; // 18MB safe under Gmail 25MB MIME limit
export const MAX_SINGLE_ATTACHMENT_BYTES = 15 * 1024 * 1024;
