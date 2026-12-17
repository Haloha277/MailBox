import React, {useState} from 'react';
import {Download, Share} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC<{compact?: boolean}> = ({compact = false}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center gap-2 rounded-full font-medium transition-colors whitespace-nowrap shrink-0 ${
          compact
            ? 'px-3.5 py-1.5 text-xs bg-[#0B57D0] text-white dark:bg-[#394457] dark:text-[#C2E7FF] hover:opacity-90'
            : 'px-4 py-2 text-sm bg-[#0B57D0] text-white dark:bg-[#394457] dark:text-[#C2E7FF] hover:opacity-90'
        }`}
      >
        <Download className="h-4 w-4" />
        <span>Install MailBox</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-2 rounded-full border border-black/15 dark:border-white/15 px-3.5 py-1.5 text-xs font-medium text-[#1F1F1F] dark:text-[#E8EAED] hover:bg-black/5 dark:hover:bg-white/8 transition-colors whitespace-nowrap shrink-0"
        >
          <Share className="h-3.5 w-3.5" />
          <span>Install on iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
            <div className="w-full max-w-sm rounded-3xl bg-white dark:bg-[#25262B] p-6 shadow-2xl border border-black/8 dark:border-white/10">
              <h3 className="text-lg font-semibold text-[#1F1F1F] dark:text-[#E8EAED]">
                Install MailBox on iPhone / iPad
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[#444746] dark:text-[#C4C7C5]">
                1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                <br />
                2. Scroll down and select <strong>Add to Home Screen</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-full bg-[#394457] py-2.5 text-sm font-medium text-[#C2E7FF]"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
