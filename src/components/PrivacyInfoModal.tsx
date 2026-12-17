import React from 'react';
import {Lock, ShieldCheck, UserCheck, X} from 'lucide-react';

interface PrivacyInfoModalProps {
  open: boolean;
  onClose: () => void;
}

export const PrivacyInfoModal: React.FC<PrivacyInfoModalProps> = ({open, onClose}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-label="MailBox Privacy and Security"
    >
      <div className="w-full max-w-lg rounded-3xl bg-white dark:bg-[#1E1F24] text-[#1F1F1F] dark:text-[#E8EAED] border border-black/10 dark:border-white/10 p-6 shadow-2xl space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-display text-lg font-semibold">Privacy, Terms &amp; Account Isolation</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-3 text-xs leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
          <div className="flex items-start gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] p-3.5">
            <UserCheck className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
            <div>
              <p className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                Independent Multi-Account Isolation
              </p>
              <p className="mt-1">
                MailBox never asks for your Google password and never touches device-level Google
                accounts or the official Gmail app. Signing out only clears MailBox&apos;s session.
                Revoking authorization is a separate explicit action.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] p-3.5">
            <Lock className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
            <div>
              <p className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                In-Memory Token Vault &amp; Cross-Account Verification
              </p>
              <p className="mt-1">
                Access tokens are kept strictly in browser memory and never stored in localStorage or
                Service Worker caches. Every backend API call validates that the bearer token owns
                the active MailBox account email.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-2xl bg-[#F6F8FC] dark:bg-[#28292E] p-3.5">
            <ShieldCheck className="h-4.5 w-4.5 shrink-0 text-[#0B57D0] dark:text-[#A8C7FA] mt-0.5" />
            <div>
              <p className="font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                XSS-Safe HTML Email Rendering
              </p>
              <p className="mt-1">
                Incoming email HTML is sanitized on both server and client with DOMPurify, scripts
                are blocked, and external tracking images can be held behind an explicit consent
                banner.
              </p>
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-[#394457] px-5 py-2 text-xs font-medium text-[#C2E7FF]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
