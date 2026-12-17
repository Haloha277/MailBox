import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useLocation, useNavigate} from 'react-router-dom';
import {Mail, Pencil, Sparkles, Star, Users} from 'lucide-react';
import type {
  BulkActionType,
  CategorySummary,
  ComposePayload,
  EmailAttachment,
  EmailMessage,
  GmailLabel,
  MailDestination,
  ThreadListItem,
} from '../../shared/types/mail.ts';
import {AccountSwitcherModal} from '../components/AccountSwitcherModal.tsx';
import {
  type ComposeInitialState,
  ComposeModal,
} from '../components/ComposeModal.tsx';
import {ConfirmDialog} from '../components/ConfirmDialog.tsx';
import {ConsentVerificationModal} from '../components/ConsentVerificationModal.tsx';
import {EmailDetailView} from '../components/EmailDetailView.tsx';
import {EmailList} from '../components/EmailList.tsx';
import {NavigationDrawer} from '../components/NavigationDrawer.tsx';
import {OfflineIndicator, useOnlineStatus} from '../components/OfflineIndicator.tsx';
import {PrivacyInfoModal} from '../components/PrivacyInfoModal.tsx';
import {SearchBarHeader} from '../components/SearchBarHeader.tsx';
import {SettingsView} from '../components/SettingsView.tsx';
import {SignedOutView} from '../components/SignedOutView.tsx';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {useSettings} from '../contexts/SettingsContext.tsx';
import {
  ApiClientError,
  createLabel,
  deleteDraft,
  downloadAttachment,
  fetchDraft,
  fetchLabels,
  fetchMessages,
  fetchThread,
  performBulkAction,
  saveDraft,
  sendEmail,
  syncMailboxStatus,
} from '../services/mailboxApi.ts';

const DESTINATION_TITLES: Record<string, string> = {
  PRIMARY: 'Primary',
  PROMOTIONS: 'Promotions',
  SOCIAL: 'Social',
  UPDATES: 'Updates',
  FORUMS: 'Forums',
  STARRED: 'Starred',
  SNOOZED: 'Snoozed',
  IMPORTANT: 'Important',
  SENT: 'Sent',
  SCHEDULED: 'Scheduled',
  DRAFTS: 'Drafts',
  ALL: 'All mail',
  SPAM: 'Spam',
  TRASH: 'Trash',
};

export const MailboxWorkspace: React.FC = () => {
  const {
    activeAccount,
    isCheckingAuth,
    needsAuth,
    needsConsentChallenge,
    markAccountNeedsReauth,
    getAccessToken,
  } = useAccounts();
  const {settings, t} = useSettings();
  const isOnline = useOnlineStatus();
  const navigate = useNavigate();
  const location = useLocation();
  const isSettingsRoute = location.pathname === '/settings';

  const [destination, setDestination] = useState<MailDestination>(settings.defaultDestination);
  const [searchQuery, setSearchQuery] = useState('');
  const [messages, setMessages] = useState<ThreadListItem[]>([]);
  const [categorySummaries, setCategorySummaries] = useState<CategorySummary[]>([]);
  const [labels, setLabels] = useState<GmailLabel[]>([]);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [isLoadingList, setIsLoadingList] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<EmailMessage[]>([]);
  const [isLoadingThread, setIsLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
  const [drawerOpenMobile, setDrawerOpenMobile] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [accountModalOpen, setAccountModalOpen] = useState(false);
  const [privacyModalOpen, setPrivacyModalOpen] = useState(false);
  const [composeInitial, setComposeInitial] = useState<ComposeInitialState | null>(null);
  const [toast, setToast] = useState<{message: string; type: 'success' | 'error'} | null>(null);
  const [newMailBanner, setNewMailBanner] = useState(false);
  const [bottomNavHidden, setBottomNavHidden] = useState(false);

  const [pendingActionConfirm, setPendingActionConfirm] = useState<{
    action: BulkActionType;
    messageIds: string[];
    title: string;
    description: string;
    danger?: boolean;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  const lastUnreadRef = useRef<number | null>(null);
  const lastScrollTopRef = useRef(0);

  const showToast = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    setToast({message, type});
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 3600);
  }, []);

  const getReqOpts = useCallback(
    (overrideEmail?: string) => {
      const email = (overrideEmail || activeAccount?.email || '').toLowerCase();
      const token = getAccessToken(email);
      if (!email || !token) return null;
      return {
        token,
        accountEmail: email,
        onTokenExpired: (expiredEmail: string) => {
          markAccountNeedsReauth(expiredEmail);
        },
      };
    },
    [activeAccount?.email, getAccessToken, markAccountNeedsReauth],
  );

  const loadLabels = useCallback(async () => {
    const opts = getReqOpts();
    if (!opts) return;
    try {
      const data = await fetchLabels(opts);
      setLabels(data);
    } catch {
      // Non-blocking
    }
  }, [getReqOpts]);

  const loadMailbox = useCallback(
    async (targetDest: MailDestination, query: string, pageToken?: string) => {
      const opts = getReqOpts();
      if (!opts) return;

      if (pageToken) {
        setIsLoadingMore(true);
      } else {
        setIsLoadingList(true);
        setListError(null);
      }

      try {
        const res = await fetchMessages(opts, {
          destination: targetDest,
          q: query || undefined,
          pageToken,
          maxResults: 25,
        });

        if (pageToken) {
          setMessages((prev) => {
            const seen = new Set(prev.map((m) => m.threadId));
            const appended = res.messages.filter((m) => !seen.has(m.threadId));
            return [...prev, ...appended];
          });
        } else {
          setMessages(res.messages);
          setCategorySummaries(res.categorySummaries || []);
        }
        setNextPageToken(res.nextPageToken);
        setLastSyncedAt(Date.now());
        setNewMailBanner(false);
      } catch (err) {
        const msg =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load emails from Gmail.';
        setListError(msg);
      } finally {
        setIsLoadingList(false);
        setIsLoadingMore(false);
      }
    },
    [getReqOpts],
  );

  // Strict account-switch isolation: wipe previous account state and fetch new account data immediately
  useEffect(() => {
    setMessages([]);
    setCategorySummaries([]);
    setLabels([]);
    setSelectedThreadId(null);
    setThreadMessages([]);
    setSelectedMessageIds(new Set());
    setNextPageToken(undefined);
    setListError(null);
    setThreadError(null);
    setNewMailBanner(false);
    lastUnreadRef.current = null;

    if (activeAccount && !needsAuth && !needsConsentChallenge && isOnline) {
      loadMailbox(destination, searchQuery);
      loadLabels();
    }
  }, [activeAccount?.email, needsAuth, needsConsentChallenge]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reload when destination or searchQuery changes
  useEffect(() => {
    if (!activeAccount || needsAuth || needsConsentChallenge || !isOnline || isSettingsRoute) return;
    setSelectedMessageIds(new Set());
    loadMailbox(destination, searchQuery);
  }, [destination, searchQuery]); // eslint-disable-line react-hooks/exhaustive-deps

  // Background polling sync (truthful polling, never fake real-time)
  useEffect(() => {
    if (
      !activeAccount ||
      needsAuth ||
      needsConsentChallenge ||
      !isOnline ||
      settings.autoSyncIntervalSec <= 0
    ) {
      return;
    }

    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const opts = getReqOpts();
      if (!opts) return;
      try {
        const status = await syncMailboxStatus(opts);
        if (
          lastUnreadRef.current !== null &&
          status.primaryUnread > lastUnreadRef.current
        ) {
          setNewMailBanner(true);
          if (
            settings.desktopNotifications &&
            'Notification' in window &&
            Notification.permission === 'granted'
          ) {
            new Notification(`New email in ${status.email}`, {
              body: `You have ${status.primaryUnread} unread primary messages.`,
              icon: '/pwa-192x192.png',
            });
          }
        }
        lastUnreadRef.current = status.primaryUnread;
      } catch {
        // Ignore transient background sync errors
      }
    }, settings.autoSyncIntervalSec * 1000);

    return () => window.clearInterval(timer);
  }, [
    activeAccount,
    needsAuth,
    isOnline,
    settings.autoSyncIntervalSec,
    settings.desktopNotifications,
    getReqOpts,
  ]);

  const handleOpenMessage = async (item: ThreadListItem) => {
    const opts = getReqOpts();
    if (!opts) return;

    // Draft item opens directly inside ComposeModal
    if (destination === 'DRAFTS' && item.draftId) {
      try {
        const draft = await fetchDraft(opts, item.draftId);
        setComposeInitial({
          mode: 'draft',
          draftId: draft.draftId,
          to: draft.message.to.map((r) => r.email).join(', '),
          cc: draft.message.cc.map((r) => r.email).join(', '),
          bcc: draft.message.bcc.map((r) => r.email).join(', '),
          subject: draft.message.subject === '(No subject)' ? '' : draft.message.subject,
          htmlBody:
            draft.message.htmlBody ||
            draft.message.textBody.replace(/\n/g, '<br/>'),
          threadId: draft.message.threadId,
        });
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to open draft.', 'error');
      }
      return;
    }

    setSelectedThreadId(item.threadId);
    setThreadMessages([]);
    setThreadError(null);
    setIsLoadingThread(true);

    try {
      const detail = await fetchThread(opts, item.threadId);
      setThreadMessages(detail.messages);

      // Mark unread messages in thread as read locally & on Gmail
      if (item.isUnread) {
        const unreadIds = detail.messages.filter((m) => m.isUnread).map((m) => m.id);
        if (unreadIds.length > 0) {
          performBulkAction(opts, 'MARK_READ', unreadIds).catch(() => undefined);
          setMessages((prev) =>
            prev.map((m) => (m.threadId === item.threadId ? {...m, isUnread: false} : m)),
          );
          loadLabels();
        }
      }
    } catch (err) {
      setThreadError(
        err instanceof Error ? err.message : 'Unable to load conversation.',
      );
    } finally {
      setIsLoadingThread(false);
    }
  };

  const executeBulkAction = async (action: BulkActionType, messageIds: string[]) => {
    const opts = getReqOpts();
    if (!opts || messageIds.length === 0) return;

    setActionBusy(true);
    try {
      await performBulkAction(opts, action, messageIds);

      if (
        action === 'ARCHIVE' ||
        action === 'TRASH' ||
        action === 'UNTRASH' ||
        action === 'SPAM' ||
        action === 'NOT_SPAM' ||
        action === 'DELETE_FOREVER'
      ) {
        const idSet = new Set(messageIds);
        setMessages((prev) => prev.filter((m) => !idSet.has(m.id)));
        if (selectedThreadId && threadMessages.some((m) => idSet.has(m.id))) {
          setSelectedThreadId(null);
          setThreadMessages([]);
        }
      } else if (action === 'MARK_READ') {
        const idSet = new Set(messageIds);
        setMessages((prev) =>
          prev.map((m) => (idSet.has(m.id) ? {...m, isUnread: false} : m)),
        );
      } else if (action === 'MARK_UNREAD') {
        const idSet = new Set(messageIds);
        setMessages((prev) =>
          prev.map((m) => (idSet.has(m.id) ? {...m, isUnread: true} : m)),
        );
      } else if (action === 'STAR' || action === 'UNSTAR') {
        const idSet = new Set(messageIds);
        const starred = action === 'STAR';
        setMessages((prev) =>
          prev.map((m) => (idSet.has(m.id) ? {...m, isStarred: starred} : m)),
        );
        setThreadMessages((prev) =>
          prev.map((m) => (idSet.has(m.id) ? {...m, isStarred: starred} : m)),
        );
      }

      setSelectedMessageIds(new Set());
      loadLabels();
      showToast('Mailbox updated.');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Unable to update messages.',
        'error',
      );
    } finally {
      setActionBusy(false);
    }
  };

  const requestActionWithConfirmation = (action: BulkActionType, messageIds: string[]) => {
    if (messageIds.length === 0) return;

    // Non-destructive read/star toggles execute immediately; folder moves & deletions confirm explicitly
    if (
      action === 'MARK_READ' ||
      action === 'MARK_UNREAD' ||
      action === 'STAR' ||
      action === 'UNSTAR'
    ) {
      void executeBulkAction(action, messageIds);
      return;
    }

    const count = messageIds.length;
    const map: Record<string, {title: string; description: string; danger?: boolean}> = {
      ARCHIVE: {
        title: `Archive ${count} message(s)?`,
        description: 'Archived messages are removed from Inbox and remain accessible in All mail.',
      },
      TRASH: {
        title: `Move ${count} message(s) to Trash?`,
        description: 'Messages in Trash can be restored or permanently purged.',
        danger: true,
      },
      UNTRASH: {
        title: `Restore ${count} message(s)?`,
        description: 'Restored messages will move back out of Trash.',
      },
      SPAM: {
        title: `Report ${count} message(s) as spam?`,
        description: 'Selected messages will be moved to Spam.',
        danger: true,
      },
      NOT_SPAM: {
        title: `Mark ${count} message(s) as not spam?`,
        description: 'Selected messages will be moved back to Inbox.',
      },
      DELETE_FOREVER: {
        title: `Permanently delete ${count} message(s)?`,
        description:
          'This action cannot be undone. Messages will be permanently removed if permitted by your connected Gmail scope.',
        danger: true,
      },
    };

    const meta = map[action];
    setPendingActionConfirm({
      action,
      messageIds,
      title: meta.title,
      description: meta.description,
      danger: meta.danger,
    });
  };

  const handleToggleStar = (item: ThreadListItem) => {
    void executeBulkAction(item.isStarred ? 'UNSTAR' : 'STAR', [item.id]);
  };

  const handleReplyOrForward = (
    msg: EmailMessage,
    mode: 'reply' | 'replyAll' | 'forward',
  ) => {
    const myEmail = activeAccount?.email.toLowerCase() || '';
    const replySubject = msg.subject.toLowerCase().startsWith('re:')
      ? msg.subject
      : `Re: ${msg.subject}`;
    const fwdSubject = msg.subject.toLowerCase().startsWith('fwd:')
      ? msg.subject
      : `Fwd: ${msg.subject}`;

    const quotedHtml = `<br/><br/><blockquote style="margin:0 0 0 12px;padding-left:12px;border-left:2px solid #ccc;color:#555"><p>On ${msg.date}, ${msg.from.name} &lt;${msg.from.email}&gt; wrote:</p>${
      msg.htmlBody || msg.textBody.replace(/\n/g, '<br/>')
    }</blockquote>`;

    if (mode === 'forward') {
      setComposeInitial({
        mode: 'forward',
        to: '',
        subject: fwdSubject,
        htmlBody: quotedHtml,
      });
      return;
    }

    const toAddress = msg.from.email;
    let ccAddresses = '';
    if (mode === 'replyAll') {
      const others = [...msg.to, ...msg.cc]
        .map((r) => r.email)
        .filter((e) => e && e.toLowerCase() !== myEmail && e.toLowerCase() !== toAddress.toLowerCase());
      ccAddresses = Array.from(new Set(others)).join(', ');
    }

    setComposeInitial({
      mode,
      to: toAddress,
      cc: ccAddresses,
      subject: replySubject,
      htmlBody: quotedHtml,
      threadId: msg.threadId,
    });
  };

  const handleSendCompose = async (payload: ComposePayload, fromEmail: string) => {
    const opts = getReqOpts(fromEmail);
    if (!opts) throw new Error('Account session expired. Please reconnect.');
    await sendEmail(opts, payload);
    showToast('Email sent successfully.');
    if (destination === 'SENT' || destination === 'DRAFTS') {
      void loadMailbox(destination, searchQuery);
    }
    void loadLabels();
  };

  const handleSaveDraft = async (
    payload: ComposePayload,
    fromEmail: string,
    draftId?: string,
  ): Promise<string> => {
    const opts = getReqOpts(fromEmail);
    if (!opts) throw new Error('Account session expired. Please reconnect.');
    const saved = await saveDraft(opts, payload, draftId);
    if (destination === 'DRAFTS') {
      void loadMailbox('DRAFTS', searchQuery);
    }
    void loadLabels();
    return saved.id;
  };

  const handleDiscardDraft = async (draftId: string, fromEmail: string) => {
    const opts = getReqOpts(fromEmail);
    if (!opts) return;
    await deleteDraft(opts, draftId);
    if (destination === 'DRAFTS') {
      void loadMailbox('DRAFTS', searchQuery);
    }
    void loadLabels();
    showToast('Draft discarded.');
  };

  const handleCreateLabel = async (name: string) => {
    const opts = getReqOpts();
    if (!opts) return;
    try {
      await createLabel(opts, name);
      await loadLabels();
      showToast(`Label "${name}" created.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to create label.', 'error');
    }
  };

  const handleDownloadAttachment = async (messageId: string, att: EmailAttachment) => {
    const opts = getReqOpts();
    if (!opts || !att.attachmentId) return;
    try {
      await downloadAttachment(opts, {
        messageId,
        attachmentId: att.attachmentId,
        filename: att.filename,
        mimeType: att.mimeType,
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Download failed.', 'error');
    }
  };

  const destinationTitle = useMemo(() => {
    if (destination.startsWith('LABEL:')) {
      const id = destination.slice('LABEL:'.length);
      return labels.find((l) => l.id === id)?.name || 'Label';
    }
    return DESTINATION_TITLES[destination] || 'Mail';
  }, [destination, labels]);

  const primaryUnreadCount = useMemo(() => {
    const lbl = labels.find((l) => l.id === 'CATEGORY_PERSONAL') || labels.find((l) => l.id === 'INBOX');
    return lbl?.threadsUnread ?? lbl?.messagesUnread ?? 0;
  }, [labels]);

  if (isCheckingAuth) {
    return (
      <div className="min-h-screen bg-[#121316] flex items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#A8C7FA] border-t-transparent" />
      </div>
    );
  }

  if (needsAuth || !activeAccount) {
    return (
      <>
        <SignedOutView />
        <OfflineIndicator />
      </>
    );
  }

  if (needsConsentChallenge) {
    return (
      <>
        <ConsentVerificationModal />
        <OfflineIndicator />
      </>
    );
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED]">
      <NavigationDrawer
        openMobile={drawerOpenMobile}
        collapsedDesktop={sidebarCollapsed}
        activeDestination={destination}
        isSettingsRoute={isSettingsRoute}
        labels={labels}
        onSelectDestination={(dest) => {
          setDestination(dest);
          setSearchQuery('');
          setSelectedThreadId(null);
          if (isSettingsRoute) navigate('/');
        }}
        onOpenSettings={() => navigate('/settings')}
        onOpenCompose={() =>
          setComposeInitial({
            mode: 'new',
            to: '',
            subject: '',
            htmlBody: '',
          })
        }
        onCreateLabel={handleCreateLabel}
        onOpenPrivacyInfo={() => setPrivacyModalOpen(true)}
        onCloseMobile={() => setDrawerOpenMobile(false)}
      />

      {/* Main Content Area */}
      <div className="flex flex-1 flex-col min-w-0 h-full overflow-hidden">
        {isSettingsRoute ? (
          <SettingsView
            onBack={() => navigate('/')}
            onOpenPrivacyInfo={() => setPrivacyModalOpen(true)}
          />
        ) : (
          <>
            <SearchBarHeader
              activeAccount={activeAccount}
              searchQuery={searchQuery}
              onSearchSubmit={(q) => {
                setSearchQuery(q);
                setSelectedThreadId(null);
              }}
              onClearSearch={() => {
                setSearchQuery('');
                setSelectedThreadId(null);
              }}
              onOpenMenu={() => {
                if (window.innerWidth >= 1024) {
                  setSidebarCollapsed((v) => !v);
                } else {
                  setDrawerOpenMobile(true);
                }
              }}
              onOpenAccountSwitcher={() => setAccountModalOpen(true)}
            />

            {newMailBanner && (
              <div className="mx-4 mt-1 flex items-center justify-between rounded-full bg-[#C2E7FF] dark:bg-[#394457] px-4 py-1.5 text-xs font-medium text-[#001D35] dark:text-[#C2E7FF]">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5" />
                  New messages arrived in Primary
                </span>
                <button
                  type="button"
                  onClick={() => loadMailbox(destination, searchQuery)}
                  className="underline font-semibold"
                >
                  Refresh now
                </button>
              </div>
            )}

            <div
              className="flex flex-1 min-h-0 overflow-hidden"
              onScroll={(e) => {
                if (!settings.hideBottomNavOnScroll) return;
                const el = e.target as HTMLElement;
                if (el.scrollTop > lastScrollTopRef.current + 18) {
                  setBottomNavHidden(true);
                } else if (el.scrollTop < lastScrollTopRef.current - 12) {
                  setBottomNavHidden(false);
                }
                lastScrollTopRef.current = el.scrollTop;
              }}
            >
              {/* Message List Column */}
              <div
                className={`${
                  selectedThreadId
                    ? settings.desktopSplitView
                      ? 'hidden lg:block lg:w-[44%] lg:border-r lg:border-black/8 lg:dark:border-white/8'
                      : 'hidden'
                    : 'w-full'
                } h-full overflow-hidden`}
              >
                <EmailList
                  destination={destination}
                  destinationTitle={destinationTitle}
                  searchQuery={searchQuery}
                  messages={messages}
                  categorySummaries={categorySummaries}
                  selectedThreadId={selectedThreadId}
                  selectedMessageIds={selectedMessageIds}
                  isLoading={isLoadingList}
                  isLoadingMore={isLoadingMore}
                  hasMore={Boolean(nextPageToken)}
                  error={listError}
                  lastSyncedAt={lastSyncedAt}
                  onRefresh={() => loadMailbox(destination, searchQuery)}
                  onLoadMore={() => loadMailbox(destination, searchQuery, nextPageToken)}
                  onOpenMessage={handleOpenMessage}
                  onSelectCategory={(dest) => {
                    setDestination(dest);
                    setSearchQuery('');
                    setSelectedThreadId(null);
                  }}
                  onToggleSelect={(id) => {
                    setSelectedMessageIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    });
                  }}
                  onSelectAll={() =>
                    setSelectedMessageIds(new Set(messages.map((m) => m.id)))
                  }
                  onClearSelection={() => setSelectedMessageIds(new Set())}
                  onToggleStar={handleToggleStar}
                  onBulkAction={(action) =>
                    requestActionWithConfirmation(action, Array.from(selectedMessageIds))
                  }
                />
              </div>

              {/* Email Detail Column */}
              {selectedThreadId && (
                <div className="flex-1 h-full overflow-hidden">
                  <EmailDetailView
                    messages={threadMessages}
                    destination={destination}
                    isLoading={isLoadingThread}
                    error={threadError}
                    onBack={() => {
                      setSelectedThreadId(null);
                      setThreadMessages([]);
                    }}
                    onAction={(action, ids) => requestActionWithConfirmation(action, ids)}
                    onReply={handleReplyOrForward}
                    onDownloadAttachment={handleDownloadAttachment}
                  />
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Mobile Tonal Compose FAB (matching reference screenshot) */}
      {!isSettingsRoute && !selectedThreadId && (
        <button
          type="button"
          onClick={() =>
            setComposeInitial({
              mode: 'new',
              to: '',
              subject: '',
              htmlBody: '',
            })
          }
          className={`lg:hidden fixed right-4 z-30 flex items-center gap-3 rounded-2xl bg-[#C2E7FF] dark:bg-[#394457] px-4 py-3.5 text-sm font-medium text-[#001D35] dark:text-[#C2E7FF] shadow-lg transition-all duration-200 ${
            bottomNavHidden ? 'bottom-5' : 'bottom-[74px]'
          }`}
        >
          <Pencil className="h-5 w-5" />
          <span>{t('compose')}</span>
        </button>
      )}

      {/* Mobile Compact Bottom Navigation Bar (<= 15% height cap) */}
      {!isSettingsRoute && !selectedThreadId && (
        <nav
          aria-label="Mobile quick navigation"
          className={`lg:hidden fixed bottom-0 left-0 right-0 z-20 flex h-14 items-center justify-around bg-[#EDF2FA]/95 dark:bg-[#1B1C20]/95 backdrop-blur-md border-t border-black/8 dark:border-white/8 pb-safe transition-transform duration-200 ${
            bottomNavHidden ? 'translate-y-full' : 'translate-y-0'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              setDestination('PRIMARY');
              setSearchQuery('');
            }}
            className="relative flex flex-col items-center justify-center min-w-[64px] h-11"
          >
            <span
              className={`flex items-center justify-center rounded-full px-5 py-1 transition-colors ${
                destination === 'PRIMARY'
                  ? 'bg-[#C2E7FF] dark:bg-[#394457] text-[#001D35] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#9AA0A6]'
              }`}
            >
              <Mail className="h-5 w-5" />
            </span>
            {primaryUnreadCount > 0 && (
              <span className="absolute -top-0.5 right-2 rounded-full bg-[#B3261E] dark:bg-[#F2B8B5] px-1.5 py-0.2 text-[10px] font-bold text-white dark:text-[#601410] tabular-nums">
                {primaryUnreadCount > 99 ? '99+' : primaryUnreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              setDestination('STARRED');
              setSearchQuery('');
            }}
            aria-label={t('starredTab')}
            className="flex flex-col items-center justify-center min-w-[64px] h-11"
          >
            <span
              className={`flex items-center justify-center rounded-full px-5 py-1 transition-colors ${
                destination === 'STARRED'
                  ? 'bg-[#C2E7FF] dark:bg-[#394457] text-[#001D35] dark:text-[#C2E7FF]'
                  : 'text-[#444746] dark:text-[#9AA0A6]'
              }`}
            >
              <Star className="h-5 w-5" />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setAccountModalOpen(true)}
            aria-label={t('accountsTab')}
            className="flex flex-col items-center justify-center min-w-[64px] h-11 text-[#444746] dark:text-[#9AA0A6]"
          >
            <span className="flex items-center justify-center rounded-full px-5 py-1">
              <Users className="h-5 w-5" />
            </span>
          </button>
        </nav>
      )}

      {/* Modals */}
      <AccountSwitcherModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        onOpenPrivacyInfo={() => setPrivacyModalOpen(true)}
      />

      <PrivacyInfoModal
        open={privacyModalOpen}
        onClose={() => setPrivacyModalOpen(false)}
      />

      <ComposeModal
        open={Boolean(composeInitial)}
        initial={composeInitial}
        onClose={() => setComposeInitial(null)}
        onSend={handleSendCompose}
        onSaveDraft={handleSaveDraft}
        onDiscardDraft={handleDiscardDraft}
        onOpenSettings={() => navigate('/settings')}
      />

      <ConfirmDialog
        open={Boolean(pendingActionConfirm)}
        title={pendingActionConfirm?.title || ''}
        description={pendingActionConfirm?.description || ''}
        confirmLabel="Confirm"
        variant={pendingActionConfirm?.danger ? 'danger' : 'default'}
        isLoading={actionBusy}
        onConfirm={async () => {
          if (!pendingActionConfirm) return;
          await executeBulkAction(
            pendingActionConfirm.action,
            pendingActionConfirm.messageIds,
          );
          setPendingActionConfirm(null);
        }}
        onCancel={() => setPendingActionConfirm(null)}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-6 right-4 z-50 rounded-full px-4 py-2.5 text-xs font-medium shadow-xl ${
            toast.type === 'error'
              ? 'bg-[#B3261E] text-white dark:bg-[#F2B8B5] dark:text-[#601410]'
              : 'bg-[#1F1F1F] text-white dark:bg-[#E8EAED] dark:text-[#121316]'
          }`}
        >
          {toast.message}
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
};
