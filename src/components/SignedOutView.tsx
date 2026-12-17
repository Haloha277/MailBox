import React, {useState} from 'react';
import {Link} from 'react-router-dom';
import {
  Check,
  Copy,
  ExternalLink,
  Fingerprint,
  Globe,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {MAILBOX_BRAND_LOGO} from '../../shared/constants/mail.ts';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {PWAInstallButton} from './PWAInstallButton.tsx';

export const SignedOutView: React.FC = () => {
  const {
    accounts,
    securityMethods,
    isAuthenticating,
    offlineOAuthEnabled,
    authError,
    clearAuthError,
    connectAccount,
    connectViaBrowserRedirect,
    unlockWithFingerprint,
    signOutAccount,
  } = useAccounts();

  const [copiedUrl, setCopiedUrl] = useState(false);

  const isEmbeddedIframe =
    typeof window !== 'undefined' && window.self !== window.top;

  const handleOpenExternalBrowser = () => {
    const targetUrl = `${window.location.origin}/`;
    const opened = window.open(targetUrl, '_blank', 'noopener,noreferrer');
    if (!opened) {
      void handleCopyBrowserLink();
    }
  };

  const handleCopyBrowserLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/`);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED] flex flex-col">
      {/* 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-black/8 dark:border-white/8 bg-[#F6F8FC]/90 dark:bg-[#121316]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="/"
            className="flex items-center gap-2.5 text-lg font-semibold tracking-tight whitespace-nowrap shrink-0 font-display"
          >
            <img
              src={MAILBOX_BRAND_LOGO}
              alt="MailBox"
              className="h-8 w-8 rounded-lg object-contain bg-white p-0.5 shadow-xs"
              referrerPolicy="no-referrer"
            />
            <span>MailBox</span>
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#444746] dark:text-[#C4C7C5]">
            <a
              href="#capabilities"
              className="hover:text-[#1F1F1F] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Capabilities
            </a>
            <a
              href="#security"
              className="hover:text-[#1F1F1F] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Security
            </a>
            <a
              href="#multi-account"
              className="hover:text-[#1F1F1F] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Multi-Account
            </a>
            <Link
              to="/privacy"
              className="hover:text-[#1F1F1F] dark:hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              Privacy
            </Link>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <PWAInstallButton compact />
            <button
              type="button"
              disabled={isAuthenticating}
              onClick={() => connectAccount()}
              className="rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-5 py-2 text-xs font-semibold text-white dark:text-[#062E6F] hover:opacity-95 transition-opacity whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {isAuthenticating ? 'Connecting...' : 'Sign in'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Business Hero Split */}
      <main className="flex-1">
        <section className="mx-auto max-w-6xl px-6 py-12 lg:py-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
            {/* Left: Brand Positioning + Multi-Browser Sign-In Card */}
            <div className="lg:col-span-7 flex flex-col justify-between space-y-8">
              <div className="space-y-4">
                <p className="text-xs font-medium tracking-wide text-[#0B57D0] dark:text-[#A8C7FA]">
                  Independent Gmail API Workspace
                </p>
                <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-semibold tracking-tight leading-[1.15] [text-wrap:balance]">
                  Manage every Gmail inbox with strict account isolation.
                </h1>
                <p className="max-w-xl text-base leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                  MailBox connects directly to the official Gmail API for fast triage, rich
                  composing, search operators, and seamless multi-account switching—without ever
                  altering your device-level Google accounts.
                </p>
              </div>

              {/* Primary Auth Container */}
              <div className="rounded-3xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/10 p-6 shadow-sm space-y-5">
                {authError && (
                  <div
                    role="alert"
                    className="rounded-2xl bg-red-500/10 border border-red-500/25 px-4 py-3 text-xs leading-relaxed text-red-700 dark:text-[#F2B8B5] flex items-start justify-between gap-3"
                  >
                    <span>{authError}</span>
                    <button
                      type="button"
                      onClick={clearAuthError}
                      className="underline font-medium shrink-0"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {accounts.length > 0 && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-medium text-[#444746] dark:text-[#9AA0A6]">
                      Saved MailBox profiles (reconnect to unlock session)
                    </p>
                    <div className="space-y-2">
                      {accounts.map((acc) => (
                        <div
                          key={acc.email}
                          className="flex items-center justify-between gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] px-3.5 py-2.5"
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
                          <div className="flex items-center gap-1.5 shrink-0">
                            {Boolean(securityMethods[acc.email]?.passkeyCount) && (
                              <button
                                type="button"
                                disabled={isAuthenticating}
                                onClick={() => unlockWithFingerprint(acc.email)}
                                title="Unlock with Fingerprint / Biometric"
                                className="inline-flex items-center gap-1.5 rounded-full bg-[#0B57D0] dark:bg-[#A8C7FA] px-3.5 py-1.5 text-xs font-semibold text-white dark:text-[#062E6F] hover:opacity-90 disabled:opacity-50"
                              >
                                <Fingerprint className="h-3.5 w-3.5" />
                                <span>Fingerprint</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isAuthenticating}
                              onClick={() => connectAccount(acc.email)}
                              className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF2FA] dark:bg-[#394457] px-3.5 py-1.5 text-xs font-medium text-[#0B57D0] dark:text-[#C2E7FF] hover:opacity-90 disabled:opacity-50"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Reconnect</span>
                            </button>
                            <button
                              type="button"
                              title="Remove from MailBox"
                              onClick={() => signOutAccount(acc.email)}
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[#444746] dark:text-[#9AA0A6] hover:bg-black/5 dark:hover:bg-white/10"
                            >
                              <LogOut className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={isAuthenticating}
                    onClick={() => connectAccount()}
                    className="gsi-material-button w-full"
                  >
                    <div className="gsi-material-button-content-wrapper">
                      <div className="gsi-material-button-icon">
                        <svg
                          version="1.1"
                          xmlns="http://www.w3.org/2000/svg"
                          viewBox="0 0 48 48"
                          style={{display: 'block'}}
                        >
                          <path
                            fill="#EA4335"
                            d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                          />
                          <path
                            fill="#4285F4"
                            d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                          />
                          <path
                            fill="#FBBC05"
                            d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                          />
                          <path
                            fill="#34A853"
                            d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                          />
                        </svg>
                      </div>
                      <span className="gsi-material-button-contents">
                        {isAuthenticating
                          ? 'Connecting to Google...'
                          : accounts.length > 0
                            ? 'Choose Google account in browser'
                            : 'Sign in with Google (Select account)'}
                      </span>
                    </div>
                  </button>

                  {/* Explicit Browser Redirect & External Browser Options (Opera, Chrome, APK WebView) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={isAuthenticating || isEmbeddedIframe}
                      title={
                        isEmbeddedIframe
                          ? 'Open in external browser tab to use redirect flow'
                          : 'Sign in via full browser redirect (Chrome, Opera, Safari)'
                      }
                      onClick={() => connectViaBrowserRedirect()}
                      className="flex items-center justify-center gap-2 rounded-full border border-black/12 dark:border-white/15 px-4 py-2.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-black/4 dark:hover:bg-white/6 transition-colors disabled:opacity-45"
                    >
                      <Globe className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                      <span className="whitespace-nowrap">
                        {offlineOAuthEnabled
                          ? 'Browser sign-in (Keep logged in)'
                          : 'Browser redirect flow'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={handleOpenExternalBrowser}
                      className="flex items-center justify-center gap-2 rounded-full border border-black/12 dark:border-white/15 px-4 py-2.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-black/4 dark:hover:bg-white/6 transition-colors"
                    >
                      <ExternalLink className="h-4 w-4 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA]" />
                      <span className="whitespace-nowrap">Open in Chrome / Opera</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#444746] dark:text-[#9AA0A6]">
                    <span>
                      Using an Android APK WebView or blocked pop-up? Launch in your device browser.
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyBrowserLink}
                      className="inline-flex items-center gap-1 font-medium text-[#0B57D0] dark:text-[#A8C7FA] hover:underline shrink-0"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          <span>Link copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy sign-in URL</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Architectural Trust & Verification Panel */}
            <div className="lg:col-span-5 flex flex-col justify-between rounded-3xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/10 p-6 sm:p-7 space-y-6">
              <div>
                <h2 className="font-display text-lg font-semibold">
                  Verified Access &amp; Consent Flow
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                  Every account connected to MailBox completes a two-step authorization and
                  ownership check before inbox data is loaded.
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex items-start gap-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FA] dark:bg-[#28292E] text-[#0B57D0] dark:text-[#A8C7FA]">
                    <Globe className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">1. Browser Account Selection</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                      Pick any Google account signed into Chrome, Opera, Edge, or Safari and review
                      official Gmail permission scopes.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FA] dark:bg-[#28292E] text-[#0B57D0] dark:text-[#A8C7FA]">
                    <KeyRound className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">2. Fingerprint, Authenticator, or Gmail Code</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                      Verify ownership your way: scan your Fingerprint / Passkey, enter a 6-digit
                      Authenticator app code, or paste a one-time Gmail confirmation code.
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#EDF2FA] dark:bg-[#28292E] text-[#0B57D0] dark:text-[#A8C7FA]">
                    <Lock className="h-4.5 w-4.5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium">3. In-Memory Token Isolation</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                      Access tokens live strictly in memory and are verified per-account on the
                      server. Signing out never removes device Google accounts.
                    </p>
                  </div>
                </div>
              </div>

              <div className="border-t border-black/8 dark:border-white/8 pt-4 text-xs text-[#444746] dark:text-[#9AA0A6] flex items-center justify-between gap-2">
                <span>OAuth 2.0 · Official Gmail API</span>
                <span>Zero password storage</span>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities & Architecture Strip */}
        <section
          id="capabilities"
          className="border-t border-black/8 dark:border-white/8 bg-white/60 dark:bg-[#17181C]"
        >
          <div className="mx-auto max-w-6xl px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div id="multi-account" className="space-y-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#C2E7FF] dark:bg-[#394457] text-[#001D35] dark:text-[#C2E7FF]">
                <Layers className="h-5 w-5" />
              </div>
              <h3 className="font-display text-base font-semibold">Multi-Account Isolation</h3>
              <p className="text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                Switch between personal and work Gmail accounts in one tap. Each inbox, draft list,
                and search query stays strictly partitioned on client and server.
              </p>
            </div>

            <div id="security" className="space-y-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#A7E8A5]/50 dark:bg-[#394457] text-[#07300A] dark:text-[#A7E8A5]">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <h3 className="font-display text-base font-semibold">Sanitized Email Rendering</h3>
              <p className="text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                Email HTML is stripped of scripts, iframes, and tracking pixels by default, with
                explicit confirmation dialogs before sending, archiving, or deleting.
              </p>
            </div>

            <div className="space-y-2.5">
              <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-[#D7B4F8]/40 dark:bg-[#394457] text-[#2D0A4E] dark:text-[#D7B4F8]">
                <Smartphone className="h-5 w-5" />
              </div>
              <h3 className="font-display text-base font-semibold">Installable PWA &amp; Mobile Ready</h3>
              <p className="text-xs leading-relaxed text-[#444746] dark:text-[#9AA0A6]">
                Responsive Material You layout designed for phones, tablets, and 1440px desktops,
                with installable PWA support and browser-native login flows.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-black/8 dark:border-white/8 px-6 py-5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 text-xs text-[#444746] dark:text-[#9AA0A6]">
          <span className="flex items-center gap-2">
            <MailCheck className="h-4 w-4" />
            <span>MailBox · Independent Email Client</span>
          </span>
          <div className="flex items-center gap-5">
            <Link to="/privacy" className="hover:underline">
              Privacy Policy
            </Link>
            <Link to="/terms" className="hover:underline">
              Terms of Service
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
