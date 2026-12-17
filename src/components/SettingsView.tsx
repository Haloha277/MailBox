import React, {useEffect, useState} from 'react';
import {
  ArrowLeft,
  Bell,
  Bot,
  Check,
  Clock,
  Copy,
  Fingerprint,
  Globe,
  HardDrive,
  Image as ImageIcon,
  Inbox,
  Info,
  KeyRound,
  LayoutPanelLeft,
  LogOut,
  Mail,
  Palette,
  PenLine,
  QrCode,
  Shield,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserPlus,
} from 'lucide-react';
import {MAILBOX_BRAND_LOGO} from '../../shared/constants/mail.ts';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {useSettings} from '../contexts/SettingsContext.tsx';
import {
  disableTotpAuthenticator,
  enableTotpAuthenticator,
  fetchSecurityMethodStatus,
  isWebAuthnSupported,
  registerFingerprintPasskey,
  removeFingerprintPasskey,
  setupTotpAuthenticator,
} from '../services/securityMethodsApi.ts';
import {API_BASE_URL, API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';
import {CustomDropdown} from './CustomDropdown.tsx';
import {PWAInstallButton} from './PWAInstallButton.tsx';

interface SettingsViewProps {
  onBack: () => void;
  onOpenPrivacyInfo: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({onBack, onOpenPrivacyInfo}) => {
  const {
    accounts,
    activeAccount,
    securityMethods,
    connectAccount,
    switchAccount,
    signOutAccount,
    signOutAll,
    disconnectAuthorization,
    updateSecurityMethodsForAccount,
    getAccessToken,
  } = useAccounts();
  const {settings, updateSettings, resetLocalCache, t} = useSettings();
  const [notice, setNotice] = useState<string | null>(null);
  const [mcpToken, setMcpToken] = useState<string | null>(null);
  const [mcpLoading, setMcpLoading] = useState(false);
  const [copiedField, setCopiedField] = useState<'endpoint' | 'token' | 'totp' | null>(null);
  const [secLoading, setSecLoading] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{
    secretBase32: string;
    qrDataUrl: string;
    setupToken: string;
  } | null>(null);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [confirmAction, setConfirmAction] = useState<{
    type: 'CLEAR_CACHE' | 'SIGN_OUT' | 'REVOKE';
    email?: string;
  } | null>(null);

  const activeEmail = activeAccount?.email.toLowerCase() || '';
  const activeSecurity = activeEmail ? securityMethods[activeEmail] : undefined;
  const webAuthnAvailable = isWebAuthnSupported();

  useEffect(() => {
    if (!activeEmail) return;
    const token = getAccessToken(activeEmail);
    if (!token) return;
    let mounted = true;
    fetchSecurityMethodStatus(activeEmail, token)
      .then((summary) => {
        if (mounted) updateSecurityMethodsForAccount(activeEmail, summary);
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [activeEmail, getAccessToken, updateSecurityMethodsForAccount]);

  const mcpEndpointUrl = `${API_BASE_URL || (typeof window !== 'undefined' ? window.location.origin : '')}/mcp`;

  const handleCopyText = async (value: string, field: 'endpoint' | 'token' | 'totp') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      setNotice('Could not copy automatically. Please copy the value manually.');
    }
  };

  const handleAddFingerprint = async () => {
    if (!activeAccount) return;
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      setNotice('Please sign in again to add a Fingerprint passkey.');
      return;
    }
    setSecLoading(true);
    try {
      const updated = await registerFingerprintPasskey(activeAccount.email, token);
      updateSecurityMethodsForAccount(activeAccount.email, updated);
      setNotice('Fingerprint / Biometric passkey registered for instant unlock.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to register Fingerprint.');
    } finally {
      setSecLoading(false);
    }
  };

  const handleRemovePasskey = async (credentialId: string) => {
    if (!activeAccount) return;
    const token = getAccessToken(activeAccount.email);
    if (!token) return;
    setSecLoading(true);
    try {
      const updated = await removeFingerprintPasskey(activeAccount.email, token, credentialId);
      updateSecurityMethodsForAccount(activeAccount.email, updated);
      setNotice('Biometric passkey removed.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to remove passkey.');
    } finally {
      setSecLoading(false);
    }
  };

  const handleStartTotpSetup = async () => {
    if (!activeAccount) return;
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      setNotice('Please sign in again to set up Authenticator.');
      return;
    }
    setSecLoading(true);
    try {
      const setup = await setupTotpAuthenticator(activeAccount.email, token);
      setTotpSetup({
        secretBase32: setup.secretBase32,
        qrDataUrl: setup.qrDataUrl,
        setupToken: setup.setupToken,
      });
      setTotpCodeInput('');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to start Authenticator setup.');
    } finally {
      setSecLoading(false);
    }
  };

  const handleConfirmTotpEnable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeAccount || !totpSetup) return;
    const token = getAccessToken(activeAccount.email);
    if (!token) return;
    const cleaned = totpCodeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setNotice('Enter the 6-digit code shown in your Authenticator app.');
      return;
    }
    setSecLoading(true);
    try {
      const res = await enableTotpAuthenticator(
        activeAccount.email,
        token,
        cleaned,
        totpSetup.setupToken,
      );
      updateSecurityMethodsForAccount(activeAccount.email, res.security);
      setTotpSetup(null);
      setTotpCodeInput('');
      setNotice('Authenticator App verification enabled.');
    } catch (err) {
      const typed = err as Error & {retrySetupToken?: string};
      if (typed.retrySetupToken) {
        setTotpSetup({...totpSetup, setupToken: typed.retrySetupToken});
      }
      setNotice(typed.message || 'Invalid Authenticator code.');
    } finally {
      setSecLoading(false);
    }
  };

  const handleDisableTotp = async () => {
    if (!activeAccount) return;
    const token = getAccessToken(activeAccount.email);
    if (!token) return;
    setSecLoading(true);
    try {
      const updated = await disableTotpAuthenticator(activeAccount.email, token);
      updateSecurityMethodsForAccount(activeAccount.email, updated);
      setNotice('Authenticator App disabled for this account.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to disable Authenticator.');
    } finally {
      setSecLoading(false);
    }
  };

  const handleGenerateMcpToken = async () => {
    if (!activeAccount) {
      setNotice('Sign in with a Google account first to generate an MCP Bearer token.');
      return;
    }
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      setNotice('Please sign in again to refresh your account token.');
      return;
    }
    setMcpLoading(true);
    try {
      const res = await fetch(apiUrl('/api/auth/mcp-token'), {
        method: 'POST',
        credentials: API_CREDENTIALS,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Account-Email': activeAccount.email,
          'X-Requested-With': 'MailBox',
          'Content-Type': 'application/json',
        },
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        accessToken?: string;
        error?: string;
      };
      const resolvedToken = data.token || data.accessToken;
      if (!res.ok || !resolvedToken) {
        throw new Error(data.error || 'Failed to generate MCP Bearer token.');
      }
      setMcpToken(resolvedToken);
      setNotice('MCP Bearer token generated for your active account.');
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Unable to generate MCP Bearer token.');
    } finally {
      setMcpLoading(false);
    }
  };

  const handleToggleDesktopNotifications = async () => {
    if (settings.desktopNotifications) {
      updateSettings({desktopNotifications: false});
      return;
    }
    if (!('Notification' in window)) {
      setNotice('Browser notifications are not supported in this browser.');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      updateSettings({desktopNotifications: true});
      setNotice('Desktop notifications enabled.');
    } else {
      setNotice('Notification permission was not granted by the browser.');
    }
  };

  const handleConfirm = async () => {
    if (!confirmAction) return;
    if (confirmAction.type === 'CLEAR_CACHE') {
      resetLocalCache();
      setNotice('Local preferences cache cleared.');
    } else if (confirmAction.type === 'SIGN_OUT' && confirmAction.email) {
      signOutAccount(confirmAction.email);
    } else if (confirmAction.type === 'REVOKE' && confirmAction.email) {
      const res = await disconnectAuthorization(confirmAction.email);
      if (res.message) setNotice(res.message);
    }
    setConfirmAction(null);
  };

  return (
    <div className="flex h-full flex-col bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED]">
      {/* Header matching Settings screenshot */}
      <header className="flex items-center justify-between gap-3 px-4 py-3 border-b border-black/8 dark:border-white/8">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/5 dark:bg-[#25262B] hover:bg-black/10 dark:hover:bg-white/10"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="font-display text-xl font-medium">{t('settings')}</h1>
        </div>
        <PWAInstallButton compact />
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-5 pb-24 lg:pb-10">
        <div className="mx-auto max-w-2xl space-y-6">
          {notice && (
            <div className="rounded-2xl bg-[#C2E7FF]/40 dark:bg-[#394457] px-4 py-3 text-xs font-medium text-[#001D35] dark:text-[#C2E7FF] flex items-center justify-between gap-3">
              <span>{notice}</span>
              <button type="button" onClick={() => setNotice(null)} className="underline">
                Dismiss
              </button>
            </div>
          )}

          {/* Account section */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              Accounts
            </h2>
            <div className="space-y-0.5 rounded-3xl overflow-hidden">
              {accounts.map((acc) => {
                const isActive = acc.email === activeAccount?.email;
                return (
                  <div
                    key={acc.email}
                    className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      {acc.avatarUrl ? (
                        <img
                          src={acc.avatarUrl}
                          alt={acc.name}
                          className="h-10 w-10 rounded-full object-cover shrink-0"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#394457] text-sm font-semibold text-[#C2E7FF]">
                          {acc.name.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">
                          {acc.name}{' '}
                          {isActive && (
                            <span className="ml-1 text-xs text-[#0B57D0] dark:text-[#A8C7FA]">
                              (Active)
                            </span>
                          )}
                        </p>
                        <p className="truncate text-xs text-[#444746] dark:text-[#9AA0A6]">
                          {acc.email}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {!isActive && (
                        <button
                          type="button"
                          onClick={() => switchAccount(acc.email)}
                          className="rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-3 py-1.5 text-xs font-medium"
                        >
                          Switch
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmAction({type: 'SIGN_OUT', email: acc.email})}
                        className="inline-flex items-center gap-1 rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-3 py-1.5 text-xs font-medium"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Sign out</span>
                      </button>
                      {!acc.needsReauth && (
                        <button
                          type="button"
                          onClick={() => setConfirmAction({type: 'REVOKE', email: acc.email})}
                          title="Disconnect Google authorization"
                          className="inline-flex items-center gap-1 rounded-full bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-[#F2B8B5]"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          <span>Revoke</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}

              <button
                type="button"
                onClick={() => connectAccount()}
                className="flex w-full items-center justify-between bg-white dark:bg-[#1E1F24] px-4 py-3.5 text-left hover:bg-black/3 dark:hover:bg-white/4"
              >
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#A8C7FA] text-[#062E6F]">
                    <UserPlus className="h-5 w-5" />
                  </div>
                  <span className="text-sm font-medium">{t('addAccount')}</span>
                </div>
              </button>

              {accounts.length > 1 && (
                <button
                  type="button"
                  onClick={() => signOutAll()}
                  className="flex w-full items-center gap-3.5 bg-white dark:bg-[#1E1F24] px-4 py-3.5 text-left text-sm font-medium text-red-600 dark:text-[#F2B8B5] hover:bg-black/3 dark:hover:bg-white/4"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full bg-red-500/15">
                    <LogOut className="h-5 w-5" />
                  </div>
                  <span>{t('signOutAll')}</span>
                </button>
              )}
            </div>
          </section>

          {/* Login & Verification Methods */}
          {activeAccount && (
            <section className="space-y-2">
              <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
                Login &amp; Verification Methods
              </h2>
              <div className="space-y-0.5 rounded-3xl overflow-hidden">
                {/* Fingerprint / Passkey */}
                <div className="bg-white dark:bg-[#1E1F24] px-4 py-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#C2E7FF] text-[#001D35]">
                        <Fingerprint className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-medium">Fingerprint / Biometric Passkey</p>
                        <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                          {activeSecurity?.passkeyCount
                            ? `${activeSecurity.passkeyCount} biometric passkey registered on this browser`
                            : 'Unlock MailBox with device Fingerprint or Face Lock without Gmail code'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!webAuthnAvailable || secLoading}
                      onClick={handleAddFingerprint}
                      className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-2 text-xs font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
                    >
                      {webAuthnAvailable ? 'Add Fingerprint' : 'Unsupported'}
                    </button>
                  </div>

                  {activeSecurity && activeSecurity.passkeys.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      {activeSecurity.passkeys.map((pk) => (
                        <div
                          key={pk.credentialId}
                          className="flex items-center justify-between gap-2 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium">{pk.label}</p>
                            <p className="text-[11px] text-[#444746] dark:text-[#9AA0A6]">
                              Added {new Date(pk.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={secLoading}
                            onClick={() => handleRemovePasskey(pk.credentialId)}
                            title="Remove passkey"
                            className="flex h-8 w-8 items-center justify-center rounded-full text-red-600 dark:text-[#F2B8B5] hover:bg-black/5 dark:hover:bg-white/10"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Authenticator App (TOTP) */}
                <div className="bg-white dark:bg-[#1E1F24] px-4 py-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A7E8A5] text-[#07300A]">
                        <Smartphone className="h-5 w-5" />
                      </div>
                      <div>
                        <p className="text-sm font-medium">Authenticator App (6-digit code)</p>
                        <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                          {activeSecurity?.hasTotp
                            ? 'Active · Enter 6-digit codes from Google Authenticator / Authy'
                            : 'Verify login directly with an Authenticator app instead of Gmail'}
                        </p>
                      </div>
                    </div>

                    {activeSecurity?.hasTotp ? (
                      <button
                        type="button"
                        disabled={secLoading}
                        onClick={handleDisableTotp}
                        className="rounded-full bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-600 dark:text-[#F2B8B5]"
                      >
                        Disable
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={secLoading}
                        onClick={handleStartTotpSetup}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-4 py-2 text-xs font-semibold hover:opacity-90"
                      >
                        <QrCode className="h-3.5 w-3.5" />
                        <span>{totpSetup ? 'Regenerate QR' : 'Set up Authenticator'}</span>
                      </button>
                    )}
                  </div>

                  {totpSetup && (
                    <form
                      onSubmit={handleConfirmTotpEnable}
                      className="rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] p-3.5 space-y-3 border border-black/8 dark:border-white/8"
                    >
                      <div className="flex flex-col sm:flex-row items-center gap-4">
                        <img
                          src={totpSetup.qrDataUrl}
                          alt="Authenticator QR Code"
                          className="h-24 w-24 rounded-xl bg-white p-1 shrink-0"
                        />
                        <div className="min-w-0 flex-1 space-y-2">
                          <p className="text-xs font-medium">
                            Scan QR or copy setup key into your Authenticator app:
                          </p>
                          <div className="flex items-center gap-2 rounded-xl bg-white dark:bg-[#28292E] px-2.5 py-1.5 border border-black/8 dark:border-white/10">
                            <code className="flex-1 truncate font-mono text-[11px]">
                              {totpSetup.secretBase32}
                            </code>
                            <button
                              type="button"
                              onClick={() => handleCopyText(totpSetup.secretBase32, 'totp')}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#EDF2FA] dark:bg-[#1E1F24] px-2 py-1 text-[11px] font-medium shrink-0"
                            >
                              {copiedField === 'totp' ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-500" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          value={totpCodeInput}
                          onChange={(e) => setTotpCodeInput(e.target.value)}
                          placeholder="6-digit code"
                          className="flex-1 min-w-[140px] rounded-xl bg-white dark:bg-[#28292E] border border-black/10 dark:border-white/12 px-3 py-2 font-mono text-sm tracking-[0.2em] outline-none"
                        />
                        <button
                          type="submit"
                          disabled={secLoading}
                          className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-2 text-xs font-semibold text-white dark:text-[#062E6F]"
                        >
                          Activate
                        </button>
                        <button
                          type="button"
                          onClick={() => setTotpSetup(null)}
                          className="rounded-full px-3 py-2 text-xs text-[#444746] dark:text-[#9AA0A6]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* Notifications & Sync */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              Notifications &amp; Sync
            </h2>
            <div className="space-y-0.5 rounded-3xl overflow-hidden">
              <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F6ADDC] text-[#3B0727]">
                    <Bell className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">New mail desktop alerts</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Notify when unread count increases during sync
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.desktopNotifications}
                  onClick={handleToggleDesktopNotifications}
                  className={`relative h-7 w-12 rounded-full transition-colors shrink-0 ${
                    settings.desktopNotifications
                      ? 'bg-[#0B57D0] dark:bg-[#A8C7FA]'
                      : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white dark:bg-[#062E6F] transition-transform ${
                      settings.desktopNotifications ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F6ADDC] text-[#3B0727]">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Polling sync interval</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Background check via Gmail sync API
                    </p>
                  </div>
                </div>
                <CustomDropdown
                  ariaLabel="Polling sync interval"
                  value={settings.autoSyncIntervalSec}
                  onChange={(val) => updateSettings({autoSyncIntervalSec: Number(val)})}
                  menuMinWidth={170}
                  options={[
                    {value: 0, label: 'Manual only', description: 'Check only when pulled'},
                    {value: 30, label: 'Every 30s', description: 'Fastest background sync'},
                    {value: 60, label: 'Every 60s', description: 'Balanced battery & speed'},
                    {value: 300, label: 'Every 5 min', description: 'Low background usage'},
                  ]}
                />
              </div>
            </div>
          </section>

          {/* Inbox */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              Inbox
            </h2>
            <div className="space-y-0.5 rounded-3xl overflow-hidden">
              <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A7E8A5] text-[#07300A]">
                    <Inbox className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Default inbox view</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Initial destination when opening MailBox
                    </p>
                  </div>
                </div>
                <CustomDropdown
                  ariaLabel="Default inbox view"
                  value={settings.defaultDestination}
                  onChange={(val) => updateSettings({defaultDestination: val as 'PRIMARY' | 'ALL'})}
                  menuMinWidth={180}
                  options={[
                    {value: 'PRIMARY', label: 'Primary', description: 'All non-spam, non-trash mail'},
                    {value: 'ALL', label: 'All mail', description: 'Complete mailbox archive'},
                  ]}
                />
              </div>

              <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A7E8A5] text-[#07300A]">
                    <ImageIcon className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">External email images</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Protect against tracking pixels
                    </p>
                  </div>
                </div>
                <CustomDropdown
                  ariaLabel="External email images policy"
                  value={settings.externalImagesPolicy}
                  onChange={(val) =>
                    updateSettings({externalImagesPolicy: val as 'ask' | 'always'})
                  }
                  menuMinWidth={190}
                  options={[
                    {value: 'always', label: 'Always show', description: 'Load email photos right away'},
                    {value: 'ask', label: 'Ask before showing', description: 'Block remote trackers first'},
                  ]}
                />
              </div>

              <div className="hidden lg:flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A7E8A5] text-[#07300A]">
                    <LayoutPanelLeft className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Desktop split reading pane</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Show thread beside message list on large screens
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.desktopSplitView}
                  onClick={() => updateSettings({desktopSplitView: !settings.desktopSplitView})}
                  className={`relative h-7 w-12 rounded-full transition-colors shrink-0 ${
                    settings.desktopSplitView
                      ? 'bg-[#0B57D0] dark:bg-[#A8C7FA]'
                      : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white dark:bg-[#062E6F] transition-transform ${
                      settings.desktopSplitView ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* Compose and reply */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              Compose and reply
            </h2>
            <div className="rounded-3xl bg-white dark:bg-[#1E1F24] px-4 py-3.5 space-y-2.5">
              <div className="flex items-center gap-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#F4C79B] text-[#3B2100]">
                  <PenLine className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium">Email signature</p>
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    Appended automatically to new messages
                  </p>
                </div>
              </div>
              <textarea
                rows={3}
                value={settings.signature}
                onChange={(e) => updateSettings({signature: e.target.value})}
                placeholder="Sent from MailBox"
                className="w-full rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] border border-black/8 dark:border-white/8 p-3 text-sm outline-none focus:border-[#0B57D0] dark:focus:border-[#A8C7FA]"
              />
            </div>
          </section>

          {/* General */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              General
            </h2>
            <div className="space-y-0.5 rounded-3xl overflow-hidden">
              <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D7B4F8] text-[#2D0A4E]">
                    <Palette className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Theme</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      {settings.theme === 'system'
                        ? 'System default'
                        : settings.theme === 'dark'
                          ? 'Dark'
                          : 'Light'}
                    </p>
                  </div>
                </div>
                <CustomDropdown
                  ariaLabel="Theme"
                  value={settings.theme}
                  onChange={(val) =>
                    updateSettings({theme: val as 'dark' | 'light' | 'system'})
                  }
                  menuMinWidth={165}
                  options={[
                    {value: 'dark', label: 'Dark', description: 'Low-glare dark workspace'},
                    {value: 'light', label: 'Light', description: 'Bright daylight palette'},
                    {value: 'system', label: 'System', description: 'Match OS appearance'},
                  ]}
                />
              </div>

              <div className="flex items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#99E1F7] text-[#003546]">
                    <Globe className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">Language</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Interface labels
                    </p>
                  </div>
                </div>
                <CustomDropdown
                  ariaLabel="Language"
                  value={settings.language}
                  onChange={(val) => updateSettings({language: val as 'en' | 'id'})}
                  menuMinWidth={185}
                  options={[
                    {value: 'en', label: 'English'},
                    {value: 'id', label: 'Bahasa Indonesia'},
                  ]}
                />
              </div>

              <div className="flex lg:hidden items-center justify-between gap-3 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D7B4F8] text-[#2D0A4E]">
                    <Mail className="h-5 w-5" />
                  </div>
                  <p className="text-sm font-medium">Hide bottom navigation on scroll</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.hideBottomNavOnScroll}
                  onClick={() =>
                    updateSettings({hideBottomNavOnScroll: !settings.hideBottomNavOnScroll})
                  }
                  className={`relative h-7 w-12 rounded-full transition-colors shrink-0 ${
                    settings.hideBottomNavOnScroll
                      ? 'bg-[#0B57D0] dark:bg-[#A8C7FA]'
                      : 'bg-black/20 dark:bg-white/20'
                  }`}
                >
                  <span
                    className={`absolute top-1 left-1 h-5 w-5 rounded-full bg-white dark:bg-[#062E6F] transition-transform ${
                      settings.hideBottomNavOnScroll ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>

          {/* ChatGPT & Remote MCP */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              ChatGPT &amp; Remote MCP
            </h2>
            <div className="space-y-0.5 rounded-3xl overflow-hidden">
              <div className="bg-white dark:bg-[#1E1F24] px-4 py-3.5 space-y-2.5">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#C2E7FF] text-[#001D35]">
                    <Bot className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">Remote MCP Endpoint (Streamable HTTP)</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      Connect ChatGPT via Settings &rarr; Apps &amp; Connectors &rarr; Create (OAuth or Bearer)
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] px-3 py-2 border border-black/8 dark:border-white/8">
                  <code className="flex-1 truncate font-mono text-xs">{mcpEndpointUrl}</code>
                  <button
                    type="button"
                    onClick={() => handleCopyText(mcpEndpointUrl, 'endpoint')}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#EDF2FA] dark:bg-[#1E1F24] px-2.5 py-1 text-xs font-medium shrink-0"
                  >
                    {copiedField === 'endpoint' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="bg-white dark:bg-[#1E1F24] px-4 py-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">MCP Bearer Token (optional)</p>
                    <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                      For MCP Inspector or direct Bearer connector mode on {activeAccount?.email || 'your account'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={mcpLoading || !activeAccount}
                    onClick={handleGenerateMcpToken}
                    className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-4 py-2 text-xs font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
                  >
                    {mcpLoading ? 'Generating...' : mcpToken ? 'Regenerate Token' : 'Generate Token'}
                  </button>
                </div>
                {mcpToken && (
                  <div className="flex items-center gap-2 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] px-3 py-2 border border-black/8 dark:border-white/8">
                    <code className="flex-1 truncate font-mono text-xs">{mcpToken}</code>
                    <button
                      type="button"
                      onClick={() => handleCopyText(mcpToken, 'token')}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#EDF2FA] dark:bg-[#1E1F24] px-2.5 py-1 text-xs font-medium shrink-0"
                    >
                      {copiedField === 'token' ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-500" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Privacy & About */}
          <section className="space-y-2">
            <h2 className="px-2 text-xs font-semibold text-[#444746] dark:text-[#9AA0A6]">
              Privacy &amp; About
            </h2>
            <div className="space-y-0.5 rounded-3xl overflow-hidden">
              <button
                type="button"
                onClick={() => setConfirmAction({type: 'CLEAR_CACHE'})}
                className="flex w-full items-center gap-3.5 bg-white dark:bg-[#1E1F24] px-4 py-3.5 text-left hover:bg-black/3 dark:hover:bg-white/4"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A8C7FA] text-[#062E6F]">
                  <HardDrive className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium">Clear local cache &amp; preferences</p>
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    Resets stored UI settings without disconnecting your accounts
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={onOpenPrivacyInfo}
                className="flex w-full items-center gap-3.5 bg-white dark:bg-[#1E1F24] px-4 py-3.5 text-left hover:bg-black/3 dark:hover:bg-white/4"
              >
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#A8C7FA] text-[#062E6F]">
                  <Shield className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium">Security &amp; account isolation</p>
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    In-memory token vault, HTML sanitization, MailBox-only sign out
                  </p>
                </div>
              </button>

              <div className="flex items-center gap-3.5 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#D7B4F8] text-[#2D0A4E] p-2">
                  <img
                    src={MAILBOX_BRAND_LOGO}
                    alt="MailBox"
                    className="h-full w-full object-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <span>MailBox</span>
                    <span className="text-xs text-[#444746] dark:text-[#9AA0A6]">v1.0.0</span>
                  </p>
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    Independent web email client powered by the official Gmail API
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3.5 bg-white dark:bg-[#1E1F24] px-4 py-3.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#99E1F7] text-[#003546]">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <Info className="h-3.5 w-3.5 opacity-60" />
                    <span>Open-source licenses</span>
                  </p>
                  <p className="text-xs text-[#444746] dark:text-[#9AA0A6]">
                    React, Express, Lucide Icons, DOMPurify, Tailwind CSS
                  </p>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction?.type === 'CLEAR_CACHE'
            ? 'Clear local preferences?'
            : confirmAction?.type === 'REVOKE'
              ? 'Disconnect Google authorization?'
              : 'Sign out of MailBox?'
        }
        description={
          confirmAction?.type === 'CLEAR_CACHE'
            ? 'This resets your MailBox theme, signature, and sync preferences to defaults.'
            : confirmAction?.type === 'REVOKE'
              ? `Revoke MailBox authorization for ${confirmAction.email}?`
              : `Sign ${confirmAction?.email} out of MailBox? Device accounts and the Gmail app are not affected.`
        }
        confirmLabel={
          confirmAction?.type === 'REVOKE'
            ? 'Revoke'
            : confirmAction?.type === 'SIGN_OUT'
              ? 'Sign out'
              : 'Clear'
        }
        variant={confirmAction?.type === 'REVOKE' ? 'danger' : 'default'}
        onConfirm={handleConfirm}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
