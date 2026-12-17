import React, {useState} from 'react';
import {CheckSquare, KeyRound, LogOut, MailCheck, RefreshCw, ShieldCheck, Square} from 'lucide-react';
import {MAILBOX_BRAND_LOGO} from '../../shared/constants/mail.ts';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';

export const ConsentVerificationModal: React.FC = () => {
  const {
    activeAccount,
    getAccessToken,
    completeConsentChallenge,
    signOutAccount,
    markAccountNeedsReauth,
  } = useAccounts();

  const [agreed, setAgreed] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (!activeAccount) return null;

  const handleSendCode = async () => {
    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }
    setSending(true);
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
        expiresInSec?: number;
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
        `A 6-digit confirmation code was sent to ${activeAccount.email}. Check your official Gmail app or inbox and paste it below.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send confirmation code.');
    } finally {
      setSending(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = codeInput.replace(/\D/g, '').slice(0, 6);
    if (cleaned.length !== 6) {
      setError('Please paste the exact 6-digit code sent to your Gmail.');
      return;
    }

    const token = getAccessToken(activeAccount.email);
    if (!token) {
      markAccountNeedsReauth(activeAccount.email);
      return;
    }

    setVerifying(true);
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
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED] flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/10 p-6 sm:p-7 shadow-2xl space-y-5">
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
            Confirm Gmail access &amp; ownership
          </h1>
          <p className="mt-1.5 text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
            Before opening your inbox, confirm that you agree to share these Gmail capabilities
            with MailBox and verify using the 6-digit code sent to your official Gmail inbox:
          </p>
        </div>

        <ul className="space-y-2 rounded-2xl bg-[#F6F8FC] dark:bg-[#17181C] p-3.5 text-xs text-[#444746] dark:text-[#C4C7C5]">
          <li className="flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
            <span>Read, search, star, archive, and organize your Gmail messages and labels.</span>
          </li>
          <li className="flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
            <span>Create drafts and send emails only when you explicitly confirm.</span>
          </li>
        </ul>

        <button
          type="button"
          onClick={() => setAgreed((v) => !v)}
          className="flex w-full items-start gap-2.5 text-left text-xs leading-relaxed text-[#1F1F1F] dark:text-[#E8EAED]"
        >
          {agreed ? (
            <CheckSquare className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
          ) : (
            <Square className="h-4.5 w-4.5 shrink-0 text-[#444746] dark:text-[#9AA0A6] mt-0.5" />
          )}
          <span>
            I agree to share Gmail access for <strong>{activeAccount.email}</strong> with MailBox.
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

        {!codeSent ? (
          <button
            type="button"
            disabled={!agreed || sending}
            onClick={handleSendCode}
            className="w-full inline-flex items-center justify-center gap-2 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
          >
            <MailCheck className="h-4 w-4" />
            <span>{sending ? 'Sending code to Gmail...' : 'Send 6-digit code to my Gmail'}</span>
          </button>
        ) : (
          <form onSubmit={handleVerifyCode} className="space-y-3">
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
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="123456"
                    className="w-full rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] border border-black/15 dark:border-white/15 pl-10 pr-4 py-3 font-mono text-base tracking-[0.25em] outline-none focus:border-[#0B57D0] dark:focus:border-[#A8C7FA]"
                  />
                </div>
                <button
                  type="button"
                  disabled={sending}
                  onClick={handleSendCode}
                  title="Resend code"
                  className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#EDF2FA] dark:bg-[#28292E] hover:opacity-85 disabled:opacity-50"
                >
                  <RefreshCw className={`h-4 w-4 ${sending ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={!agreed || verifying}
              className="w-full rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] py-3 px-5 text-sm font-semibold text-white dark:text-[#062E6F] hover:opacity-95 disabled:opacity-45"
            >
              {verifying ? 'Verifying...' : 'Confirm & Open MailBox'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
