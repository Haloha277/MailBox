import React from 'react';
import {
  Archive,
  Check,
  Info,
  Mail,
  MailOpen,
  MessagesSquare,
  OctagonAlert,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Star,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  BulkActionType,
  CategorySummary,
  MailDestination,
  ThreadListItem,
} from '../../shared/types/mail.ts';
import {useSettings} from '../contexts/SettingsContext.tsx';

interface EmailListProps {
  destination: MailDestination;
  destinationTitle: string;
  searchQuery: string;
  messages: ThreadListItem[];
  categorySummaries: CategorySummary[];
  selectedThreadId: string | null;
  selectedMessageIds: Set<string>;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  lastSyncedAt: number | null;
  onRefresh: () => void;
  onLoadMore: () => void;
  onOpenMessage: (item: ThreadListItem) => void;
  onSelectCategory: (dest: MailDestination) => void;
  onToggleSelect: (messageId: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onToggleStar: (item: ThreadListItem) => void;
  onBulkAction: (action: BulkActionType) => void;
}

const AVATAR_COLORS = [
  'bg-[#A8C7FA] text-[#062E6F]',
  'bg-[#FDD663] text-[#3F2E00]',
  'bg-[#A7E8A5] text-[#07300A]',
  'bg-[#F6ADDC] text-[#3B0727]',
  'bg-[#D7B4F8] text-[#2D0A4E]',
  'bg-[#99E1F7] text-[#003546]',
  'bg-[#C4C7C5] text-[#1F1F1F]',
];

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function formatMessageTime(internalDate: number, lang: 'en' | 'id'): string {
  const date = new Date(internalDate);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (isSameDay) {
    return date.toLocaleTimeString(lang === 'id' ? 'id-ID' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  }
  return date.toLocaleDateString(lang === 'id' ? 'id-ID' : 'en-US', {
    day: 'numeric',
    month: 'short',
  });
}

function categoryMeta(cat: CategorySummary['category']) {
  switch (cat) {
    case 'UPDATES':
      return {
        label: 'Updates',
        dest: 'UPDATES' as MailDestination,
        icon: <Info className="h-5 w-5 text-[#E3A857]" />,
        badge: 'bg-[#E3A857] text-[#1F1F1F]',
      };
    case 'PROMOTIONS':
      return {
        label: 'Promotions',
        dest: 'PROMOTIONS' as MailDestination,
        icon: <Tag className="h-5 w-5 text-[#6DD58C]" />,
        badge: 'bg-[#6DD58C] text-[#0B2E13]',
      };
    case 'SOCIAL':
      return {
        label: 'Social',
        dest: 'SOCIAL' as MailDestination,
        icon: <Users className="h-5 w-5 text-[#A8C7FA]" />,
        badge: 'bg-[#A8C7FA] text-[#062E6F]',
      };
    case 'FORUMS':
      return {
        label: 'Forums',
        dest: 'FORUMS' as MailDestination,
        icon: <MessagesSquare className="h-5 w-5 text-[#D7B4F8]" />,
        badge: 'bg-[#D7B4F8] text-[#2D0A4E]',
      };
  }
}

export const EmailList: React.FC<EmailListProps> = ({
  destination,
  destinationTitle,
  searchQuery,
  messages,
  categorySummaries,
  selectedThreadId,
  selectedMessageIds,
  isLoading,
  isLoadingMore,
  hasMore,
  error,
  lastSyncedAt,
  onRefresh,
  onLoadMore,
  onOpenMessage,
  onSelectCategory,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  onToggleStar,
  onBulkAction,
}) => {
  const {settings, t} = useSettings();
  const selectionCount = selectedMessageIds.size;
  const isTrash = destination === 'TRASH';
  const isSpam = destination === 'SPAM';

  return (
    <div className="flex h-full flex-col">
      {/* Contextual Header / Bulk Action Bar */}
      {selectionCount > 0 ? (
        <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[#EDF2FA] dark:bg-[#25262B] border-b border-black/8 dark:border-white/8">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClearSelection}
              aria-label="Clear selection"
              className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
            <span className="text-sm font-semibold tabular-nums">{selectionCount}</span>
            <button
              type="button"
              onClick={onSelectAll}
              className="ml-1 rounded-full px-3 py-1 text-xs font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:bg-black/5 dark:hover:bg-white/8"
            >
              Select all
            </button>
          </div>
          <div className="flex items-center gap-1">
            {!isTrash && !isSpam && (
              <button
                type="button"
                title={t('archive')}
                onClick={() => onBulkAction('ARCHIVE')}
                className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Archive className="h-4.5 w-4.5" />
              </button>
            )}
            {isTrash ? (
              <>
                <button
                  type="button"
                  title={t('restore')}
                  onClick={() => onBulkAction('UNTRASH')}
                  className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
                >
                  <RotateCcw className="h-4.5 w-4.5" />
                </button>
                <button
                  type="button"
                  title={t('deleteForever')}
                  onClick={() => onBulkAction('DELETE_FOREVER')}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-red-600 dark:text-[#F2B8B5] hover:bg-black/8 dark:hover:bg-white/10"
                >
                  <Trash2 className="h-4.5 w-4.5" />
                </button>
              </>
            ) : (
              <button
                type="button"
                title={t('delete')}
                onClick={() => onBulkAction('TRASH')}
                className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Trash2 className="h-4.5 w-4.5" />
              </button>
            )}
            {isSpam ? (
              <button
                type="button"
                title={t('notSpam')}
                onClick={() => onBulkAction('NOT_SPAM')}
                className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <RotateCcw className="h-4.5 w-4.5" />
              </button>
            ) : (
              <button
                type="button"
                title={t('reportSpam')}
                onClick={() => onBulkAction('SPAM')}
                className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <OctagonAlert className="h-4.5 w-4.5" />
              </button>
            )}
            <button
              type="button"
              title={t('markRead')}
              onClick={() => onBulkAction('MARK_READ')}
              className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
            >
              <MailOpen className="h-4.5 w-4.5" />
            </button>
            <button
              type="button"
              title={t('markUnread')}
              onClick={() => onBulkAction('MARK_UNREAD')}
              className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
            >
              <Mail className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between px-4 py-2 text-xs text-[#444746] dark:text-[#9AA0A6]">
          <span className="font-medium text-[13px] truncate">
            {searchQuery ? `Search: "${searchQuery}"` : destinationTitle}
          </span>
          <div className="flex items-center gap-2 shrink-0">
            {lastSyncedAt && (
              <span className="hidden sm:inline tabular-nums">
                Synced {formatMessageTime(lastSyncedAt, settings.language)}
              </span>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              aria-label="Refresh messages"
              className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-black/5 dark:hover:bg-white/8 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="mx-4 mb-2 rounded-2xl bg-red-500/10 border border-red-500/25 px-4 py-3 text-xs text-red-700 dark:text-[#F2B8B5] flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-full bg-red-500/15 px-3 py-1 font-medium shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* List content */}
      <div className="flex-1 overflow-y-auto pb-24 lg:pb-6">
        {isLoading && messages.length === 0 ? (
          <div className="px-4 space-y-3 pt-2">
            {Array.from({length: 8}).map((_, idx) => (
              <div key={idx} className="flex items-start gap-3.5 py-2 animate-pulse">
                <div className="h-10 w-10 rounded-full bg-black/8 dark:bg-white/10 shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="flex justify-between">
                    <div className="h-3.5 w-32 rounded bg-black/8 dark:bg-white/10" />
                    <div className="h-3 w-12 rounded bg-black/8 dark:bg-white/10" />
                  </div>
                  <div className="h-3.5 w-3/4 rounded bg-black/8 dark:bg-white/10" />
                  <div className="h-3 w-5/6 rounded bg-black/6 dark:bg-white/6" />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <>
            {/* Category Summaries inside Primary (matching reference screenshot) */}
            {destination === 'PRIMARY' && !searchQuery && categorySummaries.length > 0 && (
              <div className="divide-y divide-black/5 dark:divide-white/5">
                {categorySummaries.map((sum) => {
                  const meta = categoryMeta(sum.category);
                  return (
                    <button
                      key={sum.category}
                      type="button"
                      onClick={() => onSelectCategory(meta.dest)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-black/4 dark:hover:bg-white/4 transition-colors"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full">
                          {meta.icon}
                        </div>
                        <div className="min-w-0">
                          <p className="text-[15px] font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                            {meta.label}
                          </p>
                          <p className="truncate text-[13px] text-[#444746] dark:text-[#9AA0A6]">
                            {sum.previewText || `${sum.unreadCount} unread messages`}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-3 py-0.5 text-xs font-semibold tabular-nums whitespace-nowrap ${meta.badge}`}
                      >
                        {sum.unreadCount > 99 ? '99+' : sum.unreadCount} {t('newSuffix')}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {messages.length === 0 && !isLoading ? (
              <div className="flex flex-col items-center justify-center px-6 py-20 text-center">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-black/5 dark:bg-white/6 text-[#444746] dark:text-[#9AA0A6]">
                  <Mail className="h-7 w-7" />
                </div>
                <p className="text-base font-medium text-[#1F1F1F] dark:text-[#E8EAED]">
                  {searchQuery ? 'No messages match your search' : `No messages in ${destinationTitle}`}
                </p>
                <p className="mt-1.5 max-w-xs text-xs text-[#444746] dark:text-[#9AA0A6]">
                  {searchQuery
                    ? 'Try adjusting keywords or Gmail search operators like from:, is:unread, or has:attachment.'
                    : 'Messages in this folder from your connected Gmail account will appear here.'}
                </p>
              </div>
            ) : (
              <div>
                {messages.map((item) => {
                  const isSelected = selectedMessageIds.has(item.id);
                  const isActiveThread = selectedThreadId === item.threadId;
                  const senderName =
                    destination === 'SENT' && item.to[0]
                      ? `To: ${item.to[0].name || item.to[0].email}`
                      : item.from.name || item.from.email || 'Unknown';
                  const initial = senderName.replace(/^To:\s*/i, '').slice(0, 1).toUpperCase() || '?';

                  return (
                    <div
                      key={item.id}
                      className={`group flex items-start gap-3.5 px-4 py-3 cursor-pointer transition-colors border-b border-black/4 dark:border-white/4 ${
                        isSelected
                          ? 'bg-[#C2E7FF]/35 dark:bg-[#394457]/45'
                          : isActiveThread
                            ? 'bg-[#EDF2FA] dark:bg-[#1E1F24]'
                            : 'hover:bg-black/3 dark:hover:bg-white/4'
                      }`}
                      onClick={() => {
                        if (selectionCount > 0) {
                          onToggleSelect(item.id);
                        } else {
                          onOpenMessage(item);
                        }
                      }}
                    >
                      {/* Avatar / Multi-select Checkbox */}
                      <button
                        type="button"
                        aria-label={`Select ${senderName}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleSelect(item.id);
                        }}
                        className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold transition-transform active:scale-95 ${
                          isSelected
                            ? 'bg-[#0B57D0] text-white dark:bg-[#A8C7FA] dark:text-[#062E6F]'
                            : getAvatarTone(item.from.email || senderName)
                        }`}
                      >
                        {isSelected ? <Check className="h-5 w-5" /> : initial}
                      </button>

                      {/* Main 3-line summary matching screenshot */}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`truncate text-[15px] ${
                              item.isUnread
                                ? 'font-semibold text-[#1F1F1F] dark:text-[#E8EAED]'
                                : 'font-normal text-[#444746] dark:text-[#C4C7C5]'
                            }`}
                          >
                            {senderName}
                            {item.messageCount > 1 && (
                              <span className="ml-1.5 text-xs font-normal text-[#444746] dark:text-[#9AA0A6]">
                                ({item.messageCount})
                              </span>
                            )}
                          </span>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.hasAttachments && (
                              <Paperclip className="h-3.5 w-3.5 text-[#444746] dark:text-[#9AA0A6]" />
                            )}
                            <span
                              className={`text-xs tabular-nums ${
                                item.isUnread
                                  ? 'font-semibold text-[#1F1F1F] dark:text-[#E8EAED]'
                                  : 'text-[#444746] dark:text-[#9AA0A6]'
                              }`}
                            >
                              {formatMessageTime(item.internalDate, settings.language)}
                            </span>
                            {item.isUnread && (
                              <span
                                className="h-2 w-2 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA]"
                                aria-label="Unread"
                              />
                            )}
                          </div>
                        </div>

                        <div className="flex items-start justify-between gap-2 mt-0.5">
                          <div className="min-w-0 flex-1">
                            <p
                              className={`truncate text-[14px] ${
                                item.isUnread
                                  ? 'font-semibold text-[#1F1F1F] dark:text-[#E8EAED]'
                                  : 'font-normal text-[#444746] dark:text-[#C4C7C5]'
                              }`}
                            >
                              {destination === 'DRAFTS' && (
                                <span className="mr-1.5 text-red-600 dark:text-[#F2B8B5] font-medium">
                                  Draft
                                </span>
                              )}
                              {item.subject || '(No subject)'}
                            </p>
                            <p className="truncate text-[13px] text-[#444746] dark:text-[#9AA0A6]">
                              {item.snippet || ' '}
                            </p>
                          </div>

                          <button
                            type="button"
                            aria-label={item.isStarred ? 'Remove star' : 'Add star'}
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleStar(item);
                            }}
                            className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
                          >
                            <Star
                              className={`h-[18px] w-[18px] ${
                                item.isStarred
                                  ? 'fill-[#F4B400] text-[#F4B400] dark:fill-[#FDD663] dark:text-[#FDD663]'
                                  : 'text-[#444746] dark:text-[#9AA0A6]'
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {hasMore && (
                  <div className="py-5 flex justify-center">
                    <button
                      type="button"
                      disabled={isLoadingMore}
                      onClick={onLoadMore}
                      className="rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-6 py-2.5 text-sm font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:opacity-90 disabled:opacity-50"
                    >
                      {isLoadingMore ? 'Loading more...' : 'Load older messages'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
