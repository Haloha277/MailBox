import type {
  ComposeAttachmentInput,
  EmailAddress,
  EmailAttachment,
  EmailMessage,
} from '../../shared/types/mail.ts';
import {sanitizeEmailHtmlServer, sanitizeHeaderValue} from '../security/validation.ts';

export interface GmailHeader {
  name: string;
  value: string;
}

export interface GmailMessagePart {
  partId?: string;
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: {
    attachmentId?: string;
    size?: number;
    data?: string;
  };
  parts?: GmailMessagePart[];
}

export interface GmailRawMessage {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  historyId?: string;
  internalDate?: string;
  payload?: GmailMessagePart;
}

export function decodeBase64Url(input?: string): string {
  if (!input) return '';
  const base64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function encodeBase64Url(input: string | Buffer): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function parseAddressHeader(headerValue?: string): EmailAddress[] {
  if (!headerValue || !headerValue.trim()) return [];
  // Split commas outside quotes
  const parts: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < headerValue.length; i++) {
    const ch = headerValue[i];
    if (ch === '"' && headerValue[i - 1] !== '\\') {
      inQuotes = !inQuotes;
    }
    if (ch === ',' && !inQuotes) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());

  return parts.map((raw) => {
    const angleMatch = raw.match(/^(.*?)<([^<>]+)>$/);
    if (angleMatch) {
      const rawName = angleMatch[1].trim().replace(/^"|"$/g, '');
      const email = angleMatch[2].trim();
      return {
        name: rawName || email.split('@')[0],
        email,
      };
    }
    const clean = raw.replace(/^"|"$/g, '').trim();
    return {
      name: clean.includes('@') ? clean.split('@')[0] : clean,
      email: clean,
    };
  });
}

function getHeader(headers: GmailHeader[] | undefined, target: string): string {
  if (!headers) return '';
  const lower = target.toLowerCase();
  const found = headers.find((h) => h.name.toLowerCase() === lower);
  return found?.value || '';
}

export interface InlineCidRef {
  cid: string;
  attachmentId: string;
  mimeType: string;
  size: number;
}

function extractParts(
  part: GmailMessagePart | undefined,
  acc: {
    htmlParts: string[];
    textParts: string[];
    attachments: EmailAttachment[];
    inlineCidMap: Map<string, {mimeType: string; data: string}>;
    inlineCidRefs: InlineCidRef[];
  },
) {
  if (!part) return;
  const mime = (part.mimeType || '').toLowerCase();
  const disposition = getHeader(part.headers, 'Content-Disposition').toLowerCase();
  const contentIdRaw = getHeader(part.headers, 'Content-ID') || getHeader(part.headers, 'X-Attachment-Id');
  const contentId = contentIdRaw.replace(/^<|>$/g, '').trim();
  const filename = part.filename || '';

  if (
    filename ||
    disposition.startsWith('attachment') ||
    part.body?.attachmentId ||
    (contentId && mime.startsWith('image/'))
  ) {
    const isInline =
      disposition.startsWith('inline') || Boolean(contentId) || mime.startsWith('image/');
    if (contentId && part.body?.data) {
      const stdBase64 = part.body.data.replace(/-/g, '+').replace(/_/g, '/');
      acc.inlineCidMap.set(contentId, {mimeType: mime || 'image/png', data: stdBase64});
    } else if (contentId && part.body?.attachmentId) {
      acc.inlineCidRefs.push({
        cid: contentId,
        attachmentId: part.body.attachmentId,
        mimeType: mime || 'image/png',
        size: part.body.size || 0,
      });
    }
    if (filename) {
      acc.attachments.push({
        id: part.partId || `${filename}-${acc.attachments.length}`,
        attachmentId: part.body?.attachmentId,
        filename,
        mimeType: mime || 'application/octet-stream',
        size: part.body?.size || 0,
        inline: isInline && Boolean(contentId),
        contentId: contentId || undefined,
      });
    }
  } else if (mime === 'text/html' && part.body?.data) {
    acc.htmlParts.push(decodeBase64Url(part.body.data));
  } else if (mime === 'text/plain' && part.body?.data) {
    acc.textParts.push(decodeBase64Url(part.body.data));
  }

  if (Array.isArray(part.parts)) {
    for (const child of part.parts) {
      extractParts(child, acc);
    }
  }
}

export function embedInlineCidData(
  htmlBody: string,
  cidMap: Map<string, {mimeType: string; data: string}>,
): string {
  if (!htmlBody || cidMap.size === 0) return htmlBody;
  let result = htmlBody;
  for (const [cid, img] of cidMap.entries()) {
    const cleanCid = cid.replace(/^<|>$/g, '').trim();
    if (!cleanCid) continue;
    const safeCid = cleanCid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const encodedCid = encodeURIComponent(cleanCid).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const dataUri = `data:${img.mimeType};base64,${img.data}`;
    result = result.replace(new RegExp(`cid:(?:${safeCid}|${encodedCid})`, 'gi'), dataUri);
  }
  return result;
}

export function extractInlineCidReferences(part?: GmailMessagePart): InlineCidRef[] {
  const acc = {
    htmlParts: [] as string[],
    textParts: [] as string[],
    attachments: [] as EmailAttachment[],
    inlineCidMap: new Map<string, {mimeType: string; data: string}>(),
    inlineCidRefs: [] as InlineCidRef[],
  };
  extractParts(part, acc);
  return acc.inlineCidRefs;
}

export function parseGmailMessage(raw: GmailRawMessage, draftId?: string): EmailMessage {
  const headers = raw.payload?.headers;
  const fromList = parseAddressHeader(getHeader(headers, 'From'));
  const toList = parseAddressHeader(getHeader(headers, 'To'));
  const ccList = parseAddressHeader(getHeader(headers, 'Cc'));
  const bccList = parseAddressHeader(getHeader(headers, 'Bcc'));
  const subject = getHeader(headers, 'Subject') || '(No subject)';
  const dateHeader = getHeader(headers, 'Date');
  const internalDate = Number(raw.internalDate || Date.now());
  const labelIds = raw.labelIds || [];

  const acc = {
    htmlParts: [] as string[],
    textParts: [] as string[],
    attachments: [] as EmailAttachment[],
    inlineCidMap: new Map<string, {mimeType: string; data: string}>(),
    inlineCidRefs: [] as InlineCidRef[],
  };
  extractParts(raw.payload, acc);

  let htmlBody = embedInlineCidData(acc.htmlParts.join('\n'), acc.inlineCidMap);
  htmlBody = sanitizeEmailHtmlServer(htmlBody);
  const textBody = acc.textParts.join('\n');

  const nonInlineAttachments = acc.attachments.filter((a) => !a.inline);

  return {
    id: raw.id,
    threadId: raw.threadId,
    draftId,
    labelIds,
    snippet: decodeHtmlEntities(raw.snippet || ''),
    subject,
    from: fromList[0] || {name: 'Unknown sender', email: ''},
    to: toList,
    cc: ccList,
    bcc: bccList,
    date: dateHeader || new Date(internalDate).toUTCString(),
    internalDate,
    isUnread: labelIds.includes('UNREAD'),
    isStarred: labelIds.includes('STARRED'),
    hasAttachments: nonInlineAttachments.length > 0,
    htmlBody,
    textBody,
    attachments: acc.attachments,
  };
}

function encodeMimeHeaderText(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) {
    return clean;
  }
  const b64 = Buffer.from(clean, 'utf8').toString('base64');
  return `=?UTF-8?B?${b64}?=`;
}

function stripHtmlToPlain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

export function buildRawMimeMessage(params: {
  fromEmail: string;
  fromName?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  htmlBody: string;
  textBody?: string;
  inReplyTo?: string;
  references?: string;
  attachments?: ComposeAttachmentInput[];
}): string {
  const fromHeader = params.fromName
    ? `${encodeMimeHeaderText(params.fromName)} <${sanitizeHeaderValue(params.fromEmail)}>`
    : sanitizeHeaderValue(params.fromEmail);

  const headers: string[] = [
    `From: ${fromHeader}`,
    `To: ${sanitizeHeaderValue(params.to)}`,
  ];
  if (params.cc && params.cc.trim()) {
    headers.push(`Cc: ${sanitizeHeaderValue(params.cc)}`);
  }
  if (params.bcc && params.bcc.trim()) {
    headers.push(`Bcc: ${sanitizeHeaderValue(params.bcc)}`);
  }
  headers.push(`Subject: ${encodeMimeHeaderText(params.subject || '(No subject)')}`);
  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${sanitizeHeaderValue(params.inReplyTo)}`);
  }
  if (params.references) {
    headers.push(`References: ${sanitizeHeaderValue(params.references)}`);
  }
  headers.push('MIME-Version: 1.0');

  const safeHtml = sanitizeEmailHtmlServer(params.htmlBody || '');
  const plainText = params.textBody?.trim() || stripHtmlToPlain(safeHtml) || '';
  const attachments = params.attachments || [];

  const altBoundary = `=_MailBoxAlt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const altPart = [
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(plainText, 'utf8').toString('base64'),
    '',
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(safeHtml || plainText.replace(/\n/g, '<br/>'), 'utf8').toString('base64'),
    '',
    `--${altBoundary}--`,
  ].join('\r\n');

  let fullMime: string;
  if (attachments.length === 0) {
    fullMime = [...headers, altPart].join('\r\n');
  } else {
    const mixedBoundary = `=_MailBoxMix_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const attachmentParts = attachments.map((att) => {
      const safeName = sanitizeHeaderValue(att.filename).replace(/"/g, "'");
      const safeMime = sanitizeHeaderValue(att.mimeType || 'application/octet-stream');
      const wrappedB64 = att.contentBase64.replace(/(.{76})/g, '$1\r\n');
      return [
        `--${mixedBoundary}`,
        `Content-Type: ${safeMime}; name="${safeName}"`,
        `Content-Disposition: attachment; filename="${safeName}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrappedB64,
      ].join('\r\n');
    });

    fullMime = [
      ...headers,
      `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
      '',
      `--${mixedBoundary}`,
      altPart,
      ...attachmentParts,
      `--${mixedBoundary}--`,
    ].join('\r\n');
  }

  return encodeBase64Url(fullMime);
}
