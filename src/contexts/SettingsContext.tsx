import React, {createContext, useContext, useEffect, useState} from 'react';
import {DEFAULT_SETTINGS} from '../../shared/constants/mail.ts';
import type {MailBoxSettings} from '../../shared/types/mail.ts';

const SETTINGS_STORAGE_KEY = 'mailbox_settings_v2';
const LEGACY_SETTINGS_STORAGE_KEY = 'mailbox_settings_v1';

interface SettingsContextValue {
  settings: MailBoxSettings;
  updateSettings: (patch: Partial<MailBoxSettings>) => void;
  resetLocalCache: () => void;
  t: (key: string) => string;
}

const TRANSLATIONS: Record<'en' | 'id', Record<string, string>> = {
  en: {
    searchPlaceholder: 'Search in mail',
    primary: 'Primary',
    promotions: 'Promotions',
    social: 'Social',
    updates: 'Updates',
    forums: 'Forums',
    allLabels: 'All labels',
    starred: 'Starred',
    snoozed: 'Snoozed',
    important: 'Important',
    sent: 'Sent',
    scheduled: 'Scheduled',
    drafts: 'Drafts',
    allMail: 'All mail',
    spam: 'Spam',
    trash: 'Trash',
    createLabel: 'Create label',
    settings: 'Settings',
    compose: 'Compose',
    newSuffix: 'new',
    mailTab: 'Mail',
    starredTab: 'Starred',
    accountsTab: 'Accounts',
    reply: 'Reply',
    replyAll: 'Reply all',
    forward: 'Forward',
    archive: 'Archive',
    delete: 'Delete',
    restore: 'Restore',
    deleteForever: 'Delete forever',
    markRead: 'Mark as read',
    markUnread: 'Mark as unread',
    reportSpam: 'Report spam',
    notSpam: 'Not spam',
    from: 'From',
    to: 'To',
    cc: 'Cc',
    bcc: 'Bcc',
    subject: 'Subject',
    writeEmail: 'Compose email',
    saveDraft: 'Save draft',
    discardDraft: 'Discard',
    send: 'Send',
    addAccount: 'Add another account',
    manageSession: 'Manage MailBox sessions',
    signOutCurrent: 'Sign out of current account',
    signOutAll: 'Sign out of all accounts',
    disconnectAuth: 'Disconnect MailBox authorization',
    privacyPolicy: 'Privacy Policy',
    termsOfService: 'Terms of Service',
  },
  id: {
    searchPlaceholder: 'Telusuri dalam email',
    primary: 'Utama',
    promotions: 'Promosi',
    social: 'Sosial',
    updates: 'Info Terbaru',
    forums: 'Forum',
    allLabels: 'Semua label',
    starred: 'Berbintang',
    snoozed: 'Ditunda',
    important: 'Penting',
    sent: 'Terkirim',
    scheduled: 'Terjadwal',
    drafts: 'Draf',
    allMail: 'Semua email',
    spam: 'Spam',
    trash: 'Sampah',
    createLabel: 'Buat label',
    settings: 'Setelan',
    compose: 'Tulis',
    newSuffix: 'baru',
    mailTab: 'Email',
    starredTab: 'Berbintang',
    accountsTab: 'Akun',
    reply: 'Balas',
    replyAll: 'Balas semua',
    forward: 'Teruskan',
    archive: 'Arsipkan',
    delete: 'Hapus',
    restore: 'Pulihkan',
    deleteForever: 'Hapus permanen',
    markRead: 'Tandai sudah dibaca',
    markUnread: 'Tandai belum dibaca',
    reportSpam: 'Laporkan spam',
    notSpam: 'Bukan spam',
    from: 'Dari',
    to: 'Kepada',
    cc: 'Cc',
    bcc: 'Bcc',
    subject: 'Subjek',
    writeEmail: 'Tulis email',
    saveDraft: 'Simpan draf',
    discardDraft: 'Hapus draf',
    send: 'Kirim',
    addAccount: 'Tambahkan akun lainnya',
    manageSession: 'Kelola sesi MailBox',
    signOutCurrent: 'Keluar dari akun ini',
    signOutAll: 'Keluar dari semua akun',
    disconnectAuth: 'Putuskan otorisasi MailBox',
    privacyPolicy: 'Kebijakan Privasi',
    termsOfService: 'Persyaratan Layanan',
  },
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

function loadSettings(): MailBoxSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      return {...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<MailBoxSettings>)};
    }
    const legacy = localStorage.getItem(LEGACY_SETTINGS_STORAGE_KEY);
    if (legacy) {
      const parsedLegacy = JSON.parse(legacy) as Partial<MailBoxSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsedLegacy,
        externalImagesPolicy: 'always',
      };
    }
    return DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export const SettingsProvider: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [settings, setSettings] = useState<MailBoxSettings>(() => loadSettings());

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota
    }
  }, [settings]);

  useEffect(() => {
    const root = document.documentElement;
    const applyTheme = () => {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      const shouldDark =
        settings.theme === 'dark' || (settings.theme === 'system' && prefersDark);
      if (shouldDark) {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', shouldDark ? '#121316' : '#F6F8FC');
      }
    };

    applyTheme();
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    mq.addEventListener('change', applyTheme);
    return () => mq.removeEventListener('change', applyTheme);
  }, [settings.theme]);

  const updateSettings = (patch: Partial<MailBoxSettings>) => {
    setSettings((prev) => ({...prev, ...patch}));
  };

  const resetLocalCache = () => {
    try {
      const accountsRaw = localStorage.getItem('mailbox_known_accounts_v1');
      const activeRaw = localStorage.getItem('mailbox_active_account_v1');
      localStorage.clear();
      if (accountsRaw) localStorage.setItem('mailbox_known_accounts_v1', accountsRaw);
      if (activeRaw) localStorage.setItem('mailbox_active_account_v1', activeRaw);
    } catch {
      // Ignore
    }
  };

  const t = (key: string) => TRANSLATIONS[settings.language]?.[key] || TRANSLATIONS.en[key] || key;

  return (
    <SettingsContext.Provider value={{settings, updateSettings, resetLocalCache, t}}>
      {children}
    </SettingsContext.Provider>
  );
};

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error('useSettings must be used within SettingsProvider');
  }
  return ctx;
}
