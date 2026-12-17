import React, {useState} from 'react';
import {Menu, Search, SlidersHorizontal, X} from 'lucide-react';
import type {AccountProfile} from '../../shared/types/mail.ts';
import {useSettings} from '../contexts/SettingsContext.tsx';

interface SearchBarHeaderProps {
  activeAccount: AccountProfile;
  searchQuery: string;
  onSearchSubmit: (q: string) => void;
  onClearSearch: () => void;
  onOpenMenu: () => void;
  onOpenAccountSwitcher: () => void;
}

const QUICK_OPERATORS = [
  {label: 'Unread', op: 'is:unread'},
  {label: 'Starred', op: 'is:starred'},
  {label: 'Has attachment', op: 'has:attachment'},
  {label: 'Last 7 days', op: 'newer_than:7d'},
  {label: 'From sender', op: 'from:'},
];

export const SearchBarHeader: React.FC<SearchBarHeaderProps> = ({
  activeAccount,
  searchQuery,
  onSearchSubmit,
  onClearSearch,
  onOpenMenu,
  onOpenAccountSwitcher,
}) => {
  const {t} = useSettings();
  const [draft, setDraft] = useState(searchQuery);
  const [showFilters, setShowFilters] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setShowFilters(false);
    onSearchSubmit(draft.trim());
  };

  const appendOperator = (op: string) => {
    const next = draft.trim() ? `${draft.trim()} ${op}` : op;
    setDraft(next);
    if (!op.endsWith(':')) {
      onSearchSubmit(next);
      setShowFilters(false);
    }
  };

  return (
    <header className="relative px-3 pt-2.5 pb-1.5 bg-[#F6F8FC] dark:bg-[#121316]">
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-2.5 py-1.5 shadow-xs"
      >
        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="Open navigation menu"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#444746] dark:text-[#E8EAED] hover:bg-black/8 dark:hover:bg-white/10"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div className="flex flex-1 items-center gap-2 min-w-0">
          <Search className="hidden sm:block h-4 w-4 text-[#444746] dark:text-[#9AA0A6] shrink-0" />
          <input
            type="search"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t('searchPlaceholder')}
            aria-label={t('searchPlaceholder')}
            className="w-full bg-transparent text-[15px] text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#444746] dark:placeholder:text-[#C4C7C5] outline-none"
          />
        </div>

        {draft && (
          <button
            type="button"
            onClick={() => {
              setDraft('');
              onClearSearch();
            }}
            aria-label="Clear search"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          title="Search operators"
          aria-label="Toggle search filters"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[#444746] dark:text-[#C4C7C5] hover:bg-black/8 dark:hover:bg-white/10"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onOpenAccountSwitcher}
          aria-label="Switch MailBox account"
          className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-full overflow-hidden ring-1 ring-black/10 dark:ring-white/15"
        >
          {activeAccount.avatarUrl ? (
            <img
              src={activeAccount.avatarUrl}
              alt={activeAccount.name}
              className="h-full w-full object-cover"
              referrerPolicy="no-referrer"
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-[#394457] text-xs font-semibold text-[#C2E7FF]">
              {activeAccount.name.slice(0, 1).toUpperCase()}
            </span>
          )}
        </button>
      </form>

      {showFilters && (
        <div className="mailbox-dropdown-panel absolute left-3 right-3 top-full z-40 mt-1 rounded-2xl bg-white/95 dark:bg-[#22242B]/95 backdrop-blur-xl border border-black/10 dark:border-white/12 p-2 shadow-xl shadow-black/15 dark:shadow-black/50 flex flex-wrap items-center gap-1.5">
          {QUICK_OPERATORS.map((item) => (
            <button
              key={item.op}
              type="button"
              onClick={() => appendOperator(item.op)}
              className="rounded-xl bg-[#EDF2FA] dark:bg-[#28292E] border border-black/8 dark:border-white/10 px-3 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-[#C2E7FF]/45 dark:hover:bg-[#394457] transition-colors"
            >
              {item.label} <span className="font-mono opacity-65">({item.op})</span>
            </button>
          ))}
        </div>
      )}
    </header>
  );
};
