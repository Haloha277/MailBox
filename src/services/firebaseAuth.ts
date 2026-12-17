import {initializeApp, getApps, getApp} from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import {MAILBOX_SCOPES} from '../../shared/constants/mail.ts';
import {API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';
import type {SecurityMethodSummary} from './securityMethodsApi.ts';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
const auth = getAuth(app);

// Strictly in-memory token vault keyed by lowercased email. Never persisted to localStorage/sessionStorage.
const accessTokenVault = new Map<string, string>();
let isSigningInFlag = false;

export function setInMemoryToken(email: string, token: string) {
  accessTokenVault.set(email.toLowerCase(), token);
}

export function getInMemoryToken(email: string): string | null {
  return accessTokenVault.get(email.toLowerCase()) ?? null;
}

export function clearInMemoryToken(email: string) {
  accessTokenVault.delete(email.toLowerCase());
}

export function clearAllInMemoryTokens() {
  accessTokenVault.clear();
}

export function subscribeFirebaseAuth(callback: (user: User | null) => void) {
  return onAuthStateChanged(auth, (user) => {
    callback(user);
  });
}

function buildGoogleProvider(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of MAILBOX_SCOPES) {
    provider.addScope(scope);
  }
  const customParams: Record<string, string> = {
    prompt: 'select_account consent',
    include_granted_scopes: 'true',
  };
  if (loginHint) {
    customParams.login_hint = loginHint;
  }
  provider.setCustomParameters(customParams);
  return provider;
}

async function verifyAndExtractAccount(
  user: User,
  accessToken: string,
): Promise<{
  email: string;
  name: string;
  avatarUrl: string;
  accessToken: string;
  uid: string;
  consentVerified: boolean;
}> {
  const verifyRes = await fetch(apiUrl('/api/auth/verify'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'X-Requested-With': 'MailBox',
    },
  });

  if (!verifyRes.ok) {
    const errData = (await verifyRes.json().catch(() => ({}))) as {error?: string};
    throw new Error(errData.error || 'Failed to verify Google account with MailBox server.');
  }

  const verified = (await verifyRes.json()) as {
    consentVerified?: boolean;
    account: {id: string; email: string; name: string; avatarUrl: string};
  };

  const email = verified.account.email.toLowerCase();
  setInMemoryToken(email, accessToken);

  return {
    uid: verified.account.id || user.uid,
    email,
    name: verified.account.name || user.displayName || email.split('@')[0],
    avatarUrl: verified.account.avatarUrl || user.photoURL || '',
    accessToken,
    consentVerified: Boolean(verified.consentVerified),
  };
}

export interface ServerSessionSnapshot {
  accounts: Array<{
    id: string;
    email: string;
    name: string;
    avatarUrl: string;
    connectedAt: number;
    needsReauth: boolean;
  }>;
  activeEmail: string | null;
  tokens: Record<string, string>;
  consentedEmails: string[];
  offlineOAuthEnabled: boolean;
  securityMethods?: Record<string, SecurityMethodSummary>;
}

export async function fetchServerSession(): Promise<ServerSessionSnapshot | null> {
  try {
    const res = await fetch(apiUrl('/api/auth/session'), {
      method: 'GET',
      credentials: API_CREDENTIALS,
      headers: {'X-Requested-With': 'MailBox'},
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerSessionSnapshot;
  } catch {
    return null;
  }
}

export async function refreshServerSessionToken(email: string): Promise<string | null> {
  try {
    const res = await fetch(apiUrl('/api/auth/refresh'), {
      method: 'POST',
      credentials: API_CREDENTIALS,
      headers: {
        'X-Account-Email': email.toLowerCase(),
        'X-Requested-With': 'MailBox',
      },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {accessToken?: string};
    if (data.accessToken) {
      setInMemoryToken(email, data.accessToken);
      return data.accessToken;
    }
    return null;
  } catch {
    return null;
  }
}

export async function syncServerSwitchAccount(email: string): Promise<void> {
  await fetch(apiUrl('/api/auth/switch'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'MailBox',
    },
    body: JSON.stringify({email}),
  }).catch(() => undefined);
}

export async function signOutServerSession(params: {email?: string; all?: boolean}): Promise<void> {
  await fetch(apiUrl('/api/auth/signout'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'MailBox',
    },
    body: JSON.stringify(params),
  }).catch(() => undefined);
}

function mapFirebaseAuthError(err: unknown): Error {
  const error = err as {code?: string; message?: string};
  if (error.code === 'auth/popup-closed-by-user') {
    return new Error('Sign-in window was closed before completing authorization.');
  }
  if (error.code === 'auth/popup-blocked') {
    return new Error(
      'Pop-up was blocked by your browser. Try "Browser Redirect" or open MailBox directly in Chrome/Opera.',
    );
  }
  if (error.code === 'auth/user-disabled' || error.code === 'auth/operation-not-allowed') {
    return new Error(
      'This Google account is restricted by organization or policy settings and cannot access MailBox.',
    );
  }
  if (error.code === 'auth/unauthorized-domain') {
    return new Error(
      'This domain is not authorized for Google Sign-In in the Firebase/GCP console.',
    );
  }
  return new Error(error.message || 'Unable to sign in with Google.');
}

export async function signInWithGoogleAccount(loginHint?: string) {
  const provider = buildGoogleProvider(loginHint);
  try {
    isSigningInFlag = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    if (!accessToken) {
      throw new Error(
        'Google did not return an API access token. Please allow Gmail permissions and try again.',
      );
    }
    return await verifyAndExtractAccount(result.user, accessToken);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  } finally {
    isSigningInFlag = false;
  }
}

export async function startGoogleBrowserRedirect(loginHint?: string): Promise<void> {
  const provider = buildGoogleProvider(loginHint);
  try {
    isSigningInFlag = true;
    await signInWithRedirect(auth, provider);
  } catch (err) {
    isSigningInFlag = false;
    throw mapFirebaseAuthError(err);
  }
}

export async function consumeGoogleRedirectResult() {
  try {
    const result = await getRedirectResult(auth);
    if (!result) return null;
    const credential = GoogleAuthProvider.credentialFromResult(result);
    const accessToken = credential?.accessToken;
    if (!accessToken) return null;
    return await verifyAndExtractAccount(result.user, accessToken);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
}

export async function signOutFirebaseSession() {
  clearAllInMemoryTokens();
  await firebaseSignOut(auth).catch(() => undefined);
}
