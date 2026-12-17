import React, {useEffect, useRef, useState} from 'react';
import {
  ArrowLeft,
  Bold,
  ChevronDown,
  ChevronUp,
  FileText,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  MoreVertical,
  Paperclip,
  Save,
  SendHorizontal,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import {
  MAX_ATTACHMENT_TOTAL_BYTES,
  MAX_SINGLE_ATTACHMENT_BYTES,
} from '../../shared/constants/mail.ts';
import type {
  ComposeAttachmentInput,
  ComposePayload,
} from '../../shared/types/mail.ts';
import {useAccounts} from '../contexts/AccountsContext.tsx';
import {useSettings} from '../contexts/SettingsContext.tsx';
import {sanitizeEmailHtml} from '../utils/sanitizeHtml.ts';
import {ConfirmDialog} from './ConfirmDialog.tsx';
import {CustomDropdown} from './CustomDropdown.tsx';

export interface ComposeInitialState {
  mode: 'new' | 'reply' | 'replyAll' | 'forward' | 'draft';
  draftId?: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  htmlBody: string;
  threadId?: string;
  inReplyTo?: string;
  references?: string;
}

interface ComposeModalProps {
  open: boolean;
  initial: ComposeInitialState | null;
  onClose: () => void;
  onSend: (payload: ComposePayload, fromAccountEmail: string) => Promise<void>;
  onSaveDraft: (
    payload: ComposePayload,
    fromAccountEmail: string,
    draftId?: string,
  ) => Promise<string>;
  onDiscardDraft: (draftId: string, fromAccountEmail: string) => Promise<void>;
  onOpenSettings: () => void;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  open,
  initial,
  onClose,
  onSend,
  onSaveDraft,
  onDiscardDraft,
  onOpenSettings,
}) => {
  const {accounts, activeAccount, getAccessToken} = useAccounts();
  const {settings, t} = useSettings();

  const [fromEmail, setFromEmail] = useState(activeAccount?.email || '');
  const [to, setTo] = useState('');
  const [cc, setCc] = useState('');
  const [bcc, setBcc] = useState('');
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [draftId, setDraftId] = useState<string | undefined>(undefined);
  const [attachments, setAttachments] = useState<ComposeAttachmentInput[]>([]);
  const [showMenu, setShowMenu] = useState(false);
  const [showToolbar, setShowToolbar] = useState(true);
  const [linkPromptOpen, setLinkPromptOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [error, setError] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [confirmSendOpen, setConfirmSendOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const editorRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open || !initial) return;
    setFromEmail(activeAccount?.email || '');
    setTo(initial.to || '');
    setCc(initial.cc || '');
    setBcc(initial.bcc || '');
    setShowCcBcc(Boolean(initial.cc || initial.bcc));
    setSubject(initial.subject || '');
    setDraftId(initial.draftId);
    setAttachments([]);
    setError(null);
    setStatusNotice(null);
    setShowMenu(false);

    if (editorRef.current) {
      const signatureHtml =
        initial.mode === 'new' && settings.signature.trim()
          ? `<br/><br/><div style="color:#666">--<br/>${settings.signature
              .replace(/</g, '&lt;')
              .replace(/\n/g, '<br/>')}</div>`
          : '';
      const safeInitial = sanitizeEmailHtml(`${initial.htmlBody || ''}${signatureHtml}`, {
        allowExternalImages: true,
      }).html;
      editorRef.current.innerHTML = safeInitial;
    }
  }, [open, initial, activeAccount?.email, settings.signature]);

  if (!open || !initial || !activeAccount) return null;

  const availableSenderAccounts = accounts.filter(
    (a) => !a.needsReauth && Boolean(getAccessToken(a.email)),
  );

  const buildPayload = (): ComposePayload => {
    const rawHtml = editorRef.current?.innerHTML || '';
    const sanitized = sanitizeEmailHtml(rawHtml, {allowExternalImages: true}).html;
    const textBody = editorRef.current?.innerText || '';
    return {
      to: to.trim(),
      cc: cc.trim() || undefined,
      bcc: bcc.trim() || undefined,
      subject: subject.trim(),
      htmlBody: sanitized,
      textBody,
      threadId: initial.threadId,
      inReplyTo: initial.inReplyTo,
      references: initial.references,
      draftId,
      attachments,
    };
  };

  const applyFormat = (command: string, value?: string) => {
    editorRef.current?.focus();
    document.execCommand(command, false, value);
  };

  const handleInsertLink = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = linkUrl.trim();
    if (!/^https?:\/\//i.test(trimmed) && !/^mailto:/i.test(trimmed)) {
      setError('Hyperlink must start with https://, http://, or mailto:');
      return;
    }
    applyFormat('createLink', trimmed);
    setLinkPromptOpen(false);
    setLinkUrl('https://');
  };

  const handleAttachFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    setError(null);
    let totalBytes = attachments.reduce((sum, a) => sum + a.size, 0);
    const next: ComposeAttachmentInput[] = [];

    for (const file of files) {
      if (file.size > MAX_SINGLE_ATTACHMENT_BYTES) {
        setError(`"${file.name}" exceeds the 15 MB per-file attachment limit.`);
        return;
      }
      totalBytes += file.size;
      if (totalBytes > MAX_ATTACHMENT_TOTAL_BYTES) {
        setError('Total attachment size exceeds the 18 MB limit.');
        return;
      }
      const contentBase64 = await fileToBase64(file);
      next.push({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        contentBase64,
        size: file.size,
      });
    }
    setAttachments((prev) => [...prev, ...next]);
  };

  const handleSaveDraftClick = async () => {
    if (isSavingDraft) return;
    setIsSavingDraft(true);
    setError(null);
    try {
      const savedId = await onSaveDraft(buildPayload(), fromEmail || activeAccount.email, draftId);
      setDraftId(savedId);
      setStatusNotice('Draft saved');
      setShowMenu(false);
      setTimeout(() => setStatusNotice(null), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save draft.');
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleAttemptSend = () => {
    setError(null);
    if (!to.trim()) {
      setError('Please enter at least one recipient in the To field.');
      return;
    }
    setConfirmSendOpen(true);
  };

  const handleConfirmSend = async () => {
    if (isSending) return;
    setIsSending(true);
    setError(null);
    try {
      await onSend(buildPayload(), fromEmail || activeAccount.email);
      setConfirmSendOpen(false);
      onClose();
    } catch (err) {
      setConfirmSendOpen(false);
      setError(err instanceof Error ? err.message : 'Failed to send email.');
    } finally {
      setIsSending(false);
    }
  };

  const handleConfirmDiscard = async () => {
    setConfirmDiscardOpen(false);
    if (draftId) {
      await onDiscardDraft(draftId, fromEmail || activeAccount.email).catch(() => undefined);
    }
    onClose();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 lg:p-6"
        role="dialog"
        aria-modal="true"
        aria-label="Compose email"
      >
        <div className="relative flex h-full w-full flex-col bg-[#F6F8FC] dark:bg-[#121316] text-[#1F1F1F] dark:text-[#E8EAED] lg:h-[85vh] lg:max-w-3xl lg:rounded-3xl lg:border lg:border-black/10 lg:dark:border-white/10 lg:shadow-2xl overflow-hidden">
          {/* Top Bar matching reference Compose screenshot */}
          <div className="flex items-center justify-between px-3 py-2.5 border-b border-black/8 dark:border-white/8">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                aria-label="Close composer"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              {statusNotice && (
                <span className="text-xs font-medium text-emerald-600 dark:text-[#6DD58C]">
                  {statusNotice}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={handleAttachFiles}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach files"
                aria-label="Attach files"
                className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Paperclip className="h-5 w-5" />
              </button>

              <button
                type="button"
                disabled={isSending}
                onClick={handleAttemptSend}
                title={t('send')}
                aria-label={t('send')}
                className="flex h-10 w-10 items-center justify-center rounded-full text-[#0B57D0] dark:text-[#A8C7FA] hover:bg-black/8 dark:hover:bg-white/10 disabled:opacity-50"
              >
                <SendHorizontal className="h-5 w-5" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowMenu((v) => !v)}
                  aria-label="More options"
                  className="flex h-10 w-10 items-center justify-center rounded-full hover:bg-black/8 dark:hover:bg-white/10"
                >
                  <MoreVertical className="h-5 w-5" />
                </button>

                {showMenu && (
                  <div className="mailbox-dropdown-panel absolute right-0 top-11 z-20 w-56 rounded-2xl bg-white/95 dark:bg-[#22242B]/95 backdrop-blur-xl border border-black/10 dark:border-white/12 p-1.5 shadow-xl shadow-black/15 dark:shadow-black/50">
                    <button
                      type="button"
                      onClick={() => {
                        setShowCcBcc((v) => !v);
                        setShowMenu(false);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-black/5 dark:hover:bg-white/8"
                    >
                      <span>{showCcBcc ? 'Hide Cc / Bcc' : 'Add Cc / Bcc'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveDraftClick}
                      disabled={isSavingDraft}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-black/5 dark:hover:bg-white/8"
                    >
                      <Save className="h-4 w-4" />
                      <span>{isSavingDraft ? 'Saving...' : t('saveDraft')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowToolbar((v) => !v);
                        setShowMenu(false);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-black/5 dark:hover:bg-white/8"
                    >
                      <FileText className="h-4 w-4" />
                      <span>{showToolbar ? 'Hide formatting' : 'Show formatting'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        setConfirmDiscardOpen(true);
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-red-600 dark:text-[#F2B8B5] hover:bg-black/5 dark:hover:bg-white/8"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>{t('discardDraft')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onClose();
                        onOpenSettings();
                      }}
                      className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-black/5 dark:hover:bg-white/8"
                    >
                      <span>{t('settings')}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="mx-4 mt-2 rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2 text-xs text-red-700 dark:text-[#F2B8B5]"
            >
              {error}
            </div>
          )}

          {/* Stacked Recipient & Subject Rows */}
          <div className="divide-y divide-black/8 dark:divide-white/8 border-b border-black/8 dark:border-white/8 text-sm">
            <div className="flex items-center gap-3 px-4 py-3">
              <span className="w-16 shrink-0 text-[#444746] dark:text-[#9AA0A6]">
                {t('from')}
              </span>
              {availableSenderAccounts.length > 1 ? (
                <CustomDropdown
                  ariaLabel="Sender account"
                  variant="minimal"
                  align="left"
                  menuMinWidth={260}
                  value={fromEmail}
                  onChange={setFromEmail}
                  options={availableSenderAccounts.map((acc) => ({
                    value: acc.email,
                    label: acc.email,
                    description: acc.name,
                  }))}
                  className="flex-1 justify-between"
                />
              ) : (
                <span className="truncate text-[#1F1F1F] dark:text-[#E8EAED]">{fromEmail}</span>
              )}
            </div>

            <div className="flex items-center gap-3 px-4 py-2.5">
              <label htmlFor="compose-to" className="w-16 shrink-0 text-[#444746] dark:text-[#9AA0A6]">
                {t('to')}
              </label>
              <input
                id="compose-to"
                type="text"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="recipient@example.com"
                className="flex-1 bg-transparent text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#747775] outline-none"
              />
              <button
                type="button"
                onClick={() => setShowCcBcc((v) => !v)}
                aria-label="Toggle Cc and Bcc"
                className="flex h-8 w-8 items-center justify-center rounded-full text-[#444746] dark:text-[#9AA0A6] hover:bg-black/5 dark:hover:bg-white/8"
              >
                {showCcBcc ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>
            </div>

            {showCcBcc && (
              <>
                <div className="flex items-center gap-3 px-4 py-2.5">
                  <label htmlFor="compose-cc" className="w-16 shrink-0 text-[#444746] dark:text-[#9AA0A6]">
                    {t('cc')}
                  </label>
                  <input
                    id="compose-cc"
                    type="text"
                    value={cc}
                    onChange={(e) => setCc(e.target.value)}
                    placeholder="cc@example.com"
                    className="flex-1 bg-transparent text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#747775] outline-none"
                  />
                </div>
                <div className="flex items-center gap-3 px-4 py-2.5">
                  <label htmlFor="compose-bcc" className="w-16 shrink-0 text-[#444746] dark:text-[#9AA0A6]">
                    {t('bcc')}
                  </label>
                  <input
                    id="compose-bcc"
                    type="text"
                    value={bcc}
                    onChange={(e) => setBcc(e.target.value)}
                    placeholder="bcc@example.com"
                    className="flex-1 bg-transparent text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#747775] outline-none"
                  />
                </div>
              </>
            )}

            <div className="flex items-center gap-3 px-4 py-3">
              <input
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder={t('subject')}
                aria-label={t('subject')}
                className="flex-1 bg-transparent text-[#1F1F1F] dark:text-[#E8EAED] placeholder:text-[#444746] dark:placeholder:text-[#9AA0A6] outline-none"
              />
            </div>
          </div>

          {/* Rich Formatting Bar */}
          {showToolbar && (
            <div className="flex flex-wrap items-center gap-1 px-3 py-1.5 bg-[#EDF2FA]/70 dark:bg-[#1E1F24] border-b border-black/8 dark:border-white/8">
              <button
                type="button"
                title="Bold"
                onClick={() => applyFormat('bold')}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Bold className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Italic"
                onClick={() => applyFormat('italic')}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Italic className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Underline"
                onClick={() => applyFormat('underline')}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/8 dark:hover:bg-white/10"
              >
                <Underline className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Bullet list"
                onClick={() => applyFormat('insertUnorderedList')}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/8 dark:hover:bg-white/10"
              >
                <List className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Numbered list"
                onClick={() => applyFormat('insertOrderedList')}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/8 dark:hover:bg-white/10"
              >
                <ListOrdered className="h-4 w-4" />
              </button>
              <button
                type="button"
                title="Insert hyperlink"
                onClick={() => setLinkPromptOpen((v) => !v)}
                className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/8 dark:hover:bg-white/10"
              >
                <LinkIcon className="h-4 w-4" />
              </button>

              {linkPromptOpen && (
                <form onSubmit={handleInsertLink} className="flex items-center gap-1.5 ml-2">
                  <input
                    type="url"
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-44 rounded-lg bg-white dark:bg-[#28292E] border border-black/15 dark:border-white/15 px-2.5 py-1 text-xs outline-none"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-[#394457] px-2.5 py-1 text-xs font-medium text-[#C2E7FF]"
                  >
                    Add
                  </button>
                </form>
              )}
            </div>
          )}

          {/* Message Editor + Attachments */}
          <div className="flex-1 overflow-y-auto p-4 flex flex-col">
            <div
              ref={editorRef}
              contentEditable
              suppressContentEditableWarning
              data-placeholder={t('writeEmail')}
              className="flex-1 min-h-[220px] outline-none text-sm leading-relaxed text-[#1F1F1F] dark:text-[#E8EAED] empty:before:content-[attr(data-placeholder)] empty:before:text-[#747775] [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_a]:text-[#0B57D0] dark:[&_a]:text-[#A8C7FA] [&_a]:underline"
            />

            {attachments.length > 0 && (
              <div className="mt-4 pt-3 border-t border-black/8 dark:border-white/8 flex flex-wrap gap-2">
                {attachments.map((att, idx) => (
                  <div
                    key={`${att.filename}-${idx}`}
                    className="flex items-center gap-2 rounded-xl bg-[#EDF2FA] dark:bg-[#25262B] px-3 py-1.5 text-xs"
                  >
                    <Paperclip className="h-3.5 w-3.5 shrink-0" />
                    <span className="max-w-[160px] truncate font-medium">{att.filename}</span>
                    <span className="text-[#444746] dark:text-[#9AA0A6] tabular-nums">
                      ({Math.max(1, Math.round(att.size / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label={`Remove ${att.filename}`}
                      className="rounded-full p-0.5 hover:bg-black/10 dark:hover:bg-white/10"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirmSendOpen}
        title="Send email?"
        description={`Send "${subject || '(No subject)'}" from ${fromEmail} to ${to}?`}
        confirmLabel={t('send')}
        isLoading={isSending}
        onConfirm={handleConfirmSend}
        onCancel={() => setConfirmSendOpen(false)}
      />

      <ConfirmDialog
        open={confirmDiscardOpen}
        title="Discard draft?"
        description="This will discard the current message. Any saved draft copy will be deleted."
        confirmLabel={t('discardDraft')}
        variant="danger"
        onConfirm={handleConfirmDiscard}
        onCancel={() => setConfirmDiscardOpen(false)}
      />
    </>
  );
};
