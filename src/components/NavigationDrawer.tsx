import React, {useState} from 'react';
import {
  Bookmark,
  CalendarClock,
  Clock,
  FileText,
  HelpCircle,
  Inbox,
  Info,
  Mails,
  MessagesSquare,
  OctagonAlert,
  Pencil,
  Plus,
  Send,
  Settings,
  Star,
  Tag,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {MAILBOX_BRAND_LOGO} from '../../shared/constants/mail.ts';
import type {GmailLabel, MailDestination} from '../../shared/types/mail.ts';
import {useSettings} from '../contexts/SettingsContext.tsx';

interface NavigationDrawerProps {
  openMobile: boolean;
  collapsedDesktop: boolean;
  activeDestination: MailDestination;
  isSettingsRoute: boolean;
  labels: GmailLabel[];
  onSelectDestination: (dest: MailDestination) => void;
  onOpenSettings: () => void;
  onOpenCompose: () => void;
  onCreateLabel: (name: string) => Promise<void>;
  onOpenPrivacyInfo: () => void;
  onCloseMobile: () => void;
}

function formatBadgeCount(n?: number): string | null {
  if (!n || n <= 0) return null;
  if (n > 999) return '999+';
  return String(n);
}

export const NavigationDrawer: React.FC<NavigationDrawerProps> = ({
  openMobile,
  collapsedDesktop,
  activeDestination,
  isSettingsRoute,
  labels,
  onSelectDestination,
  onOpenSettings,
  onOpenCompose,
  onCreateLabel,
  onOpenPrivacyInfo,
  onCloseMobile,
}) => {
  const {t} = useSettings();
  const [creatingLabel, setCreatingLabel] = useState(false);
  const [newLabelName, setNewLabelName] = useState('');
  const [labelBusy, setLabelBusy] = useState(false);

  const labelMap = new Map<string, GmailLabel>();
  for (const l of labels) {
    labelMap.set(l.id, l);
  }
  const userLabels = labels.filter((l) => l.type === 'user');

  const getUnread = (id: string) => {
    const lbl = labelMap.get(id);
    return lbl?.threadsUnread ?? lbl?.messagesUnread ?? 0;
  };
  const getTotal = (id: string) => {
    const lbl = labelMap.get(id);
    return lbl?.threadsTotal ?? lbl?.messagesTotal ?? 0;
  };

  const handleLabelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newLabelName.trim();
    if (!trimmed || labelBusy) return;
    setLabelBusy(true);
    try {
      await onCreateLabel(trimmed);
      setNewLabelName('');
      setCreatingLabel(false);
    } finally {
      setLabelBusy(false);
    }
  };

  const categories: Array<{
    dest: MailDestination;
    label: string;
    icon: React.ReactNode;
    unread: number;
    pillClass?: string;
    plainCount?: boolean;
  }> = [
    {
      dest: 'PRIMARY',
      label: t('primary'),
      icon: <Inbox className="h-[18px] w-[18px]" />,
      unread: getUnread('CATEGORY_PERSONAL') || getUnread('INBOX'),
      plainCount: true,
    },
    {
      dest: 'PROMOTIONS',
      label: t('promotions'),
      icon: <Tag className="h-[18px] w-[18px]" />,
      unread: getUnread('CATEGORY_PROMOTIONS'),
      pillClass: 'bg-[#6DD58C] text-[#0B2E13]',
    },
    {
      dest: 'SOCIAL',
      label: t('social'),
      icon: <Users className="h-[18px] w-[18px]" />,
      unread: getUnread('CATEGORY_SOCIAL'),
      pillClass: 'bg-[#A8C7FA] text-[#062E6F]',
    },
    {
      dest: 'UPDATES',
      label: t('updates'),
      icon: <Info className="h-[18px] w-[18px]" />,
      unread: getUnread('CATEGORY_UPDATES'),
      pillClass: 'bg-[#E3A857] text-[#1F1F1F]',
    },
    {
      dest: 'FORUMS',
      label: t('forums'),
      icon: <MessagesSquare className="h-[18px] w-[18px]" />,
      unread: getUnread('CATEGORY_FORUMS'),
      pillClass: 'bg-[#D7B4F8] text-[#2D0A4E]',
    },
  ];

  const systemLabels: Array<{
    dest: MailDestination;
    label: string;
    icon: React.ReactNode;
    count?: number;
  }> = [
    {dest: 'STARRED', label: t('starred'), icon: <Star className="h-[18px] w-[18px]" />, count: getTotal('STARRED')},
    {dest: 'SNOOZED', label: t('snoozed'), icon: <Clock className="h-[18px] w-[18px]" />},
    {dest: 'IMPORTANT', label: t('important'), icon: <Bookmark className="h-[18px] w-[18px]" />, count: getUnread('IMPORTANT')},
    {dest: 'SENT', label: t('sent'), icon: <Send className="h-[18px] w-[18px]" />},
    {dest: 'SCHEDULED', label: t('scheduled'), icon: <CalendarClock className="h-[18px] w-[18px]" />},
    {dest: 'DRAFTS', label: t('drafts'), icon: <FileText className="h-[18px] w-[18px]" />, count: getTotal('DRAFT')},
    {dest: 'ALL', label: t('allMail'), icon: <Mails className="h-[18px] w-[18px]" />, count: getUnread('INBOX')},
    {dest: 'SPAM', label: t('spam'), icon: <OctagonAlert className="h-[18px] w-[18px]" />, count: getTotal('SPAM')},
    {dest: 'TRASH', label: t('trash'), icon: <Trash2 className="h-[18px] w-[18px]" />, count: getTotal('TRASH')},
  ];

  const navContent = (isCompactDesktop: boolean) => (
    <div className="flex h-full flex-col bg-[#F6F8FC] dark:bg-[#1B1C20] text-[#1F1F1F] dark:text-[#E8EAED]">
      <div className="flex items-center justify-between px-5 pt-4 pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={MAILBOX_BRAND_LOGO}
            alt="MailBox"
            className="h-7 w-7 shrink-0 rounded-lg object-contain bg-white p-0.5"
            referrerPolicy="no-referrer"
          />
          {!isCompactDesktop && (
            <span className="font-display text-xl font-medium tracking-tight truncate">
              MailBox
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="lg:hidden flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/8"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Desktop Compose CTA */}
      <div className="hidden lg:block px-3 pb-3">
        <button
          type="button"
          onClick={onOpenCompose}
          className={`flex items-center justify-center gap-3 rounded-2xl bg-[#C2E7FF] dark:bg-[#394457] text-[#001D35] dark:text-[#C2E7FF] font-medium shadow-sm hover:shadow-md transition-all ${
            isCompactDesktop ? 'h-12 w-12 mx-auto' : 'h-13 px-5 w-fit'
          }`}
        >
          <Pencil className="h-5 w-5 shrink-0" />
          {!isCompactDesktop && <span className="text-sm whitespace-nowrap">{t('compose')}</span>}
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 pb-4 space-y-0.5" aria-label="Mailbox folders">
        {categories.map((item) => {
          const isActive = !isSettingsRoute && activeDestination === item.dest;
          const badge = formatBadgeCount(item.unread);
          return (
            <button
              key={item.dest}
              type="button"
              onClick={() => {
                onSelectDestination(item.dest);
                onCloseMobile();
              }}
              className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-sm transition-colors ${
                isActive
                  ? 'bg-[#C2E7FF] text-[#001D35] dark:bg-[#394457] dark:text-[#D3E3FD] font-semibold'
                  : 'text-[#444746] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/6 font-medium'
              }`}
            >
              <span className="flex items-center gap-3.5 min-w-0">
                <span className="shrink-0">{item.icon}</span>
                {!isCompactDesktop && <span className="truncate">{item.label}</span>}
              </span>
              {!isCompactDesktop && badge && (
                item.plainCount ? (
                  <span className="text-xs tabular-nums opacity-85 ml-2">{badge}</span>
                ) : (
                  <span
                    className={`ml-2 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums whitespace-nowrap ${item.pillClass}`}
                  >
                    {item.unread > 99 ? '99+' : item.unread} {t('newSuffix')}
                  </span>
                )
              )}
            </button>
          );
        })}

        <div className="my-3 border-t border-black/8 dark:border-white/8" />
        {!isCompactDesktop && (
          <p className="px-4 py-1.5 text-xs font-medium text-[#444746] dark:text-[#9AA0A6]">
            {t('allLabels')}
          </p>
        )}

        {systemLabels.map((item) => {
          const isActive = !isSettingsRoute && activeDestination === item.dest;
          const countStr = formatBadgeCount(item.count);
          return (
            <button
              key={item.dest}
              type="button"
              onClick={() => {
                onSelectDestination(item.dest);
                onCloseMobile();
              }}
              className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-sm transition-colors ${
                isActive
                  ? 'bg-[#C2E7FF] text-[#001D35] dark:bg-[#394457] dark:text-[#D3E3FD] font-semibold'
                  : 'text-[#444746] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/6 font-medium'
              }`}
            >
              <span className="flex items-center gap-3.5 min-w-0">
                <span className="shrink-0">{item.icon}</span>
                {!isCompactDesktop && <span className="truncate">{item.label}</span>}
              </span>
              {!isCompactDesktop && countStr && (
                <span className="text-xs tabular-nums text-[#444746] dark:text-[#C4C7C5] ml-2">
                  {countStr}
                </span>
              )}
            </button>
          );
        })}

        {userLabels.map((lbl) => {
          const dest: MailDestination = `LABEL:${lbl.id}`;
          const isActive = !isSettingsRoute && activeDestination === dest;
          const unread = lbl.threadsUnread ?? lbl.messagesUnread ?? 0;
          return (
            <button
              key={lbl.id}
              type="button"
              onClick={() => {
                onSelectDestination(dest);
                onCloseMobile();
              }}
              className={`flex w-full items-center justify-between rounded-full px-4 py-2.5 text-sm transition-colors ${
                isActive
                  ? 'bg-[#C2E7FF] text-[#001D35] dark:bg-[#394457] dark:text-[#D3E3FD] font-semibold'
                  : 'text-[#444746] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/6 font-medium'
              }`}
            >
              <span className="flex items-center gap-3.5 min-w-0">
                <Tag className="h-[18px] w-[18px] shrink-0" />
                {!isCompactDesktop && <span className="truncate">{lbl.name}</span>}
              </span>
              {!isCompactDesktop && unread > 0 && (
                <span className="text-xs tabular-nums text-[#444746] dark:text-[#C4C7C5] ml-2">
                  {unread}
                </span>
              )}
            </button>
          );
        })}

        {!isCompactDesktop && (
          <>
            {!creatingLabel ? (
              <button
                type="button"
                onClick={() => setCreatingLabel(true)}
                className="flex w-full items-center gap-3.5 rounded-full px-4 py-2.5 text-sm font-medium text-[#444746] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/6 transition-colors"
              >
                <Plus className="h-[18px] w-[18px] shrink-0" />
                <span>{t('createLabel')}</span>
              </button>
            ) : (
              <form onSubmit={handleLabelSubmit} className="px-3 py-2 space-y-2">
                <input
                  type="text"
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  placeholder="Label name"
                  autoFocus
                  maxLength={64}
                  className="w-full rounded-xl bg-white dark:bg-[#28292E] border border-black/15 dark:border-white/15 px-3 py-2 text-sm outline-none focus:border-[#0B57D0] dark:focus:border-[#A8C7FA]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingLabel(false);
                      setNewLabelName('');
                    }}
                    className="rounded-full px-3 py-1 text-xs font-medium text-[#444746] dark:text-[#9AA0A6]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={labelBusy || !newLabelName.trim()}
                    className="rounded-full bg-[#394457] px-3 py-1 text-xs font-medium text-[#C2E7FF] disabled:opacity-50"
                  >
                    {labelBusy ? 'Saving...' : 'Create'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        <div className="my-3 border-t border-black/8 dark:border-white/8" />

        <button
          type="button"
          onClick={() => {
            onOpenSettings();
            onCloseMobile();
          }}
          className={`flex w-full items-center gap-3.5 rounded-full px-4 py-2.5 text-sm transition-colors ${
            isSettingsRoute
              ? 'bg-[#C2E7FF] text-[#001D35] dark:bg-[#394457] dark:text-[#D3E3FD] font-semibold'
              : 'text-[#444746] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/6 font-medium'
          }`}
        >
          <Settings className="h-[18px] w-[18px] shrink-0" />
          {!isCompactDesktop && <span>{t('settings')}</span>}
        </button>

        <button
          type="button"
          onClick={() => {
            onOpenPrivacyInfo();
            onCloseMobile();
          }}
          className="flex w-full items-center gap-3.5 rounded-full px-4 py-2.5 text-sm font-medium text-[#444746] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/6 transition-colors"
        >
          <HelpCircle className="h-[18px] w-[18px] shrink-0" />
          {!isCompactDesktop && <span>Privacy &amp; info</span>}
        </button>
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <aside
        className={`hidden lg:block shrink-0 border-r border-black/8 dark:border-white/8 transition-all duration-200 ${
          collapsedDesktop ? 'w-[76px]' : 'w-[272px]'
        }`}
      >
        {navContent(collapsedDesktop)}
      </aside>

      {/* Mobile slide-over drawer */}
      {openMobile && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[82vw] max-w-[310px] h-full shadow-2xl">
            {navContent(false)}
          </aside>
        </div>
      )}
    </>
  );
};
