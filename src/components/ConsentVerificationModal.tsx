import React, {useEffect, useState} from 'react';
import {
  Check,
  CheckSquare,
  Copy,
  Fingerprint,
  KeyRound,
  LogOut,
  MailCheck,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Square,
} from 'lucide-react';
import {MAILBOX_BRAND_LOGO} from '../../shared/constants/mail.ts';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {
  authenticateFingerprintPasskey,
  enableTotpAuthenticator,
  fetchSecurityMethodStatus,
  isWebAuthnSupported,
  registerFingerprintPasskey,
  setupTotpAuthenticator,
  verifyTotpAuthenticatorCode,
} from '../services/securityMethodsApi.ts';
import {API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';

type VerifyMethod = 'fingerprint' | 'authenticator' | 'gmail';

export const ConsentVerificationModal: React.FC = () => {
  const {
    activeAccount,
    securityMethods,
    getAccessToken,
    completeConsentChallenge,
    updateSecurityMethodsForAccount,
    signOutAccount,
    markAccountNeedsReauth,
  } = useAccounts();

  const activeEmail = activeAccount?.email.toLowerCase() || '';
  const methodSummary = activeEmail ? securityMethods[activeEmail] : undefined;
  const webAuthnAvailable = isWebAuthnSupported();

  const [selectedMethod, setSelectedMethod] = useState<VerifyMethod>(() => {
    if (methodSummary?.passkeyCount) return 'fingerprint';
    if (methodSummary?.hasTotp) return 'authenticator';
    return webAuthnAvailable ? 'fingerprint' : 'authenticator';
  });

  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Gmail 6-digit state
  const [codeSent, setCodeSent] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [gmailCode, setGmailCode] = useState('');
  const [sendingGmail, setSendingGmail] = useState(false);
  const [verifyingGmail, setVerifyingGmail] = useState(false);

  // Fingerprint / WebAuthn state
  const [biometricLoading, setBiometricLoading] = useState(false);

  // Authenticator TOTP state
  const [totpCode, setTotpCode] = useState('');
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpSetupData, setTotpSetupData] = useState<{
    secretBase32: string;
    qrDataUrl: string;
    setupToken: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  useEffect(() => {
    if (!activeEmail) return;
    const token = getAccessToken(activeEmail);
    if (!token) return;
    let mounted = true;
    fetchSecurityMethodStatus(activeEmail, token)
      .then((summary) => {
        if (!mounted) return;
        updateSecurityMethodsForAccount(activeEmail, summary);
        if (summary.passkeyCount > 0) {
          setSelectedMethod('fingerprint');
        } else if (summary.hasTotp) {
          setSelectedMethod('authenticator');
        }
      })
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [activeEmail, getAccessToken, updateSecurityMethodsForAccount]);

  if (!activeAccount) return null;

  const hasPasskey = Boolean(methodSummary && methodSummary.passkeyCount > 0);
  const hasTotp = Boolean(methodSummary?.hasTotp);

  const handleSwitchMethod = (method: VerifyMethod) => {
    setSelectedMethod(method);
    setError(null);
    setInfo(null);
  };

  // --- Fingerprint Handlers ---
  const handleFingerprintAction = async () => {
    if (!agreed) {
      setError('Check the consent box first to confirm Gmail access for MailBox.');
      return;
    }
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }
    setBiometricLoading(true);
    setError(null);
    setInfo(null);
    try {
      if (hasPasskey) {
        await authenticateFingerprintPasskey(activeAccount.email);
        completeConsentChallenge(activeAccount.email);
      } else {
        const updated = await registerFingerprintPasskey(activeAccount.email, token);
        updateSecurityMethodsForAccount(activeAccount.email, updated);
        completeConsentChallenge(activeAccount.email);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fingerprint verification failed.');
    } finally {
      setBiometricLoading(false);
    }
  };

  // --- Authenticator (TOTP) Handlers ---
  const handleStartTotpSetup = async () => {
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }
    setTotpLoading(true);
    setError(null);
    setInfo(null);
    try {
      const setup = await setupTotpAuthenticator(activeAccount.email, token);
      setTotpSetupData({
        secretBase32: setup.secretBase32,
        qrDataUrl: setup.qrDataUrl,
        setupToken: setup.setupToken,
      });
      setInfo(
        'Scan the QR code (or copy the key) in Google Authenticator / Authy, then enter the 6-digit code below.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate Authenticator QR.');
    } finally {
      setTotpLoading(false);
    }
  };

  const handleCopySecret = async () => {
    if (!totpSetupData) return;
    try {
      await navigator.clipboard.writeText(totpSetupData.secretBase32);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      setError('Unable to copy secret automatically. Copy the key manually.');
    }
  };

  const handleSubmitTotpCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!agreed) {
      setError('Check the consent box first to confirm Gmail access for MailBox.');
      return;
    }
    const cleaned = totpCode.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Enter the exact 6-digit code from your Authenticator app.');
      return;
    }
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }

    setTotpLoading(true);
    setError(null);
    try {
      if (hasTotp && !totpSetupData) {
        await verifyTotpAuthenticatorCode(activeAccount.email, token, cleaned);
        completeConsentChallenge(activeAccount.email);
      } else if (totpSetupData) {
        const res = await enableTotpAuthenticator(
          activeAccount.email,
          token,
          cleaned,
          totpSetupData.setupToken,
        );
        updateSecurityMethodsForAccount(activeAccount.email, res.security);
        completeConsentChallenge(activeAccount.email);
      }
    } catch (err) {
      const typed = err as Error & {retrySetupToken?: string};
      if (typed.retrySetupToken && totpSetupData) {
        setTotpSetupData({...totpSetupData, setupToken: typed.retrySetupToken});
      }
      setError(typed.message || 'Invalid Authenticator code.');
    } finally {
      setTotpLoading(false);
    }
  };

  // --- Gmail 6-Digit Handlers ---
  const handleSendGmailCode = async () => {
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }
    setSendingGmail(true);
    setError(null);
    setInfo(null);
    try {
      const res = await fetch(apiUrl('/api/auth/challenge'), {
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
        error?: string;
        challengeToken?: string;
      };
      if (res.status === 401) {
        markAccountNeedsReauth(activeAccount.email);
        return;
      }
      if (!res.ok) {
        throw new Error(data.error || 'Failed to send verification code to your Gmail.');
      }
      setChallengeToken(data.challengeToken || null);
      setCodeSent(true);
      setInfo(
        `A 6-digit confirmation code was sent to ${activeAccount.email}. Check Gmail and paste it below.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send confirmation code.');
    } finally {
      setSendingGmail(false);
    }
  };

  const handleVerifyGmailCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = gmailCode.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Please paste the exact 6-digit code sent to your Gmail.');
      return;
    }
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }

    setVerifyingGmail(true);
    setError(null);
    try {
      const res = await fetch(apiUrl('/api/auth/verify-challenge'), {
        method: 'POST',
        credentials: API_CREDENTIALS,
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Account-Email': activeAccount.email,
          'X-Requested-With': 'MailBox',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({code: cleaned, challengeToken}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        verified?: boolean;
        challengeToken?: string;
      };
      if (data.challengeToken) {
        setChallengeToken(data.challengeToken);
      }
      if (res.status === 401) {
        markAccountNeedsReauth(activeAccount.email);
        return;
      }
      if (!res.ok || !data.verified) {
        throw new Error(data.error || 'Verification failed.');
      }
      completeConsentChallenge(activeAccount.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect confirmation code.');
    } finally {
      setVerifyingGmail(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/10 p-6 sm:p-7 shadow-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <img
              src={MAILBOX_BRAND_LOGO}
              alt="MailBox"
              className="h-8 w-8 rounded-lg object-contain bg-white p-0.5"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-semibold">MailBox</span>
          </div>
          <button
            type="button"
            onClick={() => signOutAccount(activeAccount.email)}
            className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#444746] dark:text-[#9AA0A6] hover:bg-black/5 dark:hover:bg-white/8"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Cancel</span>
          </button>
        </div>

        <div className="flex items-center gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] p-3.5">
          {activeAccount.avatarUrl ? (
            <img
              src={activeAccount.avatarUrl}
              alt={activeAccount.name}
              className="h-10 w-10 rounded-full object-cover shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#394457] text-sm font-semibold text-[#C2E7FF]">
              {activeAccount.name.slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{activeAccount.name}</p>
            <p className="truncate text-xs text-[#444746] dark:text-[#9AA0A6]">
              {activeAccount.email}
            </p>
          </div>
        </div>

        <div>
          <h1 className="font-display text-xl font-semibold">
            Verify &amp; Unlock MailBox
          </h1>
          <p className="mt-1 text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
            Choose your preferred verification method—use Fingerprint, an Authenticator app code, or a
            one-time Gmail code:
          </p>
        </div>

        {/* Method Tabs */}
        <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] p-1.5 border border-black/6 dark:border-white/8">
          <button
            type="button"
            onClick={() => handleSwitchMethod('fingerprint')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2.5 text-xs font-medium transition-all ${
              selectedMethod === 'fingerprint'
                ? 'bg-white dark:bg-[#28292E] text-[#0B57D0] dark:text-[#A8C7FA] shadow-xs'
                : 'text-[#444746] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-white'
            }`}
          >
            <Fingerprint className="h-4 w-4 shrink-0" />
            <span className="truncate">Fingerprint</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchMethod('authenticator')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2.5 text-xs font-medium transition-all ${
              selectedMethod === 'authenticator'
                ? 'bg-white dark:bg-[#28292E] text-[#0B57D0] dark:text-[#A8C7FA] shadow-xs'
                : 'text-[#444746] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-white'
            }`}
          >
            <Smartphone className="h-4 w-4 shrink-0" />
            <span className="truncate">Authenticator</span>
          </button>

          <button
            type="button"
            onClick={() => handleSwitchMethod('gmail')}
            className={`flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2.5 text-xs font-medium transition-all ${
              selectedMethod === 'gmail'
                ? 'bg-white dark:bg-[#28292E] text-[#0B57D0] dark:text-[#A8C7FA] shadow-xs'
                : 'text-[#444746] dark:text-[#9AA0A6] hover:text-[#1F1F1F] dark:hover:text-white'
            }`}
          >
            <MailCheck className="h-4 w-4 shrink-0" />
            <span className="truncate">Gmail Code</span>
          </button>
        </div>

        {/* Consent Checkbox */}
        <button
          type="button"
          onClick={() => setAgreed((v) => !v)}
          className="flex w-full items-start gap-2.5 rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] p-3.5 text-left text-xs leading-relaxed text-[#1F1F1F] dark:text-[#E8EAED] border border-black/6 dark:border-white/6"
        >
          {agreed ? (
            <CheckSquare className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
          ) : (
            <Square className="h-4.5 w-4.5 shrink-0 text-[#444746] dark:text-[#9AA0A6] mt-0.5" />
          )}
          <span>
            I agree to share Gmail access (read, organize, draft &amp; send) for{' '}
            <strong>{activeAccount.email}</strong> with MailBox.
          </span>
        </button>

        {error && (
          <div
            role="alert"
            className="rounded-2xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-700 dark:text-[#F2B8B5]"
          >
            {error}
          </div>
        )}

        {info && (
          <div className="rounded-2xl bg-[#C2E7FF]/35 dark:bg-[#394457]/60 px-3.5 py-2.5 text-xs text-[#001D35] dark:text-[#C2E7FF]">
            {info}
          </div>
        )}

        {/* Option 1: Fingerprint / Passkey */}
        {selectedMethod === 'fingerprint' && (
          <div className="space-y-3">
            {!webAuthnAvailable ? (
              <div className="rounded-2xl bg-amber-500/10 border border-amber-500/25 px-3.5 py-3 text-xs text-amber-800 dark:text-amber-200">
                Your current browser context does not expose biometric Passkeys. Use Authenticator App
                or Gmail Code instead, or open MailBox directly in Chrome / Opera.
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] px-3.5 py-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
                  <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span>
                    {hasPasskey
                      ? 'Your device Fingerprint / Biometric Passkey is active. Scan once to unlock immediately without checking Gmail.'
                      : 'Register your device Fingerprint / Face Lock once—next time you can unlock MailBox with a single touch.'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={!agreed || biometricLoading}
                  onClick={handleFingerprintAction}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45 transition-opacity"
                >
                  <Fingerprint className="h-4.5 w-4.5" />
                  <span>
                    {biometricLoading
                      ? 'Waiting for Fingerprint...'
                      : hasPasskey
                        ? 'Unlock with Fingerprint / Biometric'
                        : 'Register Fingerprint & Open MailBox'}
                  </span>
                </button>
              </>
            )}
          </div>
        )}

        {/* Option 2: Authenticator App (TOTP) */}
        {selectedMethod === 'authenticator' && (
          <div className="space-y-3">
            {hasTotp && !totpSetupData ? (
              <form onSubmit={handleSubmitTotpCode} className="space-y-3">
                <div>
                  <label
                    htmlFor="totp-verify-code"
                    className="block text-xs font-medium text-[#444746] dark:text-[#9AA0A6] mb-1.5"
                  >
                    Enter 6-digit code from your Authenticator app
                  </label>
                  <div className="relative">
                    <KeyRound className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#444746] dark:text-[#9AA0A6]" />
                    <input
                      id="totp-verify-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] border border-black/15 dark:border-white/15 pl-10 pr-4 py-3 font-mono text-base tracking-[0.25em] outline-none focus:border-[#0B57D0] dark:focus:border-[#A8C7FA]"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={!agreed || totpLoading}
                  className="w-full rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
                >
                  {totpLoading ? 'Verifying Authenticator...' : 'Verify Authenticator Code'}
                </button>
              </form>
            ) : !totpSetupData ? (
              <div className="space-y-3">
                <div className="flex items-center gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] px-3.5 py-3 text-xs text-[#444746] dark:text-[#C4C7C5]">
                  <QrCode className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                  <span>
                    Link Google Authenticator, Authy, or Microsoft Authenticator once—then just
                    enter the 6-digit code from your Authenticator app without opening Gmail.
                  </span>
                </div>
                <button
                  type="button"
                  disabled={totpLoading}
                  onClick={handleStartTotpSetup}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
                >
                  <QrCode className="h-4 w-4" />
                  <span>{totpLoading ? 'Preparing QR & Key...' : 'Set up Authenticator App'}</span>
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmitTotpCode} className="space-y-3">
                <div className="flex flex-col sm:flex-row items-center gap-4 rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] p-3.5 border border-black/8 dark:border-white/8">
                  <img
                    src={totpSetupData.qrDataUrl}
                    alt="Authenticator QR Code"
                    className="h-28 w-28 rounded-xl bg-white p-1.5 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
                    <p className="text-xs font-medium">
                      1. Scan QR or paste this setup key in your Authenticator app:
                    </p>
                    <div className="flex items-center gap-2 rounded-xl bg-white dark:bg-[#28292E] px-2.5 py-1.5 border border-black/8 dark:border-white/10">
                      <code className="flex-1 truncate font-mono text-[11px]">
                        {totpSetupData.secretBase32}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopySecret}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#EDF2FA] dark:bg-[#1E1F24] px-2 py-1 text-[11px] font-medium shrink-0"
                      >
                        {copiedSecret ? (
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

                <div>
                  <label
                    htmlFor="totp-activate-code"
                    className="block text-xs font-medium text-[#444746] dark:text-[#9AA0A6] mb-1.5"
                  >
                    2. Enter the 6-digit code shown in your Authenticator app
                  </label>
                  <div className="relative">
                    <KeyRound className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#444746] dark:text-[#9AA0A6]" />
                    <input
                      id="totp-activate-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={8}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="123456"
                      className="w-full rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] border border-black/15 dark:border-white/15 pl-10 pr-4 py-3 font-mono text-base tracking-[0.25em] outline-none focus:border-[#0B57D0] dark:focus:border-[#A8C7FA]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!agreed || totpLoading}
                  className="w-full rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
                >
                  {totpLoading ? 'Activating & Verifying...' : 'Activate Authenticator & Open MailBox'}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Option 3: Classic Gmail 6-Digit Email Code */}
        {selectedMethod === 'gmail' && (
          <div className="space-y-3">
            {!codeSent ? (
              <button
                type="button"
                disabled={!agreed || sendingGmail}
                onClick={handleSendGmailCode}
                className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
              >
                <MailCheck className="h-4 w-4" />
                <span>
                  {sendingGmail ? 'Sending code to Gmail...' : 'Send 6-digit code to my Gmail'}
                </span>
              </button>
            ) : (
              <form onSubmit={handleVerifyGmailCode} className="space-y-3">
                <div>
                  <label
                    htmlFor="gmail-consent-code"
                    className="block text-xs font-medium text-[#444746] dark:text-[#9AA0A6] mb-1.5"
                  >
                    Paste 6-digit code from your Gmail
                  </label>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <KeyRound className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#444746] dark:text-[#9AA0A6]" />
                      <input
                        id="gmail-consent-code"
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={8}
                        value={gmailCode}
                        onChange={(e) => setGmailCode(e.target.value)}
                        placeholder="123456"
                        className="w-full rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] border border-black/15 dark:border-white/15 pl-10 pr-4 py-3 font-mono text-base tracking-[0.25em] outline-none focus:border-[#0B57D0] dark:focus:border-[#A8C7FA]"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={sendingGmail}
                      onClick={handleSendGmailCode}
                      title="Resend code"
                      className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EDF2FA] dark:bg-[#28292E] hover:opacity-85 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-4 w-4 ${sendingGmail ? 'animate-spin' : ''}`} />
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={!agreed || verifyingGmail}
                  className="w-full rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
                >
                  {verifyingGmail ? 'Verifying...' : 'Confirm & Open MailBox'}
                </button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
