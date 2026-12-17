import React, {createContext, useCallback, useContext, useEffect, useState} from 'react';
import type {AccountProfile} from '../../shared/types/mail.ts';
import {
  clearInMemoryToken,
  consumeGoogleRedirectResult,
  fetchServerSession,
  getInMemoryToken,
  setInMemoryToken,
  signInWithGoogleAccount,
  signOutFirebaseSession,
  signOutServerSession,
  startGoogleBrowserRedirect,
  subscribeFirebaseAuth,
  syncServerSwitchAccount,
} from '../services/firebaseAuth.ts';
import {API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';
import {
  authenticateFingerprintPasskey,
  type SecurityMethodSummary,
} from '../services/securityMethodsApi.ts';

const KNOWN_ACCOUNTS_STORAGE_KEY = 'mailbox_known_accounts_v1';
const ACTIVE_ACCOUNT_STORAGE_KEY = 'mailbox_active_account_v1';

interface AccountsContextValue {
  accounts: AccountProfile[];
  activeAccount: AccountProfile | null;
  isCheckingAuth: boolean;
  needsAuth: boolean;
  needsConsentChallenge: boolean;
  isAuthenticating: boolean;
  offlineOAuthEnabled: boolean;
  authError: string | null;
  securityMethods: Record<string, SecurityMethodSummary>;
  clearAuthError: () => void;
  connectAccount: (loginHint?: string) => Promise<AccountProfile | null>;
  connectViaBrowserRedirect: (loginHint?: string) => Promise<void>;
  unlockWithFingerprint: (email: string) => Promise<boolean>;
  updateSecurityMethodsForAccount: (email: string, summary: SecurityMethodSummary) => void;
  completeConsentChallenge: (email: string) => void;
  switchAccount: (email: string) => void;
  signOutAccount: (email: string) => void;
  signOutAll: () => Promise<void>;
  disconnectAuthorization: (email: string) => Promise<{ok: boolean; message?: string}>;
  markAccountNeedsReauth: (email: string) => void;
  getAccessToken: (email?: string) => string | null;
}

const AccountsContext = createContext<AccountsContextValue | null>(null);

// In-memory consent verification tracker hydrated from server HttpOnly cookie on load
const verifiedConsentSet = new Set<string>();

function loadStoredProfiles(): AccountProfile[] {
  try {
    const raw = localStorage.getItem(KNOWN_ACCOUNTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AccountProfile[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((acc) => ({
      ...acc,
      needsReauth: !getInMemoryToken(acc.email),
    }));
  } catch {
    return [];
  }
}

function persistProfiles(profiles: AccountProfile[]) {
  try {
    const clean = profiles.map(({id, email, name, avatarUrl, connectedAt}) => ({
      id,
      email,
      name,
      avatarUrl,
      connectedAt,
      needsReauth: true,
    }));
    localStorage.setItem(KNOWN_ACCOUNTS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Ignore
  }
}

export const AccountsProvider: React.FC<{children: React.ReactNode}> = ({children}) => {
  const [accounts, setAccounts] = useState<AccountProfile[]>(() => loadStoredProfiles());
  const [activeEmail, setActiveEmail] = useState<string | null>(() => {
    try {
      return localStorage.getItem(ACTIVE_ACCOUNT_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [consentTick, setConsentTick] = useState(0);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [isAuthenticating, setIsAuthenticating] = useState(false);
  const [offlineOAuthEnabled, setOfflineOAuthEnabled] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [securityMethods, setSecurityMethods] = useState<
    Record<string, SecurityMethodSummary>
  >({});

  const registerConnectedResult = useCallback(
    (result: {
      uid: string;
      email: string;
      name: string;
      avatarUrl: string;
      consentVerified?: boolean;
    }) => {
      const email = result.email.toLowerCase();
      if (result.consentVerified) {
        verifiedConsentSet.add(email);
        setConsentTick((v) => v + 1);
      }

      const profile: AccountProfile = {
        id: result.uid,
        email,
        name: result.name,
        avatarUrl: result.avatarUrl,
        connectedAt: Date.now(),
        needsReauth: false,
      };
      setAccounts((prev) => {
        const filtered = prev.filter((a) => a.email !== profile.email);
        const next = [profile, ...filtered];
        persistProfiles(next);
        return next;
      });
      setActiveEmail(profile.email);
      try {
        localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, profile.email);
      } catch {
        // Ignore
      }
      return profile;
    },
    [],
  );

  useEffect(() => {
    let mounted = true;

    async function hydrateAuth() {
      try {
        // Check if server OAuth callback returned an error query param
        if (typeof window !== 'undefined') {
          const url = new URL(window.location.href);
          const callbackErr = url.searchParams.get('auth_error');
          if (callbackErr) {
            if (mounted) setAuthError(callbackErr);
            url.searchParams.delete('auth_error');
            window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          }
        }

        const [serverSession, redirectRes] = await Promise.all([
          fetchServerSession(),
          consumeGoogleRedirectResult().catch((err) => {
            if (mounted) {
              setAuthError(err instanceof Error ? err.message : 'Browser sign-in failed.');
            }
            return null;
          }),
        ]);

        if (!mounted) return;

        if (serverSession) {
          setOfflineOAuthEnabled(Boolean(serverSession.offlineOAuthEnabled));
          if (serverSession.securityMethods) {
            setSecurityMethods(serverSession.securityMethods);
          }

          for (const consentedEmail of serverSession.consentedEmails || []) {
            verifiedConsentSet.add(consentedEmail.toLowerCase());
          }
          setConsentTick((v) => v + 1);

          for (const [email, token] of Object.entries(serverSession.tokens || {})) {
            if (token) setInMemoryToken(email, token);
          }

          if (serverSession.accounts.length > 0) {
            setAccounts((prev) => {
              const merged = new Map<string, AccountProfile>();
              for (const p of prev) {
                merged.set(p.email.toLowerCase(), {
                  ...p,
                  needsReauth: !getInMemoryToken(p.email),
                });
              }
              for (const s of serverSession.accounts) {
                merged.set(s.email.toLowerCase(), s);
              }
              const next = Array.from(merged.values());
              persistProfiles(next);
              return next;
            });

            if (serverSession.activeEmail) {
              setActiveEmail(serverSession.activeEmail.toLowerCase());
              try {
                localStorage.setItem(
                  ACTIVE_ACCOUNT_STORAGE_KEY,
                  serverSession.activeEmail.toLowerCase(),
                );
              } catch {
                // Ignore
              }
            }
          }
        }

        if (redirectRes) {
          registerConnectedResult(redirectRes);
        }
      } finally {
        if (mounted) setIsCheckingAuth(false);
      }
    }

    void hydrateAuth();

    const unsub = subscribeFirebaseAuth(() => {
      // Auth listener kept active for session cleanliness
    });
    return () => {
      mounted = false;
      unsub();
    };
  }, [registerConnectedResult]);

  useEffect(() => {
    if (accounts.length > 0 && (!activeEmail || !accounts.some((a) => a.email === activeEmail))) {
      const next = accounts[0].email;
      setActiveEmail(next);
      try {
        localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, next);
      } catch {
        // Ignore
      }
    } else if (accounts.length === 0 && activeEmail !== null) {
      setActiveEmail(null);
      try {
        localStorage.removeItem(ACTIVE_ACCOUNT_STORAGE_KEY);
      } catch {
        // Ignore
      }
    }
  }, [accounts, activeEmail]);

  const activeAccount =
    accounts.find((a) => a.email === activeEmail) || accounts[0] || null;

  const hasValidActiveToken = Boolean(
    activeAccount && !activeAccount.needsReauth && getInMemoryToken(activeAccount.email),
  );

  const needsAuth = accounts.length === 0 || !hasValidActiveToken;
  const needsConsentChallenge = Boolean(
    !needsAuth &&
      activeAccount &&
      consentTick >= 0 &&
      !verifiedConsentSet.has(activeAccount.email.toLowerCase()),
  );

  const connectAccount = useCallback(
    async (loginHint?: string) => {
      setIsAuthenticating(true);
      setAuthError(null);
      try {
        const result = await signInWithGoogleAccount(loginHint);
        return registerConnectedResult(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unable to connect Google account.';
        setAuthError(message);
        return null;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [registerConnectedResult],
  );

  const connectViaBrowserRedirect = useCallback(
    async (loginHint?: string) => {
      setIsAuthenticating(true);
      setAuthError(null);

      const isEmbedded = typeof window !== 'undefined' && window.self !== window.top;
      if (offlineOAuthEnabled && !isEmbedded) {
        const qs = loginHint ? `?login_hint=${encodeURIComponent(loginHint)}` : '';
        window.location.assign(apiUrl(`/api/auth/google/start${qs}`));
        return;
      }

      try {
        await startGoogleBrowserRedirect(loginHint);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Unable to start browser redirect sign-in.';
        setAuthError(message);
        setIsAuthenticating(false);
      }
    },
    [offlineOAuthEnabled],
  );

  const completeConsentChallenge = useCallback((email: string) => {
    verifiedConsentSet.add(email.toLowerCase());
    setConsentTick((v) => v + 1);
  }, []);

  const updateSecurityMethodsForAccount = useCallback(
    (email: string, summary: SecurityMethodSummary) => {
      setSecurityMethods((prev) => ({
        ...prev,
        [email.toLowerCase()]: summary,
      }));
    },
    [],
  );

  const unlockWithFingerprint = useCallback(
    async (email: string): Promise<boolean> => {
      const normalized = email.toLowerCase();
      setIsAuthenticating(true);
      setAuthError(null);
      try {
        const res = await authenticateFingerprintPasskey(normalized);
        verifiedConsentSet.add(res.email);
        setConsentTick((v) => v + 1);

        if (res.hasSession && res.accessToken && res.account) {
          setInMemoryToken(res.email, res.accessToken);
          registerConnectedResult({
            uid: res.account.id,
            email: res.account.email,
            name: res.account.name,
            avatarUrl: res.account.avatarUrl,
            consentVerified: true,
          });
          return true;
        }

        // Fingerprint passed, now re-acquire Google access token seamlessly (skipping Gmail code)
        const signedIn = await signInWithGoogleAccount(res.email);
        registerConnectedResult({...signedIn, consentVerified: true});
        return true;
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Fingerprint sign-in failed.');
        return false;
      } finally {
        setIsAuthenticating(false);
      }
    },
    [registerConnectedResult],
  );

  const switchAccount = useCallback((email: string) => {
    const normalized = email.toLowerCase();
    setAuthError(null);
    setActiveEmail(normalized);
    try {
      localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, normalized);
    } catch {
      // Ignore
    }
    void syncServerSwitchAccount(normalized);
  }, []);

  const markAccountNeedsReauth = useCallback((email: string) => {
    const normalized = email.toLowerCase();
    clearInMemoryToken(normalized);
    setAccounts((prev) =>
      prev.map((acc) => (acc.email === normalized ? {...acc, needsReauth: true} : acc)),
    );
  }, []);

  const signOutAccount = useCallback((email: string) => {
    const normalized = email.toLowerCase();
    clearInMemoryToken(normalized);
    setAccounts((prev) => {
      const remaining = prev.filter((a) => a.email !== normalized);
      persistProfiles(remaining);
      return remaining;
    });
    void signOutServerSession({email: normalized});
  }, []);

  const signOutAll = useCallback(async () => {
    setAccounts([]);
    setActiveEmail(null);
    try {
      localStorage.removeItem(KNOWN_ACCOUNTS_STORAGE_KEY);
      localStorage.removeItem(ACTIVE_ACCOUNT_STORAGE_KEY);
    } catch {
      // Ignore
    }
    await Promise.all([signOutFirebaseSession(), signOutServerSession({all: true})]);
  }, []);

  const disconnectAuthorization = useCallback(
    async (email: string): Promise<{ok: boolean; message?: string}> => {
      const normalized = email.toLowerCase();
      const token = getInMemoryToken(normalized);
      verifiedConsentSet.delete(normalized);
      setConsentTick((v) => v + 1);

      try {
        const headers: Record<string, string> = {
          'X-Account-Email': normalized,
          'X-Requested-With': 'MailBox',
        };
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetch(apiUrl('/api/auth/revoke'), {
          method: 'POST',
          credentials: API_CREDENTIALS,
          headers,
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as {error?: string};
          signOutAccount(normalized);
          return {
            ok: false,
            message:
              data.error ||
              'Removed from MailBox, though Google authorization revocation returned a warning.',
          };
        }
      } catch {
        signOutAccount(normalized);
        return {
          ok: false,
          message: 'Removed from MailBox. Check your Google Account security page if needed.',
        };
      }
      signOutAccount(normalized);
      return {ok: true};
    },
    [signOutAccount],
  );

  const getAccessToken = useCallback(
    (email?: string) => {
      const target = (email || activeAccount?.email || '').toLowerCase();
      if (!target) return null;
      return getInMemoryToken(target);
    },
    [activeAccount],
  );

  return (
    <AccountsContext.Provider
      value={{
        accounts,
        activeAccount,
        isCheckingAuth,
        needsAuth,
        needsConsentChallenge,
        isAuthenticating,
        offlineOAuthEnabled,
        authError,
        securityMethods,
        clearAuthError: () => setAuthError(null),
        connectAccount,
        connectViaBrowserRedirect,
        unlockWithFingerprint,
        updateSecurityMethodsForAccount,
        completeConsentChallenge,
        switchAccount,
        signOutAccount,
        signOutAll,
        disconnectAuthorization,
        markAccountNeedsReauth,
        getAccessToken,
      }}
    >
      {children}
    </AccountsContext.Provider>
  );
};

export function useAccounts() {
  const ctx = useContext(AccountsContext);
  if (!ctx) {
    throw new Error('useAccounts must be used within AccountsProvider');
  }
  return ctx;
}
