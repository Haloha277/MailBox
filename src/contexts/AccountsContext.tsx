import React, {createContext, useCallback, useContext, useEffect, useState} from 'react';
import type {AccountProfile} from '../../shared/types/mail.ts';
import {
  clearInMemoryToken,
  consumeGoogleRedirectResult,
  getInMemoryToken,
  signInWithGoogleAccount,
  signOutFirebaseSession,
  startGoogleBrowserRedirect,
  subscribeFirebaseAuth,
} from '../services/firebaseAuth.ts';

const KNOWN_ACCOUNTS_STORAGE_KEY = 'mailbox_known_accounts_v1';
const ACTIVE_ACCOUNT_STORAGE_KEY = 'mailbox_active_account_v1';

interface AccountsContextValue {
  accounts: AccountProfile[];
  activeAccount: AccountProfile | null;
  isCheckingAuth: boolean;
  needsAuth: boolean;
  needsConsentChallenge: boolean;
  isAuthenticating: boolean;
  authError: string | null;
  clearAuthError: () => void;
  connectAccount: (loginHint?: string) => Promise<AccountProfile | null>;
  connectViaBrowserRedirect: (loginHint?: string) => Promise<void>;
  completeConsentChallenge: (email: string) => void;
  switchAccount: (email: string) => void;
  signOutAccount: (email: string) => void;
  signOutAll: () => Promise<void>;
  disconnectAuthorization: (email: string) => Promise<{ok: boolean; message?: string}>;
  markAccountNeedsReauth: (email: string) => void;
  getAccessToken: (email?: string) => string | null;
}

const AccountsContext = createContext<AccountsContextValue | null>(null);

// In-memory consent verification tracker (never persisted to localStorage)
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
  const [authError, setAuthError] = useState<string | null>(null);

  const registerConnectedResult = useCallback(
    (result: {uid: string; email: string; name: string; avatarUrl: string}) => {
      const profile: AccountProfile = {
        id: result.uid,
        email: result.email,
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
    consumeGoogleRedirectResult()
      .then((res) => {
        if (mounted && res) {
          registerConnectedResult(res);
        }
      })
      .catch((err) => {
        if (mounted) {
          setAuthError(err instanceof Error ? err.message : 'Browser sign-in failed.');
        }
      })
      .finally(() => {
        if (mounted) setIsCheckingAuth(false);
      });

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

  const connectViaBrowserRedirect = useCallback(async (loginHint?: string) => {
    setIsAuthenticating(true);
    setAuthError(null);
    try {
      await startGoogleBrowserRedirect(loginHint);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Unable to start browser redirect sign-in.';
      setAuthError(message);
      setIsAuthenticating(false);
    }
  }, []);

  const completeConsentChallenge = useCallback((email: string) => {
    verifiedConsentSet.add(email.toLowerCase());
    setConsentTick((v) => v + 1);
  }, []);

  const switchAccount = useCallback((email: string) => {
    const normalized = email.toLowerCase();
    setAuthError(null);
    setActiveEmail(normalized);
    try {
      localStorage.setItem(ACTIVE_ACCOUNT_STORAGE_KEY, normalized);
    } catch {
      // Ignore
    }
  }, []);

  const markAccountNeedsReauth = useCallback((email: string) => {
    const normalized = email.toLowerCase();
    clearInMemoryToken(normalized);
    verifiedConsentSet.delete(normalized);
    setAccounts((prev) =>
      prev.map((acc) => (acc.email === normalized ? {...acc, needsReauth: true} : acc)),
    );
  }, []);

  const signOutAccount = useCallback((email: string) => {
    const normalized = email.toLowerCase();
    clearInMemoryToken(normalized);
    verifiedConsentSet.delete(normalized);
    setAccounts((prev) => {
      const remaining = prev.filter((a) => a.email !== normalized);
      persistProfiles(remaining);
      return remaining;
    });
  }, []);

  const signOutAll = useCallback(async () => {
    verifiedConsentSet.clear();
    setAccounts([]);
    setActiveEmail(null);
    try {
      localStorage.removeItem(KNOWN_ACCOUNTS_STORAGE_KEY);
      localStorage.removeItem(ACTIVE_ACCOUNT_STORAGE_KEY);
    } catch {
      // Ignore
    }
    await signOutFirebaseSession();
  }, []);

  const disconnectAuthorization = useCallback(
    async (email: string): Promise<{ok: boolean; message?: string}> => {
      const normalized = email.toLowerCase();
      const token = getInMemoryToken(normalized);
      if (token) {
        try {
          const res = await fetch('/api/auth/revoke', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'X-Requested-With': 'MailBox',
            },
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
        authError,
        clearAuthError: () => setAuthError(null),
        connectAccount,
        connectViaBrowserRedirect,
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
