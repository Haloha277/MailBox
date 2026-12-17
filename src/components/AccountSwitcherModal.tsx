import React, {useState} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  LogOut,
  RefreshCw,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {useSettings} from '../contexts/SettingsContext.tsx';
import {ConfirmDialog} from './ConfirmDialog.tsx';

interface AccountSwitcherModalProps {
  open: boolean;
  onClose: () => void;
  onOpenPrivacyInfo: () => void;
}

export const AccountSwitcherModal: React.FC<AccountSwitcherModalProps> = ({
  open,
  onClose,
  onOpenPrivacyInfo,
}) => {
  const {
    accounts,
    activeAccount,
    isAuthenticating,
    connectAccount,
    switchAccount,
    signOutAccount,
    signOutAll,
    disconnectAuthorization,
  } = useAccounts();
  const {t} = useSettings();
  const [expandedList, setExpandedList] = useState(true);
  const [confirmState, setConfirmState] = useState<{
    type: 'SIGN_OUT_ONE' | 'SIGN_OUT_ALL' | 'REVOKE';
    email?: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!open || !activeAccount) return null;

  const otherAccounts = accounts.filter((a) => a.email !== activeAccount.email);

  const handleConfirm = async () => {
    if (!confirmState) return;
    setBusy(true);
    try {
      if (confirmState.type === 'SIGN_OUT_ONE' && confirmState.email) {
        signOutAccount(confirmState.email);
        onClose();
      } else if (confirmState.type === 'SIGN_OUT_ALL') {
        await signOutAll();
        onClose();
      } else if (confirmState.type === 'REVOKE' && confirmState.email) {
        await disconnectAuthorization(confirmState.email);
        onClose();
      }
    } finally {
      setBusy(false);
      setConfirmState(null);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="Account switcher"
      >
        <div className="w-full max-w-md rounded-3xl bg-[#EDF2FA] dark:bg-[#1B1C20] text-[#1F1F1F] dark:text-[#E8EAED] shadow-2xl border border-black/8 dark:border-white/10 p-4 sm:p-5 my-auto">
          <div className="flex items-center justify-between mb-3 px-1">
            <span className="text-sm font-medium text-[#444746] dark:text-[#9AA0A6]">
              MailBox Accounts
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close account switcher"
              className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Primary Active Account Card (matching reference screenshot) */}
          <div className="rounded-3xl bg-white dark:bg-[#25262B] p-4 shadow-xs border border-black/5 dark:border-white/6">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                {activeAccount.avatarUrl ? (
                  <img
                    src={activeAccount.avatarUrl}
                    alt={activeAccount.name}
                    className="h-12 w-12 rounded-full object-cover shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#394457] text-base font-semibold text-[#C2E7FF]">
                    {activeAccount.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="min-w-0">
                  <p className="truncate text-base font-medium">{activeAccount.name}</p>
                  <p className="truncate text-xs text-[#444746] dark:text-[#9AA0A6]">
                    {activeAccount.email}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpandedList((v) => !v)}
                aria-label="Toggle connected accounts"
                className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F1F3F4] dark:bg-[#32343A]"
              >
                {expandedList ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            </div>

            {activeAccount.needsReauth ? (
              <button
                type="button"
                disabled={isAuthenticating}
                onClick={() => connectAccount(activeAccount.email)}
                className="mt-4 w-full flex items-center justify-center gap-2 rounded-full bg-[#0B57D0] dark:bg-[#394457] py-2.5 px-4 text-sm font-medium text-white dark:text-[#C2E7FF]"
              >
                <RefreshCw className="h-4 w-4" />
                <span>Reconnect this account</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmState({type: 'REVOKE', email: activeAccount.email})}
                className="mt-4 w-full flex items-center justify-center gap-2 rounded-full border border-black/15 dark:border-white/15 py-2 px-4 text-xs font-medium hover:bg-black/5 dark:hover:bg-white/8 transition-colors"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                <span>{t('disconnectAuth')}</span>
              </button>
            )}
          </div>

          {expandedList && (
            <div className="mt-2 rounded-3xl bg-white dark:bg-[#25262B] overflow-hidden border border-black/5 dark:border-white/6">
              {otherAccounts.map((acc) => (
                <button
                  key={acc.email}
                  type="button"
                  onClick={() => {
                    switchAccount(acc.email);
                    onClose();
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-black/5 dark:hover:bg-white/6 border-b border-black/5 dark:border-white/6 transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {acc.avatarUrl ? (
                      <img
                        src={acc.avatarUrl}
                        alt={acc.name}
                        className="h-9 w-9 rounded-full object-cover shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#394457] text-sm font-semibold text-[#C2E7FF]">
                        {acc.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{acc.name}</p>
                      <p className="truncate text-xs text-[#444746] dark:text-[#9AA0A6]">
                        {acc.email}
                      </p>
                    </div>
                  </div>
                  {acc.needsReauth ? (
                    <span className="text-[11px] font-medium text-amber-600 dark:text-[#E3A857] shrink-0">
                      Reconnect
                    </span>
                  ) : (
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-[#6DD58C] shrink-0" />
                  )}
                </button>
              ))}

              <button
                type="button"
                disabled={isAuthenticating}
                onClick={async () => {
                  const connected = await connectAccount();
                  if (connected) onClose();
                }}
                className="flex w-full items-center gap-3.5 px-4 py-3.5 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/6 border-b border-black/5 dark:border-white/6 transition-colors disabled:opacity-50"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EDF2FA] dark:bg-[#32343A]">
                  <UserPlus className="h-4 w-4" />
                </div>
                <span>{isAuthenticating ? 'Connecting...' : t('addAccount')}</span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmState({type: 'SIGN_OUT_ONE', email: activeAccount.email})}
                className="flex w-full items-center gap-3.5 px-4 py-3.5 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/6 border-b border-black/5 dark:border-white/6 transition-colors"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#EDF2FA] dark:bg-[#32343A]">
                  <LogOut className="h-4 w-4" />
                </div>
                <span>{t('signOutCurrent')}</span>
              </button>

              {accounts.length > 1 && (
                <button
                  type="button"
                  onClick={() => setConfirmState({type: 'SIGN_OUT_ALL'})}
                  className="flex w-full items-center gap-3.5 px-4 py-3.5 text-sm font-medium text-red-600 dark:text-[#F2B8B5] hover:bg-black/5 dark:hover:bg-white/6 transition-colors"
                >
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-red-500/10">
                    <LogOut className="h-4 w-4" />
                  </div>
                  <span>{t('signOutAll')}</span>
                </button>
              )}
            </div>
          )}

          <div className="mt-4 flex items-center justify-center gap-2 text-xs text-[#444746] dark:text-[#9AA0A6]">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPrivacyInfo();
              }}
              className="hover:underline"
            >
              {t('privacyPolicy')}
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPrivacyInfo();
              }}
              className="hover:underline"
            >
              {t('termsOfService')}
            </button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={
          confirmState?.type === 'REVOKE'
            ? 'Disconnect MailBox authorization?'
            : confirmState?.type === 'SIGN_OUT_ALL'
              ? 'Sign out of all MailBox accounts?'
              : 'Sign out of MailBox?'
        }
        description={
          confirmState?.type === 'REVOKE'
            ? `This revokes MailBox's Google API authorization for ${confirmState.email} and removes it from MailBox. Your Google account remains untouched on your device and in Gmail.`
            : confirmState?.type === 'SIGN_OUT_ALL'
              ? 'All MailBox sessions will be cleared from this browser. Your Google accounts on your device and the official Gmail app will not be affected.'
              : `This signs ${confirmState?.email} out of MailBox only. Your device Google account and official Gmail app will remain signed in.`
        }
        confirmLabel={
          confirmState?.type === 'REVOKE' ? 'Disconnect' : 'Sign out'
        }
        variant={confirmState?.type === 'REVOKE' ? 'danger' : 'default'}
        isLoading={busy}
        onConfirm={handleConfirm}
        onCancel={() => setConfirmState(null)}
      />
    </>
  );
};
