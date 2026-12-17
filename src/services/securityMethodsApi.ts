import {API_CREDENTIALS, apiUrl} from '../utils/apiUrl.ts';

export interface PasskeySummary {
  credentialId: string;
  label: string;
  createdAt: number;
}

export interface SecurityMethodSummary {
  hasTotp: boolean;
  totpEnabledAt?: number;
  passkeyCount: number;
  passkeys: PasskeySummary[];
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials?.create) &&
    Boolean(navigator.credentials?.get)
  );
}

function bufferToBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function bufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64UrlToUint8Array(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function mapWebAuthnError(err: unknown): Error {
  const domErr = err as {name?: string; message?: string};
  if (domErr.name === 'NotAllowedError') {
    return new Error('Fingerprint / biometric prompt was canceled or timed out.');
  }
  if (domErr.name === 'NotSupportedError' || domErr.name === 'SecurityError') {
    return new Error(
      'Biometric Passkeys require HTTPS or localhost and a device with Fingerprint/Face Lock enabled.',
    );
  }
  if (domErr.name === 'InvalidStateError') {
    return new Error('This device biometric Passkey is already registered for this account.');
  }
  return new Error(domErr.message || 'Biometric verification failed.');
}

export async function fetchSecurityMethodStatus(
  email: string,
  token: string,
): Promise<SecurityMethodSummary> {
  const res = await fetch(apiUrl('/api/auth/methods/status'), {
    method: 'GET',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
    },
  });
  const data = (await res.json().catch(() => ({}))) as SecurityMethodSummary & {error?: string};
  if (!res.ok) {
    throw new Error(data.error || 'Failed to check verification methods.');
  }
  return {
    hasTotp: Boolean(data.hasTotp),
    totpEnabledAt: data.totpEnabledAt,
    passkeyCount: data.passkeyCount || 0,
    passkeys: Array.isArray(data.passkeys) ? data.passkeys : [],
  };
}

export async function setupTotpAuthenticator(
  email: string,
  token: string,
): Promise<{secretBase32: string; otpauthUri: string; qrDataUrl: string; setupToken: string}> {
  const res = await fetch(apiUrl('/api/auth/totp/setup'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
  });
  const data = (await res.json().catch(() => ({}))) as {
    secretBase32?: string;
    otpauthUri?: string;
    qrDataUrl?: string;
    setupToken?: string;
    error?: string;
  };
  if (!res.ok || !data.secretBase32 || !data.qrDataUrl) {
    throw new Error(data.error || 'Unable to prepare Authenticator setup.');
  }
  return {
    secretBase32: data.secretBase32,
    otpauthUri: data.otpauthUri || '',
    qrDataUrl: data.qrDataUrl,
    setupToken: data.setupToken || '',
  };
}

export async function enableTotpAuthenticator(
  email: string,
  token: string,
  code: string,
  setupToken: string,
): Promise<{security: SecurityMethodSummary; retrySetupToken?: string}> {
  const res = await fetch(apiUrl('/api/auth/totp/enable'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({code, setupToken}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    security?: SecurityMethodSummary;
    setupToken?: string;
    error?: string;
  };
  if (!res.ok || !data.security) {
    const err = new Error(data.error || 'Failed to activate Authenticator.') as Error & {
      retrySetupToken?: string;
    };
    err.retrySetupToken = data.setupToken;
    throw err;
  }
  return {security: data.security};
}

export async function verifyTotpAuthenticatorCode(
  email: string,
  token: string,
  code: string,
): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/totp/verify'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({code}),
  });
  const data = (await res.json().catch(() => ({}))) as {verified?: boolean; error?: string};
  if (!res.ok || !data.verified) {
    throw new Error(data.error || 'Invalid Authenticator code.');
  }
}

export async function disableTotpAuthenticator(
  email: string,
  token: string,
): Promise<SecurityMethodSummary> {
  const res = await fetch(apiUrl('/api/auth/totp/disable'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
  });
  const data = (await res.json().catch(() => ({}))) as {
    security?: SecurityMethodSummary;
    error?: string;
  };
  if (!res.ok || !data.security) {
    throw new Error(data.error || 'Failed to disable Authenticator.');
  }
  return data.security;
}

export async function registerFingerprintPasskey(
  email: string,
  token: string,
  label?: string,
): Promise<SecurityMethodSummary> {
  if (!isWebAuthnSupported()) {
    throw new Error('This browser does not support Fingerprint / WebAuthn Passkeys.');
  }

  const optRes = await fetch(apiUrl('/api/auth/webauthn/register-options'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
  });
  const opts = (await optRes.json().catch(() => ({}))) as {
    challenge: string;
    challengeToken: string;
    rp: {name: string; id: string};
    user: {id: string; name: string; displayName: string};
    pubKeyCredParams: PublicKeyCredentialParameters[];
    authenticatorSelection: AuthenticatorSelectionCriteria;
    excludeCredentials?: Array<{type: 'public-key'; id: string}>;
    timeout?: number;
    attestation?: AttestationConveyancePreference;
    error?: string;
  };
  if (!optRes.ok || !opts.challenge) {
    throw new Error(opts.error || 'Failed to initialize Fingerprint registration.');
  }

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({
      publicKey: {
        challenge: base64UrlToUint8Array(opts.challenge) as BufferSource,
        rp: opts.rp,
        user: {
          id: base64UrlToUint8Array(opts.user.id) as BufferSource,
          name: opts.user.name,
          displayName: opts.user.displayName,
        },
        pubKeyCredParams: opts.pubKeyCredParams,
        authenticatorSelection: opts.authenticatorSelection,
        excludeCredentials: (opts.excludeCredentials || []).map((c) => ({
          type: 'public-key',
          id: base64UrlToUint8Array(c.id) as BufferSource,
        })),
        timeout: opts.timeout || 60000,
        attestation: opts.attestation || 'none',
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw mapWebAuthnError(err);
  }

  if (!credential) {
    throw new Error('No biometric credential was created.');
  }

  const response = credential.response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
    getPublicKeyAlgorithm?: () => number;
  };
  const publicKeyBuffer = typeof response.getPublicKey === 'function' ? response.getPublicKey() : null;
  const alg =
    typeof response.getPublicKeyAlgorithm === 'function' ? response.getPublicKeyAlgorithm() : -7;

  const verifyRes = await fetch(apiUrl('/api/auth/webauthn/register-verify'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      challengeToken: opts.challengeToken,
      id: credential.id,
      rawId: bufferToBase64Url(credential.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      attestationObject: bufferToBase64Url(response.attestationObject),
      publicKeySpki: publicKeyBuffer ? bufferToBase64(publicKeyBuffer) : undefined,
      alg,
      label: label || `${navigator.platform || 'Device'} Biometric`,
    }),
  });

  const verifyData = (await verifyRes.json().catch(() => ({}))) as {
    security?: SecurityMethodSummary;
    error?: string;
  };
  if (!verifyRes.ok || !verifyData.security) {
    throw new Error(verifyData.error || 'Unable to verify registered Fingerprint passkey.');
  }
  return verifyData.security;
}

export async function authenticateFingerprintPasskey(email: string): Promise<{
  verified: boolean;
  email: string;
  hasSession: boolean;
  accessToken?: string;
  account?: {
    id: string;
    email: string;
    name: string;
    avatarUrl: string;
    connectedAt: number;
    needsReauth: boolean;
  };
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('This browser does not support Fingerprint / WebAuthn Passkeys.');
  }

  const optRes = await fetch(apiUrl('/api/auth/webauthn/auth-options'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({email: email.toLowerCase()}),
  });

  const opts = (await optRes.json().catch(() => ({}))) as {
    email: string;
    challenge: string;
    challengeToken: string;
    rpId: string;
    allowCredentials: Array<{type: 'public-key'; id: string}>;
    userVerification?: UserVerificationRequirement;
    timeout?: number;
    error?: string;
  };

  if (!optRes.ok || !opts.challenge) {
    throw new Error(opts.error || 'No Fingerprint / Passkey registered for this account.');
  }

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({
      publicKey: {
        challenge: base64UrlToUint8Array(opts.challenge) as BufferSource,
        rpId: opts.rpId,
        allowCredentials: opts.allowCredentials.map((c) => ({
          type: 'public-key',
          id: base64UrlToUint8Array(c.id) as BufferSource,
        })),
        userVerification: opts.userVerification || 'required',
        timeout: opts.timeout || 60000,
      },
    })) as PublicKeyCredential | null;
  } catch (err) {
    throw mapWebAuthnError(err);
  }

  if (!credential) {
    throw new Error('Biometric authentication was canceled.');
  }

  const response = credential.response as AuthenticatorAssertionResponse;
  const verifyRes = await fetch(apiUrl('/api/auth/webauthn/auth-verify'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      challengeToken: opts.challengeToken,
      id: credential.id,
      rawId: bufferToBase64Url(credential.rawId),
      clientDataJSON: bufferToBase64Url(response.clientDataJSON),
      authenticatorData: bufferToBase64Url(response.authenticatorData),
      signature: bufferToBase64Url(response.signature),
    }),
  });

  const data = (await verifyRes.json().catch(() => ({}))) as {
    verified?: boolean;
    email?: string;
    hasSession?: boolean;
    accessToken?: string;
    account?: {
      id: string;
      email: string;
      name: string;
      avatarUrl: string;
      connectedAt: number;
      needsReauth: boolean;
    };
    error?: string;
  };
  if (!verifyRes.ok || !data.verified) {
    throw new Error(data.error || 'Fingerprint verification failed.');
  }

  return {
    verified: true,
    email: (data.email || email).toLowerCase(),
    hasSession: Boolean(data.hasSession),
    accessToken: data.accessToken,
    account: data.account,
  };
}

export async function removeFingerprintPasskey(
  email: string,
  token: string,
  credentialId: string,
): Promise<SecurityMethodSummary> {
  const res = await fetch(apiUrl('/api/auth/webauthn/remove'), {
    method: 'POST',
    credentials: API_CREDENTIALS,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Account-Email': email.toLowerCase(),
      'X-Requested-With': 'MailBox',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({credentialId}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    security?: SecurityMethodSummary;
    error?: string;
  };
  if (!res.ok || !data.security) {
    throw new Error(data.error || 'Unable to remove passkey.');
  }
  return data.security;
}
