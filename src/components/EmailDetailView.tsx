import React, {useMemo, useState} from 'react';
import {
  Archive,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Download,
  Forward,
  Image as ImageIcon,
  Mail,
  OctagonAlert,
  Paperclip,
  Reply,
  ReplyAll,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react';
import type {
  BulkActionType,
  EmailAttachment,
  EmailMessage,
  MailDestination,
} from '../../shared/types/mail.ts';
import {useSettings} from '../contexts/SettingsContext.tsx';
import {sanitizeEmailHtml} from '../utils/sanitizeHtml.ts';

interface EmailDetailViewProps {
  messages: EmailMessage[];
  destination: MailDestination;
  isLoading: boolean;
  error: string | null;
  onBack: () => void;
  onAction: (action: BulkActionType, messageIds: string[]) => void;
  onReply: (message: EmailMessage, mode: 'reply' | 'replyAll' | 'forward') => void;
  onDownloadAttachment: (messageId: string, attachment: EmailAttachment) => Promise<void>;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const MessageItemCard: React.FC<{
  msg: EmailMessage;
  defaultExpanded: boolean;
  allowExternalImages: boolean;
  onAllowExternalImages: () => void;
  onReply: (msg: EmailMessage, mode: 'reply' | 'replyAll' | 'forward') => void;
  onDownloadAttachment: (messageId: string, att: EmailAttachment) => Promise<void>;
}> = ({
  msg,
  defaultExpanded,
  allowExternalImages,
  onAllowExternalImages,
  onReply,
  onDownloadAttachment,
}) => {
  const {t} = useSettings();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [showDetails, setShowDetails] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const sanitized = useMemo(
    () => sanitizeEmailHtml(msg.htmlBody, {allowExternalImages}),
    [msg.htmlBody, allowExternalImages],
  );

  const nonInlineAttachments = msg.attachments.filter((a) => !a.inline);

  return (
    <article className="rounded-2xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/8 overflow-hidden">
      <div
        role="button"
        tabIndex={0}
        onClick={() => setExpanded((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            setExpanded((v) => !v);
          }
        }}
        className="flex items-start justify-between gap-3 p-4 cursor-pointer"
      >
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#394457] text-sm font-semibold text-[#C2E7FF]">
            {(msg.from.name || msg.from.email || '?').slice(0, 1).toUpperCase()}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold text-sm text-[#1F1F1F] dark:text-[#E8EAED]">
                {msg.from.name || msg.from.email}
              </span>
              {msg.from.email && (
                <span className="text-xs text-[#444746] dark:text-[#9AA0A6] truncate">
                  &lt;{msg.from.email}&gt;
                </span>
              )}
            </div>
            {!expanded ? (
              <p className="mt-0.5 truncate text-xs text-[#444746] dark:text-[#9AA0A6]">
                {msg.snippet}
              </p>
            ) : (
              <div className="mt-0.5 flex items-center gap-1.5 text-xs text-[#444746] dark:text-[#9AA0A6]">
                <span className="truncate">
                  to {msg.to.map((r) => r.name || r.email).join(', ') || 'me'}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowDetails((v) => !v);
                  }}
                  className="inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-black/5 dark:hover:bg-white/10"
                >
                  {showDetails ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )}
          </div>
        </div>

        <span className="text-xs tabular-nums text-[#444746] dark:text-[#9AA0A6] shrink-0">
          {new Date(msg.internalDate).toLocaleString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })}
        </span>
      </div>

      {expanded && showDetails && (
        <div className="mx-4 mb-3 rounded-xl bg-[#F6F8FC] dark:bg-[#28292E] p-3 text-xs space-y-1 text-[#444746] dark:text-[#C4C7C5]">
          <p>
            <strong className="font-medium">From:</strong> {msg.from.name} &lt;{msg.from.email}&gt;
          </p>
          {msg.to.length > 0 && (
            <p>
              <strong className="font-medium">To:</strong>{' '}
              {msg.to.map((r) => `${r.name} <${r.email}>`).join(', ')}
            </p>
          )}
          {msg.cc.length > 0 && (
            <p>
              <strong className="font-medium">Cc:</strong>{' '}
              {msg.cc.map((r) => `${r.name} <${r.email}>`).join(', ')}
            </p>
          )}
          {msg.bcc.length > 0 && (
            <p>
              <strong className="font-medium">Bcc:</strong>{' '}
              {msg.bcc.map((r) => `${r.name} <${r.email}>`).join(', ')}
            </p>
          )}
          <p>
            <strong className="font-medium">Date:</strong> {msg.date}
          </p>
        </div>
      )}

      {expanded && (
        <div className="px-4 pb-4 space-y-4">
          {sanitized.hasBlockedExternalImages && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#EDF2FA] dark:bg-[#28292E] px-3.5 py-2.5 text-xs">
              <span className="flex items-center gap-2 text-[#444746] dark:text-[#C4C7C5]">
                <ImageIcon className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA]" />
                External images hidden for privacy
              </span>
              <button
                type="button"
                onClick={onAllowExternalImages}
                className="rounded-full bg-[#0B57D0] dark:bg-[#394457] px-3 py-1 font-medium text-white dark:text-[#C2E7FF]"
              >
                Display images
              </button>
            </div>
          )}

          {sanitized.html ? (
            <div
              className="mailbox-email-html rounded-xl bg-white text-[#1F1F1F] p-4 text-sm overflow-x-auto"
              dangerouslySetInnerHTML={{__html: sanitized.html}}
            />
          ) : (
            <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E8EAED]">
              {msg.textBody || msg.snippet || '(Empty message)'}
            </pre>
          )}

          {nonInlineAttachments.length > 0 && (
            <div className="pt-2 border-t border-black/8 dark:border-white/8">
              <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-[#444746] dark:text-[#9AA0A6]">
                <Paperclip className="h-3.5 w-3.5" />
                <span>{nonInlineAttachments.length} attachment(s)</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {nonInlineAttachments.map((att) => (
                  <button
                    key={att.id}
                    type="button"
                    disabled={!att.attachmentId || downloadingId === att.id}
                    onClick={async () => {
                      setDownloadingId(att.id);
                      try {
                        await onDownloadAttachment(msg.id, att);
                      } finally {
                        setDownloadingId(null);
                      }
                    }}
                    className="flex items-center gap-2.5 rounded-xl bg-[#F6F8FC] dark:bg-[#28292E] border border-black/8 dark:border-white/8 px-3 py-2 text-left text-xs hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4 text-[#0B57D0] dark:text-[#A8C7FA] shrink-0" />
                    <div className="min-w-0">
                      <p className="max-w-[180px] truncate font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                        {att.filename}
                      </p>
                      <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                        {downloadingId === att.id ? 'Downloading...' : formatFileSize(att.size)}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => onReply(msg, 'reply')}
              className="inline-flex items-center gap-2 rounded-full border border-black/15 dark:border-white/15 px-4 py-2 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/8"
            >
              <Reply className="h-3.5 w-3.5" />
              <span>{t('reply')}</span>
            </button>
            <button
              type="button"
              onClick={() => onReply(msg, 'replyAll')}
              className="inline-flex items-center gap-2 rounded-full border border-black/15 dark:border-white/15 px-4 py-2 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/8"
            >
              <ReplyAll className="h-3.5 w-3.5" />
              <span>{t('replyAll')}</span>
            </button>
            <button
              type="button"
              onClick={() => onReply(msg, 'forward')}
              className="inline-flex items-center gap-2 rounded-full border border-black/15 dark:border-white/15 px-4 py-2 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/8"
            >
              <Forward className="h-3.5 w-3.5" />
              <span>{t('forward')}</span>
            </button>
          </div>
        </div>
      )}
    </article>
  );
};

export const EmailDetailView: React.FC<EmailDetailViewProps> = ({
  messages,
  destination,
  isLoading,
  error,
  onBack,
  onAction,
  onReply,
  onDownloadAttachment,
}) => {
  const {settings, t} = useSettings();
  const [allowImagesOnce, setAllowImagesOnce] = useState(false);

  const latest = messages[messages.length - 1];
  const allMessageIds = messages.map((m) => m.id);
  const isStarred = messages.some((m) => m.isStarred);
  const isTrash = destination === 'TRASH';
  const isSpam = destination === 'SPAM';

  return (
    <div className="flex h-full flex-col bg-[#F6F8FC] dark:bg-[#121316]">
      {/* Detail top action toolbar */}
      <div className="flex items-center justify-between gap-2 px-3 py-2.5 border-b border-black/8 dark:border-white/8 bg-white/80 dark:bg-[#121316]">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to list"
          className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        {latest && (
          <div className="flex items-center gap-1">
            {!isTrash && !isSpam && (
              <button
                type="button"
                title={t('archive')}
                onClick={() => onAction('ARCHIVE', allMessageIds)}
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Archive className="h-4.5 w-4.5" />
              </button>
            )}
            {isTrash ? (
              <>
                <button
                  type="button"
                  title={t('restore')}
                  onClick={() => onAction('UNTRASH', allMessageIds)}
                  className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
                >
                  <RotateCcw className="h-4.5 w-4.5" />
                </button>
                <button
                  type="button"
                  title={t('deleteForever')}
                  onClick={() => onAction('DELETE_FOREVER', allMessageIds)}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-red-600 dark:text-[#F2B8B5] hover:bg-black/8 dark:hover:bg-white/10"
                >
                  <Trash2 className="h-4.5 w-4.5" />
                </button>
              </>
            ) : (
              <button
                type="button"
                title={t('delete')}
                onClick={() => onAction('TRASH', allMessageIds)}
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Trash2 className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              title={t('markUnread')}
              onClick={() => onAction('MARK_UNREAD', [latest.id])}
              className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
            >
              <Mail className="h-4.5 w-4.5" />
            </button>
            {isSpam ? (
              <button
                type="button"
                title={t('notSpam')}
                onClick={() => onAction('NOT_SPAM', allMessageIds)}
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <RotateCcw className="h-4.5 w-4.5" />
              </button>
            ) : (
              <button
                type="button"
                title={t('reportSpam')}
                onClick={() => onAction('SPAM', allMessageIds)}
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <OctagonAlert className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              title={isStarred ? 'Unstar' : 'Star'}
              onClick={() => onAction(isStarred ? 'UNSTAR' : 'STAR', [latest.id])}
              className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
            >
              <Star
                className={`h-4.5 w-4.5 ${
                  isStarred
                    ? 'fill-[#F4B400] text-[#F4B400] dark:fill-[#FDD663] dark:text-[#FDD663]'
                    : ''
                }`}
              />
            </button>
          </div>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-4 pb-24 lg:pb-8 space-y-4">
        {isLoading && (
          <div className="space-y-3 animate-pulse">
            <div className="h-7 w-2/3 rounded bg-black/8 dark:bg-white/10" />
            <div className="h-40 rounded-2xl bg-black/6 dark:bg-white/6" />
          </div>
        )}

        {error && (
          <div className="rounded-2xl bg-red-500/10 border border-red-500/25 p-4 text-sm text-red-700 dark:text-[#F2B8B5]">
            {error}
          </div>
        )}

        {!isLoading && latest && (
          <>
            <div className="px-1">
              <h1 className="font-display text-xl font-semibold text-[#1F1F1F] dark:text-[#E8EAED] leading-snug">
                {latest.subject || '(No subject)'}
              </h1>
            </div>

            <div className="space-y-3">
              {messages.map((msg, idx) => (
                <MessageItemCard
                  key={msg.id}
                  msg={msg}
                  defaultExpanded={idx === messages.length - 1}
                  allowExternalImages={
                    settings.externalImagesPolicy === 'always' || allowImagesOnce
                  }
                  onAllowExternalImages={() => setAllowImagesOnce(true)}
                  onReply={onReply}
                  onDownloadAttachment={onDownloadAttachment}
                />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
