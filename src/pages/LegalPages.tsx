import React from 'react';
import {Link} from 'react-router-dom';
import {ArrowLeft} from 'lucide-react';
import {MAILBOX_BRAND_LOGO} from '../../shared/constants/mail.ts';

export const PrivacyPolicyPage: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED] px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6 rounded-3xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/8 p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={MAILBOX_BRAND_LOGO}
              alt="MailBox"
              className="h-8 w-8 rounded-lg object-contain bg-white p-0.5"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-semibold">MailBox</span>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-4 py-2 text-xs font-medium"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to MailBox</span>
          </Link>
        </div>

        <h1 className="font-display text-2xl font-semibold">Privacy Policy</h1>
        <div className="space-y-4 text-sm leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
          <p>
            MailBox is an independent web-based email client powered by the official Gmail API.
            MailBox only accesses your Gmail data after you explicitly sign in with Google and
            confirm consent.
          </p>
          <p>
            <strong>Data Usage &amp; Limited Use:</strong> MailBox uses Gmail API permissions
            solely to display your inbox, search messages, organize labels, manage drafts, and
            send emails you initiate. MailBox does not sell user data, serve advertisements, or
            share email content with third-party AI training pipelines.
          </p>
          <p>
            <strong>Token &amp; Session Storage:</strong> Google OAuth access tokens are stored
            strictly in browser memory for your active session and are never persisted in
            localStorage, sessionStorage, or offline Service Worker caches.
          </p>
          <p>
            <strong>Revoking Access:</strong> Signing out clears your MailBox session only. You
            can permanently revoke MailBox&apos;s access at any time from MailBox Account Settings or
            your Google Account Permissions page.
          </p>
        </div>
      </div>
    </div>
  );
};

export const TermsOfServicePage: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED] px-4 py-8">
      <div className="mx-auto max-w-3xl space-y-6 rounded-3xl bg-white dark:bg-[#1E1F24] border border-black/8 dark:border-white/8 p-6 sm:p-8 shadow-sm">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src={MAILBOX_BRAND_LOGO}
              alt="MailBox"
              className="h-8 w-8 rounded-lg object-contain bg-white p-0.5"
              referrerPolicy="no-referrer"
            />
            <span className="font-display text-lg font-semibold">MailBox</span>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#EDF2FA] dark:bg-[#28292E] px-4 py-2 text-xs font-medium"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to MailBox</span>
          </Link>
        </div>

        <h1 className="font-display text-2xl font-semibold">Terms of Service</h1>
        <div className="space-y-4 text-sm leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
          <p>
            MailBox is an independent email client and is not affiliated with, endorsed by, or an
            official product of Google LLC or Gmail.
          </p>
          <p>
            By connecting your Google account, you authorize MailBox to perform Gmail API actions
            that you explicitly trigger. You are responsible for compliance with Google&apos;s
            Terms of Service and applicable messaging laws when sending emails.
          </p>
          <p>
            You may disconnect or stop using MailBox at any time without affecting your underlying
            Google account or official Gmail application.
          </p>
        </div>
      </div>
    </div>
  );
};
